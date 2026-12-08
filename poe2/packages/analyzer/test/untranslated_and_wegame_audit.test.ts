// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AppError,
  type BridgeTransport,
  EMPTY_COOKBOOK_RUNTIME_BUNDLE,
  err,
  ok,
} from "@pob4agents/core";
import { DiagnoseOutputSchema, UnsupportedModsAuditSchema } from "@pob4agents/schema";
import { classifyWeaponSetSwapFinding } from "../src/audit/rules.js";
import { diagnoseBuild, triageRedTextProbe } from "../src/index.js";
import { createStatefulMockBridge } from "./mock_bridge.js";

const SAMPLE_QUEST_METADATA = [
  {
    key: "questAct 1FreythornKing In The Mists",
    act: "Act 1",
    area: "Freythorn",
    info: "King In The Mists",
    stat: "+30 to Spirit",
    useConfig: true,
    isPermanent: true,
  },
  {
    key: "questAct 3Azak BogIgnagduk",
    act: "Act 3",
    area: "Azak Bog",
    info: "Ignagduk",
    stat: "+30 to Spirit",
    useConfig: true,
    isPermanent: true,
  },
  {
    key: "questInterlude 3Kriar VillageLythara",
    act: "Interlude 3",
    area: "Kriar Village",
    info: "Lythara",
    stat: "+40 to Spirit",
    useConfig: true,
    isPermanent: true,
  },
  {
    key: "questAct 3Venom CryptsVenom Draught",
    act: "Act 3",
    area: "Venom Crypts",
    info: "Venom Draught",
    options: [
      "25% increased Stun Threshold",
      "30% increased Elemental Ailment Threshold",
      "25% increased Mana Regeneration Rate",
    ],
    hasOptions: true,
    useConfig: true,
    isPermanent: true,
  },
] as const;

describe("untranslated CJK CORE promotion and WeGame diagnose UX guidance", () => {
  it("promotes active untranslated Chinese gear mods to CORE with aggregated suspected stat directions and order-independent gateKey", () => {
    const items = [
      {
        slot: "Body Armour",
        itemId: 5,
        itemName: "Morior Invictus",
        itemNameZh: "无生之辱",
        rarity: "UNIQUE",
        inWeaponSetActive: true,
        line: "每个镶嵌的插槽使所有元素抗性 +9%",
      },
      {
        slot: "Body Armour",
        itemId: 5,
        itemName: "Morior Invictus",
        itemNameZh: "无生之辱",
        rarity: "UNIQUE",
        inWeaponSetActive: true,
        line: "每个镶嵌的插槽使生命上限 +52",
      },
      {
        slot: "Body Armour",
        itemId: 5,
        itemName: "Morior Invictus",
        itemNameZh: "无生之辱",
        rarity: "UNIQUE",
        inWeaponSetActive: true,
        line: "每个镶嵌的插槽使所有属性 +7",
      },
      {
        slot: "Weapon 1 Swap",
        itemId: 9,
        itemName: "Swap Crossbow",
        rarity: "RARE",
        weaponSet: 2,
        inWeaponSetActive: false,
        line: "攻击速度提高 18%",
      },
    ];

    const forward = UnsupportedModsAuditSchema.parse(triageRedTextProbe({ items }));
    const reversed = UnsupportedModsAuditSchema.parse(
      triageRedTextProbe({ items: [...items].reverse() }),
    );

    assert.equal(forward.coreSuspects.length, 1);
    assert.equal(forward.impactful.length, 0);
    assert.equal(forward.lowRelevanceCount, 1);
    assert.equal(forward.gate.required, true);
    assert.equal(forward.gate.gateKey, reversed.gate.gateKey);

    const chest = forward.coreSuspects[0];
    assert.ok(chest !== undefined);
    assert.equal(chest.kind, "untranslated_item");
    assert.equal(chest.tier, "core_suspect");
    assert.equal(chest.untranslatedLineCount, 3);
    assert.equal(chest.directionHint, "likely_understated");
    assert.deepEqual(chest.suspectedAffectedStats, ["抗性", "生命", "属性"]);
    assert.deepEqual(chest.affectedDimensions, ["ehp", "mechanics"]);
    assert.match(
      chest.impactSummary,
      /当前面板数值可能因 3 条未翻译词条被低估（疑似影响：抗性、生命、属性）/,
    );
  });

  it("does not falsely tag damage on bare elemental resistance Chinese lines and classifies defensive/utility/offensive keywords linearly", () => {
    const res = triageRedTextProbe({
      items: [
        {
          slot: "Ring 1",
          itemId: 1,
          itemName: "Fire Res Ring",
          rarity: "RARE",
          inWeaponSetActive: true,
          line: "火焰抗性 +35%",
        },
        {
          slot: "Shield",
          itemId: 2,
          itemName: "Guard Shield",
          rarity: "RARE",
          inWeaponSetActive: true,
          line: "护甲提高 60%、格挡几率 +12%、精魂 +25",
        },
      ],
    });
    assert.equal(res.coreSuspects.length, 2);
    const ring = res.coreSuspects.find((e) => e.slot === "Ring 1");
    const shield = res.coreSuspects.find((e) => e.slot === "Shield");
    assert.deepEqual(ring?.suspectedAffectedStats, ["抗性"]);
    assert.deepEqual(ring?.affectedDimensions, ["ehp"]);
    assert.deepEqual(shield?.suspectedAffectedStats, ["护甲", "精魂", "格挡/偏斜"]);
    assert.deepEqual(shield?.affectedDimensions, ["ehp", "sustain"]);
  });

  it("promotes standalone untranslated rare gear to CORE without evicting 3 higher-priority Ascendancy/Skill/Unique core mechanics", () => {
    const untranslatedRares = [
      {
        slot: "Helmet",
        itemId: 21,
        itemName: "未译头盔",
        rarity: "RARE",
        inWeaponSetActive: true,
        line: "生命上限 +85",
      },
      {
        slot: "Gloves",
        itemId: 22,
        itemName: "未译手套",
        rarity: "RARE",
        inWeaponSetActive: true,
        line: "攻击速度提高 12%",
      },
      {
        slot: "Boots",
        itemId: 23,
        itemName: "未译鞋子",
        rarity: "RARE",
        inWeaponSetActive: true,
        line: "火焰抗性 +30%",
      },
    ];

    // Standalone: enters coreSuspects (CORE) immediately.
    const solo = triageRedTextProbe({ items: [untranslatedRares[0]] });
    assert.equal(solo.coreSuspects.length, 1);
    assert.equal(solo.coreSuspects[0]?.kind, "untranslated_item");
    assert.equal(solo.gate.required, true);

    // Alongside 3 higher-priority core entries (Ascendancy=1, Main Unsimulated Skill=2, English Unique=3):
    // untranslated rares (priority 5) must NOT evict any of the 3 higher-priority core suspects.
    const crowded = triageRedTextProbe(
      {
        passives: [
          {
            nodeId: 201,
            dn: "Core Ascendancy",
            nodeType: "Notable",
            ascendancyName: "Invoker",
            allocMode: 0,
            activeWeaponSet: 1,
            line: "Unmodeled Ascendancy Core Rule",
          },
        ],
        unsimulatedSkills: [
          {
            skillName: "Tempest Bell",
            groupIndex: 1,
            isMainGroup: true,
            reason: "Bell cadence unsimulated.",
          },
        ],
        items: [
          ...untranslatedRares,
          {
            slot: "Amulet",
            itemId: 24,
            itemName: "Core Unique Amulet",
            rarity: "UNIQUE",
            inWeaponSetActive: true,
            line: "All Lightning Damage is Converted to Chaos instead",
          },
        ],
      },
      { cookbookBundle: EMPTY_COOKBOOK_RUNTIME_BUNDLE },
    );

    assert.equal(crowded.coreSuspects.length, 3);
    const coreNames = new Set(crowded.coreSuspects.map((e) => e.sourceName));
    assert.equal(coreNames.has("Invoker: Core Ascendancy"), true);
    assert.equal(coreNames.has("Tempest Bell"), true);
    assert.equal(coreNames.has("Core Unique Amulet"), true);

    const demotedCjk = crowded.impactful.filter((e) => e.kind === "untranslated_item");
    assert.equal(demotedCjk.length, 3);
    assert.ok(demotedCjk.every((e) => e.demotedFromCore === true));
  });

  it("avoids false positives on speed/extra-ES/flask-charge/ailment/movement lines and classifies skill gem level lines", () => {
    const cases: ReadonlyArray<{
      readonly line: string;
      readonly expectedStats: readonly string[];
      readonly expectedDims: readonly string[];
    }> = [
      { line: "攻击速度提高 12%", expectedStats: ["速度"], expectedDims: ["dps"] },
      {
        line: "获得相当于最大生命 5% 的额外能量护盾",
        expectedStats: ["生命", "能量护盾"],
        expectedDims: ["ehp"],
      },
      { line: "药剂每秒充能 +0.15", expectedStats: ["药剂"], expectedDims: ["mechanics"] },
      {
        line: "击中时回复 20 点生命",
        expectedStats: ["生命", "回复/偷取"],
        expectedDims: ["ehp", "sustain"],
      },
      {
        line: "击败敌人时恢复 5% 能量护盾",
        expectedStats: ["能量护盾", "回复/偷取"],
        expectedDims: ["ehp", "sustain"],
      },
      { line: "冰冻累积提高 30%", expectedStats: ["异常状态"], expectedDims: ["mechanics"] },
      { line: "移动速度提高 20%", expectedStats: ["移动"], expectedDims: ["mechanics"] },
      { line: "所有技能石等级 +2", expectedStats: ["技能等级"], expectedDims: ["mechanics"] },
    ];
    for (const tc of cases) {
      const res = triageRedTextProbe({
        items: [
          {
            slot: "Amulet",
            itemId: 50,
            itemName: "Sample Item",
            rarity: "RARE",
            inWeaponSetActive: true,
            line: tc.line,
          },
        ],
      });
      assert.equal(res.coreSuspects.length, 1, tc.line);
      assert.deepEqual(res.coreSuspects[0]?.suspectedAffectedStats, tc.expectedStats, tc.line);
      assert.deepEqual(res.coreSuspects[0]?.affectedDimensions, tc.expectedDims, tc.line);
    }
  });

  it("preserves both same-named rings when they share the first sorted untranslated line but differ on other lines", () => {
    const res = triageRedTextProbe({
      items: [
        {
          slot: "Ring 1",
          itemId: 61,
          itemName: "Prismatic Ring",
          rarity: "RARE",
          inWeaponSetActive: true,
          line: "全元素抗性 +10%",
        },
        {
          slot: "Ring 1",
          itemId: 61,
          itemName: "Prismatic Ring",
          rarity: "RARE",
          inWeaponSetActive: true,
          line: "生命上限 +50",
        },
        {
          slot: "Ring 2",
          itemId: 62,
          itemName: "Prismatic Ring",
          rarity: "RARE",
          inWeaponSetActive: true,
          line: "全元素抗性 +10%",
        },
        {
          slot: "Ring 2",
          itemId: 62,
          itemName: "Prismatic Ring",
          rarity: "RARE",
          inWeaponSetActive: true,
          line: "精魂 +20",
        },
      ],
    });
    assert.equal(res.coreSuspects.length, 2);
    const ring1 = res.coreSuspects.find((e) => e.slot === "Ring 1");
    const ring2 = res.coreSuspects.find((e) => e.slot === "Ring 2");
    assert.ok(ring1 !== undefined && ring2 !== undefined);
    assert.deepEqual(ring1.suspectedAffectedStats, ["抗性", "生命"]);
    assert.deepEqual(ring2.suspectedAffectedStats, ["抗性", "精魂"]);
  });

  it("annotates critical weapon_set_swap_gap with WeGame weapon-set binding source hint only for WeGame imports", () => {
    const swapPayload = {
      checked: true,
      activeWeaponSet: 1,
      ws1Populated: true,
      ws2Populated: true,
      ws1: { spiritUnreserved: 44, attrDeficits: {} },
      ws2: { spiritUnreserved: -56, attrDeficits: {} },
      introducesSpiritDeficit: true,
      introducesNewAttrDeficit: false,
      disablesAuraOnSwap: false,
      hasSwapSpiritDrop: true,
      hasSwapAttrRedText: false,
    };

    const weGameFinding = classifyWeaponSetSwapFinding(swapPayload, { isWeGameImport: true });
    assert.ok(weGameFinding !== null);
    assert.equal(weGameFinding.severity, "critical");
    assert.equal(weGameFinding.details.isWeGameImport, true);
    assert.match(weGameFinding.message, /WeGame 导出不包含技能 WS1\/WS2 武器组绑定/);

    const normalFinding = classifyWeaponSetSwapFinding(swapPayload, { isWeGameImport: false });
    assert.ok(normalFinding !== null);
    assert.equal(normalFinding.details.isWeGameImport, undefined);
    assert.doesNotMatch(normalFinding.message, /WeGame/);
  });

  it("surfaces WeGame WS swap source note and non-branching +100 Spirit one-shot guidance in diagnoseBuild without fabricating branching choices", async () => {
    const makeTransport = (opts: {
      readonly notesText: string;
      readonly level: number;
      readonly customMods?: string;
      readonly failListConfig?: boolean;
    }): BridgeTransport => {
      const base = createStatefulMockBridge();
      return {
        start: base.transport.start,
        health: base.transport.health,
        close: base.transport.close,
        async request(req) {
          if (req.method === "get_build_info") {
            return ok({
              id: req.id,
              ok: true,
              durationMs: 0,
              result: {
                level: opts.level,
                classId: 9,
                className: "Mercenary",
                ascendClassName: "Gemling Legionnaire",
                treeVersion: "0_5",
              },
            });
          }
          if (req.method === "get_notes") {
            return ok({ id: req.id, ok: true, durationMs: 0, result: { text: opts.notesText } });
          }
          if (req.method === "list_config") {
            if (opts.failListConfig === true) {
              return err(new AppError("POE2-BRIDGE-ERROR", "BridgeError", "list_config failed"));
            }
            return ok({
              id: req.id,
              ok: true,
              durationMs: 0,
              result: {
                inputs: {
                  "questAct 1FreythornKing In The Mists": false,
                  "questAct 3Azak BogIgnagduk": false,
                  "questInterlude 3Kriar VillageLythara": false,
                  "questAct 3Venom CryptsVenom Draught": "None",
                  ...(opts.customMods !== undefined ? { customMods: opts.customMods } : {}),
                },
                customMods: opts.customMods ?? "",
              },
            });
          }
          if (req.method === "deep_audit_probe") {
            return ok({
              id: req.id,
              ok: true,
              durationMs: 0,
              result: {
                pob2Version: "0.23.1",
                treeVersion: "0_5",
                resists: {
                  Fire: { final: 75, cap: 75, total: 95 },
                  Cold: { final: 75, cap: 75, total: 95 },
                  Lightning: { final: 75, cap: 75, total: 95 },
                  Chaos: { final: 20, cap: 75, total: 20 },
                },
                weaponSetSwapAudit: {
                  checked: true,
                  activeWeaponSet: 1,
                  ws1Populated: true,
                  ws2Populated: true,
                  ws1: { spiritUnreserved: 44, attrDeficits: {} },
                  ws2: { spiritUnreserved: -56, attrDeficits: {} },
                  introducesSpiritDeficit: true,
                  hasSwapSpiritDrop: true,
                },
              },
            });
          }
          if (req.method === "eval_honest_dehydration") {
            return ok({
              id: req.id,
              ok: true,
              durationMs: 0,
              result: { dpsInflationRatio: 1.0, ehpInflationRatio: 1.0, scenarios: {} },
            });
          }
          return base.transport.request(req);
        },
      };
    };

    const weGameDiag = await diagnoseBuild(
      makeTransport({ notesText: "WeGame PoE2 CN Import\n[import] ...", level: 92 }),
      { questMetadata: SAMPLE_QUEST_METADATA, target: "alt" },
    );
    DiagnoseOutputSchema.parse(weGameDiag);

    const wsFinding = weGameDiag.findings.find((f) => f.category === "weapon_set_swap_gap");
    assert.ok(wsFinding !== undefined);
    assert.match(wsFinding.message, /WeGame 导出不包含技能 WS1\/WS2 武器组绑定/);

    const questFinding = weGameDiag.findings.find(
      (f) => f.category === "missing_campaign_quest_rewards",
    );
    assert.ok(questFinding !== undefined);
    assert.match(questFinding.message, /WeGame 导入未导出主线任务奖励/);
    assert.match(questFinding.message, /\+100 精魂均为无分支必得项/);
    assert.match(questFinding.message, /含分支选择的任务奖励不会静默代填/);
    const cmd = String(questFinding.details?.spiritQuestCommand ?? "");
    assert.match(cmd, /pob2 what-if apply --target alt --spec '.*"configVars":\{.*\}'.*--apply/);
    assert.ok(cmd.includes("questAct 1FreythornKing In The Mists"));
    assert.ok(cmd.includes("questAct 3Azak BogIgnagduk"));
    assert.ok(cmd.includes("questInterlude 3Kriar VillageLythara"));
    assert.equal(cmd.includes("Venom Draught"), false);

    // Default target falls back explicitly to --target main.
    const defaultTargetDiag = await diagnoseBuild(
      makeTransport({ notesText: "WeGame PoE2 CN Import", level: 92 }),
      { questMetadata: SAMPLE_QUEST_METADATA },
    );
    const defaultQuest = defaultTargetDiag.findings.find(
      (f) => f.category === "missing_campaign_quest_rewards",
    );
    assert.match(
      String(defaultQuest?.details?.spiritQuestCommand ?? ""),
      /pob2 what-if apply --target main --spec /,
    );

    // When customMods already supplies `+100 to Spirit`, no Spirit quest guidance is emitted.
    const compensated = await diagnoseBuild(
      makeTransport({
        notesText: "WeGame PoE2 CN Import",
        level: 92,
        customMods: "+100 to Spirit",
      }),
      { questMetadata: SAMPLE_QUEST_METADATA },
    );
    const compQuest = compensated.findings.find(
      (f) => f.category === "missing_campaign_quest_rewards",
    );
    assert.ok(compQuest !== undefined);
    assert.equal(compQuest.details?.missingSpiritTotal, 0);
    assert.equal(compQuest.details?.spiritQuestCommand, undefined);

    // When list_config fails, never emit a what-if apply command or false +100 Spirit deficit.
    const configFailed = await diagnoseBuild(
      makeTransport({
        notesText: "WeGame PoE2 CN Import\n[import] ...",
        level: 92,
        failListConfig: true,
      }),
      { questMetadata: SAMPLE_QUEST_METADATA, target: "alt" },
    );
    DiagnoseOutputSchema.parse(configFailed);
    assert.equal(configFailed.audit.questRewards.skipped, true);
    assert.equal(configFailed.audit.questRewards.source, "skipped");
    assert.equal(configFailed.audit.questRewards.missingSpiritTotal, 0);
    const failedQuest = configFailed.findings.find(
      (f) => f.category === "missing_campaign_quest_rewards",
    );
    assert.ok(failedQuest !== undefined);
    assert.equal(failedQuest.severity, "info");
    assert.equal(failedQuest.code, "config_unavailable");
    assert.equal(failedQuest.details?.configPayloadOk, false);
    assert.equal(failedQuest.details?.missingSpiritTotal, 0);
    assert.equal(failedQuest.details?.spiritQuestCommand, undefined);
    assert.match(failedQuest.message, /配置读取失败/);
    assert.match(failedQuest.message, /未生成补齐命令/);
    assert.equal(failedQuest.message.includes("pob2 what-if apply"), false);
    assert.equal(failedQuest.message.includes("+100"), false);
    assert.equal(
      configFailed.findings.some((f) => f.message.includes("pob2 what-if apply")),
      false,
    );
  });
});
