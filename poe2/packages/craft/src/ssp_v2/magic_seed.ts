// SPDX-License-Identifier: GPL-3.0-only
/**
 * Magic-Seed Arbitrage evaluator for CraftSolver v2 (`ssp_v2`).
 * Evaluates starting from a 1-mod Magic base pre-seeded with the rarest target affix
 * (e.g. bought from Trade2 with T1 Mana or T1 Cast Speed) instead of rolling from a Normal base.
 * Pure isomorphic module (0 node:*).
 */

import type { ModPoolEngine } from "../pool/engine.js";
import { roundDecimals } from "../prng.js";
import { craftingModFromEntry, createCraftingState } from "../rules/state_helpers.js";
import type { BaseItemEntry, ModEntry, TargetSpec } from "../types.js";
import { buildBidirectionalHypergraph, type PrunedHypergraph } from "./bidir_graph.js";
import type { V2PoolCache } from "./pool_cache.js";
import { craftingStateToV2State } from "./state_codec.js";
import type { HumanGateConfig, MagicSeedComparisonInfo, ResolvedGoalSet } from "./types.js";

const MAGIC_SEED_INF_THRESHOLD = 1e11;

function pickMatchingModEntry(mods: readonly ModEntry[], spec: TargetSpec): ModEntry | undefined {
  let fallback: ModEntry | undefined;
  for (const m of mods) {
    if (!spec.matchingModIds.has(m.modId)) continue;
    if (m.sourcePool === "normal") return m;
    if (fallback === undefined) fallback = m;
  }
  return fallback;
}

function pickRarestMagicSeedIndex(goalSet: ResolvedGoalSet, cache: V2PoolCache): number {
  const candidates: number[] = [];
  for (let i = 0; i < goalSet.allTargets.length; i += 1) {
    if (goalSet.mustHaveMask === 0 || (goalSet.mustHaveMask & (1 << i)) !== 0) {
      candidates.push(i);
    }
  }
  if (candidates.length === 0) return -1;
  const probs = cache.normalAddProbs(true, true, 1, 0, false);
  candidates.sort((a, b) => {
    const pA = probs.hitProbs.get(a) ?? 0;
    const pB = probs.hitProbs.get(b) ?? 0;
    if (Math.abs(pA - pB) > 1e-9) return pA - pB;
    return a - b;
  });
  return candidates[0] ?? -1;
}

export interface MagicSeedEvalInput {
  readonly engine: ModPoolEngine;
  readonly bEntry: BaseItemEntry;
  readonly ilvl: number;
  readonly goalSet: ResolvedGoalSet;
  readonly cache: V2PoolCache;
  readonly gate: HumanGateConfig;
  readonly magicSeedBuyoutEx: number;
  readonly normalTotalExpectedEx: number | null;
  readonly solveCraftCostEx: (seedGraph: PrunedHypergraph, seedBaseEx: number) => number;
  readonly warnings: string[];
}

export function evaluateMagicSeedComparison(
  input: MagicSeedEvalInput,
): MagicSeedComparisonInfo | null {
  const {
    engine,
    bEntry,
    ilvl,
    goalSet,
    cache,
    gate,
    magicSeedBuyoutEx,
    normalTotalExpectedEx,
    solveCraftCostEx,
    warnings,
  } = input;

  if (magicSeedBuyoutEx <= 0 || goalSet.allTargets.length === 0) {
    return null;
  }
  const idx = pickRarestMagicSeedIndex(goalSet, cache);
  const spec = idx >= 0 ? goalSet.allTargets[idx] : undefined;
  if (spec === undefined) return null;

  const mods = engine.getModTiers(bEntry.poe2dbSlug, "normal");
  const entry = pickMatchingModEntry(mods, spec);
  if (entry === undefined) {
    warnings.push(
      `[magic-seed-unavailable] 目标词缀 '${spec.label}' 在 ilvl ${ilvl} 普通池中无可生成的蓝底种子，已跳过蓝底套利对比。`,
    );
    return null;
  }

  const mod = craftingModFromEntry(entry);
  const seedState = createCraftingState(bEntry, ilvl, {
    rarity: "MAGIC",
    mods: [mod],
  });
  const seedV2 = craftingStateToV2State(seedState, goalSet);
  const seedGraph = buildBidirectionalHypergraph(seedV2, seedV2, cache, magicSeedBuyoutEx, gate);
  if (seedGraph.goalIds.size === 0) {
    warnings.push(
      `[magic-seed-unreachable] 从蓝底种子 (${spec.label}) 起手无法到达目标状态，已跳过蓝底套利对比。`,
    );
    return null;
  }
  const rawCraftCostEx = solveCraftCostEx(seedGraph, magicSeedBuyoutEx);
  if (!Number.isFinite(rawCraftCostEx) || rawCraftCostEx >= MAGIC_SEED_INF_THRESHOLD) {
    warnings.push(
      `[magic-seed-unreachable] 从蓝底种子 (${spec.label}) 起手求解不可达，已跳过蓝底套利对比。`,
    );
    return null;
  }
  // `seedGraph` has startState === freshState (buying another magic seed on restart costs magicSeedBuyoutEx),
  // and the initial seed purchase is `magicSeedBuyoutEx` (chargeInitialBase=false in solveCraftCostEx).
  const craftExpectedCostEx = roundDecimals(rawCraftCostEx, 2);
  const totalExpectedEx = roundDecimals(magicSeedBuyoutEx + craftExpectedCostEx, 2);
  const savesVsNormalEx =
    normalTotalExpectedEx !== null && Number.isFinite(normalTotalExpectedEx)
      ? roundDecimals(normalTotalExpectedEx - totalExpectedEx, 2)
      : null;

  return {
    targetLabel: spec.label,
    magicSeedBuyoutEx: roundDecimals(magicSeedBuyoutEx, 2),
    craftExpectedCostEx,
    totalExpectedEx,
    savesVsNormalEx,
  };
}
