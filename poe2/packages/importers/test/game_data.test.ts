// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { AppError } from "@pob4agents/core";
import {
  GameDataStore,
  groundQuery,
  type MissingTranslationEntry,
  queryGameData,
} from "@pob4agents/importers";
import {
  auditBaseItemTraps,
  formatTabletOrRelicForRealm,
  getGround10RiskSummary,
  ONE_USE_TABLET_UNIQUE_NAMES,
  parseQuestRewardsLuaText,
  parseSpectresLuaText,
  parseUniquesLuaText,
  RELIC_BASES,
  resolveTabletOrRelicBase,
  resolveTabletUnique,
  TABLET_BASES,
  TABLET_UNIQUES,
} from "@pob4agents/importers/pure";

const SAMPLE_SPECTRES_LUA = `
return {
  ["Metadata/Monsters/Beasts/Quadrilla"] = {
    name = "Silverback Quadrilla",
    spiritCost = 55,
    life = 2.4,
    damage = 1.35,
    attackTime = 1.1,
    monsterCategory = "Beast",
    tameable = true,
    bindable = true,
    areas = { "Jungle Ruins", "Infested Barrens" },
    skillList = { "Melee", "LeapSlam" },
  },
  ["Metadata/Monsters/Vaal/VaalGuard"] = {
    name = "Vaal Guard",
    spiritCost = 50,
    life = 1.9,
    damage = 1.2,
    attackTime = 1.25,
    monsterCategory = "Humanoid",
    tameable = false,
    bindable = true,
    areas = { "Utzaal" },
    skillList = { "OilGrenade", "ExplosiveGrenade" },
  },
}
`;

const SAMPLE_QUEST_REWARDS_LUA = `
return {
  { Act = 1, Area = "Clearfell", Type = "Beira", Stat = "+10% to Cold Resistance", useConfig = true, Permanent = true },
  { Act = 2, Area = "ValleyOfTheTitans", Type = "Medallion", Stat = "30% increased Charm Charges gained", useConfig = true, Options = { "Charm", "Mana" }, Permanent = true },
}
`;

const SAMPLE_UNIQUES_LUA = `
return {
[[
Ingenuity
Utility Belt
Variant: Pre 0.2.0
Variant: Current
{variant:2}(20-30)% increased bonuses gained from Equipped Rings
]],
}
`;

describe("@pob4agents/importers game_data, ground (<15ms), #40 data, #20 companion, #34-B6", () => {
  it("finds the Witchhunter barrier cap for both patches in English and Chinese", () => {
    const store = new GameDataStore();
    for (const [query, patch, expectedRiskStatus] of [
      ["Sorcery Ward", "0.5.5", "verified_0_5_5"],
      ["元素结界", "1.0.0", "needs_review_1_0"],
    ] as const) {
      const card = groundQuery(query, { store, activeEnginePatch: patch }).cards[0];
      assert.equal(card?.slug, "sorcery_ward_barrier_cap");
      assert.equal(card?.patchVerified, "0.5.5");
      assert.equal(card?.risk10?.status, expectedRiskStatus);
      assert.match(card.poe2LiveRule, /current 0\.5\.5.*32,000/i);
      assert.match(card.poe2LiveRule, /1\.0\.0.*2026-12-11.*5,000/i);
      assert.match(card.sourceRef, /https:\/\/pathofexile2\.com\/community\/post\/683/);
    }
  });

  it("loads SSOT mechanics_facts.json (57 cards) and executes warm groundQuery in <15ms with #38 1.0 risk hook", () => {
    const store = new GameDataStore();
    const index = store.getFactCardIndex();
    assert.ok(index.cards.length >= 57, `expected >= 57 SSOT cards, got ${index.cards.length}`);

    const summary = getGround10RiskSummary();
    assert.ok(summary.total >= 57);
    assert.equal(summary.total, index.cards.length);
    assert.equal(summary.high, 16);

    // Warm up once with the same options so V8 JIT compiles the hot path, then sample 7 warm calls
    // to guard against single-quantum (~15.6ms) Windows CI thread preemption under parallel load
    const warm = groundQuery("armour mitigation", { store, activeEnginePatch: "0.5.5" });
    assert.ok(warm.cards.length > 0);

    const samples: number[] = [];
    let res = warm;
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now();
      res = groundQuery("spirit reservation", { store, activeEnginePatch: "0.5.5" });
      samples.push(performance.now() - t0);
    }
    assert.ok(res.cards.length > 0);
    samples.sort((a, b) => a - b);
    const minMs = samples[0] ?? Number.POSITIVE_INFINITY;
    const medianMs = samples[3] ?? Number.POSITIVE_INFINITY;
    const formatted = samples.map((ms) => `${ms.toFixed(2)}ms`).join(", ");
    assert.ok(
      minMs < 15,
      `Expected best warm groundQuery <15ms, got ${minMs.toFixed(2)}ms (samples: [${formatted}])`,
    );
    assert.ok(
      medianMs < 25,
      `Expected median warm groundQuery <25ms, got ${medianMs.toFixed(2)}ms (samples: [${formatted}])`,
    );
    assert.equal(res.cards[0]?.risk10?.status, "verified_0_5_5");

    // #38 activeEnginePatch = 1.0 flips HIGH-risk cards to needs_review_1_0 + supports custom hook
    const res10 = groundQuery("waystone portals", { store, activeEnginePatch: "1.0" });
    assert.ok(res10.cards.length > 0);
    assert.ok(
      res10.cards.some((c) => c.risk10?.risk === "HIGH" && c.risk10.status === "needs_review_1_0"),
    );

    const hooked = groundQuery("spirit reservation", {
      store,
      riskHook: (slug, base) =>
        base !== null ? { ...base, status: "verified_1_0", driftReason: `override:${slug}` } : null,
    });
    assert.equal(hooked.cards[0]?.risk10?.status, "verified_1_0");
    assert.ok(hooked.cards[0]?.risk10?.driftReason.startsWith("override:"));
  });

  it("enforces #34-B6 8 Tablets + 10 Tablet Uniques (4 one-use) + 7 Relics tri-realm dictionary", () => {
    assert.equal(TABLET_BASES.length, 8);
    assert.equal(RELIC_BASES.length, 7);
    assert.equal(TABLET_UNIQUES.length, 10);
    assert.equal(ONE_USE_TABLET_UNIQUE_NAMES.size, 4);

    const ritualCn = resolveTabletOrRelicBase("驱灵仪式石板");
    assert.equal(ritualCn?.canonicalEn, "Ritual Tablet");
    assert.equal(ritualCn?.kind, "tablet");
    assert.equal(ritualCn?.realmNames.tw, "祭祀碑牌");

    const irradTw = resolveTabletOrRelicBase("輻照碑牌");
    assert.equal(irradTw?.canonicalEn, "Irradiated Tablet");
    assert.equal(irradTw?.realmNames.cn, "能量辐照石板");

    const urnCn = resolveTabletOrRelicBase("壶瓮遗物");
    assert.equal(urnCn?.canonicalEn, "Urn Relic");
    assert.equal(urnCn?.kind, "relic");
    assert.equal(urnCn?.realmNames.tw, "古甕聖物");

    assert.equal(formatTabletOrRelicForRealm("Expedition Tablet", "tw"), "探險碑牌");

    const grandProject = resolveTabletUnique("宏伟计划");
    assert.equal(grandProject?.canonicalEn, "The Grand Project");
    assert.equal(grandProject?.isOneUseFullCharge, true);

    const cruel = resolveTabletUnique("Cruel Hegemony");
    assert.equal(cruel?.canonicalEn, "Cruel Hegemony");
    assert.equal(cruel?.isOneUseFullCharge, false);
  });

  it("detects legacy 0.1 Expert/Advanced stale bases and hard-blocks PoE1 base traps", () => {
    const stale = auditBaseItemTraps("Expert Hexer's Robe");
    assert.equal(stale.staleBaseWarning !== null, true);
    assert.equal(stale.poe1TrapReason, null);

    const poe1 = auditBaseItemTraps("Vaal Regalia");
    assert.equal(poe1.poe1TrapReason !== null, true);

    const store = new GameDataStore();
    assert.throws(
      () => queryGameData("base", "Vaal Regalia", { store }),
      (err: unknown) =>
        err instanceof AppError && err.code === "POE2-CROSS-GAME-BLOCK" && err.exitCode === 1,
    );

    const staleRes = queryGameData("base", "Expert Hexer's Robe", { store });
    assert.ok(staleRes.staleBaseWarning !== undefined);

    // An Object.prototype name is no base, not a match with an empty slug.
    for (const name of ["constructor", "hasOwnProperty"]) {
      const res = queryGameData("base", name, { store });
      assert.equal(JSON.stringify(res).includes(`"matchedFrom":"${name}"`), false, name);
      assert.equal(store.resolveBaseName(name), null, name);
    }
  });

  it("parses Spectres.lua, QuestRewards.lua, and Uniques/*.lua purely with R-05 compliance", () => {
    const companions = parseSpectresLuaText(SAMPLE_SPECTRES_LUA);
    assert.equal(companions.length, 2);
    assert.equal(companions[0]?.name, "Silverback Quadrilla");
    assert.equal(companions[0]?.tameable, true);
    assert.equal(companions[0]?.spiritCost, 55);
    assert.deepEqual(companions[0]?.areas, ["Infested Barrens", "Jungle Ruins"]);

    const quests = parseQuestRewardsLuaText(SAMPLE_QUEST_REWARDS_LUA);
    assert.equal(quests.length, 2);
    assert.equal(quests[0]?.configKey, "questAct1BeiraClearfell");
    assert.equal(quests[1]?.hasOptions, true);

    const uniques = parseUniquesLuaText(SAMPLE_UNIQUES_LUA, "Belt");
    assert.equal(uniques.length, 1);
    assert.equal(uniques[0]?.name, "Ingenuity");
    assert.equal(uniques[0]?.baseType, "Utility Belt");
    assert.ok((uniques[0]?.mods.length ?? 0) >= 1);

    const metadataHeavyUniques = parseUniquesLuaText(
      `return {
[[
Controlled Metamorphosis
Diamond
League: Dawn of the Hunt
Source: Drops from unique{Xesht, We That Are One}
Limited to: 1
Radius: Large
Has Variants: true
Selected Variant: 1
Selected Variants: 1
Has Alt Variant: true
Has Alt Variant Two: true
Selected Alt Variant: 2
Selected Alt Variant Two: 1
Allow Duplicate Variants: true
Unreleased: true
Upgrade: Upgrades to unique{Enhanced Metamorphosis}
Implicits: 1
{tags:jewel}Only affects Passives in Large Ring
Passives in Radius can be Allocated without being connected to your tree
-(20-5)% to all Elemental Resistances
]],
[[
Mageblood
Heavy Belt
Limited to: 1
Variant: Pre 3.24.0
Variant: Current
Has Alt Variant Two: true
Selected Alt Variant Two: 1
Implicits: 1
+(25-35) to Strength
Magic Utility Flasks cannot be Used
]],
}`,
      "Jewel",
    );
    assert.equal(metadataHeavyUniques.length, 2);
    const cm = metadataHeavyUniques[0];
    assert.equal(cm?.name, "Controlled Metamorphosis");
    assert.deepEqual(cm?.implicits, ["{tags:jewel}Only affects Passives in Large Ring"]);
    assert.deepEqual(cm?.mods, [
      "{tags:jewel}Only affects Passives in Large Ring",
      "Passives in Radius can be Allocated without being connected to your tree",
      "-(20-5)% to all Elemental Resistances",
    ]);
    const mb = metadataHeavyUniques[1];
    assert.equal(mb?.name, "Mageblood");
    assert.deepEqual(mb?.implicits, ["+(25-35) to Strength"]);
    assert.deepEqual(mb?.mods, ["+(25-35) to Strength", "Magic Utility Flasks cannot be Used"]);
  });

  it("answers #40 data queries across gem, unique, mod, base, rune, companion, translate, tree", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-gd-"));
    try {
      const spectresPath = path.join(tmp, "Spectres.lua");
      fs.writeFileSync(spectresPath, SAMPLE_SPECTRES_LUA, "utf8");
      const store = new GameDataStore({ spectresLuaPath: spectresPath });

      const baseTablet = queryGameData("base", "驱灵仪式石板", { realm: "cn", store });
      assert.ok(baseTablet.items.some((h) => h.name === "Ritual Tablet"));

      const gemRes = queryGameData("gem", "Spark", { store });
      assert.ok(gemRes.count > 0);

      const uniqueRes = queryGameData("unique", "Grand Project", { store });
      assert.ok(uniqueRes.count > 0);

      const modRes = queryGameData("mod", "maximum Life", { store });
      assert.ok(modRes.count > 0);

      const runeRes = queryGameData("rune", "Rune", { store });
      assert.ok(runeRes.count > 0);

      const treeRes = queryGameData("tree", "Witch", { store });
      assert.equal(treeRes.ok, true);

      const translateRes = queryGameData("translate", "Ritual Tablet", { realm: "tw", store });
      assert.ok(translateRes.items.some((h) => h.localized === "祭祀碑牌"));

      // #20 companion query against Spectres.lua + R-05 disclosure
      const companionRes = queryGameData("companion", "Quadrilla", {
        maxSpirit: 60,
        tameableOnly: true,
        store,
      });
      assert.equal(companionRes.count, 1);
      assert.equal(companionRes.items[0]?.name, "Silverback Quadrilla");
      assert.ok((companionRes.r05Disclosure ?? "").includes("R-05"));
      assert.ok((companionRes.r05Disclosure ?? "").includes("random rare beast aura"));

      // Cross-realm missing translation reporting when CN translation is absent
      const missing: MissingTranslationEntry[] = [];
      const fallbackText = store.resolveLocalizedStatWithFallback(
        "explicit.stat_999999999",
        "cn",
        new Map(),
        new Map([["explicit.stat_999999999", "+# to Custom Stat"]]),
        missing,
      );
      assert.equal(fallbackText, "+# to Custom Stat");
      assert.equal(missing.length, 1);
      assert.equal(missing[0]?.realm, "cn");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
