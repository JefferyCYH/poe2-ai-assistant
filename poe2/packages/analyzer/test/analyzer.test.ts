// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  auditCampaignQuestRewards,
  auditDirtyConfigAttribution,
  auditIncursionLimbs,
  auditLineageSupportConflicts,
  auditPaddingEhpSupports,
  buildSummary,
  buildVersionStamp,
  compareIncursionLimbs,
  createTransportWorkerAdapter,
  detectQualityBreakpoints,
  diagnoseBuild,
  evaluateManaSustainabilityCurve,
  evaluateResistancesCapOvercap,
  extractBuildNotes,
  inspectAllocatedTree,
  inspectBaseline,
  inspectBuildConfig,
  inspectEquippedItems,
  inspectSkillGroups,
  PADDING_EHP_SUPPORT_GEMS,
  runDeepAudit,
  triageRedTextProbe,
} from "@pob4agents/analyzer";
import { scanResOverrideLinesInItems } from "@pob4agents/importers/pure";
import { BridgeClient, isValidEngineDir } from "@pob4agents/lua-bridge";
import { DiagnoseOutputSchema, RESISTANCE_POLICY, SummaryOutputSchema } from "@pob4agents/schema";
import { createStatefulMockBridge } from "./mock_bridge.js";

describe("@pob4agents/analyzer — core inspection, golden summary/diagnose & deep audit", () => {
  it("matches CONTRACT.md §3.3 golden summary & diagnose schemas and tolerances", async () => {
    const { transport } = createStatefulMockBridge();
    const worker = createTransportWorkerAdapter(transport, { pobVersion: "0.23.1" });

    const summary = await buildSummary(worker);
    const parsedSummary = SummaryOutputSchema.parse(summary);
    assert.equal(parsedSummary.build.level, 92);
    assert.equal(parsedSummary.build.classId, 9);
    assert.equal(parsedSummary.build.className, "Mercenary");
    assert.equal(parsedSummary.build.ascendClassName, "Gemling Legionnaire");
    assert.equal(parsedSummary.build.treeVersion, "0_5");
    assert.ok(typeof summary.build.points === "object" && summary.build.points !== null);
    if (typeof summary.build.points === "object" && summary.build.points !== null) {
      assert.equal(summary.build.points.ascendancyUsed, 8);
      assert.equal(summary.build.points.ascUsed, 8);
    }
    assert.equal(parsedSummary.primaryDpsKey, "CombinedDPS");
    assert.ok(Math.abs(parsedSummary.primaryDps - 123729.47) / 123729.47 <= 0.001);
    assert.ok(Math.abs(parsedSummary.totalEhp - 10702.3) / 10702.3 <= 0.001);
    assert.equal(parsedSummary.life, 2409);
    assert.equal(parsedSummary.spirit, 160);
    assert.equal(parsedSummary.defence.FireResist, -10);
    assert.equal(parsedSummary.defence.ColdResist, 4);
    assert.equal(parsedSummary.defence.LightningResist, -50);
    assert.equal(parsedSummary.defence.ChaosResist, 75);
    assert.equal(summary.versionStamp.reviewStatus, "ok");

    const diag = await diagnoseBuild(worker, { overcapTarget: 15, chaosFloor: 0 });
    const parsedDiag = DiagnoseOutputSchema.parse(diag);
    assert.equal(parsedDiag.audit.resistances.policy, RESISTANCE_POLICY);
    assert.equal(parsedDiag.audit.resistances.policy, "cap_plus_overcap_buffer_no_equalization");
    assert.equal(parsedDiag.audit.resistances.allElementalCapped, false);
    assert.equal(parsedDiag.audit.resistances.elements.Fire.status, "uncapped");
    assert.equal(parsedDiag.audit.resistances.elements.Chaos.status, "healthy");
    assert.equal(diag.notes.hasNotes, true);
    assert.ok(!diag.notes.text.includes("^xFF8800"));
    assert.equal(diag.redTextGate.required, true);
    assert.equal(diag.audit.unsupportedMods.coreSuspects.length, 1);
    assert.equal(diag.audit.unsupportedMods.coreSuspects[0]?.kind, "cookbook_gate");
    assert.equal(
      diag.audit.unsupportedMods.coreSuspects[0]?.cookbookSlug,
      "tempest-bell-shockwave-and-ailment-extra",
    );

    // Parameterless baseline read stays valid under #TG-TS3.
    const baseline = await inspectBaseline(transport);
    assert.equal(baseline.ok, true);
    assert.equal(baseline.primaryDps, 123729.47);
  });

  it("enforces item-101 cap_plus_overcap_buffer_no_equalization without equalizing unequal healthy overcaps", () => {
    const healthyUnequal = evaluateResistancesCapOvercap(
      {
        Fire: { final: 75, total: 120, cap: 75 },
        Cold: { final: 75, total: 92, cap: 75 },
        Lightning: { final: 75, total: 98, cap: 75 },
        Chaos: { final: 40, total: 40, cap: 75 },
      },
      { overcapTarget: 15, chaosFloor: 0 },
    );
    assert.equal(healthyUnequal.policy, "cap_plus_overcap_buffer_no_equalization");
    assert.equal(healthyUnequal.allElementalCapped, true);
    assert.equal(healthyUnequal.issues.length, 0);
    assert.equal(healthyUnequal.elements.Fire.status, "capped_with_buffer");
    assert.equal(healthyUnequal.elements.Cold.overcapBuffer, 17);
    assert.equal(healthyUnequal.elements.Lightning.overcapBuffer, 23);

    const lowOvercap = evaluateResistancesCapOvercap(
      {
        Fire: { final: 75, total: 80, cap: 75 },
        Cold: { final: 75, total: 95, cap: 75 },
        Lightning: { final: 70, total: 70, cap: 75 },
        Chaos: { final: -20, total: -20, cap: 75 },
      },
      { overcapTarget: 15, chaosFloor: 0 },
    );
    assert.equal(lowOvercap.allElementalCapped, false);
    assert.equal(lowOvercap.elements.Fire.status, "capped_low_overcap");
    assert.equal(lowOvercap.elements.Lightning.status, "uncapped");
    assert.equal(lowOvercap.elements.Chaos.status, "below_floor");
    assert.equal(lowOvercap.issues.length, 3);
  });

  it("inspects notes, items, skills (WS1/WS2), tree, config & flags stale patches", async () => {
    const { transport } = createStatefulMockBridge();
    const notes = await extractBuildNotes(transport);
    assert.equal(notes.hasNotes, true);
    assert.ok(notes.text.startsWith("Author Guide"));

    const items = await inspectEquippedItems(transport, { slot: "weapon 1", includeRaw: true });
    assert.equal(items.slot, "Weapon 1");
    assert.equal(items.items.length, 1);
    assert.ok(typeof items.raw === "string" && items.raw.includes("Warmonger Bow"));

    const skills = await inspectSkillGroups(transport);
    assert.equal(skills.mainSocketGroup, 1);
    assert.equal(skills.skillWeaponSets.length, 2);

    const tree = await inspectAllocatedTree(transport);
    assert.equal(tree.allocatedCount, 5);
    assert.deepEqual(tree.allocatedNodes, [1, 10, 20, 30, 40]);

    const cfg = await inspectBuildConfig(transport);
    assert.equal(cfg.inputs.enemyIsBoss, "Pinnacle");

    const stamp10 = buildVersionStamp({ pob2Version: "0.24.0", treeVersion: "1_0" });
    assert.equal(stamp10.patchMismatch, true);
    assert.equal(stamp10.reviewFlag, "[待复核]");
  });

  it("detects #36 L2 unparsed mods, L3 dirty varCtrl:IsShown() config, 7 padding-EHP supports, quest rewards & Lineage limit-1 conflicts", () => {
    assert.equal(PADDING_EHP_SUPPORT_GEMS.length, 7);

    const dirty = auditDirtyConfigAttribution({
      sections: [
        {
          name: "Combat",
          items: [
            { var: "staleHiddenFlag", value: true, isShown: false },
            { var: "enemyIsBoss", value: "None", isShown: true },
          ],
        },
      ],
      inputs: {
        enemyIsBoss: "None",
        conditionKilledRecently: true,
        conditionUsingCharm: true,
      },
    });
    assert.equal(dirty.hiddenActiveCount, 1);
    assert.ok(dirty.inflationToggleCount >= 2);

    const padding = auditPaddingEhpSupports([
      {
        label: "Main",
        enabled: true,
        gems: [
          { nameSpec: "Galvanic Shards", enabled: true },
          { nameSpec: "Cannibalism", enabled: true },
          { nameSpec: "Unbreakable", enabled: true },
          { nameSpec: "Life Thief", enabled: true },
        ],
      },
    ]);
    assert.equal(padding.length, 3);

    const redText = triageRedTextProbe({
      items: [
        {
          slot: "Ring 1",
          itemId: 7,
          itemName: "Broken Ring",
          rarity: "RARE",
          isJewel: false,
          isFlaskOrCharm: false,
          weaponSet: null,
          inWeaponSetActive: true,
          line: "+5 to Unmodeled Ritual Affinity",
          extraFragment: "Unmodeled Ritual Affinity",
          parseFailure: "extra",
        },
      ],
      customMods: [
        {
          line: "unknown stat line",
          isComment: false,
          parseFailure: "invalid_custom_mod",
          extraFragment: "unknown stat line",
        },
      ],
    });
    assert.equal(redText.impactful.length, 2);
    assert.equal(redText.gate.required, false);

    // #36 Campaign quest rewards: skipped cleanly when QuestRewards.lua is unavailable (0 hardcoded Interlude false positives!).
    const skippedQuests = auditCampaignQuestRewards({});
    assert.equal(skippedQuests.source, "skipped");
    assert.equal(skippedQuests.skipped, true);
    assert.equal(skippedQuests.checkedCount, 0);
    assert.equal(skippedQuests.missedRewards.length, 0);
    assert.equal(skippedQuests.missingSpiritTotal, 0);
    assert.ok(typeof skippedQuests.skipReason === "string" && skippedQuests.skipReason.length > 0);

    // #36 Structured QuestRewards.lua metadata (including 1.0 Acts 5-6 permanent rewards & useConfig=false questPoints).
    const quests = auditCampaignQuestRewards(
      {
        inputs: {
          "questAct 1ClearfellBeira": true,
          "questAct 1FreythornKing In The Mists": false,
          "questAct 5KingsmarchForge": false,
        },
      },
      {
        questMetadata: [
          {
            act: "Act 1",
            description: "Act 1",
            area: "Clearfell",
            info: "Beira",
            stat: "+10% to Cold Resistance",
            useConfig: true,
          },
          {
            act: "Act 1",
            description: "Act 1",
            area: "Freythorn",
            info: "King In The Mists",
            stat: "+30 to Spirit",
            useConfig: true,
          },
          {
            act: "Act 5",
            description: "Act 5",
            area: "Kingsmarch",
            info: "Forge",
            stat: "+10% to Fire Resistance",
            questPoints: 2,
            useConfig: true,
          },
          {
            act: "Act 6",
            description: "Act 6",
            area: "Karui Shores",
            info: "Shrine",
            options: ["+5% to all Elemental Resistances", "5% increased Movement Speed"],
            useConfig: true,
          },
          {
            act: "Act 6",
            description: "Act 6",
            area: "Oriath",
            info: "Siege Of Oriath",
            stat: "+2 Weapon Set Passive Skill Points",
            questPoints: 2,
            useConfig: false,
          },
        ],
        reportedCampaignSkillPoints: 0,
      },
    );
    assert.equal(quests.source, "QuestRewards.lua");
    assert.equal(quests.skipped, false);
    assert.equal(quests.missingSpiritTotal, 30);
    assert.equal(quests.expectedQuestPointsFromLua, 2);
    assert.equal(quests.missingSkillPointsTotal, 4);
    assert.ok(quests.missedRewards.some((r) => r.key === "questAct 5KingsmarchForge"));
    assert.ok(quests.missedRewards.some((r) => r.key === "questAct 6Karui ShoresShrine"));
    assert.ok(
      quests.catalystJewelGuard
        .toLowerCase()
        .includes("never recommend breach catalysts on normal jewels"),
    );

    // #36 Lineage support limit-1 conflict (standard supports repeated across groups allowed!).
    const lineage = auditLineageSupportConflicts([
      {
        label: "Skill A",
        enabled: true,
        gems: [
          { nameSpec: "Spark", enabled: true },
          { nameSpec: "Martial Tempo", enabled: true, gemFamily: "speed" },
          { nameSpec: "Dialla's Desire", enabled: true, isLineage: true },
        ],
      },
      {
        label: "Skill B",
        enabled: true,
        gems: [
          { nameSpec: "Arc", enabled: true },
          { nameSpec: "Martial Tempo", enabled: true, gemFamily: "speed" },
          { nameSpec: "Dialla's Desire", enabled: true, isLineage: true },
        ],
      },
    ]);
    assert.equal(lineage.standardSupportsRepeatedAcrossGroupsAllowed, true);
    assert.equal(lineage.conflicts.length, 1);
    assert.equal(lineage.conflicts[0]?.kind, "lineage_limit_1_conflict");
    assert.equal(lineage.conflicts[0]?.severity, "critical");
    assert.deepEqual(lineage.conflicts[0]?.groups, [1, 2]);

    const resOverride = scanResOverrideLinesInItems([
      {
        slotName: "Body Armour",
        itemName: "Veil of the Night",
        rawText: "Rarity: UNIQUE\nImplicits: 0\nFire Resistance is -20%\nCold Resistance is +15%",
      },
    ]);
    assert.equal(resOverride.matches.length, 2);
    assert.equal(resOverride.matches[0]?.poB2Effect, "override");
    assert.equal(resOverride.matches[1]?.poB2Effect, "ignored");
  });

  it("evaluates #19 Mana Time-to-OOM curve (+0..+10), quality breakpoints (20/23/30Q) & #15 Vaal Incursion limbs", async () => {
    const { transport } = createStatefulMockBridge({
      items: [
        {
          id: 50,
          name: "Atziri Prosthetic Arm",
          baseName: "Vaal Prosthetic Arm",
          type: "Incursion Limb",
          raw: "Rarity: RARE\nAtziri Prosthetic Arm\nModIncursionLimb\n+30 to Strength\n+20% to Fire Resistance",
        },
      ],
      slots: [{ name: "Arm 1", selItemId: 50 }],
      groups: [
        {
          label: "Spark",
          enabled: true,
          gems: [
            { nameSpec: "Spark", level: 20, quality: 16, enabled: true },
            {
              nameSpec: "Custom Projectile Gem",
              level: 20,
              quality: 20,
              enabled: true,
              qualityStats: [{ stat: "+1 Chain", perQuality: 0.044 }],
            },
          ],
        },
      ],
    });
    const worker = createTransportWorkerAdapter(transport);

    const mana = await evaluateManaSustainabilityCurve(
      worker,
      { ManaCost: 42, Speed: 5.0, ManaUnreserved: 620, ManaRegenRecovery: 225 },
      [{ label: "Spark", enabled: true, gems: [{ nameSpec: "Spark", level: 20, enabled: true }] }],
      { liveProbe: true },
    );
    assert.equal(mana.probeMode, "live_cow");
    assert.equal(mana.curve.length, 11);
    assert.equal(mana.curve[0]?.sustainable, true);
    assert.ok(mana.firstOomLevelDelta !== null && mana.firstOomLevelDelta >= 1);
    const oomPt = mana.curve[mana.firstOomLevelDelta ?? 1];
    assert.ok(oomPt !== undefined && oomPt.timeToOomSec !== null && oomPt.timeToOomSec > 0);

    const qBreaks = detectQualityBreakpoints(
      [
        {
          label: "Spark",
          enabled: true,
          gems: [
            { nameSpec: "Spark", quality: 16, enabled: true },
            {
              nameSpec: "Chain Support",
              quality: 20,
              enabled: true,
              qualityStats: [{ stat: "+1 Additional Chain", perQuality: 0.045 }],
            },
            {
              nameSpec: "Detonating Arrow",
              skillId: "DetonatingArrowPlayer",
              quality: 18,
              enabled: true,
            },
            {
              nameSpec: "Barrage",
              quality: 20,
              enabled: true,
              qualityStats: [
                {
                  stat: "empower_barrage_damage_-%_final_with_repeated_projectiles",
                  perQuality: -0.25,
                },
              ],
            },
          ],
        },
      ],
      {
        qualityRules: [
          {
            gemPattern: "spark",
            exactGemName: "Spark",
            grantedEffectId: "SparkPlayer",
            statId: "number_of_additional_projectiles",
            statLabel: "+1 Projectile",
            valuePerQuality: 0.2,
            source: "engine_lua",
          },
          {
            gemPattern: "detonating arrow",
            exactGemName: "Detonating Arrow",
            grantedEffectId: "DetonatingArrowPlayer",
            statId: "detonating_arrow_max_number_of_stages",
            statLabel: "+1 Max Stage",
            valuePerQuality: 0.05,
            source: "engine_lua",
          },
        ],
      },
    );
    assert.equal(qBreaks.catalogSource, "injected_dynamic");
    assert.equal(qBreaks.dynamicRuleCount, 2);
    assert.ok(qBreaks.breakpoints.length >= 4);
    const sparkJump = qBreaks.breakpoints.find((b) => b.gemName === "Spark");
    assert.ok(sparkJump !== undefined);
    assert.ok(sparkJump.jumps.some((j) => j.targetQuality === 20 && j.gain >= 1));
    assert.ok(sparkJump.jumps.some((j) => j.targetQuality === 30 && j.gain >= 3));
    const q23Jump = qBreaks.breakpoints.find((b) => b.gemName === "Chain Support");
    assert.ok(q23Jump?.jumps.some((j) => j.targetQuality === 23));
    const dynDetonating = qBreaks.breakpoints.find((b) => b.gemName === "Detonating Arrow");
    assert.ok(dynDetonating !== undefined);
    assert.ok(dynDetonating.jumps.some((j) => j.targetQuality === 20 && j.gain === 1));
    const negBarrage = qBreaks.breakpoints.find((b) => b.gemName === "Barrage");
    assert.ok(negBarrage !== undefined);
    assert.ok(negBarrage.jumps.some((j) => j.targetQuality === 30 && j.gain === 2));

    const limbs = await auditIncursionLimbs(
      worker,
      {
        slots: [{ name: "Arm 1", selItemId: 50 }],
        items: [
          {
            id: 50,
            name: "Atziri Prosthetic Arm",
            raw: "ModIncursionLimb",
          },
        ],
      },
      { CombinedDPS: 123729.47, TotalEHP: 10702.3, FireResist: 75, Str: 150, ReqStr: 120 },
    );
    assert.equal(limbs.hasEquippedLimbs, true);
    assert.equal(limbs.dehydrated, true);
    assert.ok(limbs.dpsDependencyPct > 10);
    assert.ok(limbs.ehpDependencyPct > 5);
    assert.ok(limbs.attrBrickOnDeath.some((a) => a.startsWith("Str")));
    assert.ok(limbs.lostOnDeathWarning?.includes("ModIncursionLimb"));

    const limbComp = await compareIncursionLimbs(worker, "Arm 1", [
      { name: "Arm A", rawText: "Rarity: RARE\nArm A\n200% increased Physical Damage" },
      { name: "Arm B", rawText: "Rarity: RARE\nArm B\n+50 to Maximum Life" },
    ]);
    assert.equal(limbComp.rankings.length, 2);
    assert.equal(limbComp.rankings[0]?.name, "Arm A");

    // Full deep audit integrates all findings cleanly.
    const deep = await runDeepAudit(worker);
    assert.equal(deep.resistances.policy, RESISTANCE_POLICY);
    assert.equal(deep.incursionLimbs.hasEquippedLimbs, true);
    assert.ok(deep.findings.some((f) => f.category === "incursion_limb_lost_on_death"));
  });

  const envEngineDir = process.env.POB2_ENGINE_DIR?.trim() ?? "";
  const hasRealEngine = envEngineDir.length > 0 && isValidEngineDir(envEngineDir);

  it("runs real LuaJIT smoke test when POB2_ENGINE_DIR is provisioned", {
    skip: !hasRealEngine,
  }, async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-analyzer-live-"));
    const client = new BridgeClient({
      engineDir: envEngineDir,
      runtimeDir,
      slotName: "analyzer-smoke",
    });
    try {
      const started = await client.start();
      assert.equal(started.ok, true);
      const summary = await buildSummary(client);
      assert.equal(summary.game, "poe2");
      assert.equal(typeof summary.primaryDps, "number");
      const diag = await diagnoseBuild(client, { engineDir: envEngineDir });
      assert.equal(diag.audit.resistances.policy, RESISTANCE_POLICY);
      assert.equal(diag.audit.questRewards.source, "QuestRewards.lua");
      assert.equal(diag.audit.questRewards.skipped, false);
      assert.ok((diag.audit.questRewards.expectedQuestPointsFromLua ?? 0) >= 20);
      assert.equal(diag.audit.qualityBreakpoints.catalogSource, "engine_lua");
      assert.ok(diag.audit.qualityBreakpoints.dynamicRuleCount >= 100);
    } finally {
      await client.close();
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
