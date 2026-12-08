// SPDX-License-Identifier: GPL-3.0-only
/**
 * Fractured-base buyout evaluator for CraftSolver v2 (`ssp_v2`).
 * Supports both default selection (rarest non-essence mustHave target) and explicit
 * user-specified `--fractured-target <mod>` overrides. Pure isomorphic module (0 node:*).
 */

import { AppError, EXIT_CODES } from "@pob4agents/core";
import type { ModPoolEngine } from "../pool/engine.js";
import type { TargetQueryInput } from "../pool/target_resolver.js";
import { compareBuyVsCraft } from "../price_book.js";
import { roundDecimals } from "../prng.js";
import {
  craftingModFromEntry,
  createCraftingState,
  withFracturedMod,
} from "../rules/state_helpers.js";
import type { BaseItemEntry, BuyVsCraftComparison, ModEntry, TargetSpec } from "../types.js";
import { buildBidirectionalHypergraph, type PrunedHypergraph } from "./bidir_graph.js";
import { type CompiledJackpotPool, compileJackpotPoolForBase } from "./jackpot_whitelist.js";
import {
  classifyRouteGateTier,
  type PolicyEvalOutput,
  solveWithStockEquilibrium,
} from "./lagrangian_dual.js";
import { evaluateMagicSeedComparison } from "./magic_seed.js";
import type { OrderBookPriceModel } from "./orderbook_prices.js";
import type { FinisherParams } from "./playbook_replay.js";
import {
  evaluateFixedPolicyMoney,
  type ProfileWeighting,
  ROUTE_PROFILES,
  SSP_INF_COST,
  solveHypergraphPolicy,
  solveProfileWithOptionalGate,
} from "./policy_eval.js";
import { V2PoolCache } from "./pool_cache.js";
import { craftingStateToV2State, createFreshV2State } from "./state_codec.js";
import type {
  FracturedComparisonInfo,
  HumanGateConfig,
  MagicSeedComparisonInfo,
  ResolvedGoalSet,
  SspV2PlanReport,
  SspV2ProfileId,
  SspV2SolveOptions,
  SspV2State,
} from "./types.js";

const FRAC_INF_THRESHOLD = 1e11;

function pickMatchingModEntry(mods: readonly ModEntry[], spec: TargetSpec): ModEntry | undefined {
  let fallback: ModEntry | undefined;
  for (const m of mods) {
    if (!spec.matchingModIds.has(m.modId)) continue;
    if (m.sourcePool === "normal") return m;
    if (fallback === undefined) fallback = m;
  }
  return fallback;
}

function findMatchingGoalIndex(goalSet: ResolvedGoalSet, spec: TargetSpec): number {
  for (let i = 0; i < goalSet.allTargets.length; i += 1) {
    const t = goalSet.allTargets[i];
    if (t === undefined) continue;
    if (t.familyId !== spec.familyId || t.affixSide !== spec.affixSide) continue;
    if (spec.matchingModIds.size === 0) continue;
    // Every tier permitted by the quoted fracture must satisfy the goal tier requirement;
    // reject broader quotes (e.g. T2-or-better for a T1 goal) instead of silently pricing T1.
    let allSatisfy = true;
    for (const id of spec.matchingModIds) {
      if (!t.matchingModIds.has(id)) {
        allSatisfy = false;
        break;
      }
    }
    if (allSatisfy) return i;
  }
  return -1;
}

function hasGoalFamilyOverlap(goalSet: ResolvedGoalSet, spec: TargetSpec): string | null {
  for (const t of goalSet.allTargets) {
    if (t.familyId !== spec.familyId || t.affixSide !== spec.affixSide) continue;
    for (const id of spec.matchingModIds) {
      if (t.matchingModIds.has(id)) return t.label;
    }
  }
  return null;
}

function pickDefaultRarestTargetIndex(goalSet: ResolvedGoalSet, cache: V2PoolCache): number {
  const candidates: number[] = [];
  for (let i = 0; i < goalSet.allTargets.length; i += 1) {
    if (goalSet.mustHaveMask === 0 || (goalSet.mustHaveMask & (1 << i)) !== 0) {
      candidates.push(i);
    }
  }
  if (candidates.length === 0) return -1;

  const nonEssence = candidates.filter((i) => (cache.matchingEssences.get(i)?.length ?? 0) === 0);
  const pool = nonEssence.length > 0 ? nonEssence : candidates;
  const probs = cache.normalAddProbs(true, true, 1, 0, false);

  pool.sort((a, b) => {
    const pA = probs.hitProbs.get(a) ?? 0;
    const pB = probs.hitProbs.get(b) ?? 0;
    if (Math.abs(pA - pB) > 1e-9) return pA - pB;
    const detA = cache.matchingPerfEssences.get(a)?.length ?? 0;
    const detB = cache.matchingPerfEssences.get(b)?.length ?? 0;
    if (detA !== detB) return detA - detB;
    return a - b;
  });
  return pool[0] ?? -1;
}

export interface FracturedBuyoutEvalInput {
  readonly engine: ModPoolEngine;
  readonly bEntry: BaseItemEntry;
  readonly ilvl: number;
  readonly goalSet: ResolvedGoalSet;
  readonly cache: V2PoolCache;
  readonly priceModel: OrderBookPriceModel;
  readonly jackpotPool: CompiledJackpotPool;
  readonly gate: HumanGateConfig;
  readonly fracturedBaseBuyoutEx: number;
  readonly fracturedTarget: TargetQueryInput | null | undefined;
  readonly solveCraftCostEx: (fracGraph: PrunedHypergraph, fracBaseEx: number) => number;
  readonly warnings: string[];
}

export function evaluateFracturedBuyoutComparison(
  input: FracturedBuyoutEvalInput,
): FracturedComparisonInfo | null {
  const {
    engine,
    bEntry,
    ilvl,
    goalSet,
    cache,
    gate,
    fracturedBaseBuyoutEx,
    fracturedTarget,
    solveCraftCostEx,
    warnings,
  } = input;

  if (fracturedBaseBuyoutEx <= 0 || goalSet.allTargets.length === 0) {
    return null;
  }

  let spec: TargetSpec | undefined;
  let matchIdx = -1;
  let selectionMode: "auto_rarest" | "user_specified" = "auto_rarest";

  if (fracturedTarget !== undefined && fracturedTarget !== null) {
    selectionMode = "user_specified";
    spec = engine.resolveTarget(bEntry.poe2dbSlug, fracturedTarget, ilvl);
    matchIdx = findMatchingGoalIndex(goalSet, spec);
  } else {
    matchIdx = pickDefaultRarestTargetIndex(goalSet, cache);
    spec = matchIdx >= 0 ? goalSet.allTargets[matchIdx] : undefined;
  }

  if (spec === undefined) {
    return null;
  }

  const allMods = engine.store.getModsForSlug(bEntry.poe2dbSlug);
  const modEntry = pickMatchingModEntry(allMods, spec);
  if (modEntry === undefined) {
    warnings.push(
      `[fractured-buyout] 未能在底材 ${bEntry.name} 上找到 "${spec.label}" 的具体分裂词缀条目，已跳过分裂底比价。`,
    );
    return null;
  }

  const inGoalSet = matchIdx >= 0;
  if (!inGoalSet) {
    const overlappedGoal = hasGoalFamilyOverlap(goalSet, spec);
    if (overlappedGoal !== null) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `指定分裂词缀 "${spec.label}" 的档位范围宽于目标 "${overlappedGoal}"，无法保证满足目标档位；请指定更严格档位（如 T1）或放宽 --want 档位。`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `指定分裂词缀 "${spec.label}" 不在当前目标词缀列表中；请先将该词缀加入 --want 目标后再进行分裂底比价。`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const fracMod = withFracturedMod(craftingModFromEntry(modEntry));
  const fracCrafting = createCraftingState(bEntry, ilvl, { rarity: "RARE", mods: [fracMod] });
  const fracV2 = craftingStateToV2State(fracCrafting, goalSet, cache.modWeightsById);
  const fracGraph = buildBidirectionalHypergraph(
    fracV2,
    fracV2,
    cache,
    fracturedBaseBuyoutEx,
    gate,
  );

  const craftCost = solveCraftCostEx(fracGraph, fracturedBaseBuyoutEx);
  if (!Number.isFinite(craftCost) || craftCost >= FRAC_INF_THRESHOLD) {
    warnings.push(
      `[fractured-buyout] 分裂底 "${spec.label}" 子图残余制作不可达或发散，已跳过分裂底比价。`,
    );
    return null;
  }

  const baseRounded = roundDecimals(fracturedBaseBuyoutEx, 2);
  const craftRounded = roundDecimals(Math.max(0, craftCost), 2);
  return {
    targetLabel: spec.label,
    selectionMode,
    inGoalSet,
    fracturedBaseBuyoutEx: baseRounded,
    craftExpectedCostEx: craftRounded,
    totalExpectedEx: roundDecimals(baseRounded + craftRounded, 2),
  };
}

export function resolveVerdict(
  buyPriceEx: number | null,
  primaryCost: number,
  primaryFreshMoney: number,
  startIsNormal: boolean,
  startActionIsRestart: boolean,
  recommendedProfile: SspV2ProfileId,
  fracturedComparison: FracturedComparisonInfo | null,
): "craft" | "buy" | "stop_loss_restart" {
  const bestCraftCost =
    fracturedComparison !== null
      ? Math.min(primaryCost, fracturedComparison.totalExpectedEx)
      : primaryCost;
  if (buyPriceEx !== null && buyPriceEx > 0 && buyPriceEx < bestCraftCost * 0.95) {
    return "buy";
  }
  if (
    !startIsNormal &&
    (startActionIsRestart ||
      (recommendedProfile === "min_cost" && primaryCost > primaryFreshMoney * 1.05))
  ) {
    return "stop_loss_restart";
  }
  return "craft";
}

function buildAltBuyVsCraftWithoutNormal(
  buyPriceEx: number | null,
  fracturedComparison: FracturedComparisonInfo | null,
): BuyVsCraftComparison | null {
  const altOptions: Array<{
    readonly strategy: "buy_finished" | "craft_from_fractured";
    readonly baseCostEx: number;
    readonly craftCostEx: number;
    readonly totalExpectedEx: number;
  }> = [];
  if (fracturedComparison !== null) {
    altOptions.push({
      strategy: "craft_from_fractured",
      baseCostEx: fracturedComparison.fracturedBaseBuyoutEx,
      craftCostEx: fracturedComparison.craftExpectedCostEx,
      totalExpectedEx: fracturedComparison.totalExpectedEx,
    });
  }
  if (buyPriceEx !== null && buyPriceEx > 0) {
    altOptions.push({
      strategy: "buy_finished",
      baseCostEx: roundDecimals(buyPriceEx, 2),
      craftCostEx: 0,
      totalExpectedEx: roundDecimals(buyPriceEx, 2),
    });
  }
  if (altOptions.length === 0) return null;
  altOptions.sort((a, b) => a.totalExpectedEx - b.totalExpectedEx);
  const best = altOptions[0];
  const second = altOptions[1];
  if (best === undefined) return null;
  const savings =
    second !== undefined ? roundDecimals(second.totalExpectedEx - best.totalExpectedEx, 2) : 0;
  return {
    recommendation: best.strategy,
    bestExpectedEx: best.totalExpectedEx,
    savingsVsSecondBestEx: savings,
    options: altOptions,
    notes:
      best.strategy === "buy_finished"
        ? `Buying finished item (${best.totalExpectedEx} Ex) is optimal among reachable options (fresh normal crafting unreachable).`
        : `Buying fractured base + self-crafting (${best.totalExpectedEx} Ex) is optimal among reachable options (fresh normal crafting unreachable).`,
  };
}

function solveSubGraphCost(
  subGraph: PrunedHypergraph,
  subBaseEx: number,
  verdictProf: ProfileWeighting,
  minClicksProf: ProfileWeighting,
  gate: HumanGateConfig,
  finisher: FinisherParams,
): number {
  const anchor = verdictProf.useLagrangianGate
    ? solveHypergraphPolicy(subGraph, minClicksProf, finisher, 0, 0, subBaseEx)
    : undefined;
  const solved = solveProfileWithOptionalGate(
    subGraph,
    verdictProf,
    gate,
    finisher,
    subBaseEx,
    subBaseEx,
    anchor,
  );
  return solved.solution.moneyValues[subGraph.startId] ?? SSP_INF_COST;
}

export interface BuildBuyVsCraftArgs {
  readonly engine: ModPoolEngine;
  readonly bEntry: BaseItemEntry;
  readonly ilvl: number;
  readonly goalSet: ResolvedGoalSet;
  readonly cache: V2PoolCache;
  readonly priceModel: OrderBookPriceModel;
  readonly jackpotPool: CompiledJackpotPool;
  readonly gate: HumanGateConfig;
  readonly finisher: FinisherParams;
  readonly baseCostEx: number;
  readonly chargeInitialBase: boolean;
  readonly startIsNormal: boolean;
  readonly recommendedProfile: SspV2ProfileId;
  readonly primaryProf: ProfileWeighting;
  readonly minClicksProf: ProfileWeighting;
  readonly primaryExpectedCostEx: number;
  readonly primaryFreshMoney: number;
  readonly primaryStartActionIsRestart: boolean;
  readonly options: SspV2SolveOptions | undefined;
  readonly warnings: string[];
  readonly startV2: SspV2State;
}

export function buildBuyVsCraftOutcome(args: BuildBuyVsCraftArgs): {
  readonly buyPriceEx: number | null;
  readonly fracturedComparison: FracturedComparisonInfo | null;
  readonly magicSeedComparison: MagicSeedComparisonInfo | null;
  readonly verdict: "craft" | "buy" | "stop_loss_restart";
  readonly buyVsCraft: BuyVsCraftComparison | null;
} {
  const {
    engine,
    bEntry,
    ilvl,
    goalSet,
    cache,
    priceModel,
    jackpotPool,
    gate,
    finisher,
    baseCostEx,
    chargeInitialBase,
    startIsNormal,
    recommendedProfile,
    primaryProf,
    minClicksProf,
    options,
    warnings,
    startV2,
  } = args;

  // Isolate user jackpot resale assumptions from ALL verdict & buy-vs-craft decisions
  const noJpPool =
    jackpotPool.valuationSource === "user_assumption"
      ? compileJackpotPoolForBase(null, false, bEntry.poe2dbSlug, [], goalSet.allTargets)
      : jackpotPool;
  let primaryCost = args.primaryExpectedCostEx;
  let primaryFreshMoney = args.primaryFreshMoney;
  let verdictStartIsRestart = args.primaryStartActionIsRestart;
  let verdictProfile = recommendedProfile;
  const buyPriceEx = options?.buyPriceEx ?? null;
  const fracBuyoutEx = options?.fracturedBaseBuyoutEx ?? null;
  let verdictProf = primaryProf;
  if (jackpotPool.valuationSource === "user_assumption") {
    const noJpCache = new V2PoolCache(engine, bEntry, ilvl, goalSet, priceModel, noJpPool, {
      catalystRefillCostEx: options?.catalystRefillCostEx,
    });
    const noJpGraph = buildBidirectionalHypergraph(
      startV2,
      createFreshV2State(),
      noJpCache,
      baseCostEx,
      gate,
    );
    const safeP = ROUTE_PROFILES[0];
    const minP = ROUTE_PROFILES[1];
    if (safeP !== undefined && minP !== undefined) {
      const noJpAnchor = solveHypergraphPolicy(
        noJpGraph,
        minClicksProf,
        finisher,
        0,
        0,
        baseCostEx,
      );
      const runNoJp = (prof: ProfileWeighting, anc?: PolicyEvalOutput) =>
        solveWithStockEquilibrium(
          (unitEx, effGate) =>
            solveProfileWithOptionalGate(
              noJpGraph,
              prof,
              effGate,
              finisher,
              baseCostEx,
              unitEx,
              anc,
            ),
          noJpGraph.startId,
          noJpGraph.freshId,
          baseCostEx,
          chargeInitialBase,
          gate,
          prof.useLagrangianGate,
          priceModel,
          (policyIdx, unitEx) => evaluateFixedPolicyMoney(noJpGraph, policyIdx, finisher, unitEx),
        );
      const noJpSafe = runNoJp(safeP, noJpAnchor);
      const noJpMin = runNoJp(minP);
      const safeTier = classifyRouteGateTier(
        noJpSafe.solved.solution.restartValues[noJpGraph.startId] ?? 0,
        noJpSafe.solved.solution.clickValues[noJpGraph.startId] ?? 0,
        noJpSafe.effectiveGate,
        true,
      ).gateTier;
      const safeFinite = Number.isFinite(noJpSafe.startMoney) && noJpSafe.startMoney < 1e9;
      const minFinite = Number.isFinite(noJpMin.startMoney) && noJpMin.startMoney < 1e9;
      verdictProfile =
        safeFinite &&
        (!minFinite ||
          safeTier !== "infeasible" ||
          noJpSafe.startMoney <= noJpMin.startMoney * 1.15)
          ? "safe_steady"
          : "min_cost";
      verdictProf = verdictProfile === "min_cost" ? minP : safeP;
      const chosen = verdictProfile === "min_cost" ? noJpMin : noJpSafe;
      primaryCost = roundDecimals(chosen.startMoney, 2);
      primaryFreshMoney = chosen.freshMoney;
      const startPi = chosen.solved.solution.policyIdx[noJpGraph.startId] ?? -1;
      verdictStartIsRestart =
        startPi >= 0 && noJpGraph.actionsBySid[noJpGraph.startId]?.[startPi]?.kind === "restart";
    }
  }

  const noJpCache =
    noJpPool === jackpotPool
      ? cache
      : new V2PoolCache(engine, bEntry, ilvl, goalSet, priceModel, noJpPool, {
          catalystRefillCostEx: options?.catalystRefillCostEx,
        });
  const solveSub = (g: PrunedHypergraph, bEx: number) =>
    solveSubGraphCost(g, bEx, verdictProf, minClicksProf, gate, finisher);
  const fracturedComparison: FracturedComparisonInfo | null =
    fracBuyoutEx !== null && fracBuyoutEx > 0
      ? evaluateFracturedBuyoutComparison({
          engine,
          bEntry,
          ilvl,
          goalSet,
          cache: noJpCache,
          priceModel,
          jackpotPool: noJpPool,
          gate,
          fracturedBaseBuyoutEx: fracBuyoutEx,
          fracturedTarget: options?.fracturedTarget,
          solveCraftCostEx: solveSub,
          warnings,
        })
      : null;

  const freshReachable = Number.isFinite(primaryFreshMoney) && primaryFreshMoney < 1e9;
  const msBuyout = options?.magicSeedBuyoutEx ?? null;
  const magicSeedComparison: MagicSeedComparisonInfo | null =
    msBuyout !== null && msBuyout > 0
      ? evaluateMagicSeedComparison({
          engine,
          bEntry,
          ilvl,
          goalSet,
          cache: noJpCache,
          gate,
          magicSeedBuyoutEx: msBuyout,
          normalTotalExpectedEx: freshReachable ? baseCostEx + primaryFreshMoney : null,
          solveCraftCostEx: solveSub,
          warnings,
        })
      : null;

  const verdict = resolveVerdict(
    buyPriceEx,
    primaryCost,
    freshReachable ? primaryFreshMoney : primaryCost,
    startIsNormal,
    verdictStartIsRestart,
    verdictProfile,
    fracturedComparison,
  );
  let buyVsCraft: BuyVsCraftComparison | null = null;
  if ((buyPriceEx !== null && buyPriceEx > 0) || fracturedComparison !== null) {
    if (freshReachable) {
      buyVsCraft = compareBuyVsCraft({
        normalBaseCostEx: baseCostEx,
        normalCraftExpectedCostEx: primaryFreshMoney,
        finishedBuyoutEx: buyPriceEx,
        fracturedBaseBuyoutEx:
          fracturedComparison !== null ? fracturedComparison.fracturedBaseBuyoutEx : null,
        fracturedCraftExpectedCostEx:
          fracturedComparison !== null ? fracturedComparison.craftExpectedCostEx : null,
      });
    } else {
      // Omit only the unreachable craft_from_normal option; still compare quoted alternatives.
      buyVsCraft = buildAltBuyVsCraftWithoutNormal(buyPriceEx, fracturedComparison);
      warnings.push(
        "[buy-vs-craft-no-normal] 当前排除通货约束下从白底起手不可达，已在买成品/分裂底对比中省略白底路线（避免哨兵值污染）。",
      );
    }
  }
  return { buyPriceEx, fracturedComparison, magicSeedComparison, verdict, buyVsCraft };
}

export function buildModelNotes(jackpotPool: CompiledJackpotPool): string[] {
  const notes = [
    "模型期望值说明: 采用 29-bit 有损压缩状态抽象（全局+分侧削切安全位 + 20% heavyPad 非目标池经验折减，精确追踪任意破裂目标位、深渊领主之印与可剥离废亵渎位），不等同于逐词缀全量精确枚举。",
  ];
  if (jackpotPool.valuationSource === "classification_only") {
    notes.push(
      "副产物白名单当前仅启用分类识别（SSOT 不含手填行情价，未折抵期望成本）；如需按假设价折抵，请传 --jackpot-resale <id>=<ex>。",
    );
  } else if (jackpotPool.valuationSource === "user_assumption") {
    notes.push(
      "副产物止盈折抵使用用户假设估值 (user_assumption)，已从买成品/自制 verdict 与 buyVsCraft 裁定中隔离。",
    );
  }
  return notes;
}

export function buildInfeasibleReport(args: {
  readonly patch: string;
  readonly bEntry: BaseItemEntry;
  readonly ilvl: number;
  readonly mustHaveLabels: readonly string[];
  readonly flexibleSummaries: readonly string[];
  readonly gate: HumanGateConfig;
  readonly jackpotPool: CompiledJackpotPool;
  readonly finisherApplied: boolean;
  readonly graph: PrunedHypergraph;
  readonly buyPriceEx: number | null;
  readonly fracturedComparison?: FracturedComparisonInfo | null;
  readonly modelNotes: readonly string[];
  readonly warnings: readonly string[];
  readonly reason: string;
}): SspV2PlanReport {
  return {
    ok: true,
    game: "poe2",
    engine: "ssp_v2",
    patch: args.patch,
    baseType: args.bEntry.name,
    baseSlug: args.bEntry.poe2dbSlug,
    ilvl: args.ilvl,
    mustHaveTargets: args.mustHaveLabels,
    flexibleGoalsSummary: args.flexibleSummaries,
    gateConfig: args.gate,
    jackpotEnabled: args.jackpotPool.enabled,
    jackpotValuationSource: args.jackpotPool.valuationSource,
    finisherApplied: args.finisherApplied,
    feasible: false,
    infeasibleReason: args.reason,
    graphStats: args.graph.stats,
    recommendedProfile: null,
    verdict: "infeasible",
    routes: [],
    buyPriceEx: args.buyPriceEx,
    buyVsCraft: null,
    fracturedComparison: args.fracturedComparison ?? null,
    modelNotes: args.modelNotes,
    warnings: args.warnings,
  };
}
