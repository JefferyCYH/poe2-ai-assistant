// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  type AnalyzerWorker,
  createTransportWorkerAdapter,
  diagnoseBuild,
  discoverRuntimeTreeTopology,
  probeAndTriageRedText,
  runWhatIf,
  runWhatIfVariants,
  triageRedTextProbe,
  whatIfConfig,
} from "@pob4agents/analyzer";
import {
  EMPTY_COOKBOOK_RUNTIME_BUNDLE,
  isRecord,
  isUnknownArray,
  ownValue,
  readStringOr,
  xmlToShareCode,
} from "@pob4agents/core";
import { BridgeClient, isValidEngineDir } from "@pob4agents/lua-bridge";
import {
  DiagnoseOutputSchema,
  UnsupportedModsAuditSchema,
  WhatIfOutputSchema,
} from "@pob4agents/schema";
import { createStatefulMockBridge } from "./mock_bridge.js";

function readArrayRecords(
  rec: Readonly<Record<string, unknown>>,
  key: string,
): ReadonlyArray<Readonly<Record<string, unknown>>> {
  const raw = ownValue(rec, key);
  if (!isUnknownArray(raw)) {
    return [];
  }
  const out: Readonly<Record<string, unknown>>[] = [];
  for (const el of raw) {
    if (isRecord(el)) {
      out.push(el);
    }
  }
  return out;
}

function buildLiveRedTextFixtureXml(params: {
  readonly allocNodes: readonly number[];
  readonly activeSocketId: number;
  readonly unallocSocketId: number;
}): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<PathOfBuilding2>",
    '  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>',
    '  <Tree activeSpec="1">',
    `    <Spec treeVersion="0_5" classId="1" ascendClassId="0" nodes="${params.allocNodes.join(",")}">`,
    "      <Sockets>",
    `        <Socket nodeId="${params.activeSocketId}" itemId="4"/>`,
    `        <Socket nodeId="${params.unallocSocketId}" itemId="5"/>`,
    "      </Sockets>",
    "    </Spec>",
    "  </Tree>",
    '  <Items activeItemSet="1">',
    '    <Item id="1">',
    "Rarity: UNIQUE",
    "Variant Proof Ring",
    "Ruby Ring",
    "Variant: One",
    "Variant: Two",
    "Selected Variant: 1",
    "Implicits: 0",
    "Dodge Roll cannot avoid damage",
    "{variant:1}Unmodeled Active Variant Mechanic instead of Mana",
    "{variant:2}Unmodeled Inactive Variant Must Be Skipped",
    "    </Item>",
    '    <Item id="2">',
    "Rarity: UNIQUE",
    "Active Main Weapon",
    "Crude Bow",
    "Implicits: 0",
    "Unmodeled Active Weapon Trigger Mechanic",
    "    </Item>",
    '    <Item id="3">',
    "Rarity: UNIQUE",
    "Inactive Swap Weapon",
    "Crude Bow",
    "Implicits: 0",
    "Unmodeled Swap Weapon Trigger Mechanic",
    "    </Item>",
    '    <Item id="4">',
    "Rarity: UNIQUE",
    "Time-Lost Diamond",
    "Time-Lost Diamond",
    "Implicits: 0",
    "Small Passive Skills in Radius also grant +5 to Strength",
    "Small Passive Skills in Radius also grant Unmodeled Radius Inner Bonus",
    "    </Item>",
    '    <Item id="5">',
    "Rarity: UNIQUE",
    "Unallocated Socket Jewel",
    "Emerald",
    "Implicits: 0",
    "Unmodeled Unallocated Jewel Must Be Skipped",
    "    </Item>",
    '    <Item id="6">',
    "Rarity: RARE",
    "Fox Test Robe",
    "Rusted Cuirass",
    "Sockets: S S",
    "Implicits: 0",
    "{rune}Idols socketed in this item gain the benefits of their Bonded modifiers",
    "{rune}Bonded: +30 to Spirit",
    "    </Item>",
    '    <Item id="7">',
    "Rarity: RARE",
    "Charm Slot Belt",
    "Rawhide Belt",
    "Implicits: 1",
    "Has 1 Charm Slot",
    "    </Item>",
    '    <Item id="8">',
    "Rarity: MAGIC",
    "Silver Charm",
    "Implicits: 1",
    "Used when you are affected by a Slow",
    "Unmodeled Charm One Explicit Mod",
    "    </Item>",
    '    <Item id="9">',
    "Rarity: MAGIC",
    "Silver Charm",
    "Implicits: 1",
    "Used when you are affected by a Slow",
    "Unmodeled Inactive Charm Two Mod",
    "    </Item>",
    '    <Item id="10">',
    "Rarity: MAGIC",
    "Lesser Life Flask",
    "Implicits: 0",
    "Unmodeled Flask One Explicit Mod",
    "    </Item>",
    '    <ItemSet id="1" useSecondWeaponSet="false">',
    '      <Slot name="Ring 1" itemId="1"/>',
    '      <Slot name="Weapon 1" itemId="2"/>',
    '      <Slot name="Weapon 1 Swap" itemId="3"/>',
    '      <Slot name="Body Armour" itemId="6"/>',
    '      <Slot name="Belt" itemId="7"/>',
    '      <Slot name="Charm 1" itemId="8"/>',
    '      <Slot name="Charm 2" itemId="9"/>',
    '      <Slot name="Flask 1" itemId="10"/>',
    "    </ItemSet>",
    "  </Items>",
    '  <Config activeConfigSet="1">',
    '    <ConfigSet id="1" title="Default">',
    '      <Input name="customMods" string="# comment line\n// slash comment\n+10 to Strength\nTotally Unparseable Custom Mod Line"/>',
    "    </ConfigSet>",
    "  </Config>",
    "</PathOfBuilding2>",
  ].join("\n");
}

describe("@pob4agents/analyzer — PoE2 red-text triage, single-source dedup & what-if hypothetical stamp", () => {
  it("filters qol/comment/zero/duplicate accurately and tightens core_suspect verbs", () => {
    const res = triageRedTextProbe({
      activeWeaponSet: 1,
      items: [
        {
          slot: "Ring 1",
          itemId: 1,
          itemName: "Mirrored Band",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Mirrored",
          extraFragment: "Mirrored",
          parseFailure: "extra",
        },
        {
          slot: "Ring 1",
          itemId: 1,
          itemName: "Mirrored Band",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "15% increased Light Radius",
          extraFragment: "Light Radius",
          parseFailure: "extra",
        },
        {
          slot: "Ring 1",
          itemId: 1,
          itemName: "Mirrored Band",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "+0% to Unparsed Zero Stat",
          extraFragment: "Unparsed Zero Stat",
          parseFailure: "extra",
        },
        {
          slot: "Helmet",
          itemId: 2,
          itemName: "Crown of Stat Scaling",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Recover 5% of Life on Unmodeled Event",
          extraFragment: "Unmodeled Event",
          parseFailure: "extra",
        },
        {
          slot: "Helmet",
          itemId: 2,
          itemName: "Crown of Stat Scaling",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "20% more Damage against Unmodeled Debuffed Enemies",
          extraFragment: "Unmodeled Debuffed Enemies",
          parseFailure: "extra",
        },
        {
          slot: "Helmet",
          itemId: 2,
          itemName: "Crown of Stat Scaling",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "+80 to Maximum Energy Shield while Unmodeled Stance is Active",
          extraFragment: "Unmodeled Stance",
          parseFailure: "extra",
        },
        {
          slot: "Helmet",
          itemId: 2,
          itemName: "Crown of Stat Scaling",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Recover 5% of Life on Unmodeled Event",
          extraFragment: "Unmodeled Event",
          parseFailure: "extra",
        },
        {
          slot: "Amulet",
          itemId: 3,
          itemName: "Trigger Heart",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Damage is taken from Mana before Life while Channeling Unmodeled Skill",
          extraFragment: "Unmodeled Skill",
          parseFailure: "extra",
        },
        {
          slot: "Weapon 1 Swap",
          itemId: 4,
          itemName: "Swap Trigger Mace",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: 2,
          inWeaponSetActive: false,
          line: "Hits Trigger Level 20 Unmodeled Slam on Kill",
          extraFragment: "Unmodeled Slam",
          parseFailure: "extra",
        },
      ],
      customMods: [
        { line: "# my note", isComment: true },
        { line: "// another note", isComment: true },
        {
          line: "bad custom syntax foo",
          isComment: false,
          parseFailure: "invalid_custom_mod",
          extraFragment: "bad custom syntax foo",
        },
      ],
      passives: [],
      unsimulatedSkills: [],
      foxIdolUnsimulated: [],
    });

    const parsed = UnsupportedModsAuditSchema.parse(res);
    assert.deepEqual(parsed.filteredByRule, {
      qol: 2,
      comment: 2,
      zero: 1,
      duplicate: 1,
      comboConsumed: 0,
    });
    assert.equal(parsed.filteredLowNoiseCount, 6);
    assert.equal(parsed.coreSuspects.length, 1);
    assert.equal(parsed.coreSuspects[0]?.sourceName, "Trigger Heart");
    // Recover / more damage / Energy Shield (NOT Meta Energy) land in impactful, not core_suspect!
    assert.equal(parsed.impactful.length, 4);
    assert.ok(parsed.impactful.some((e) => e.line.includes("Energy Shield")));
    assert.ok(parsed.impactful.some((e) => e.kind === "invalid_custom_mod"));
    // Inactive WS2 swap goes to lowRelevance (omitted by default, counted in lowRelevanceCount).
    assert.equal(parsed.lowRelevanceCount, 1);
    assert.equal(parsed.lowRelevance, undefined);
    assert.equal(parsed.gate.required, true);
    assert.equal(parsed.gate.coreCount, 1);
    assert.ok(typeof parsed.gate.gateKey === "string" && parsed.gate.gateKey.length === 12);

    // With allRed: true, lowRelevance is expanded.
    const withAll = triageRedTextProbe(
      {
        activeWeaponSet: 1,
        items: [
          {
            slot: "Weapon 1 Swap",
            itemId: 4,
            itemName: "Swap Trigger Mace",
            rarity: "UNIQUE",
            isJewel: false,
            isFlaskOrCharm: false,
            weaponSet: 2,
            inWeaponSetActive: false,
            line: "Hits Trigger Level 20 Unmodeled Slam on Kill",
            extraFragment: "Unmodeled Slam",
            parseFailure: "extra",
          },
        ],
      },
      { allRed: true },
    );
    assert.equal(withAll.lowRelevanceCount, 1);
    assert.equal(withAll.lowRelevance?.length, 1);
    assert.equal(withAll.gate.required, false);
  });

  it("caps coreSuspects at 3 with demotedFromCore, stabilizes gateKey, and aggregates CJK items", () => {
    const probe = {
      activeWeaponSet: 1,
      passives: [
        {
          nodeId: 101,
          dn: "Blood Magic Variant",
          nodeType: "Keystone",
          allocMode: 0,
          activeWeaponSet: 1,
          line: "Unmodeled Keystone Rewriting Rule",
          extraFragment: "Rewriting Rule",
        },
        {
          nodeId: 102,
          dn: "Ascendant Surge",
          nodeType: "Notable",
          ascendancyName: "Invoker",
          allocMode: 0,
          activeWeaponSet: 1,
          line: "Unmodeled Ascendancy Mechanic",
          extraFragment: "Ascendancy Mechanic",
        },
        {
          nodeId: 103,
          dn: "WS2 Notable",
          nodeType: "Notable",
          ascendancyName: "Invoker",
          allocMode: 2,
          activeWeaponSet: 1,
          line: "Inactive Weapon Set Ascendancy Line",
          extraFragment: "Inactive Line",
        },
      ],
      items: [
        {
          slot: "Amulet",
          itemId: 10,
          itemName: "Alpha Unique",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "All Lightning Damage is Converted to Chaos instead",
          extraFragment: "instead",
          parseFailure: "extra",
        },
        {
          slot: "Ring 2",
          itemId: 11,
          itemName: "Beta Unique",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Counts as Full Life when Unmodeled Buff Active",
          extraFragment: "Unmodeled Buff",
          parseFailure: "extra",
        },
        {
          slot: "Gloves",
          itemId: 12,
          itemName: "未翻译手套",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "暴击时触发未翻译效果",
          extraFragment: "暴击时触发未翻译效果",
          parseFailure: "extra",
        },
        {
          slot: "Gloves",
          itemId: 12,
          itemName: "未翻译手套",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "额外获得 10% 混沌伤害",
          extraFragment: "额外获得 10% 混沌伤害",
          parseFailure: "extra",
        },
      ],
      unsimulatedSkills: [
        {
          tag: "[PoB2未模拟]",
          issue: "#2123",
          skillName: "Tempest Bell",
          groupIndex: 1,
          isMainGroup: true,
          reason: "Bell cadence unsimulated.",
        },
        {
          tag: "[PoB2未模拟]",
          issue: "#714",
          skillName: "Infernal Cry",
          groupIndex: 3,
          isMainGroup: false,
          reason: "Secondary exert cry.",
        },
      ],
    };

    const run1 = triageRedTextProbe(probe, { cookbookBundle: EMPTY_COOKBOOK_RUNTIME_BUNDLE });
    const run2 = triageRedTextProbe(
      {
        ...probe,
        items: [...probe.items].reverse(),
        passives: [...probe.passives].reverse(),
      },
      { cookbookBundle: EMPTY_COOKBOOK_RUNTIME_BUNDLE },
    );

    assert.equal(run1.coreSuspects.length, 3);
    assert.ok(run1.coreSuspects.some((e) => e.sourceName === "Tempest Bell"));
    assert.equal(run1.gate.gateKey, run2.gate.gateKey);
    assert.ok(run1.confirmPrompts.length >= 1 && run1.confirmPrompts.length <= 2);

    const demoted = run1.impactful.filter((e) => e.demotedFromCore === true);
    assert.equal(demoted.length, 3);
    // Non-main-group Infernal Cry lands in impactful (not demoted).
    assert.ok(
      run1.impactful.some((e) => e.sourceName === "Infernal Cry" && e.demotedFromCore !== true),
    );
    // CJK rare item is a core candidate (priority 5) that overflows cleanly without evicting higher-priority core entries.
    const cjk = run1.impactful.filter((e) => e.kind === "untranslated_item");
    assert.equal(cjk.length, 1);
    assert.equal(cjk[0]?.demotedFromCore, true);
    assert.equal(cjk[0]?.untranslatedLineCount, 2);
    assert.equal(cjk[0]?.directionHint, "likely_understated");
    assert.deepEqual(cjk[0]?.suspectedAffectedStats, ["伤害", "暴击"]);
    assert.match(cjk[0]?.impactSummary ?? "", /当前面板数值可能因 2 条未翻译词条被低估/);
    // Inactive WS2 passive goes to low_relevance.
    assert.equal(run1.lowRelevanceCount, 1);
  });

  it("deduplicates Fox Idol to a single occurrence across the entire diagnose --json payload", async () => {
    const { transport } = createStatefulMockBridge();
    const baseWorker = createTransportWorkerAdapter(transport, { pobVersion: "0.23.1" });
    const worker: AnalyzerWorker = {
      ...baseWorker,
      call: async (method, params, timeoutMs) => {
        if (method === "red_text_probe") {
          return {
            game: "poe2",
            activeWeaponSet: 1,
            items: [
              {
                slot: "Body Armour",
                itemId: 99,
                itemName: "Expert Hexer's Robe",
                rarity: "RARE",
                isJewel: false,
                isFlaskOrCharm: false,
                weaponSet: null,
                inWeaponSetActive: true,
                line: "Idols socketed in this item gain the benefits of their Bonded modifiers",
                extraFragment:
                  "Idols socketed in this item gain the benefits of their Bonded modifiers",
                parseFailure: "extra",
              },
            ],
            passives: [],
            customMods: [],
            unsimulatedSkills: [],
            foxIdolUnsimulated: [
              {
                slot: "Body Armour",
                itemId: 99,
                itemName: "Expert Hexer's Robe",
                rarity: "RARE",
                idolRunes: ["Fox Idol"],
                bondedLines: ["Bonded: +30 to Spirit"],
                enablerDetected: true,
              },
            ],
          };
        }
        return baseWorker.call(method, params, timeoutMs);
      },
    };
    const diag = await diagnoseBuild(worker);
    DiagnoseOutputSchema.parse(diag);

    assert.equal(diag.redTextGate.required, true);
    assert.equal(diag.audit.unsupportedMods.coreSuspects.length, 1);
    assert.equal(diag.audit.unsupportedMods.filteredByRule.duplicate, 1);
    assert.equal(diag.findings.filter((f) => f.category === "red_text_summary").length, 1);
    assert.equal(
      diag.findings.find((f) => f.category === "red_text_summary")?.code,
      "POE2-UNSIMULATED-R06",
    );

    // Single-source contract: "Fox Idol" appears literally ONCE across the entire diagnose JSON!
    const serialized = JSON.stringify(diag);
    const matches = serialized.match(/Fox Idol/g) ?? [];
    assert.equal(matches.length, 1);
  });

  it("stamps hypothetical: true and label on what-if runs using customMods, leaving normal what-if unstamped", async () => {
    const { transport } = createStatefulMockBridge();
    const worker = createTransportWorkerAdapter(transport, { pobVersion: "0.23.1" });

    const normal = await runWhatIf(worker, { level: 95 });
    const parsedNormal = WhatIfOutputSchema.parse(normal);
    assert.equal(parsedNormal.hypothetical, undefined);
    assert.equal(parsedNormal.label, undefined);

    const hypDirect = await whatIfConfig(worker, {
      customMods: "+50% more Damage",
    });
    const parsedDirect = WhatIfOutputSchema.parse(hypDirect);
    assert.equal(parsedDirect.hypothetical, true);
    assert.equal(parsedDirect.label, "[用户假设推演，非 PoB2 原生实算]");

    const hypOp = await runWhatIf(worker, {
      ops: [{ customMods: "+100 to Maximum Life" }],
    });
    assert.equal(hypOp.hypothetical, true);
    assert.equal(hypOp.label, "[用户假设推演，非 PoB2 原生实算]");

    const variants = await runWhatIfVariants(worker, [
      { level: 94 },
      { customMods: "+20% increased Attack Speed" },
    ]);
    assert.equal(variants.hypothetical, true);
    assert.equal(variants.label, "[用户假设推演，非 PoB2 原生实算]");
    assert.equal(variants.results[0]?.hypothetical, undefined);
    assert.equal(variants.results[1]?.hypothetical, true);
    assert.equal(variants.results[1]?.label, "[用户假设推演，非 PoB2 原生实算]");

    const plainVariants = await runWhatIfVariants(worker, [{ level: 93 }, { level: 94 }]);
    assert.equal(plainVariants.hypothetical, undefined);
    assert.equal(plainVariants.label, undefined);
  });

  it("enforces exact core_suspect rules (Unique vs Rare jewel, Ascendancy Notable vs small), anchored Light Radius, WS2 dedup, and probeOk: false on error", async () => {
    // 1. Anchored Light Radius preserves multi-clause combat mod; forbidden QoL strings are not dropped.
    const rulesAudit = triageRedTextProbe({
      activeWeaponSet: 1,
      items: [
        {
          slot: "Helmet",
          itemId: 1,
          itemName: "Blind Crit Helm",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Blind does not affect your Light Radius 25% more Melee Critical Hit Chance while Blinded",
          extraFragment: "Blind does not affect your Light Radius",
          parseFailure: "extra",
        },
        {
          slot: "Ring 1",
          itemId: 2,
          itemName: "Plain Ring",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "15% increased Light Radius",
          extraFragment: "Light Radius",
          parseFailure: "extra",
        },
        {
          slot: "Ring 1",
          itemId: 2,
          itemName: "Plain Ring",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Unmodifiable",
          extraFragment: "Unmodifiable",
          parseFailure: "extra",
        },
        {
          slot: "Ring 1",
          itemId: 2,
          itemName: "Plain Ring",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Account-bound",
          extraFragment: "Account-bound",
          parseFailure: "extra",
        },
        {
          slot: "Jewel 1",
          itemId: 3,
          itemName: "Rare Emerald",
          rarity: "RARE",
          isJewel: true,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Hits Trigger Unmodeled Rare Jewel Effect",
          extraFragment: "Unmodeled Rare Jewel Effect",
          parseFailure: "extra",
        },
        {
          slot: "Jewel 2",
          itemId: 4,
          itemName: "Unique Diamond",
          rarity: "UNIQUE",
          isJewel: true,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "Hits Trigger Unmodeled Unique Jewel Effect",
          extraFragment: "Unmodeled Unique Jewel Effect",
          parseFailure: "extra",
        },
      ],
      passives: [
        {
          nodeId: 201,
          dn: "Small Ascendancy Travel",
          nodeType: "Normal",
          ascendancyName: "Invoker",
          allocMode: 0,
          activeWeaponSet: 1,
          line: "Small Ascendancy Travel Unparsed Line",
          extraFragment: "Unparsed Line",
        },
        {
          nodeId: 202,
          dn: "Lead me through Grace",
          nodeType: "Notable",
          ascendancyName: "Invoker",
          allocMode: 0,
          activeWeaponSet: 1,
          line: "Gain Spirit instead of Equipment Spirit",
          extraFragment: "instead of Equipment Spirit",
        },
      ],
    });
    assert.equal(rulesAudit.filteredByRule.qol, 1);
    assert.ok(
      rulesAudit.impactful.some((e) => e.line.includes("25% more Melee Critical Hit Chance")),
    );
    assert.ok(rulesAudit.impactful.some((e) => e.line === "Unmodifiable"));
    assert.ok(rulesAudit.impactful.some((e) => e.line === "Account-bound"));
    // Rare jewel & small ascendancy travel land in impactful; Unique jewel & Ascendancy Notable land in coreSuspects!
    assert.ok(rulesAudit.impactful.some((e) => e.sourceName === "Rare Emerald"));
    assert.ok(
      rulesAudit.impactful.some((e) => e.sourceName === "Invoker: Small Ascendancy Travel"),
    );
    assert.equal(rulesAudit.coreSuspects.length, 2);
    assert.ok(rulesAudit.coreSuspects.some((e) => e.sourceName === "Unique Diamond"));
    assert.ok(
      rulesAudit.coreSuspects.some((e) => e.sourceName === "Invoker: Lead me through Grace"),
    );

    // 2. activeWeaponSet = 2: inactive Weapon 1 emitted before active Weapon 1 Swap must NOT shadow active swap!
    const ws2Audit = triageRedTextProbe({
      activeWeaponSet: 2,
      items: [
        {
          slot: "Weapon 1",
          itemId: 10,
          itemName: "Twin Trigger Bow",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: 1,
          inWeaponSetActive: false,
          line: "Triggers Unmodeled Barrage instead of firing",
          extraFragment: "instead of firing",
          parseFailure: "extra",
        },
        {
          slot: "Weapon 1 Swap",
          itemId: 11,
          itemName: "Twin Trigger Bow",
          rarity: "UNIQUE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: 2,
          inWeaponSetActive: true,
          line: "Triggers Unmodeled Barrage instead of firing",
          extraFragment: "instead of firing",
          parseFailure: "extra",
        },
      ],
    });
    assert.equal(ws2Audit.coreSuspects.length, 1);
    assert.equal(ws2Audit.coreSuspects[0]?.slot, "Weapon 1 Swap");
    assert.equal(ws2Audit.coreSuspects[0]?.inWeaponSetActive, true);
    assert.equal(ws2Audit.lowRelevanceCount, 0);
    assert.equal(ws2Audit.filteredByRule.duplicate, 1);

    // 3. probeAndTriageRedText returns probeOk: false when red_text_probe throws (so daemon never caches failure).
    const { transport } = createStatefulMockBridge();
    const baseWorker = createTransportWorkerAdapter(transport, { pobVersion: "0.23.1" });
    const failingWorker: AnalyzerWorker = {
      ...baseWorker,
      call: async (method, params, timeoutMs) => {
        if (method === "red_text_probe") {
          throw new Error("RPC timeout");
        }
        return baseWorker.call(method, params, timeoutMs);
      },
    };
    const degraded = await probeAndTriageRedText(failingWorker);
    assert.equal(degraded.probeOk, false);
    assert.equal(degraded.audit.gate.required, false);
  });

  it("includes slot and weaponSet in gateKey so moving a core item invalidates prior ack", () => {
    const ringItem = (slot: string) => ({
      slot,
      itemId: 20,
      itemName: "Trigger Loop Band",
      rarity: "UNIQUE",
      isJewel: false,
      isFlaskOrCharm: false,
      weaponSet: null,
      inWeaponSetActive: true,
      line: "Triggers Unmodeled Nova instead of normal cast",
      extraFragment: "instead of normal cast",
      parseFailure: "extra",
    });
    const ring1Audit = triageRedTextProbe({ activeWeaponSet: 1, items: [ringItem("Ring 1")] });
    const ring2Audit = triageRedTextProbe({ activeWeaponSet: 1, items: [ringItem("Ring 2")] });
    assert.ok(ring1Audit.gate.gateKey !== null && ring2Audit.gate.gateKey !== null);
    assert.notEqual(ring1Audit.gate.gateKey, ring2Audit.gate.gateKey);

    const bowItem = (slot: string, weaponSet: 1 | 2) => ({
      slot,
      itemId: 21,
      itemName: "Twin Trigger Bow",
      rarity: "UNIQUE",
      isJewel: false,
      isFlaskOrCharm: false,
      weaponSet,
      inWeaponSetActive: true,
      line: "Triggers Unmodeled Barrage instead of firing",
      extraFragment: "instead of firing",
      parseFailure: "extra",
    });
    const ws1Audit = triageRedTextProbe({ activeWeaponSet: 1, items: [bowItem("Weapon 1", 1)] });
    const ws2Audit = triageRedTextProbe({
      activeWeaponSet: 2,
      items: [bowItem("Weapon 1 Swap", 2)],
    });
    assert.ok(ws1Audit.gate.gateKey !== null && ws2Audit.gate.gateKey !== null);
    assert.notEqual(ws1Audit.gate.gateKey, ws2Audit.gate.gateKey);
  });

  const envEngineDir = process.env.POB2_ENGINE_DIR?.trim() ?? "";
  const hasRealEngine = envEngineDir.length > 0 && isValidEngineDir(envEngineDir);

  it("validates red_text_probe against real PoB2 LuaJIT engine (extra vs no-op, variants, keystone, flask/charm, radius inner drop, WS1/WS2, customMods, Fox Idol)", {
    skip: !hasRealEngine,
  }, async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-redtext-live-"));
    const client = new BridgeClient({
      engineDir: envEngineDir,
      runtimeDir,
      slotName: "red-text-live",
    });
    try {
      const started = await client.start();
      assert.equal(started.ok, true, started.ok ? undefined : started.error.message);
      const worker = createTransportWorkerAdapter(client, {
        engineDir: envEngineDir,
        caps: client.getCaps(),
      });
      const topology = await discoverRuntimeTreeTopology(worker, { engineDir: envEngineDir });
      assert.ok(
        topology.jewelSockets.length >= 2,
        "expected at least 2 jewel sockets in PoE2 tree topology",
      );
      const socketSet = new Set(topology.jewelSockets.map((s) => s.nodeId));
      const ritualKs = topology.keystones.find((k) => k.name === "Ritual Cadence");
      const startId = topology.classStartNodeIds[0] ?? 0;
      const parent = new Map<number, number | null>([[startId, null]]);
      const queue: number[] = [startId];
      let activeSocketId = 0;
      while (queue.length > 0) {
        const cur = queue.shift();
        if (cur === undefined) break;
        if (activeSocketId === 0 && socketSet.has(cur)) {
          activeSocketId = cur;
        }
        const node = topology.nodes.get(cur);
        for (const nb of node?.neighbors ?? []) {
          if (!parent.has(nb)) {
            parent.set(nb, cur);
            queue.push(nb);
          }
        }
      }
      assert.ok(activeSocketId > 0, "expected reachable jewel socket from class start");
      const allocSet = new Set<number>();
      for (const goal of [
        activeSocketId,
        ...(ritualKs && parent.has(ritualKs.nodeId) ? [ritualKs.nodeId] : []),
      ]) {
        for (let cur: number | null = goal; cur !== null; cur = parent.get(cur) ?? null) {
          allocSet.add(cur);
        }
      }
      const unallocSocketId =
        topology.jewelSockets.find((s) => s.nodeId !== activeSocketId)?.nodeId ?? 0;

      const xml = buildLiveRedTextFixtureXml({
        allocNodes: [...allocSet],
        activeSocketId,
        unallocSocketId,
      });

      const code = xmlToShareCode(xml);
      await client.call("import_code", { code, mode: "replace" }, 30_000);
      const probe = await client.call("red_text_probe", {}, 30_000);

      const items = readArrayRecords(probe, "items");
      const lines = items.map((r) => readStringOr(r, "line"));

      // 1. Valid ModParser empty-modList no-op ("Dodge Roll cannot avoid damage") must NOT appear!
      assert.ok(
        !lines.some((l) => l.includes("Dodge Roll cannot avoid damage")),
        `ModParser no-op leaked as red text: ${JSON.stringify(lines)}`,
      );
      // 2. Active variant appears; inactive variant {variant:2} skipped!
      assert.ok(
        lines.some((l) => l.includes("Unmodeled Active Variant Mechanic")),
        `Expected active variant line; probe=${JSON.stringify(probe)}`,
      );
      assert.ok(!lines.some((l) => l.includes("Unmodeled Inactive Variant Must Be Skipped")));
      // 3. Time-Lost radius jewel: valid inner skipped, invalid inner caught with radius_inner_dropped!
      assert.ok(!lines.some((l) => l.includes("+5 to Strength")));
      const radiusHit = items.find((r) =>
        readStringOr(r, "line").includes("Unmodeled Radius Inner Bonus"),
      );
      assert.ok(
        radiusHit !== undefined,
        `expected radius_inner_dropped hit; probe=${JSON.stringify(probe)}`,
      );
      assert.equal(readStringOr(radiusHit, "parseFailure"), "radius_inner_dropped");
      // 4. Unallocated jewel socket skipped!
      assert.ok(!lines.some((l) => l.includes("Unmodeled Unallocated Jewel Must Be Skipped")));
      // 5. Weapon 1 active vs Weapon 1 Swap inactive!
      const w1 = items.find((r) => readStringOr(r, "slot") === "Weapon 1");
      const w1Swap = items.find((r) => readStringOr(r, "slot") === "Weapon 1 Swap");
      assert.equal(ownValue(w1 ?? {}, "inWeaponSetActive"), true);
      assert.equal(ownValue(w1Swap ?? {}, "inWeaponSetActive"), false);
      // 6. Flask 1 & Charm 1 (within CharmLimit=1) scanned; Charm 2 (> CharmLimit) skipped!
      assert.ok(
        items.some(
          (r) =>
            readStringOr(r, "slot") === "Flask 1" &&
            ownValue(r, "isFlaskOrCharm") === true &&
            readStringOr(r, "line").includes("Unmodeled Flask One Explicit Mod"),
        ),
      );
      assert.ok(
        items.some(
          (r) =>
            readStringOr(r, "slot") === "Charm 1" &&
            ownValue(r, "isFlaskOrCharm") === true &&
            readStringOr(r, "line").includes("Unmodeled Charm One Explicit Mod"),
        ),
      );
      assert.ok(!lines.some((l) => l.includes("Unmodeled Inactive Charm Two Mod")));
      // 7. Allocated Keystone ("Ritual Cadence") captured with folded multiline extraFragment (zero \r/\n)!
      const passives = readArrayRecords(probe, "passives");
      if (ritualKs !== undefined) {
        const ksHit = passives.find((p) => readStringOr(p, "dn") === "Ritual Cadence");
        assert.ok(ksHit !== undefined, "expected allocated Keystone Ritual Cadence in passives");
        assert.equal(readStringOr(ksHit, "nodeType"), "Keystone");
        assert.ok(!/[\r\n]/.test(readStringOr(ksHit, "extraFragment")));
      }
      for (const entry of [...items, ...passives]) {
        assert.ok(!/[\r\n]/.test(readStringOr(entry, "line")));
      }
      // 8. customMods: valid "+10 to Strength" skipped, # and // flagged isComment, invalid caught!
      const cmods = readArrayRecords(probe, "customMods");
      assert.ok(!cmods.some((c) => readStringOr(c, "line").includes("+10 to Strength")));
      assert.equal(cmods.filter((c) => ownValue(c, "isComment") === true).length, 2);
      assert.ok(
        cmods.some(
          (c) =>
            ownValue(c, "isComment") === false &&
            readStringOr(c, "line").includes("Totally Unparseable Custom Mod Line"),
        ),
      );
      // 9. Fox Idol Body Armour detected & deduplicated in triageRedTextProbe & full diagnoseBuild!
      const fox = readArrayRecords(probe, "foxIdolUnsimulated");
      assert.equal(fox.length, 1);
      const triaged = triageRedTextProbe(probe);
      UnsupportedModsAuditSchema.parse(triaged);
      assert.ok(triaged.filteredByRule.comment >= 2);
      assert.ok(triaged.filteredByRule.duplicate >= 1);
      assert.equal(triaged.lowRelevanceCount, 1);
      const liveDiag = await diagnoseBuild(worker);
      DiagnoseOutputSchema.parse(liveDiag);
      assert.equal(liveDiag.redTextGate.required, true);
      assert.equal((JSON.stringify(liveDiag).match(/Fox Idol/g) ?? []).length, 1);
    } finally {
      await client.close();
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
