// SPDX-License-Identifier: GPL-3.0-only
/**
 * CraftSolver v2 (`ssp_v2`) standalone multi-criteria Hypergraph SSP solver.
 * Solves 3 orthogonal route profiles (`safe_steady`, `min_cost`, `min_clicks`) over the
 * bidirectionally pruned hypergraph with affine restart-cycle elimination.
 * Pure isomorphic module (0 node:* imports, 0 coupling to `mdp/*`).
 */

import type { ModPoolEngine } from "../pool/engine.js";
import type { PriceBook } from "../price_book.js";
import { percentileSorted, roundDecimals } from "../prng.js";
import { lowestConfidence } from "../rules/state_helpers.js";
import type { BaseItemEntry, WeightConfidence } from "../types.js";
import {
  buildBidirectionalHypergraph,
  collectInitialWarnings,
  type PrunedHypergraph,
} from "./bidir_graph.js";
import {
  buildBuyVsCraftOutcome,
  buildInfeasibleReport,
  buildModelNotes,
  evaluateFracturedBuyoutComparison,
} from "./fractured_buyout.js";
import { compileJackpotPoolForBase } from "./jackpot_whitelist.js";
import {
  classifyRouteGateTier,
  type PolicyEvalOutput,
  solveWithStockEquilibrium,
} from "./lagrangian_dual.js";
import type { OrderBookPriceModel } from "./orderbook_prices.js";
import { buildPlanContext } from "./plan_context.js";
import {
  compileFinisher,
  extractPlaybookSteps,
  type FinisherParams,
  replayRouteMonteCarlo,
} from "./playbook_replay.js";
import {
  evaluateFixedPolicyMoney,
  type ProfileWeighting,
  ROUTE_PROFILES,
  SSP_INF_COST,
  solveProfileWithOptionalGate,
} from "./policy_eval.js";
import { V2PoolCache } from "./pool_cache.js";
import { craftingStateToV2State, createFreshV2State, validateNSims } from "./state_codec.js";
import type {
  GoalSetInput,
  HumanGateConfig,
  ResolvedGoalSet,
  RiskBadgeCode,
  SspV2PlanReport,
  SspV2ProfileId,
  SspV2RoutePlan,
  SspV2SolveOptions,
  StepRiskBadge,
} from "./types.js";

interface BuiltProfileResult {
  readonly route: SspV2RoutePlan;
  readonly freshMoney: number;
  readonly startActionIsRestart: boolean;
  readonly evalOutput: PolicyEvalOutput;
}

function buildRouteForProfile(
  profile: ProfileWeighting,
  graph: PrunedHypergraph,
  bEntry: BaseItemEntry,
  goalSet: ResolvedGoalSet,
  gate: HumanGateConfig,
  finisher: FinisherParams,
  priceModel: OrderBookPriceModel,
  pb: PriceBook,
  baseCostEx: number,
  startIsNormal: boolean,
  nSims: number,
  seed: number,
  warnings: string[],
  minClicksAnchor?: PolicyEvalOutput,
): BuiltProfileResult {
  const eq = solveWithStockEquilibrium(
    (unitEx, effGate) =>
      solveProfileWithOptionalGate(
        graph,
        profile,
        effGate,
        finisher,
        baseCostEx,
        unitEx,
        minClicksAnchor,
      ),
    graph.startId,
    graph.freshId,
    baseCostEx,
    startIsNormal,
    gate,
    profile.useLagrangianGate,
    priceModel,
    (policyIdx, unitEx) => evaluateFixedPolicyMoney(graph, policyIdx, finisher, unitEx),
  );
  const sol = eq.solved.solution;
  const baseStockEval = eq.finalBaseEval;
  if (baseStockEval.stockWarning !== null) {
    const tagged = `[${profile.id}] ${baseStockEval.stockWarning}`;
    if (!warnings.includes(tagged)) warnings.push(tagged);
  }
  const startPi = sol.policyIdx[graph.startId] ?? -1;
  const startAct = startPi >= 0 ? graph.actionsBySid[graph.startId]?.[startPi] : undefined;
  const startActionIsRestart = startAct?.kind === "restart";

  const startMoney = eq.startMoney;
  const freshMoney = eq.freshMoney;
  const expClicks = sol.clickValues[graph.startId] ?? 0;
  const expRestarts = sol.restartValues[graph.startId] ?? 0;
  const routeFinite =
    Number.isFinite(startMoney) &&
    startMoney < FEASIBLE_COST_CAP &&
    (!finisher.hasCorruptBrick || (Number.isFinite(freshMoney) && freshMoney < FEASIBLE_COST_CAP));
  const replay = routeFinite
    ? replayRouteMonteCarlo(
        graph,
        sol.policyIdx,
        sol.moneyValues,
        expClicks,
        baseStockEval.unitCostEx,
        startIsNormal,
        finisher,
        nSims,
        seed,
      )
    : {
        sortedCosts: [],
        completedCount: 0,
        restartRate: 0,
        meanCostEx: startMoney,
        completionRate: 0,
      };

  const { gateTier, gateNotes } = classifyRouteGateTier(
    expRestarts,
    expClicks,
    eq.effectiveGate,
    profile.useLagrangianGate,
  );

  const playbook = extractPlaybookSteps(
    graph,
    sol.policyIdx,
    sol.moneyValues,
    goalSet,
    gate,
    finisher,
    baseStockEval.stockTight,
    baseStockEval.unitCostEx,
    expClicks,
    expRestarts,
  );
  const steps = playbook.steps;
  const badgeMap = new Map<RiskBadgeCode, StepRiskBadge>();
  const confs: WeightConfidence[] = steps.map((s) => s.weightConfidence);
  if (!bEntry.hasMeasuredWeights) confs.push("unmeasured");
  for (const s of steps) {
    for (const b of s.riskBadges) {
      if (!badgeMap.has(b.code)) badgeMap.set(b.code, b);
    }
  }
  if (routeFinite && replay.completedCount === 0) {
    warnings.push(
      `[MC_NO_COMPLETION] 路线 \`${profile.id}\` 蒙特卡洛回放 0/${Math.max(20, nSims)} 次样本在步数上限内完结，P50/P80/P95 分位数不可用（null）。`,
    );
  } else if (routeFinite && replay.completionRate < 0.99) {
    warnings.push(
      `[MC_TRUNCATED] 路线 \`${profile.id}\` 蒙特卡洛回放完结率为 ${(replay.completionRate * 100).toFixed(1)}%（存在长尾未完结样本），P50/P80/P95 仅基于已完结样本统计。`,
    );
  }
  if (baseStockEval.stockTight && !badgeMap.has("STOCK_TIGHT")) {
    const stockCap = priceModel.baseStockCount ?? 0;
    badgeMap.set("STOCK_TIGHT", {
      code: "STOCK_TIGHT",
      severity: stockCap === 0 || expRestarts + 1 > stockCap ? "high" : "warning",
      message: baseStockEval.stockWarning ?? "底材在售库存偏紧，批量消耗可能触发阶梯涨价",
    });
  }
  if (!badgeMap.has("STOCK_TIGHT") && priceModel.stockByKey.size > 0) {
    for (const s of steps) {
      for (const nm of [s.action, ...s.omens]) {
        const key = nm
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_|_$/g, "");
        const stEntry = priceModel.stockByKey.get(key);
        if (stEntry !== undefined && expClicks > Math.max(0, stEntry.availableStock * 0.3)) {
          badgeMap.set("STOCK_TIGHT", {
            code: "STOCK_TIGHT",
            severity: expClicks > stEntry.availableStock ? "high" : "warning",
            message: `${nm} 在售库存仅 ${stEntry.availableStock} 件，批量消耗可能触发滑点`,
          });
          break;
        }
      }
      if (badgeMap.has("STOCK_TIGHT")) break;
    }
  }

  return {
    freshMoney,
    startActionIsRestart,
    evalOutput: sol,
    route: {
      profileId: profile.id,
      profileLabel: profile.label,
      expectedCostEx: roundDecimals(startMoney, 2),
      expectedCostDiv: pb.divineRateEx > 0 ? roundDecimals(startMoney / pb.divineRateEx, 3) : null,
      p50CostEx:
        replay.completedCount > 0
          ? roundDecimals(percentileSorted(replay.sortedCosts, 0.5), 2)
          : null,
      p80CostEx:
        replay.completedCount > 0
          ? roundDecimals(percentileSorted(replay.sortedCosts, 0.8), 2)
          : null,
      p95CostEx:
        replay.completedCount > 0
          ? roundDecimals(percentileSorted(replay.sortedCosts, 0.95), 2)
          : null,
      expectedClicks: roundDecimals(expClicks, 1),
      expectedRestarts: roundDecimals(expRestarts, 1),
      restartRate: roundDecimals(replay.restartRate, 4),
      gateTier,
      exceedsHumanGate: gateTier === "infeasible",
      gateNotes,
      converged: sol.converged,
      playbookComplete: playbook.complete,
      weightConfidence: confs.length > 0 ? lowestConfidence(confs) : "unmeasured",
      policySteps: steps,
      riskSummary: [...badgeMap.values()],
    },
  };
}

function solveAllProfiles(
  graph: PrunedHypergraph,
  bEntry: BaseItemEntry,
  goalSet: ResolvedGoalSet,
  gate: HumanGateConfig,
  finisher: FinisherParams,
  priceModel: OrderBookPriceModel,
  pb: PriceBook,
  baseCostEx: number,
  chargeInitialBase: boolean,
  nSims: number,
  seed: number,
  warnings: string[],
): {
  readonly safeProf: ProfileWeighting;
  readonly minCostProf: ProfileWeighting;
  readonly minClicksProf: ProfileWeighting;
  readonly builtByProfile: Readonly<Record<SspV2ProfileId, BuiltProfileResult>>;
  readonly routes: SspV2RoutePlan[];
} {
  const safeProf = ROUTE_PROFILES[0];
  const minCostProf = ROUTE_PROFILES[1];
  const minClicksProf = ROUTE_PROFILES[2];
  if (safeProf === undefined || minCostProf === undefined || minClicksProf === undefined) {
    throw new Error("ROUTE_PROFILES must define safe_steady, min_cost, and min_clicks.");
  }
  const run = (prof: ProfileWeighting, anchor?: PolicyEvalOutput): BuiltProfileResult =>
    buildRouteForProfile(
      prof,
      graph,
      bEntry,
      goalSet,
      gate,
      finisher,
      priceModel,
      pb,
      baseCostEx,
      chargeInitialBase,
      nSims,
      seed,
      warnings,
      anchor,
    );
  const minClicksBuilt = run(minClicksProf);
  const minCostBuilt = run(minCostProf);
  const safeBuilt = run(safeProf, minClicksBuilt.evalOutput);
  return {
    safeProf,
    minCostProf,
    minClicksProf,
    builtByProfile: {
      safe_steady: safeBuilt,
      min_cost: minCostBuilt,
      min_clicks: minClicksBuilt,
    },
    routes: [safeBuilt.route, minCostBuilt.route, minClicksBuilt.route],
  };
}

function buildGraphInfeasibleResult(args: {
  readonly engine: ModPoolEngine;
  readonly bEntry: BaseItemEntry;
  readonly ilvl: number;
  readonly goalSet: ResolvedGoalSet;
  readonly mustHaveLabels: readonly string[];
  readonly flexibleSummaries: readonly string[];
  readonly cache: V2PoolCache;
  readonly priceModel: OrderBookPriceModel;
  readonly jackpotPool: ReturnType<typeof compileJackpotPoolForBase>;
  readonly gate: HumanGateConfig;
  readonly finisher: FinisherParams;
  readonly finisherApplied: boolean;
  readonly graph: PrunedHypergraph;
  readonly options: SspV2SolveOptions | undefined;
  readonly modelNotes: readonly string[];
  readonly warnings: string[];
}): SspV2PlanReport {
  const fracBuyoutEx = args.options?.fracturedBaseBuyoutEx ?? null;
  const quotePool =
    args.jackpotPool.valuationSource === "user_assumption"
      ? compileJackpotPoolForBase(null, false, args.bEntry.poe2dbSlug, [], args.goalSet.allTargets)
      : args.jackpotPool;
  const quoteCache =
    quotePool === args.jackpotPool
      ? args.cache
      : new V2PoolCache(
          args.engine,
          args.bEntry,
          args.ilvl,
          args.goalSet,
          args.priceModel,
          quotePool,
          { catalystRefillCostEx: args.options?.catalystRefillCostEx },
        );
  const fracComp =
    fracBuyoutEx !== null && fracBuyoutEx > 0
      ? evaluateFracturedBuyoutComparison({
          engine: args.engine,
          bEntry: args.bEntry,
          ilvl: args.ilvl,
          goalSet: args.goalSet,
          cache: quoteCache,
          priceModel: args.priceModel,
          jackpotPool: quotePool,
          gate: args.gate,
          fracturedBaseBuyoutEx: fracBuyoutEx,
          fracturedTarget: args.options?.fracturedTarget,
          solveCraftCostEx: (fg, fb) => {
            const mp = ROUTE_PROFILES[1];
            if (mp === undefined) return SSP_INF_COST;
            return (
              solveProfileWithOptionalGate(fg, mp, args.gate, args.finisher, fb, fb).solution
                .moneyValues[fg.startId] ?? SSP_INF_COST
            );
          },
          warnings: args.warnings,
        })
      : null;
  const reason = args.graph.stats.truncated
    ? "前向搜索触发 8000 状态截断上限且未抵达目标词缀集合，无法产出可执行方案。"
    : fracComp !== null
      ? fracComp.craftExpectedCostEx <= 1e-6
        ? `常规起手路线在当前可用通货约束下不可达；但所报分裂底 "${fracComp.targetLabel}" 本身已满足目标（底材 ${fracComp.totalExpectedEx.toFixed(1)} Ex）。`
        : `常规起手路线在当前可用通货约束下不可达；但可从分裂底 "${fracComp.targetLabel}" 继续制作达标（底材 ${fracComp.fracturedBaseBuyoutEx.toFixed(1)} + 残余制作 ${fracComp.craftExpectedCostEx.toFixed(1)} = ${fracComp.totalExpectedEx.toFixed(1)} Ex）。`
      : "当前底材、物品等级与可用通货约束下无法抵达目标词缀集合（不可达）。";
  args.warnings.push(`[INFEASIBLE] ${reason}`);
  return buildInfeasibleReport({
    patch: args.engine.patch,
    bEntry: args.bEntry,
    ilvl: args.ilvl,
    mustHaveLabels: args.mustHaveLabels,
    flexibleSummaries: args.flexibleSummaries,
    gate: args.gate,
    jackpotPool: args.jackpotPool,
    finisherApplied: args.finisherApplied,
    graph: args.graph,
    buyPriceEx: args.options?.buyPriceEx ?? null,
    fracturedComparison: fracComp,
    modelNotes: args.modelNotes,
    warnings: args.warnings,
    reason,
  });
}

const FEASIBLE_COST_CAP = 1e9;

function isBuiltFeasible(b: BuiltProfileResult, hasCorruptBrick: boolean): boolean {
  return (
    Number.isFinite(b.route.expectedCostEx) &&
    b.route.expectedCostEx < FEASIBLE_COST_CAP &&
    (!hasCorruptBrick || (Number.isFinite(b.freshMoney) && b.freshMoney < FEASIBLE_COST_CAP))
  );
}

function selectRecommendedProfile(
  builtByProfile: Readonly<Record<SspV2ProfileId, BuiltProfileResult>>,
  hasCorruptBrick: boolean,
): SspV2ProfileId {
  const safeOk = isBuiltFeasible(builtByProfile.safe_steady, hasCorruptBrick);
  const minOk = isBuiltFeasible(builtByProfile.min_cost, hasCorruptBrick);
  if (safeOk && minOk) {
    const sr = builtByProfile.safe_steady.route;
    const mr = builtByProfile.min_cost.route;
    return !sr.exceedsHumanGate || sr.expectedCostEx <= mr.expectedCostEx * 1.15
      ? "safe_steady"
      : "min_cost";
  }
  if (safeOk) return "safe_steady";
  if (minOk) return "min_cost";
  return "min_clicks";
}

export class CraftSspV2Solver {
  readonly engine: ModPoolEngine;

  constructor(engine: ModPoolEngine) {
    this.engine = engine;
  }

  planCraftV2(
    base: string | BaseItemEntry,
    ilvl: number,
    goalInput: GoalSetInput,
    options?: SspV2SolveOptions,
  ): SspV2PlanReport {
    const {
      bEntry,
      gate,
      priceBook: pb,
      priceModel,
      callerSuppliedStart,
      goalSet,
      mustHaveLabels,
      flexibleSummaries,
      startCrafting,
      normalPool,
      jackpotPool,
      cache,
      baseCostEx,
    } = buildPlanContext(this.engine, base, ilvl, goalInput, options);

    const startV2 = craftingStateToV2State(startCrafting, goalSet, cache.modWeightsById);
    const graph = buildBidirectionalHypergraph(
      startV2,
      createFreshV2State(),
      cache,
      baseCostEx,
      gate,
    );
    const finisher = compileFinisher(options?.finisher, pb);
    const finisherApplied = finisher.divineExtraCostEx > 0 || finisher.hasCorruptStep;
    const modelNotes = buildModelNotes(jackpotPool);

    const warnings = collectInitialWarnings(pb, bEntry, graph, goalSet, cache, normalPool, ilvl);

    if (graph.goalIds.size === 0) {
      return buildGraphInfeasibleResult({
        engine: this.engine,
        bEntry,
        ilvl,
        goalSet,
        mustHaveLabels,
        flexibleSummaries,
        cache,
        priceModel,
        jackpotPool,
        gate,
        finisher,
        finisherApplied,
        graph,
        options,
        modelNotes,
        warnings,
      });
    }

    const nSims = validateNSims(options?.nSims);
    const seed = options?.seed ?? 42;
    const startIsNormal = startCrafting.rarity === "NORMAL";
    const chargeInitialBase = !callerSuppliedStart && startIsNormal;
    const { safeProf, minCostProf, minClicksProf, builtByProfile, routes } = solveAllProfiles(
      graph,
      bEntry,
      goalSet,
      gate,
      finisher,
      priceModel,
      pb,
      baseCostEx,
      chargeInitialBase,
      nSims,
      seed,
      warnings,
    );

    const feasibleRoutes = [
      builtByProfile.safe_steady,
      builtByProfile.min_cost,
      builtByProfile.min_clicks,
    ]
      .filter((b) => isBuiltFeasible(b, finisher.hasCorruptBrick))
      .map((b) => b.route);
    if (feasibleRoutes.length === 0) {
      return buildGraphInfeasibleResult({
        engine: this.engine,
        bEntry,
        ilvl,
        goalSet,
        mustHaveLabels,
        flexibleSummaries,
        cache,
        priceModel,
        jackpotPool,
        gate,
        finisher,
        finisherApplied,
        graph,
        options,
        modelNotes,
        warnings,
      });
    }
    if (feasibleRoutes.length < routes.length) {
      warnings.push(
        "[PARTIAL_INFEASIBLE] 部分备选路线在当前约束下不可达或未收敛，已从结果中剔除（零 1e12 哨兵泄漏）。",
      );
    }
    if (feasibleRoutes.some((r) => !r.converged)) {
      warnings.push("[POLICY_UNCONVERGED] 部分路线策略迭代触及上限未完全收敛，结果仅供参考。");
    }

    const recommendedProfile = selectRecommendedProfile(builtByProfile, finisher.hasCorruptBrick);
    const primaryBuilt = builtByProfile[recommendedProfile];
    const primaryProf =
      recommendedProfile === "min_cost"
        ? minCostProf
        : recommendedProfile === "min_clicks"
          ? minClicksProf
          : safeProf;
    const { buyPriceEx, fracturedComparison, magicSeedComparison, verdict, buyVsCraft } =
      buildBuyVsCraftOutcome({
        engine: this.engine,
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
        primaryExpectedCostEx: primaryBuilt.route.expectedCostEx,
        primaryFreshMoney: primaryBuilt.freshMoney,
        primaryStartActionIsRestart: primaryBuilt.startActionIsRestart,
        options,
        warnings,
        startV2,
      });

    return {
      ok: true,
      game: "poe2",
      engine: "ssp_v2",
      patch: this.engine.patch,
      baseType: bEntry.name,
      baseSlug: bEntry.poe2dbSlug,
      ilvl,
      mustHaveTargets: mustHaveLabels,
      flexibleGoalsSummary: flexibleSummaries,
      gateConfig: gate,
      jackpotEnabled: jackpotPool.enabled,
      jackpotValuationSource: jackpotPool.valuationSource,
      finisherApplied,
      feasible: true,
      infeasibleReason: null,
      graphStats: graph.stats,
      recommendedProfile,
      verdict,
      routes: feasibleRoutes,
      buyPriceEx,
      buyVsCraft,
      fracturedComparison,
      ...(magicSeedComparison !== null ? { magicSeedComparison } : {}),
      modelNotes,
      warnings,
    };
  }
}
