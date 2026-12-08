// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { orchestrateCraftV2 } from "@pob4agents/analyzer";
import { isRecord } from "@pob4agents/core";
import { loadCraftEngine } from "../src/assets/data_loader.js";
import { formatCraftV2Markdown } from "../src/cli/commands/craft/ssp_v2_format.js";
import {
  buildCraftTargetStatGroups,
  buildExplicitStatIndex,
} from "../src/cli/commands/trade/craft_pricer_stats.js";
import { captureCli } from "./support/cli.js";

describe("@pob4agents/pob2-cli craft plan-v2 / next-v2 standalone alternative", () => {
  it("runs craft plan-v2 offline with flexible goals, jackpot whitelist, finisher & --compare-v1", async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-craft-v2-"));
    try {
      const env = {
        POB2_RUNTIME_DIR: runtimeDir,
        POB2_OFFLINE: "1",
        POB2_NO_CHANGELOG_NOTICE: "1",
      };
      const res = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--ilvl",
          "82",
          "--want",
          "T2 Spell Damage",
          "--flex",
          "T2 Cast Speed|T2 Critical Hit Chance for Spells",
          "--flex-min",
          "1",
          "--jackpot",
          "--compare-v1",
          "--sims",
          "60",
          "--json",
        ],
        { env },
      );

      assert.equal(res.code, 0, res.stderr || res.stdout);
      const parsed: unknown = JSON.parse(res.stdout);
      assert.equal(isRecord(parsed), true);
      if (!isRecord(parsed)) return;
      assert.equal(parsed.ok, true);
      assert.equal(parsed.feasible, true);
      assert.equal(parsed.engine, "ssp_v2");
      assert.equal(parsed.jackpotEnabled, true);
      assert.equal(parsed.jackpotValuationSource, "classification_only");
      assert.equal(Array.isArray(parsed.routes), true);
      assert.equal(Array.isArray(parsed.routes) ? parsed.routes.length : 0, 3);
      // --flex + --compare-v1 must skip v1 cleanly with an explicit warning (not silently miscompare)
      assert.equal(parsed.v1Comparison === undefined || parsed.v1Comparison === null, true);
      assert.equal(
        Array.isArray(parsed.warnings) &&
          parsed.warnings.some((w) => typeof w === "string" && w.includes("compare-v1-skipped")),
        true,
      );
      assert.equal(isRecord(parsed.gateConfig), true);
      if (isRecord(parsed.gateConfig)) {
        assert.equal(parsed.gateConfig.stepProbGate, 0.1);
        assert.equal(parsed.gateConfig.maxExpectedRestarts, 30);
        assert.equal(parsed.gateConfig.maxExpectedClicks, 150);
      }

      // Strict must-have-only --compare-v1 populates v1Comparison cleanly
      const strictCmp = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--ilvl",
          "82",
          "--want",
          "T2 Spell Damage",
          "--compare-v1",
          "--sims",
          "40",
          "--json",
        ],
        { env },
      );
      assert.equal(strictCmp.code, 0, strictCmp.stderr || strictCmp.stdout);
      const strictParsed: unknown = JSON.parse(strictCmp.stdout);
      assert.equal(isRecord(strictParsed) && isRecord(strictParsed.v1Comparison), true);
    } finally {
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  it("charges --catalyst-refill-cost on Catalysing Exaltation routes instead of a hardcoded 8 Ex", async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-craft-v2-refill-"));
    try {
      const env = {
        POB2_RUNTIME_DIR: runtimeDir,
        POB2_OFFLINE: "1",
        POB2_NO_CHANGELOG_NOTICE: "1",
      };
      const expectedFor = async (extra: readonly string[]): Promise<number> => {
        const res = await captureCli(
          [
            "craft",
            "plan-v2",
            "--base",
            "Amethyst Ring",
            "--ilvl",
            "82",
            "--want",
            "T1 maximum Mana",
            "--want",
            "T1 Cast Speed",
            "--sims",
            "40",
            "--seed",
            "7",
            ...extra,
            "--json",
          ],
          { env },
        );
        assert.equal(res.code, 0, res.stderr || res.stdout);
        const parsed: unknown = JSON.parse(res.stdout);
        assert.equal(isRecord(parsed) && Array.isArray(parsed.routes), true);
        if (!isRecord(parsed) || !Array.isArray(parsed.routes)) return Number.NaN;
        const prof = parsed.routes.find(
          (r) => isRecord(r) && r.profileId === parsed.recommendedProfile,
        );
        return isRecord(prof) && typeof prof.expectedCostEx === "number"
          ? prof.expectedCostEx
          : Number.NaN;
      };
      const baseline = await expectedFor([]);
      const free = await expectedFor(["--catalyst-refill-cost", "0"]);
      const pricey = await expectedFor(["--catalyst-refill-cost", "20"]);
      assert.ok(Number.isFinite(baseline) && Number.isFinite(free) && Number.isFinite(pricey));
      assert.ok(free < baseline, `free refill (${free}) must undercut the default (${baseline})`);
      assert.ok(
        pricey > baseline,
        `pricey refill (${pricey}) must exceed the default (${baseline})`,
      );
    } finally {
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  it("runs craft next-v2 on a pasted magic item with custom --jackpot-file and rejects bad --step-gate", async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-craft-next-v2-"));
    try {
      const env = {
        POB2_RUNTIME_DIR: runtimeDir,
        POB2_OFFLINE: "1",
        POB2_NO_CHANGELOG_NOTICE: "1",
      };
      const itemFile = path.join(runtimeDir, "magic_wand.txt");
      fs.writeFileSync(
        itemFile,
        [
          "Rarity: Magic",
          "Attuned Wand",
          "Item Level: 82",
          "--------",
          "95% increased Spell Damage",
        ].join("\n"),
        "utf8",
      );
      const customJp = path.join(runtimeDir, "custom_jp.json");
      fs.writeFileSync(
        customJp,
        JSON.stringify({
          schemaVersion: 1,
          patch: "0.5.5",
          defaultResaleHaircut: 0.8,
          minNetRestartCostEx: 0.05,
          entries: [
            {
              id: "custom_wand_gem",
              baseSlugs: ["Wands"],
              label: "Custom Gem Level Jackpot",
              minRarity: "MAGIC",
              requiredFamilies: ["IncreaseSocketedGemLevel"],
              maxDisplayTier: 1,
              estimatedResaleEx: 100,
            },
          ],
        }),
        "utf8",
      );

      const res = await captureCli(
        [
          "craft",
          "next-v2",
          "--file",
          itemFile,
          "--want",
          "T2 Spell Damage",
          "--want",
          "T2 Cast Speed",
          "--jackpot-file",
          customJp,
          "--sims",
          "60",
          "--json",
        ],
        { env },
      );
      assert.equal(res.code, 0, res.stderr || res.stdout);
      const parsed: unknown = JSON.parse(res.stdout);
      assert.equal(isRecord(parsed), true);
      if (isRecord(parsed)) {
        assert.equal(parsed.ok, true);
        assert.equal(parsed.engine, "ssp_v2");
        assert.equal(parsed.jackpotEnabled, true);
        assert.equal(isRecord(parsed.inspection), true);
      }

      const badGate = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--step-gate",
          "1.5",
          "--json",
        ],
        { env },
      );
      assert.equal(badGate.code, 1);
      assert.ok(badGate.stdout.includes("POE2-INVALID-ARGS"));
      assert.ok(badGate.stdout.includes("--step-gate"));

      // Buy-vs-Craft Markdown rendering + custom --fractured-target + EN/ZH display_lang switching
      const mdZh = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Tasalian Focus",
          "--ilvl",
          "83",
          "--want",
          "T1 Spell Damage",
          "--want",
          "T1 maximum Energy Shield",
          "--want",
          "T1 increased Energy Shield",
          "--want",
          "+2 to Level of all Spell Skills",
          "--buy-price",
          "1200",
          "--fractured-buyout",
          "800",
          "--fractured-target",
          "T1 increased Energy Shield",
          "--sims",
          "60",
        ],
        { env: { ...env, POB2_LANG: "zh-CN" } },
      );
      assert.equal(mdZh.code, 0, mdZh.stderr || mdZh.stdout);
      assert.ok(mdZh.stdout.includes("买成品 / 分裂底对比"));
      assert.ok(mdZh.stdout.includes("指定分裂"));
      assert.ok(mdZh.stdout.includes("[双口径提示]"));

      const mdEn = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Tasalian Focus",
          "--ilvl",
          "83",
          "--want",
          "T1 Spell Damage",
          "--want",
          "T1 maximum Energy Shield",
          "--want",
          "T1 increased Energy Shield",
          "--want",
          "+2 to Level of all Spell Skills",
          "--buy-price",
          "1200",
          "--fractured-buyout",
          "800",
          "--sims",
          "60",
        ],
        { env: { ...env, POB2_LANG: "en" } },
      );
      assert.equal(mdEn.code, 0, mdEn.stderr || mdEn.stdout);
      assert.ok(mdEn.stdout.includes("Buy vs Craft Comparison"));
      assert.ok(mdEn.stdout.includes("auto-rarest"));
      assert.ok(mdEn.stdout.includes("[Band note]"));

      // --base-rarity validation (magic / any valid, unique rejected)
      const magicRarityRes = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--base-rarity",
          "magic",
          "--sims",
          "40",
          "--json",
        ],
        { env },
      );
      assert.equal(magicRarityRes.code, 0, magicRarityRes.stderr || magicRarityRes.stdout);
      assert.ok(magicRarityRes.stdout.includes("[base-rarity-ignored]"));

      const badRarityRes = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--base-rarity",
          "unique",
          "--json",
        ],
        { env },
      );
      assert.equal(badRarityRes.code, 1);
      assert.ok(badRarityRes.stdout.includes("POE2-INVALID-ARGS"));
    } finally {
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  it("maps crafting targets into Trade2 stat filters, guards against bare-base poisoning, and uses real totalListings", async () => {
    const idx = buildExplicitStatIndex(
      new Map([
        ["explicit.stat_2974417149", "#% increased Spell Damage"],
        ["explicit.stat_4052037485", "# to maximum Energy Shield (Local)"],
        ["explicit.stat_3489782002", "# to maximum Energy Shield"],
        ["explicit.stat_709508406", "Adds # to # Fire Damage"],
        ["explicit.stat_3372524247", "#% to Fire Resistance"],
        ["explicit.stat_4220027924", "#% to Cold Resistance"],
      ]),
    );
    const compiled = buildCraftTargetStatGroups(
      idx,
      [
        "(75-89)% increased Spell Damage (<=T1)",
        "+(81-90) to maximum Energy Shield (<=T1)",
        "Adds (135-156) to (205-236) Fire Damage (<=T1)",
      ],
      [
        {
          minCount: 1,
          targets: ["+(41-45)% to Fire Resistance (<=T1)", "+(41-45)% to Cold Resistance (<=T1)"],
        },
      ],
    );
    assert.equal(compiled.allTargetsMapped, true);
    assert.equal(compiled.unmappedTargets.length, 0);
    // and-group (Spell Damage min 75 + Fire Damage avg min 170) + count-1 local/global ES + count-1 flex res
    assert.equal(compiled.statGroups.length, 3);
    assert.equal(compiled.statGroups[0]?.type, "and");
    assert.equal(compiled.statGroups[0]?.filters[0]?.value?.min, 75);
    assert.equal(compiled.statGroups[0]?.filters[1]?.value?.min, 170);

    const unmapped = buildCraftTargetStatGroups(
      idx,
      ["(75-89)% increased Spell Damage (<=T1)", "Unknown Synthetic Mod (<=T1)"],
      undefined,
    );
    assert.equal(unmapped.allTargetsMapped, false);
    assert.equal(unmapped.unmappedTargets.length, 1);

    // Orchestrator M1/M2 guard: sampleCount=10 with totalListings=5000 must NOT trigger STOCK_TIGHT,
    // and statsFilterApplied=false must NEVER inject bare-base price into buyPriceEx.
    const engine = loadCraftEngine();
    let seenBaseRarity: string | undefined;
    const res = await orchestrateCraftV2({
      engine,
      baseName: "Daggerfoot Shoes",
      ilvl: 81,
      baseRarity: "magic",
      goalSet: {
        mustHave: [
          "T1 Evasion and Energy Shield",
          "T1 Deflection Rating",
          "T1 Rarity of Items found",
        ],
      },
      pricer: {
        quoteNormalBase: async (req) => {
          seenBaseRarity = req.baseRarity;
          return {
            statusOption: "securable",
            authTier: "guest",
            medianEx: 2,
            lowEx: 1,
            sampleCount: 10,
            totalListings: 5000,
          };
        },
        quoteFinishedItem: async () => ({
          statusOption: "securable",
          authTier: "guest",
          medianEx: 1,
          lowEx: 1,
          sampleCount: 10,
          totalListings: 5000,
          statsFilterApplied: false,
        }),
      },
      nSims: 60,
      seed: 42,
    });
    assert.equal(seenBaseRarity, "magic");
    assert.equal(
      res.plan.buyPriceEx,
      null,
      "Unfiltered quote (statsFilterApplied=false) must never poison buyPriceEx",
    );
    assert.equal(res.plan.verdict, "craft");
    const safeRoute = res.plan.routes.find((r) => r.profileId === "safe_steady");
    assert.ok(safeRoute !== undefined);
    assert.equal(
      safeRoute.riskSummary.some((b) => b.code === "STOCK_TIGHT"),
      false,
      "magic reference quote must not inject stock pressure into normal base",
    );

    // NORMAL-base quote: totalListings=5000 (sampleCount=10) must NOT trigger STOCK_TIGHT,
    // whereas totalListings=2 MUST trigger STOCK_TIGHT.
    const normAbundant = await orchestrateCraftV2({
      engine,
      baseName: "Attuned Wand",
      ilvl: 82,
      baseRarity: "normal",
      goalSet: { mustHave: ["T2 Spell Damage"] },
      pricer: {
        quoteNormalBase: async () => ({
          statusOption: "securable",
          authTier: "guest",
          medianEx: 5,
          lowEx: 5,
          sampleCount: 10,
          totalListings: 5000,
        }),
        quoteFinishedItem: async () => ({
          statusOption: "securable",
          authTier: "guest",
          medianEx: null,
          lowEx: null,
          sampleCount: 0,
          statsFilterApplied: true,
        }),
      },
      nSims: 40,
      seed: 42,
    });
    const normSafe = normAbundant.plan.routes.find((r) => r.profileId === "safe_steady");
    assert.ok(normSafe !== undefined);
    assert.equal(
      normSafe.riskSummary.some((b) => b.code === "STOCK_TIGHT"),
      false,
    );

    const normScarce = await orchestrateCraftV2({
      engine,
      baseName: "Attuned Wand",
      ilvl: 82,
      baseRarity: "normal",
      goalSet: { mustHave: ["T2 Spell Damage"] },
      pricer: {
        quoteNormalBase: async () => ({
          statusOption: "securable",
          authTier: "guest",
          medianEx: 5,
          lowEx: 5,
          sampleCount: 0,
          totalListings: 0,
        }),
        quoteFinishedItem: async () => ({
          statusOption: "securable",
          authTier: "guest",
          medianEx: null,
          lowEx: null,
          sampleCount: 0,
          statsFilterApplied: true,
        }),
      },
      nSims: 40,
      seed: 42,
    });
    const scarceMin = normScarce.plan.routes.find((r) => r.profileId === "min_cost");
    assert.ok(scarceMin !== undefined);
    assert.equal(
      scarceMin.riskSummary.some((b) => b.code === "STOCK_TIGHT"),
      true,
    );
  });

  it("uses lowest accepted tier threshold (CR #29), isolates magic base quotes (CR #30) & requires explicit statsFilterApplied (CR #31)", async () => {
    const engine = loadCraftEngine();

    // 1. CR #29: T2 Spell Damage on ilvl 82 Attuned Wand passes T2 lower bound (<105), NOT T1's 105
    let capturedMinThresholds: readonly (number | undefined)[] | undefined;
    let capturedFinishedFilterAppliedCheck = false;
    const t2Res = await orchestrateCraftV2({
      engine,
      baseName: "Attuned Wand",
      ilvl: 82,
      baseRarity: "magic",
      goalSet: { mustHave: ["T2 Spell Damage"] },
      pricer: {
        quoteNormalBase: async () => ({
          statusOption: "securable",
          authTier: "guest",
          medianEx: 250,
          lowEx: 200,
          sampleCount: 10,
          totalListings: 20,
        }),
        quoteFinishedItem: async (req) => {
          capturedMinThresholds = req.targetMinThresholds;
          capturedFinishedFilterAppliedCheck = true;
          // CR #31: omitted statsFilterApplied (undefined) must NOT be accepted as buyPriceEx
          return {
            statusOption: "securable",
            authTier: "guest",
            medianEx: 5,
            lowEx: 5,
            sampleCount: 10,
            totalListings: 500,
          };
        },
      },
      nSims: 40,
      seed: 42,
    });
    assert.equal(capturedFinishedFilterAppliedCheck, true);
    assert.ok(capturedMinThresholds !== undefined && capturedMinThresholds.length === 1);
    const t2Entry = engine
      .getModTiers("Wands", "normal")
      .find((m) => m.familyId === "SpellDamage" && m.displayTier === 2);
    const expectedT2Min = Number(t2Entry?.statText.match(/\((\d+)-(\d+)\)/)?.[1] ?? 90);
    assert.equal(capturedMinThresholds[0], expectedT2Min);
    const idx = buildExplicitStatIndex(
      new Map([
        ["explicit.stat_2974417149", "#% increased Spell Damage"],
        ["explicit.stat_1001", "# to Accuracy Rating"],
        ["explicit.stat_1002", "#% increased Attack Speed"],
        ["explicit.stat_2002", "#% to Fire Resistance"],
      ]),
    );
    const compiledT2 = buildCraftTargetStatGroups(
      idx,
      ["(105-119)% increased Spell Damage (<=T2)"],
      undefined,
      [expectedT2Min],
    );
    assert.equal(compiledT2.statGroups[0]?.filters[0]?.value?.min, expectedT2Min);
    const compiledHybrid = buildCraftTargetStatGroups(
      idx,
      ["+(327-427) to Accuracy Rating\n(5-8)% increased Attack Speed (T1+)"],
      undefined,
    );
    assert.equal(compiledHybrid.allTargetsMapped, false);
    const badFlexDedup = buildCraftTargetStatGroups(
      idx,
      [],
      [
        {
          minCount: 2,
          targets: ["+(41-45)% to Fire Resistance (<=T1)", "+(36-40)% to Fire Resistance (<=T2)"],
        },
      ],
    );
    assert.equal(
      badFlexDedup.allTargetsMapped,
      false,
      "Flex group whose candidates collapse to fewer unique stat IDs than minCount must fail mapping",
    );
    // CR #31: omitted statsFilterApplied must NOT populate buyPriceEx
    assert.equal(t2Res.plan.buyPriceEx, null);
    // CR #30 + User Decision 1: --base-rarity magic must NOT inject 250 Ex into NORMAL baseCostEx
    assert.ok(
      t2Res.warnings.some((w) => w.includes("base-rarity-reference")),
      "Non-normal --base-rarity must emit [base-rarity-reference] warning",
    );
    const minCost = t2Res.plan.routes.find((r) => r.profileId === "min_cost")?.expectedCostEx ?? 0;
    assert.ok(
      minCost < 150,
      `Magic reference quote (250 Ex) must not inflate NORMAL-base craft cost (${minCost})`,
    );

    // 2. CLI guards: unknown --jackpot-resale ID & non-goal --fractured-target rejected with exit 1
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-craft-v2-r2-"));
    try {
      const env = {
        POB2_RUNTIME_DIR: runtimeDir,
        POB2_OFFLINE: "1",
        POB2_NO_CHANGELOG_NOTICE: "1",
      };
      const badJpId = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--jackpot-resale",
          "nonexistent_jp_id=100",
          "--json",
        ],
        { env },
      );
      assert.equal(badJpId.code, 1);
      assert.ok(badJpId.stdout.includes("POE2-INVALID-ARGS"));

      const badProtoJp = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--jackpot-resale",
          "__proto__=100",
          "--json",
        ],
        { env },
      );
      assert.equal(badProtoJp.code, 1);
      assert.ok(badProtoJp.stdout.includes("POE2-INVALID-ARGS"));

      const mirroredFile = path.join(runtimeDir, "mirrored_wand.txt");
      fs.writeFileSync(
        mirroredFile,
        [
          "Rarity: Rare",
          "Copy Spire",
          "Attuned Wand",
          "Item Level: 82",
          "--------",
          "Mirrored",
        ].join("\n"),
        "utf8",
      );
      const mirRes = await captureCli(
        ["craft", "next-v2", "--file", mirroredFile, "--want", "T2 Spell Damage", "--json"],
        { env },
      );
      assert.equal(mirRes.code, 1);
      assert.ok(mirRes.stdout.includes("POE2-INVALID-ARGS"));

      const unidFile = path.join(runtimeDir, "unid_wand.txt");
      fs.writeFileSync(
        unidFile,
        ["Rarity: Rare", "Attuned Wand", "Item Level: 82", "--------", "Unidentified"].join("\n"),
        "utf8",
      );
      const unidRes = await captureCli(
        ["craft", "next-v2", "--file", unidFile, "--want", "T2 Spell Damage", "--json"],
        { env },
      );
      assert.equal(unidRes.code, 1);
      assert.ok(unidRes.stdout.includes("POE2-INVALID-ARGS"));

      const badFracTarget = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--fractured-buyout",
          "100",
          "--fractured-target",
          "T1 Intelligence",
          "--json",
        ],
        { env },
      );
      assert.equal(badFracTarget.code, 1);
      assert.ok(badFracTarget.stdout.includes("POE2-INVALID-ARGS"));
    } finally {
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  it("enforces infeasible exit-1 envelopes, strict CLI input guards, next-v2 edge cases & Markdown disclosures", async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-craft-v2-guards-"));
    try {
      const env = {
        POB2_RUNTIME_DIR: runtimeDir,
        POB2_OFFLINE: "1",
        POB2_NO_CHANGELOG_NOTICE: "1",
      };

      // 1. >3 prefixes rejected with POE2-INVALID-ARGS (exit 1)
      const fourPref = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--want",
          "T2 increased Cold Damage",
          "--want",
          "T2 increased Fire Damage",
          "--want",
          "T2 increased Lightning Damage",
          "--json",
        ],
        { env },
      );
      assert.equal(fourPref.code, 1);
      assert.ok(fourPref.stdout.includes("POE2-INVALID-ARGS"));

      // 2. --flex-min > candidates rejected (no silent clamp)
      const badFlexMin = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--flex",
          "T2 Cast Speed|T2 Critical Hit Chance for Spells",
          "--flex-min",
          "3",
          "--json",
        ],
        { env },
      );
      assert.equal(badFlexMin.code, 1);
      assert.ok(badFlexMin.stdout.includes("POE2-INVALID-ARGS"));

      // 3. Corrupt --jackpot-file JSON rejected with POE2-INVALID-ARGS
      const badJpFile = path.join(runtimeDir, "corrupt_jp.json");
      fs.writeFileSync(badJpFile, "{ not valid json", "utf8");
      const badJpRes = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--jackpot-file",
          badJpFile,
          "--json",
        ],
        { env },
      );
      assert.equal(badJpRes.code, 1);
      assert.ok(badJpRes.stdout.includes("POE2-INVALID-ARGS"));

      // 4. --jackpot-resale sets user_assumption valuationSource
      const jpResale = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--jackpot",
          "--jackpot-resale",
          "wand_alt_gem_level_t1=120",
          "--sims",
          "40",
          "--json",
        ],
        { env },
      );
      assert.equal(jpResale.code, 0, jpResale.stderr || jpResale.stdout);
      const jpParsed: unknown = JSON.parse(jpResale.stdout);
      assert.equal(isRecord(jpParsed) && jpParsed.jackpotValuationSource, "user_assumption");

      // 5. Unreachable craft (exclude all transition levers) -> exit 1 + POE2-CRAFT-UNREACHABLE + zero 1e12 leak
      const excludeArgs = loadCraftEngine()
        .listLevers()
        .flatMap((l) => ["--exclude", l.leverId]);
      const unreachable = await captureCli(
        [
          "craft",
          "plan-v2",
          "--base",
          "Attuned Wand",
          "--want",
          "T2 Spell Damage",
          "--want",
          "T2 Cast Speed",
          ...excludeArgs,
          "--sims",
          "40",
          "--json",
        ],
        { env },
      );
      assert.equal(unreachable.code, 1);
      assert.ok(unreachable.stdout.includes("POE2-CRAFT-UNREACHABLE"));
      assert.equal(unreachable.stdout.includes("1000000000000"), false);
      assert.equal(unreachable.stdout.includes("1e+12"), false);
      const unrParsed: unknown = JSON.parse(unreachable.stdout);
      assert.equal(
        isRecord(unrParsed) &&
          unrParsed.ok === false &&
          isRecord(unrParsed.details) &&
          unrParsed.details.feasible === false &&
          unrParsed.details.recommendedProfile === null,
        true,
      );
    } finally {
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  it("handles next-v2 edge cases (parse failure, corrupted, sanctified, fractured, desecrated) & Markdown disclosures", async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-craft-v2-next-edges-"));
    try {
      const env = {
        POB2_RUNTIME_DIR: runtimeDir,
        POB2_OFFLINE: "1",
        POB2_NO_CHANGELOG_NOTICE: "1",
      };
      // 6. next-v2 edge cases: parse failure, corrupted, sanctified, fractured, desecrated
      const badItemFile = path.join(runtimeDir, "garbage.txt");
      fs.writeFileSync(badItemFile, "not a poe2 item", "utf8");
      const badNext = await captureCli(
        ["craft", "next-v2", "--file", badItemFile, "--want", "T2 Spell Damage", "--json"],
        { env },
      );
      assert.equal(badNext.code, 1);

      const corruptedFile = path.join(runtimeDir, "corrupted_wand.txt");
      fs.writeFileSync(
        corruptedFile,
        [
          "Rarity: Rare",
          "Doom Spire",
          "Attuned Wand",
          "Item Level: 82",
          "--------",
          "95% increased Spell Damage",
          "--------",
          "Corrupted",
        ].join("\n"),
        "utf8",
      );
      const corrRes = await captureCli(
        ["craft", "next-v2", "--file", corruptedFile, "--want", "T2 Spell Damage", "--json"],
        { env },
      );
      assert.equal(corrRes.code, 1);
      assert.ok(corrRes.stdout.includes("POE2-INVALID-ARGS"));

      const sanctifiedFile = path.join(runtimeDir, "sanctified_wand.txt");
      fs.writeFileSync(
        sanctifiedFile,
        [
          "Rarity: Rare",
          "Light Spire",
          "Attuned Wand",
          "Item Level: 82",
          "--------",
          "95% increased Spell Damage",
          "--------",
          "Sanctified",
        ].join("\n"),
        "utf8",
      );
      const sancRes = await captureCli(
        ["craft", "next-v2", "--file", sanctifiedFile, "--want", "T2 Spell Damage", "--json"],
        { env },
      );
      assert.equal(sancRes.code, 1);
      assert.ok(sancRes.stdout.includes("POE2-INVALID-ARGS"));

      const fracFile = path.join(runtimeDir, "fractured_wand.txt");
      fs.writeFileSync(
        fracFile,
        [
          "Rarity: Rare",
          "Locked Spire",
          "Attuned Wand",
          "Item Level: 82",
          "--------",
          "95% increased Spell Damage (fractured)",
        ].join("\n"),
        "utf8",
      );
      const fracRes = await captureCli(
        [
          "craft",
          "next-v2",
          "--file",
          fracFile,
          "--want",
          "T2 Spell Damage",
          "--want",
          "T2 Cast Speed",
          "--sims",
          "40",
          "--json",
        ],
        { env },
      );
      assert.equal(fracRes.code, 0, fracRes.stderr || fracRes.stdout);

      const desFile = path.join(runtimeDir, "desecrated_wand.txt");
      fs.writeFileSync(
        desFile,
        [
          "Rarity: Rare",
          "Abyss Spire",
          "Attuned Wand",
          "Item Level: 82",
          "--------",
          "95% increased Spell Damage (desecrated)",
        ].join("\n"),
        "utf8",
      );
      const desRes = await captureCli(
        [
          "craft",
          "next-v2",
          "--file",
          desFile,
          "--want",
          "T2 Spell Damage",
          "--want",
          "T2 Cast Speed",
          "--sims",
          "40",
          "--json",
        ],
        { env },
      );
      assert.equal(desRes.code, 0, desRes.stderr || desRes.stdout);

      // 7. Markdown formatter disclosure: cyclic playbook, unconverged, truncated, modelNotes
      const baseRes = await orchestrateCraftV2({
        engine: loadCraftEngine(),
        baseName: "Attuned Wand",
        ilvl: 82,
        goalSet: { mustHave: ["T2 Spell Damage"] },
        nSims: 40,
        seed: 7,
      });
      const syntheticReport = {
        ...baseRes.plan,
        graphStats: { ...baseRes.plan.graphStats, truncated: true },
        routes: baseRes.plan.routes.map((r, i) =>
          i === 0 ? { ...r, converged: false, playbookComplete: false } : r,
        ),
      };
      const mdZh = formatCraftV2Markdown(syntheticReport, "Test", { lang: "zh-CN" });
      assert.ok(mdZh.includes("模型期望 (Ex)"));
      assert.ok(mdZh.includes("模型边界说明"));
      assert.ok(mdZh.includes("非完整线性脚本"));
      assert.ok(mdZh.includes("[收敛提醒]"));
      assert.ok(mdZh.includes("状态图已截断"));

      const mdEn = formatCraftV2Markdown(syntheticReport, "Test", { lang: "en" });
      assert.ok(mdEn.includes("Model E[Cost] (Ex)"));
      assert.ok(mdEn.includes("Model Assumptions & Boundaries"));
      assert.ok(mdEn.includes("Cyclic policy excerpt"));
      assert.ok(mdEn.includes("[Convergence]"));
      assert.ok(mdEn.includes("state graph truncated"));
    } finally {
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
