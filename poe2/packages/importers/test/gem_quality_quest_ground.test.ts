// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  createEngineDirFactProbeRunner,
  detectInstalledEnginePatch,
  GameDataStore,
  groundQuery,
  verifyGroundFactCards,
} from "@pob4agents/importers";
import {
  buildGemQualityRulesFromLua,
  GROUND_1_0_RISK_SLUGS,
  parseGemsLuaText,
  parseQuestRewardsLuaText,
  parseSkillQualityStatsLuaText,
} from "@pob4agents/importers/pure";

const SAMPLE_GEMS_LUA = `
return {
  ["Metadata/Items/Gems/SkillGemArc"] = {
    name = "Arc",
    grantedEffectId = "ArcPlayer",
    gemType = "Spell",
    tags = { intelligence = true, grants_active_skill = true, spell = true },
    naturalMaxLevel = 20,
  },
  ["Metadata/Items/Gems/SkillGemBarrage"] = {
    name = "Barrage",
    grantedEffectId = "BarragePlayer",
    gemType = "Attack",
    tags = { dexterity = true, grants_active_skill = true, attack = true },
    naturalMaxLevel = 20,
  },
  ["Metadata/Items/Gems/SkillGemSpark"] = {
    name = "Spark",
    grantedEffectId = "SparkPlayer",
    gemType = "Spell",
    tags = { intelligence = true, grants_active_skill = true, spell = true },
    naturalMaxLevel = 20,
  },
  ["Metadata/Items/Gems/SupportGemLineageTest"] = {
    name = "Atalui's Bloodletting",
    grantedEffectId = "SupportBloodlettingPlayer",
    gemType = "Support",
    isLineage = true,
    tags = { support = true },
    naturalMaxLevel = 1,
  },
}
`;

const SAMPLE_SKILLS_LUA = `
local skills = ...
skills["ArcPlayer"] = {
  name = "Arc",
  qualityStats = {
    { "number_of_chains", 0.1, { 0 } },
  },
  altQualityStats = {
    { "active_skill_projectile_damage_+%_final_for_each_remaining_chain", 0.15, { } },
  },
}
skills["BarragePlayer"] = {
  name = "Barrage",
  qualityStats = {
    { "empower_barrage_damage_-%_final_with_repeated_projectiles", -0.25, { } },
  },
}
skills["SparkPlayer"] = {
  name = "Spark",
  qualityStats = {
    { "base_number_of_projectiles", 0.2, { 0 } },
    { "spell_damage_+%", 1, { 0 } },
  },
}
skills["SupportBloodlettingPlayer"] = {
  name = "Atalui's Bloodletting",
  support = true,
  qualityStats = {
    { "support_bloodletting_extra_phys_%", 0.05, { } },
  },
}
`;

const REAL_FORMAT_QUEST_REWARDS_LUA = `
return {
  {
    ["Act"] = 1,
    ["Description"] = "Act 1",
    ["Area"] = "Clearfell",
    ["Info"] = "Beira",
    ["Stat"] = "+10% to Cold Resistance",
    ["AreaLevel"] = 2,
    ["useConfig"] = true
  },
  {
    ["Act"] = 1,
    ["Description"] = "Act 1",
    ["Area"] = "Hunting Grounds",
    ["Info"] = "Crowbell",
    ["Stat"] = "+2 Weapon Set Passive Skill Points",
    ["questPoints"] = 2,
    ["AreaLevel"] = 10,
    ["useConfig"] = false
  },
  {
    ["Act"] = 2,
    ["Description"] = "Act 2",
    ["Area"] = "Valley of the Titans",
    ["Info"] = "Medallion",
    ["Options"] = {
      "30% increased Charm Charges Gained\\n\\t+1 Charm Slot",
      "30% increased Charm Effect Duration\\n\\t+1 Charm Slot",
    },
    ["AreaLevel"] = 26,
    ["useConfig"] = true
  },
  {
    ["Act"] = 5,
    ["Description"] = "Act 5",
    ["Area"] = "Oriath Docks",
    ["Info"] = "Act 5 Boss",
    ["Stat"] = "+30 to Spirit",
    ["AreaLevel"] = 58,
    ["useConfig"] = true
  },
}
`;

describe("@pob4agents/importers #19 gem qualityStats, #36 structured QuestRewards.lua, & #38 self-checking ground", () => {
  it("dynamically parses Data/Gems.lua + Data/Skills/*.lua qualityStats & integer breakpoint rules via GameDataStore", () => {
    const gems = parseGemsLuaText(SAMPLE_GEMS_LUA);
    assert.equal(gems.length, 4);
    assert.equal(gems.find((g) => g.name === "Atalui's Bloodletting")?.isLineage, true);

    const skills = parseSkillQualityStatsLuaText(SAMPLE_SKILLS_LUA);
    assert.equal(skills.length, 4);

    const allRules = buildGemQualityRulesFromLua(gems, skills);
    assert.equal(allRules.length, 5);

    const intOnly = buildGemQualityRulesFromLua(gems, skills, { integerBreakpointsOnly: true });
    assert.equal(intOnly.length, 4);
    const arc = intOnly.find((r) => r.gemName === "Arc");
    assert.equal(arc?.valuePerQuality, 0.1);
    assert.equal(arc?.perQualityStep, 10);
    assert.equal(arc?.isIntegerBreakpoint, true);

    const barrage = intOnly.find((r) => r.gemName === "Barrage");
    assert.equal(barrage?.valuePerQuality, -0.25);
    assert.equal(barrage?.perQualityStep, 4);
    assert.equal(barrage?.isIntegerBreakpoint, true);

    const withAlt = buildGemQualityRulesFromLua(gems, skills, {
      integerBreakpointsOnly: true,
      includeAltQuality: true,
    });
    assert.equal(withAlt.length, 5);

    // Via GameDataStore pointing at a mock runtime engineDir
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-gem-q-"));
    try {
      fs.mkdirSync(path.join(tmp, "PoE2", "Data", "Skills"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "PoE2", "Data", "Gems.lua"), SAMPLE_GEMS_LUA, "utf8");
      fs.writeFileSync(
        path.join(tmp, "PoE2", "Data", "Skills", "act_int.lua"),
        SAMPLE_SKILLS_LUA,
        "utf8",
      );
      const store = new GameDataStore({ engineDir: tmp });
      const storeRules = store.getGemQualityRules({ integerBreakpointsOnly: true });
      assert.equal(storeRules.length, 4);
      assert.ok(storeRules.some((r) => r.gemName === "Spark" && r.perQualityStep === 5));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("strips Lua line and block comments when parsing gem levels and numeric fields without altering quoted strings", () => {
    const commentedSkillsLua = [
      "local skills = ...",
      'skills["CommentedBoltPlayer"] = {',
      '  name = "Commented Bolt",',
      '  description = "Fires a bolt -- keeps literal dashes",',
      "  -- castTime = 99,",
      "  castTime = 0.75,",
      "  levels = {",
      "    -- [1] = { Mana = 999, critChance = 99 },",
      "    [1] = {",
      "      -- critChance = 99,",
      "      --[[ baseMultiplier = 9.9, ]]",
      "      levelRequirement = 12,",
      "      Mana = 24, -- Mana = 888",
      "      critChance = 8.5,",
      "      baseMultiplier = 1.4,",
      "    },",
      "  },",
      "  qualityStats = {",
      '    { "base_cast_speed_+%", 1, { 0 } },',
      "  },",
      "}",
    ].join("\n");

    const parsed = parseSkillQualityStatsLuaText(commentedSkillsLua);
    assert.equal(parsed.length, 1);
    const bolt = parsed[0];
    assert.ok(bolt !== undefined);
    assert.equal(bolt.description, "Fires a bolt -- keeps literal dashes");
    assert.equal(bolt.castTime, 0.75);
    assert.equal(bolt.manaCost, 24);
    assert.equal(bolt.critChance, 8.5);
    assert.equal(bolt.baseMultiplier, 1.4);
    assert.equal(bolt.levels?.[1]?.critChance, 8.5);
    assert.equal(bolt.levels?.[1]?.manaCost, 24);
  });

  it("exposes structured act, stat, questPoints, options, and exact PoB2 configKey from QuestRewards.lua", () => {
    const records = parseQuestRewardsLuaText(REAL_FORMAT_QUEST_REWARDS_LUA);
    assert.equal(records.length, 4);

    const beira = records[0];
    assert.equal(beira?.act, "Act 1");
    assert.equal(beira?.actNumber, 1);
    assert.equal(beira?.stat, "+10% to Cold Resistance");
    assert.equal(beira?.questPoints, 0);
    assert.equal(beira?.configKey, "questAct 1ClearfellBeira");
    assert.deepEqual(beira?.options, []);

    const crowbell = records[1];
    assert.equal(crowbell?.questPoints, 2);
    assert.equal(crowbell?.useConfig, false);
    assert.equal(crowbell?.configKey, null);

    const medallion = records[2];
    assert.equal(medallion?.configKey, "questAct 2Valley of the TitansMedallion");
    assert.equal(medallion?.hasOptions, true);
    assert.equal(medallion?.options.length, 2);
    assert.ok(medallion?.options[0]?.includes("+1 Charm Slot"));

    const act5 = records[3];
    assert.equal(act5?.act, "Act 5");
    assert.equal(act5?.stat, "+30 to Spirit");
    assert.equal(act5?.configKey, "questAct 5Oriath DocksAct 5 Boss");
  });

  it("verifies 57/57 mechanics_facts coverage and #38 verifyGroundFactCards auto-marks drift as needs_review ([待复核])", async () => {
    const store = new GameDataStore();
    const cards = store.getFactCardIndex().cards;
    assert.ok(cards.length >= 57, `expected >= 57 SSOT cards, got ${cards.length}`);
    const riskSet = new Set(GROUND_1_0_RISK_SLUGS);
    assert.ok(riskSet.size >= 57);
    assert.equal(riskSet.size, cards.length);
    for (const c of cards) {
      assert.equal(riskSet.has(c.slug), true, `Missing 1.0 risk entry for card '${c.slug}'`);
    }

    // Forwarding activeEnginePatch = 1.0 attaches [待复核] badge on groundQuery
    const q10 = groundQuery("armour mitigation", { store, activeEnginePatch: "1.0" });
    assert.equal(q10.activeEnginePatch, "1.0");
    assert.equal(q10.cards[0]?.reviewBadge, "[待复核]");

    // Custom live probe runner: ArmourRatio passes, Deflection mismatches -> auto-marked needs_review!
    const customReport = await verifyGroundFactCards(
      (assertion) => {
        if (assertion.id === "armour_ratio_10") {
          return { assertionId: assertion.id, passed: true, actual: 10 };
        }
        if (assertion.id === "deflection_base_40") {
          return {
            assertionId: assertion.id,
            passed: false,
            actual: 30,
            detail: "Expected BasePercentDamageDeflected == 40, got 30",
          };
        }
        return { assertionId: assertion.id, passed: false, skipped: true, actual: null };
      },
      {
        store,
        slugs: ["armour_formula_and_before_resistances", "deflection_0_5_formula"],
        activeEnginePatch: "0.5.5",
      },
    );

    assert.equal(customReport.ok, true);
    assert.equal(customReport.totalCards, 2);
    assert.equal(customReport.verifiedCount, 1);
    assert.equal(customReport.needsReviewCount, 1);

    const armourEntry = customReport.entries.find(
      (e) => e.slug === "armour_formula_and_before_resistances",
    );
    assert.equal(armourEntry?.status, "verified");
    assert.equal(armourEntry?.badge, "[已核验]");

    const deflectEntry = customReport.entries.find((e) => e.slug === "deflection_0_5_formula");
    assert.equal(deflectEntry?.status, "needs_review");
    assert.equal(deflectEntry?.badge, "[待复核]");
    assert.ok(deflectEntry?.reasons.some((r) => r.includes("got 30")));

    // Built-in engineDir filesystem probe runner detects live Lua drift (1.0 TreeData + changed ArmourRatio)
    const tmpEng = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-ground-eng-"));
    try {
      fs.mkdirSync(path.join(tmpEng, "PoE2", "Modules"), { recursive: true });
      fs.mkdirSync(path.join(tmpEng, "PoE2", "Data"), { recursive: true });
      fs.mkdirSync(path.join(tmpEng, "PoE2", "TreeData", "1_0"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpEng, "PoE2", "Modules", "Data.lua"),
        "data.misc = { ArmourRatio = 12, AccuracyPerDexBase = 6 }\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmpEng, "PoE2", "Data", "Misc.lua"),
        '["BasePercentDamageDeflected"] = 40,\n',
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmpEng, "PoE2", "TreeData", "1_0", "tree.lua"),
        "return { classes = {} }\n",
        "utf8",
      );

      assert.equal(detectInstalledEnginePatch(tmpEng), "1.0");
      const engReport = await verifyGroundFactCards(createEngineDirFactProbeRunner(tmpEng), {
        store,
        engineDir: tmpEng,
        slugs: [
          "armour_formula_and_before_resistances",
          "deflection_0_5_formula",
          "attribute_inherent_bonuses",
        ],
      });
      assert.equal(engReport.activeEnginePatch, "1.0");
      const armourDrifted = engReport.entries.find(
        (e) => e.slug === "armour_formula_and_before_resistances",
      );
      assert.equal(armourDrifted?.status, "needs_review");
      assert.equal(armourDrifted?.badge, "[待复核]");
      const deflectOk = engReport.entries.find((e) => e.slug === "deflection_0_5_formula");
      assert.equal(deflectOk?.status, "verified");
      assert.equal(deflectOk?.badge, "[已核验]");
    } finally {
      fs.rmSync(tmpEng, { recursive: true, force: true });
    }
  });
});
