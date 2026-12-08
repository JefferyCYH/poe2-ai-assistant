// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMPTY_COOKBOOK_RUNTIME_BUNDLE } from "@pob4agents/core";
import { UnsupportedModsAuditSchema } from "@pob4agents/schema";
import {
  detectDuplicateFreeSpiritGroups,
  parseEngineSpiritReservations,
  pruneNodes,
  rankWheels,
} from "@pob4agents/solvers";
import {
  diagnoseBuild,
  discoverRuntimeTreeTopology,
  inspectAllocatedTree,
  topologyToTreeGraph,
  triageRedTextProbe,
} from "../src/index.js";
import type { AnalyzerWorker } from "../src/worker_adapter.js";

function makeStubWorker(
  handler: (method: string, params: Readonly<Record<string, unknown>>) => Record<string, unknown>,
): AnalyzerWorker {
  return {
    slotName: "main",
    lastGoodCode: null,
    hasLoadedBuild: true,
    isAlive: () => true,
    getGeneration: () => 1,
    getRequestCount: () => 0,
    getCaps: () => ({ cowSnapshot: true, treeTopology: true }),
    async call(method, params) {
      return handler(method, params ?? {});
    },
    async callBatch(calls) {
      return calls.map((c) => handler(c.method, c.params ?? {}));
    },
  };
}

describe("analyzer and solver *Zh passthrough contracts", () => {
  it("passes classNameZh/ascendClassNameZh through inspectAllocatedTree and nodePower in diagnoseBuild", async () => {
    const worker = makeStubWorker((method) => {
      switch (method) {
        case "get_tree_state":
          return { allocatedNodes: [1, 2], overrides: {} };
        case "get_build_info":
          return {
            classId: 1,
            className: "Witch",
            classNameZh: "女巫",
            ascendClassName: "Infernalist",
            ascendClassNameZh: "驱炎使",
            level: 95,
            treeVersion: "0_5",
            points: { used: 2 },
          };
        case "get_stats":
          return { stats: { CombinedDPS: 50000, TotalEHP: 20000, Life: 2500, Spirit: 120 } };
        case "deep_audit_probe":
          return {
            resists: {
              Fire: { final: 75, total: 95, cap: 75, overcapBuffer: 20, capped: true },
              Cold: { final: 75, total: 95, cap: 75, overcapBuffer: 20, capped: true },
              Lightning: { final: 75, total: 95, cap: 75, overcapBuffer: 20, capped: true },
              Chaos: { final: 20, total: 20, cap: 75, overcapBuffer: -55, capped: false },
            },
            spirit: { total: 120, unreserved: 60, overloaded: false, reservations: [] },
            weaponSetSwapAudit: { checked: false },
          };
        case "eval_honest_dehydration":
          return { scenarios: {}, dpsInflationRatio: 1, ehpInflationRatio: 1 };
        case "red_text_probe":
          return {
            items: [],
            passives: [],
            customMods: [],
            unsimulatedSkills: [],
            foxIdolUnsimulated: [],
          };
        case "node_power":
          return {
            stat: "CombinedDPS",
            classId: 1,
            className: "Witch",
            classNameZh: "女巫",
            report: [
              {
                id: 3,
                name: "Heart of Thunder",
                nameZh: "雷霆之心",
                allocated: false,
                power: 1200,
              },
            ],
          };
        default:
          return {};
      }
    });

    const tree = await inspectAllocatedTree(worker);
    assert.equal(tree.className, "Witch");
    assert.equal(tree.classNameZh, "女巫");
    assert.equal(tree.ascendClassName, "Infernalist");
    assert.equal(tree.ascendClassNameZh, "驱炎使");

    const diag = await diagnoseBuild(worker, { includeNodePower: true });
    assert.equal(diag.nodePower?.className, "Witch");
    assert.equal(diag.nodePower?.classNameZh, "女巫");
    assert.ok(Array.isArray(diag.nodePower?.topNodes));
    const first = diag.nodePower?.topNodes[0];
    assert.equal(first?.nameZh, "雷霆之心");
  });

  it("preserves sourceNameZh in triageRedTextProbe without altering gateKey and passes strict Zod schema", () => {
    const baseProbe = {
      activeWeaponSet: 1,
      items: [
        {
          slot: "Belt",
          itemId: 1,
          itemName: "Mageblood, Heavy Belt",
          rarity: "UNIQUE",
          inWeaponSetActive: true,
          line: "Magic Utility Flasks are counted as constantly active instead",
        },
      ],
      passives: [
        {
          nodeId: 42,
          dn: "Altered Flesh",
          nodeType: "Notable",
          ascendancyName: "Infernalist",
          allocMode: 0,
          activeWeaponSet: 1,
          line: "20% of Cold Damage from Hits taken as Fire Damage instead",
        },
      ],
      unsimulatedSkills: [
        {
          skillName: "Tempest Bell",
          isMainGroup: true,
          issue: "#2123",
          reason: "Bell overlap is not simulated.",
        },
      ],
    };

    const zhProbe = {
      ...baseProbe,
      items: [{ ...baseProbe.items[0], itemNameZh: "魔血, 重革腰带" }],
      passives: [{ ...baseProbe.passives[0], dnZh: "异变血肉", ascendancyNameZh: "驱炎使" }],
      unsimulatedSkills: [{ ...baseProbe.unsimulatedSkills[0], skillNameZh: "风暴之钟" }],
    };

    const auditEn = triageRedTextProbe(baseProbe, {
      cookbookBundle: EMPTY_COOKBOOK_RUNTIME_BUNDLE,
    });
    const auditZh = triageRedTextProbe(zhProbe, {
      cookbookBundle: EMPTY_COOKBOOK_RUNTIME_BUNDLE,
    });

    assert.equal(auditZh.gate.gateKey, auditEn.gate.gateKey);
    const parsedZh = UnsupportedModsAuditSchema.parse(auditZh);
    const bySource = new Map(parsedZh.coreSuspects.map((e) => [e.sourceName, e.sourceNameZh]));
    assert.equal(bySource.get("Mageblood, Heavy Belt"), "魔血, 重革腰带");
    assert.equal(bySource.get("Infernalist: Altered Flesh"), "驱炎使: 异变血肉");
    assert.equal(bySource.get("Tempest Bell"), "风暴之钟");
    assert.ok(parsedZh.confirmPrompts[0]?.includes("魔血, 重革腰带"));
  });

  it("carries node nameZh through discoverRuntimeTreeTopology, rankWheels, and pruneNodes", async () => {
    const worker = makeStubWorker((method) => {
      if (method === "get_tree_topology") {
        return {
          treeVersion: "0_5",
          nodes: [
            {
              id: 1,
              name: "Start",
              type: "ClassStart",
              x: 0,
              y: 0,
              isClassStart: true,
              group: 1,
              stats: [],
              neighbors: [2],
            },
            {
              id: 2,
              name: "Spell Damage",
              nameZh: "法术伤害",
              type: "Normal",
              x: 10,
              y: 0,
              group: 2,
              stats: [],
              neighbors: [1, 3],
            },
            {
              id: 3,
              name: "Heart of Thunder",
              nameZh: "雷霆之心",
              type: "Notable",
              x: 20,
              y: 0,
              isNotable: true,
              group: 10,
              stats: [],
              neighbors: [2],
            },
          ],
        };
      }
      return {};
    });

    const topo = await discoverRuntimeTreeTopology(worker);
    const { graph } = topologyToTreeGraph(topo);
    const wheels = rankWheels({
      graph,
      allocatedIds: [1, 2],
      metricName: "CombinedDPS",
      nodeMetricGain: new Map([[3, 500]]),
    });
    assert.equal(wheels.length, 1);
    assert.deepEqual(wheels[0]?.notableNames, ["Heart of Thunder"]);
    assert.deepEqual(wheels[0]?.notableNamesZh, ["雷霆之心"]);

    const pruned = pruneNodes({
      graph,
      allocatedIds: [1, 2],
      characterLevel: 90,
      metricName: "CombinedDPS",
      nodeMetricLoss: new Map([[2, 10]]),
    });
    assert.equal(pruned.length, 1);
    assert.equal(pruned[0]?.name, "Spell Damage");
    assert.equal(pruned[0]?.nameZh, "法术伤害");
  });

  it("preserves nameZh and skillNameZh in Spirit reservation breakdown and duplicate detection", () => {
    const parsed = parseEngineSpiritReservations([
      {
        groupIndex: 1,
        label: "Herald of Ice",
        labelZh: "寒冰之捷",
        name: "Herald of Ice",
        nameZh: "寒冰之捷",
        reservedFlat: 30,
        totalGroupReservedFlat: 30,
        noReservation: false,
      },
      {
        groupIndex: 2,
        label: "Herald of Ice",
        labelZh: "寒冰之捷",
        name: "Herald of Ice",
        nameZh: "寒冰之捷",
        reservedFlat: 0,
        noReservation: true,
        fromItem: true,
        sourceSlot: "Amulet",
      },
    ]);
    assert.equal(parsed[0]?.nameZh, "寒冰之捷");
    const dups = detectDuplicateFreeSpiritGroups(parsed, -10);
    assert.equal(dups.length, 1);
    assert.equal(dups[0]?.skillName, "Herald of Ice");
    assert.equal(dups[0]?.skillNameZh, "寒冰之捷");
  });
});
