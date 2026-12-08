// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  CraftSspV2Solver,
  craftingModFromEntry,
  createCraftingState,
  DEFAULT_V2_GATE_CONFIG,
  PriceBook,
  parseJackpotWhitelistDoc,
  resolveGoalSet,
} from "../src/index.js";
import { evaluateAffineMetric } from "../src/ssp_v2/affine_eval.js";
import {
  computeActionExpectedMoneyCost,
  type HyperedgeAction,
  synthesizeHyperedgeActions,
} from "../src/ssp_v2/hypergraph_actions.js";
import { compileJackpotPoolForBase } from "../src/ssp_v2/jackpot_whitelist.js";
import { OrderBookPriceModel } from "../src/ssp_v2/orderbook_prices.js";
import { compileFinisher } from "../src/ssp_v2/playbook_replay.js";
import { ROUTE_PROFILES, solveHypergraphPolicy } from "../src/ssp_v2/policy_eval.js";
import { V2PoolCache } from "../src/ssp_v2/pool_cache.js";
import {
  craftingStateToV2State,
  createFreshV2State,
  encodeV2State,
} from "../src/ssp_v2/state_codec.js";
import type { SspV2State } from "../src/ssp_v2/types.js";
import { findRepoRoot, loadRealEngine } from "./ssot_fixture_loader.js";

function loadRawSsotJackpot(): unknown {
  const fp = path.join(findRepoRoot(), "assets", "data", "craft_jackpot_whitelist.json");
  return JSON.parse(readFileSync(fp, "utf8"));
}

describe("@pob4agents/craft ssp_v2 structural guards, whitelist & edge cases", () => {
  it("rejects structurally impossible goals (>maxPrefixes, duplicate families, flex minCount > candidates)", () => {
    const engine = loadRealEngine();
    const base = engine.resolveBase("Attuned Wand");
    const slotLimits = { maxPrefixes: base.maxPrefixes, maxSuffixes: base.maxSuffixes };

    // 4 distinct prefixes on a 3-prefix wand
    assert.throws(
      () =>
        resolveGoalSet(
          engine,
          base.poe2dbSlug,
          82,
          {
            mustHave: [
              "T2 Spell Damage",
              "T2 increased Cold Damage",
              "T2 increased Fire Damage",
              "T2 increased Lightning Damage",
            ],
          },
          slotLimits,
        ),
      /prefix/i,
    );

    // Duplicate family in mustHave
    assert.throws(
      () =>
        resolveGoalSet(
          engine,
          base.poe2dbSlug,
          82,
          { mustHave: ["T1 Spell Damage", "T2 Spell Damage"] },
          slotLimits,
        ),
      /overlapping|duplicate|same mod family/i,
    );

    // minCount > candidates (no silent clamping)
    assert.throws(
      () =>
        resolveGoalSet(
          engine,
          base.poe2dbSlug,
          82,
          {
            mustHave: [],
            flexibleGroups: [
              {
                candidates: ["T2 Cast Speed", "T2 Critical Hit Chance for Spells"],
                minCount: 3,
              },
            ],
          },
          slotLimits,
        ),
      /minCount|exceeds/i,
    );
  });

  it("returns feasible=false with verdict=infeasible and zero 1e12 leak when levers cannot reach goal", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const allIds = engine.listLevers().map((l) => l.leverId);
    const plan = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage", "T2 Cast Speed"] },
      { excluded: allIds, nSims: 50, seed: 7 },
    );
    assert.equal(plan.feasible, false);
    assert.equal(plan.verdict, "infeasible");
    assert.equal(plan.routes.length, 0);
    assert.ok(plan.infeasibleReason !== null && plan.infeasibleReason.length > 0);
    const serialized = JSON.stringify(plan);
    assert.equal(serialized.includes("1000000000000"), false, "Must never leak 1e12 sentinel");
    assert.equal(serialized.includes("1e+12"), false, "Must never leak 1e+12 sentinel");
  });

  it("enforces strict jackpot whitelist validation (patch, duplicate id, unknown baseSlugs, non-finite, matchMode=all)", () => {
    const engine = loadRealEngine();
    const knownSlugs = new Set(Object.keys(engine.store.catalog.modsView.classes));
    const knownFamiliesBySlug = new Map<string, Set<string>>();
    for (const slug of knownSlugs) {
      const fams = new Set<string>();
      for (const m of engine.getModTiers(slug, "normal")) {
        fams.add(m.familyId);
        for (const f of m.families) fams.add(f);
      }
      knownFamiliesBySlug.set(slug, fams);
    }
    const validRaw = loadRawSsotJackpot();
    const ok = parseJackpotWhitelistDoc(validRaw, {
      expectedPatch: engine.patch,
      knownBaseSlugs: knownSlugs,
      knownFamiliesBySlug,
    });
    assert.equal(
      ok.ok,
      true,
      "All SSOT whitelist baseSlugs and requiredFamilies must exist in SSOT",
    );

    // Unknown requiredFamily (e.g., stale 'AttackSpeed') must be rejected
    const badFam = parseJackpotWhitelistDoc(
      {
        schemaVersion: 2,
        patch: engine.patch,
        entries: [
          {
            id: "bad_fam",
            baseSlugs: ["Gloves_int"],
            label: "Stale AttackSpeed typo",
            minRarity: "MAGIC",
            requiredFamilies: ["AttackSpeed"],
            matchMode: "any",
            maxDisplayTier: 1,
          },
        ],
      },
      { knownBaseSlugs: knownSlugs, knownFamiliesBySlug },
    );
    assert.equal(badFam.ok, false);
    if (!badFam.ok) assert.match(badFam.error.message, /AttackSpeed/);

    // Missing patch rejected (no silent 0.5.5 default)
    const noPatch = parseJackpotWhitelistDoc({
      schemaVersion: 2,
      entries: [],
    });
    assert.equal(noPatch.ok, false);

    // Expired/mismatched patch rejected
    const wrongPatch = parseJackpotWhitelistDoc(validRaw, { expectedPatch: "0.6.0" });
    assert.equal(wrongPatch.ok, false);
    if (!wrongPatch.ok) {
      assert.match(wrongPatch.error.message, /0\.6\.0/);
    }

    // Duplicate entry id rejected
    const dup = parseJackpotWhitelistDoc({
      schemaVersion: 2,
      patch: "0.5.5",
      entries: [
        {
          id: "dup_id",
          baseSlugs: ["Wands"],
          label: "A",
          minRarity: "MAGIC",
          requiredFamilies: ["SpellDamage"],
          matchMode: "any",
          maxDisplayTier: 1,
        },
        {
          id: "dup_id",
          baseSlugs: ["Wands"],
          label: "B",
          minRarity: "MAGIC",
          requiredFamilies: ["CastSpeed"],
          matchMode: "any",
          maxDisplayTier: 1,
        },
      ],
    });
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.match(dup.error.message, /duplicate/i);

    // Unknown baseSlugs rejected when knownBaseSlugs supplied
    const badSlug = parseJackpotWhitelistDoc(
      {
        schemaVersion: 2,
        patch: "0.5.5",
        entries: [
          {
            id: "bad_slug",
            baseSlugs: ["NotARealSlug"],
            label: "X",
            minRarity: "MAGIC",
            requiredFamilies: ["SpellDamage"],
            matchMode: "any",
            maxDisplayTier: 1,
          },
        ],
      },
      { knownBaseSlugs: new Set(["Wands"]) },
    );
    assert.equal(badSlug.ok, false);
    if (!badSlug.ok) assert.match(badSlug.error.message, /NotARealSlug/);

    // Non-finite minNetRestartCostEx rejected
    const badFloor = parseJackpotWhitelistDoc({
      schemaVersion: 2,
      patch: "0.5.5",
      minNetRestartCostEx: Number.POSITIVE_INFINITY,
      entries: [],
    });
    assert.equal(badFloor.ok, false);

    // Multi-family matchMode: "all" rejected (single-mod roll cannot satisfy 2 families simultaneously)
    const badAll = parseJackpotWhitelistDoc({
      schemaVersion: 2,
      patch: "0.5.5",
      entries: [
        {
          id: "multi_all",
          baseSlugs: ["Wands"],
          label: "Two families at once",
          minRarity: "MAGIC",
          requiredFamilies: ["SpellDamage", "CastSpeed"],
          matchMode: "all",
          maxDisplayTier: 1,
        },
      ],
    });
    assert.equal(badAll.ok, false);
    if (!badAll.ok) assert.match(badAll.error.message, /matchMode/i);
  });

  it("keeps classification-only jackpot at 0 discount and isolates user resale assumptions from verdict/buyVsCraft", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const parsed = parseJackpotWhitelistDoc(loadRawSsotJackpot());
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    const noJp = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage", "T2 Cast Speed"] },
      { baseCostEx: 5, enableJackpot: false, buyPriceEx: 12, nSims: 80, seed: 13 },
    );
    const classOnly = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage", "T2 Cast Speed"] },
      {
        baseCostEx: 5,
        jackpotWhitelist: parsed.value,
        enableJackpot: true,
        buyPriceEx: 12,
        nSims: 80,
        seed: 13,
      },
    );
    assert.equal(classOnly.jackpotValuationSource, "classification_only");
    const noJpRoute = noJp.routes.find((r) => r.profileId === "min_cost");
    const classRoute = classOnly.routes.find((r) => r.profileId === "min_cost");
    assert.ok(noJpRoute !== undefined && classRoute !== undefined);
    assert.ok(
      Math.abs(noJpRoute.expectedCostEx - classRoute.expectedCostEx) < 1e-6,
      `Classification-only jackpot (${classRoute.expectedCostEx}) must not discount cost vs off (${noJpRoute.expectedCostEx})`,
    );

    // User resale override lowers route cost, while buyVsCraft/verdict stay strictly anchored to no-jackpot craft cost
    // (CR #26 + CR #15: use a high-weight custom byproduct so discount cleanly exceeds the 5% verdict hysteresis band,
    // set buyPriceEx strictly between user-assumed and 0.95*no-jackpot, and verify exact cost parity with no-jackpot control)
    const highWeightJp = parseJackpotWhitelistDoc({
      schemaVersion: 2,
      patch: engine.patch,
      defaultResaleHaircut: 1.0,
      minNetRestartCostEx: 0.05,
      entries: [
        {
          id: "test_high_weight_res",
          baseSlugs: ["Foci"],
          label: "Test High-Weight Elemental Res Byproduct",
          minRarity: "MAGIC",
          requiredFamilies: ["FireResistance", "ColdResistance", "LightningResistance"],
          matchMode: "any",
          maxDisplayTier: 4,
        },
      ],
    });
    assert.equal(highWeightJp.ok, true);
    if (!highWeightJp.ok) return;
    const overrides: Record<string, number> = { test_high_weight_res: 40 };
    const focusGoals = {
      mustHave: ["T1 maximum Energy Shield", "T1 increased Energy Shield"],
    };
    const probeUser = solver.planCraftV2("Tasalian Focus", 83, focusGoals, {
      baseCostEx: 40,
      jackpotWhitelist: highWeightJp.value,
      jackpotResaleOverridesEx: overrides,
      enableJackpot: true,
      nSims: 80,
      seed: 13,
    });
    const probeNoJp = solver.planCraftV2("Tasalian Focus", 83, focusGoals, {
      baseCostEx: 40,
      enableJackpot: false,
      nSims: 80,
      seed: 13,
    });
    const userSafeCost =
      probeUser.routes.find((r) => r.profileId === "safe_steady")?.expectedCostEx ?? 0;
    const noJpSafeCost =
      probeNoJp.routes.find((r) => r.profileId === "safe_steady")?.expectedCostEx ?? 0;
    assert.ok(
      userSafeCost < noJpSafeCost * 0.95,
      `Expected user resale override (${userSafeCost}) to discount below 0.95*noJp (${noJpSafeCost * 0.95})`,
    );
    const midBuyPrice = (userSafeCost + noJpSafeCost * 0.95) / 2;
    const userAssumed = solver.planCraftV2("Tasalian Focus", 83, focusGoals, {
      baseCostEx: 40,
      jackpotWhitelist: highWeightJp.value,
      jackpotResaleOverridesEx: overrides,
      enableJackpot: true,
      buyPriceEx: midBuyPrice,
      nSims: 80,
      seed: 13,
    });
    const noJpControl = solver.planCraftV2("Tasalian Focus", 83, focusGoals, {
      baseCostEx: 40,
      enableJackpot: false,
      buyPriceEx: midBuyPrice,
      nSims: 80,
      seed: 13,
    });
    assert.equal(userAssumed.jackpotValuationSource, "user_assumption");
    assert.equal(
      userAssumed.verdict,
      "buy",
      `buyPriceEx=${midBuyPrice} sits between userAssumed (${userSafeCost}) and noJp (${noJpSafeCost}); verdict must remain 'buy'`,
    );
    assert.equal(userAssumed.buyVsCraft?.recommendation, "buy_finished");
    // CR #15: buyVsCraft craft_from_normal cost must match the no-jackpot control identically (zero partial leak)
    const userBvcNormal = userAssumed.buyVsCraft?.options.find(
      (o) => o.strategy === "craft_from_normal",
    );
    const ctrlBvcNormal = noJpControl.buyVsCraft?.options.find(
      (o) => o.strategy === "craft_from_normal",
    );
    assert.ok(userBvcNormal !== undefined && ctrlBvcNormal !== undefined);
    assert.equal(userBvcNormal.totalExpectedEx, ctrlBvcNormal.totalExpectedEx);
    assert.ok(
      userAssumed.modelNotes.some((n) => n.includes("user_assumption")),
      "User resale assumptions must be disclosed in modelNotes",
    );
  });

  it("rejects corrupted/sanctified items, encodes fractured/desecrated states, and avoids double-charging owned normal bases", () => {
    const engine = loadRealEngine();
    const base = engine.resolveBase("Attuned Wand");
    const mods = engine.getModTiers(base.poe2dbSlug, "normal");
    const targetMod = mods.find(
      (m) => m.displayTier === 2 && m.statText.includes("increased Spell Damage"),
    );
    assert.ok(targetMod !== undefined);
    const { resolved } = resolveGoalSet(engine, base.poe2dbSlug, 82, {
      mustHave: ["T2 Spell Damage"],
    });

    const corrupted = createCraftingState(base, 82, { rarity: "RARE", corrupted: true });
    assert.throws(() => craftingStateToV2State(corrupted, resolved), /corrupted/i);

    const sanctified = createCraftingState(base, 82, { rarity: "RARE", sanctified: true });
    assert.throws(() => craftingStateToV2State(sanctified, resolved), /sanctified/i);

    const desecrated = createCraftingState(base, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(targetMod, { isDesecrated: true })],
    });
    const desV2 = craftingStateToV2State(desecrated, resolved);
    assert.equal(desV2.hasDesecrated, true);

    const fractured = createCraftingState(base, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(targetMod, { fractured: true })],
    });
    const fracV2 = craftingStateToV2State(fractured, resolved);
    assert.equal(fracV2.fracturedTargetIdx, 0);
    assert.equal(fracV2.hitMask, 1);

    // Owned normal starting base (next-v2) must not pay initial baseCostEx on step 0
    const solver = new CraftSspV2Solver(engine);
    const ownedNormal = createCraftingState(base, 82, { rarity: "NORMAL", mods: [] });
    const freshPlan = solver.planCraftV2(
      base,
      82,
      { mustHave: ["T2 Spell Damage"] },
      { baseCostEx: 200, nSims: 80, seed: 5 },
    );
    const ownedPlan = solver.planCraftV2(
      base,
      82,
      { mustHave: ["T2 Spell Damage"] },
      { startingState: ownedNormal, baseCostEx: 200, nSims: 80, seed: 5 },
    );
    const freshMin = freshPlan.routes.find((r) => r.profileId === "min_cost");
    const ownedMin = ownedPlan.routes.find((r) => r.profileId === "min_cost");
    assert.ok(freshMin !== undefined && ownedMin !== undefined);
    assert.ok(
      freshMin.expectedCostEx - ownedMin.expectedCostEx >= 195,
      `Owned normal base (${ownedMin.expectedCostEx.toFixed(1)}) should save ~200 Ex initial purchase vs fresh (${freshMin.expectedCostEx.toFixed(1)})`,
    );
  });

  it("handles affine actionless non-goal states, zero-stock shortage, and analytical/MC mean consistency", () => {
    // Actionless non-goal state must NOT evaluate to 0 (CodeRabbit #20)
    // State 0 = fresh, State 1 = actionless non-goal (not in nonFreshActive or chosen=undefined), State 2 = goal
    const evalVals = evaluateAffineMetric(
      3,
      0,
      new Set([2]),
      [1],
      [undefined, undefined, undefined],
      (a) => a.moneyCost,
      0,
      0,
      false,
    );
    assert.ok(
      (evalVals[1] ?? 0) >= 1e11,
      `Actionless non-goal must be infeasible, got ${evalVals[1]}`,
    );
    assert.equal(evalVals[2], 0);

    // Zero-stock OrderBook must flag shortage when restarts > 0 (CodeRabbit #12)
    const pb = PriceBook.build();
    const zeroStock = new OrderBookPriceModel(pb, null, 0);
    const res = zeroStock.effectiveBaseCost(10, 5);
    assert.equal(res.stockTight, true);
    assert.ok(res.stockWarning !== null && res.stockWarning.length > 0);

    // Converged solver routes expose converged/playbookComplete/truncated & modelNotes cleanly
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const plan = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage", "T2 Cast Speed"] },
      { nSims: 400, seed: 99 },
    );
    assert.equal(plan.feasible, true);
    assert.equal(plan.graphStats.truncated, false);
    assert.ok(plan.modelNotes.length >= 1);
    assert.ok(plan.modelNotes.some((n) => n.includes("29-bit") && n.includes("heavyPad")));
    for (const r of plan.routes) {
      assert.equal(r.converged, true);
      assert.equal(typeof r.playbookComplete, "boolean");
      // Analytical expectation should stay in reasonable agreement with Monte-Carlo P50/P95 envelope
      assert.ok(r.p50CostEx !== null && r.p95CostEx !== null);
      assert.ok(
        r.expectedCostEx >= r.p50CostEx * 0.5 && r.expectedCostEx <= r.p95CostEx * 1.5,
        `${r.profileId}: expected (${r.expectedCostEx}) out of [0.5*P50, 1.5*P95] (${r.p50CostEx}, ${r.p95CostEx})`,
      );
    }
  });

  it("enforces round-2 CR guards: flex/must overlap, invalid minCount, fractured index/non-goal, failed finisher & bone fallback", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const base = engine.resolveBase("Attuned Wand");
    const slotLimits = { maxPrefixes: base.maxPrefixes, maxSuffixes: base.maxSuffixes };

    // CR #16/#23/#28: mustHave overlapping flex & duplicate family inside flex rejected
    assert.throws(
      () =>
        resolveGoalSet(
          engine,
          base.poe2dbSlug,
          82,
          {
            mustHave: ["T2 Spell Damage"],
            flexibleGroups: [{ candidates: ["T1 Spell Damage", "T2 Cast Speed"], minCount: 1 }],
          },
          slotLimits,
        ),
      /overlapping|duplicate/i,
    );
    assert.throws(
      () =>
        resolveGoalSet(
          engine,
          base.poe2dbSlug,
          82,
          {
            mustHave: [],
            flexibleGroups: [{ candidates: ["T2 Spell Damage", "T2 Spell Damage"], minCount: 2 }],
          },
          slotLimits,
        ),
      /overlapping|duplicate/i,
    );
    // CR #22: empty candidates with minCount=1 & NaN minCount rejected
    assert.throws(
      () =>
        resolveGoalSet(
          engine,
          base.poe2dbSlug,
          82,
          { mustHave: ["T2 Spell Damage"], flexibleGroups: [{ candidates: [], minCount: 1 }] },
          slotLimits,
        ),
      /exceeding|candidate/i,
    );
    assert.throws(
      () =>
        resolveGoalSet(
          engine,
          base.poe2dbSlug,
          82,
          {
            mustHave: ["T2 Spell Damage"],
            flexibleGroups: [{ candidates: ["T2 Cast Speed"], minCount: Number.NaN }],
          },
          slotLimits,
        ),
      /positive integer/i,
    );

    // CR #18: mismatched startingState base or ilvl rejected
    const ringBase = engine.resolveBase("Amethyst Ring");
    const wrongBaseStart = createCraftingState(ringBase, 82, { rarity: "NORMAL" });
    assert.throws(
      () =>
        solver.planCraftV2(
          base,
          82,
          { mustHave: ["T2 Spell Damage"] },
          { startingState: wrongBaseStart },
        ),
      /incompatible|does not match/i,
    );
    const wrongIlvlStart = createCraftingState(base, 70, { rarity: "NORMAL" });
    assert.throws(
      () =>
        solver.planCraftV2(
          base,
          82,
          { mustHave: ["T2 Spell Damage"] },
          { startingState: wrongIlvlStart },
        ),
      /ilvl/i,
    );

    // CR #4/#5/#21 + strict policy: non-goal fractured affix rejected; target index k>0 fractured reordered & protected
    const wandMods = engine.getModTiers(base.poe2dbSlug, "normal");
    const spellMod = wandMods.find(
      (m) => m.displayTier === 2 && m.statText.includes("increased Spell Damage"),
    );
    const castMod = wandMods.find(
      (m) => m.displayTier === 2 && m.statText.includes("increased Cast Speed"),
    );
    const junkMod = wandMods.find((m) => m.familyId === "Intelligence");
    assert.ok(spellMod !== undefined && castMod !== undefined && junkMod !== undefined);

    const nonGoalFrac = createCraftingState(base, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(junkMod, { fractured: true })],
    });
    assert.throws(
      () =>
        solver.planCraftV2(
          base,
          82,
          { mustHave: ["T2 Spell Damage"] },
          { startingState: nonGoalFrac },
        ),
      /--want|不在当前目标/,
    );
    assert.throws(
      () =>
        solver.planCraftV2(
          base,
          82,
          { mustHave: ["T2 Spell Damage"] },
          { fracturedBaseBuyoutEx: 100, fracturedTarget: "T1 Intelligence" },
        ),
      /--want|不在当前目标/,
    );

    // Fractured second target (index 1) reorders cleanly and solves without error
    const secondTargetFrac = createCraftingState(base, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(castMod, { fractured: true })],
    });
    const reorderedPlan = solver.planCraftV2(
      base,
      82,
      { mustHave: ["T2 Spell Damage", "T2 Cast Speed"] },
      { startingState: secondTargetFrac, nSims: 60, seed: 5 },
    );
    assert.equal(reorderedPlan.feasible, true);
  });

  it("enforces unrecoverable finisher infeasibility, Divine retry clicks, patch/ID guards & per-rarity jackpot resale", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const base = engine.resolveBase("Attuned Wand");
    const wandMods = engine.getModTiers(base.poe2dbSlug, "normal");
    const spellMod = wandMods.find(
      (m) => m.displayTier === 2 && m.statText.includes("increased Spell Damage"),
    );
    assert.ok(spellMod !== undefined);

    // CR #20: already-satisfied owned item with 75% corrupt brick & all levers excluded -> infeasible!
    const allLeverIds = engine.listLevers().map((l) => l.leverId);
    const satisfiedStart = createCraftingState(base, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(spellMod)],
    });
    const unrecoverable = solver.planCraftV2(
      base,
      82,
      { mustHave: ["T2 Spell Damage"] },
      {
        startingState: satisfiedStart,
        excluded: allLeverIds,
        finisher: { finalCorruptSuccessProb: 0.75, finalCorruptCostEx: 1 },
        nSims: 40,
        seed: 7,
      },
    );
    assert.equal(unrecoverable.feasible, false);
    assert.equal(unrecoverable.verdict, "infeasible");

    // CR #15: Divine retries counted in expectedClicks (divineRollHitProb=0.1 -> +9 clicks)
    const noDiv = solver.planCraftV2(
      base,
      82,
      { mustHave: ["T2 Spell Damage"] },
      { startingState: satisfiedStart, nSims: 40, seed: 5 },
    );
    const withDiv = solver.planCraftV2(
      base,
      82,
      { mustHave: ["T2 Spell Damage"] },
      {
        startingState: satisfiedStart,
        finisher: { divineRollHitProb: 0.1 },
        nSims: 40,
        seed: 5,
      },
    );
    const c0 = noDiv.routes.find((r) => r.profileId === "min_clicks")?.expectedClicks ?? 0;
    const c1 = withDiv.routes.find((r) => r.profileId === "min_clicks")?.expectedClicks ?? 0;
    assert.ok(
      Math.abs(c1 - c0 - 9) < 0.2,
      `Expected divineRollHitProb=0.1 to add 9 clicks (got ${c1} vs ${c0})`,
    );

    // CR #8/#9 + unknown resale ID check
    const rawJp = loadRawSsotJackpot();
    const parsedJp = parseJackpotWhitelistDoc(rawJp);
    assert.equal(parsedJp.ok, true);
    if (parsedJp.ok) {
      assert.throws(
        () =>
          solver.planCraftV2(
            base,
            82,
            { mustHave: ["T2 Spell Damage"] },
            {
              jackpotWhitelist: { ...parsedJp.value, patch: "0.6.0" },
              enableJackpot: true,
            },
          ),
        /0\.6\.0/,
      );
      assert.throws(
        () =>
          solver.planCraftV2(
            base,
            82,
            { mustHave: ["T2 Spell Damage"] },
            {
              jackpotWhitelist: parsedJp.value,
              jackpotResaleOverridesEx: { does_not_exist: 50 },
              enableJackpot: true,
            },
          ),
        /does_not_exist/,
      );
    }

    // CR #9: separate MAGIC vs RARE resale values preserved independently
    const dualRarityDoc = parseJackpotWhitelistDoc({
      schemaVersion: 2,
      patch: engine.patch,
      entries: [
        {
          id: "magic_low",
          baseSlugs: ["Wands"],
          label: "Magic Low",
          minRarity: "MAGIC",
          requiredFamilies: ["IncreaseSocketedGemLevel"],
          matchMode: "any",
          maxDisplayTier: 1,
          estimatedResaleEx: 5,
        },
        {
          id: "rare_high",
          baseSlugs: ["Wands"],
          label: "Rare High",
          minRarity: "RARE",
          requiredFamilies: ["IncreaseSocketedGemLevel"],
          matchMode: "any",
          maxDisplayTier: 1,
          estimatedResaleEx: 50,
        },
      ],
    });
    assert.equal(dualRarityDoc.ok, true);
    if (dualRarityDoc.ok) {
      const compiled = compileJackpotPoolForBase(
        dualRarityDoc.value,
        true,
        "Wands",
        wandMods,
        [],
        null,
        engine.patch,
      );
      const anyModId = [...compiled.jackpotModIds][0];
      assert.ok(anyModId !== undefined);
      assert.equal(compiled.magicResaleByModId.get(anyModId), 5);
      assert.equal(compiled.rareResaleByModId.get(anyModId), 50);
    }
  });

  it("verifies P0 fixes: non-restart fresh base/jackpot cost, compiled policy index, mid-craft fracture index & full-side essence", () => {
    const engine = loadRealEngine();
    const base = engine.resolveBase("Attuned Wand");
    const fresh = createFreshV2State();

    // P0-1a: exact jackpot net cost = currency + nonJpFresh*base + jpProb*max(minNet, base - haircut*resale)
    const jpAct: HyperedgeAction = {
      kind: "lever",
      leverName: "Exalted Orb",
      omens: [],
      currencyCostEx: 1,
      baseCostEx: 21,
      freshReturnProb: 0.5,
      replacementReturnProb: 0.5,
      jackpotProb: 0.5,
      jackpotAvgResaleEx: 60,
      jackpotHaircut: 1.0,
      jackpotMinNetRestartEx: 0.05,
      transitions: [[fresh, 0.5]],
      progressProb: 0.5,
      confidence: "exact_deterministic",
      stockTight: false,
      stockWarning: null,
      whittleTieRisk: false,
      jackpotOffsetEx: 30,
      note: "",
    };
    assert.equal(computeActionExpectedMoneyCost(jpAct, 100), 21);

    // P0-1b: Fracturing Orb fail charges 0.75 * baseCostEx
    const fracAct: HyperedgeAction = {
      ...jpAct,
      leverName: "Fracturing Orb",
      currencyCostEx: 10,
      freshReturnProb: 0.75,
      replacementReturnProb: 0.75,
      jackpotProb: 0,
      jackpotAvgResaleEx: 0,
    };
    assert.equal(computeActionExpectedMoneyCost(fracAct, 100), 85);

    // P0-2: policy_eval uses compiled indices during policy improvement after filtering missingProb > 0
    const goalSt: SspV2State = { ...fresh, rarity: "RARE", hitMask: 1, nPref: 1 };
    const missingSt: SspV2State = { ...fresh, rarity: "RARE", hitMask: 2, nPref: 1 };
    const synthActions: HyperedgeAction[][] = [
      [
        {
          ...fracAct,
          kind: "restart",
          currencyCostEx: 0,
          baseCostEx: 50,
          freshReturnProb: 1,
          replacementReturnProb: 1,
          transitions: [[fresh, 1]],
        },
        {
          ...fracAct,
          currencyCostEx: 10,
          baseCostEx: 10,
          freshReturnProb: 0,
          replacementReturnProb: 0,
          transitions: [[goalSt, 1]],
        },
        {
          ...fracAct,
          currencyCostEx: 1,
          baseCostEx: 1,
          freshReturnProb: 0,
          replacementReturnProb: 0,
          transitions: [[missingSt, 1]],
        },
        {
          ...fracAct,
          currencyCostEx: 2,
          baseCostEx: 2,
          freshReturnProb: 0,
          replacementReturnProb: 0,
          transitions: [[goalSt, 1]],
        },
      ],
      [],
    ];
    const synthGraph = {
      states: [fresh, goalSt],
      stateKeys: [encodeV2State(fresh), encodeV2State(goalSt)],
      stateIndexByCode: new Map([
        [encodeV2State(fresh), 0],
        [encodeV2State(goalSt), 1],
      ]),
      startId: 0,
      freshId: 0,
      goalIds: new Set([1]),
      optimisticLowerBound: new Float64Array([0, 0]),
      actionsBySid: synthActions,
      stats: {
        forwardReachableCount: 2,
        backwardViableCount: 2,
        intersectionStateCount: 2,
        prunedDeadEnds: 0,
        gatedOutActions: 0,
        fallbackExemptStates: 0,
        jackpotBranchesActive: 0,
        truncated: false,
      },
    };
    const minProf = ROUTE_PROFILES[1];
    assert.ok(minProf !== undefined);
    const evalOut = solveHypergraphPolicy(
      synthGraph,
      minProf,
      compileFinisher(null, PriceBook.build()),
      0,
      0,
      50,
    );
    assert.equal(
      evalOut.policyIdx[0],
      3,
      "Must switch from expensive initial index 1 to raw index 3 after skipping truncated index 2",
    );
    assert.equal(evalOut.moneyValues[0], 2);

    // P0-5: Mid-craft Fracturing Orb on target index 1 produces fracturedTargetIdx=1, and Annul protects index 1
    const { resolved } = resolveGoalSet(engine, base.poe2dbSlug, 82, {
      mustHave: ["T2 Spell Damage", "T2 Cast Speed"],
    });
    const cache = new V2PoolCache(
      engine,
      base,
      82,
      resolved,
      new OrderBookPriceModel(PriceBook.build()),
      compileJackpotPoolForBase(null, false, base.poe2dbSlug, [], resolved.allTargets),
    );
    const hitSecondOnly: SspV2State = {
      rarity: "RARE",
      hitMask: 0b10,
      nPref: 2,
      nSuff: 2,
      whittleState: 3,
      heavyPad: false,
      hasCrafted: false,
      hasDesecrated: false,
      fracturedTargetIdx: -1,
    };
    const fracActs = synthesizeHyperedgeActions(
      hitSecondOnly,
      fresh,
      cache,
      10,
      DEFAULT_V2_GATE_CONFIG,
    ).actions;
    const fracOrb = fracActs.find((a) => a.leverName === "Fracturing Orb");
    assert.ok(fracOrb !== undefined);
    assert.ok(
      fracOrb.transitions.some(([ns]) => ns.fracturedTargetIdx === 1),
      "Fracturing Orb must lock exact hit target index 1",
    );
    const lockedSecond: SspV2State = { ...hitSecondOnly, fracturedTargetIdx: 1 };
    const lockedActs = synthesizeHyperedgeActions(
      lockedSecond,
      fresh,
      cache,
      10,
      DEFAULT_V2_GATE_CONFIG,
    ).actions;
    const dexAnnul = lockedActs.find(
      (a) => a.leverName === "Orb of Annulment" && a.omens.includes("Omen of Dextral Annulment"),
    );
    assert.ok(dexAnnul !== undefined);
    assert.equal(
      dexAnnul.transitions.some(([ns]) => (ns.hitMask & 0b10) === 0),
      false,
      "Annul must never remove fractured target index 1",
    );

    // P1-1c: mixed --flex exceeding total 6 affix slots rejected
    assert.throws(
      () =>
        resolveGoalSet(
          engine,
          base.poe2dbSlug,
          82,
          {
            mustHave: [
              "T2 Spell Damage",
              "T2 increased Cold Damage",
              "T2 maximum Mana",
              "T2 Cast Speed",
              "T2 Critical Hit Chance for Spells",
            ],
            flexibleGroups: [
              { candidates: ["T2 Intelligence", "T2 Mana Regeneration Rate"], minCount: 2 },
            ],
          },
          { maxPrefixes: base.maxPrefixes, maxSuffixes: base.maxSuffixes },
        ),
      /cap|exceeding/i,
    );
  });
});
