// SPDX-License-Identifier: GPL-3.0-only
/**
 * CraftSolver v2 (`ssp_v2`) finisher compilation, deterministic xorshift64* route replay,
 * playbook extraction, and explicit risk badge tagging. Pure isomorphic module (0 node:*).
 */

import { PriceBook } from "../price_book.js";
import { roundDecimals, Xorshift64Star } from "../prng.js";
import { AFFINE_INF_COST, type CompiledHyperAction, evaluateAffineMetric } from "./affine_eval.js";
import type { PrunedHypergraph } from "./bidir_graph.js";
import type { HyperedgeAction } from "./hypergraph_actions.js";
import { computeJackpotNetRestartCost } from "./jackpot_whitelist.js";
import { encodeV2State, isGoalSatisfiedV2, popcountBits } from "./state_codec.js";
import type {
  FinisherSpec,
  HumanGateConfig,
  ResolvedGoalSet,
  SspV2MissBranch,
  SspV2PlaybookStep,
  SspV2State,
  StepRiskBadge,
} from "./types.js";

export { type CompiledHyperAction, evaluateAffineMetric };

export interface FinisherParams {
  readonly divineExtraCostEx: number;
  readonly divineExpectedRetries: number;
  readonly divineRollHitProb: number;
  readonly divineUnitCostEx: number;
  readonly corruptCostEx: number;
  readonly corruptSuccessProb: number;
  readonly label: string;
  readonly hasCorruptStep: boolean;
  readonly hasCorruptBrick: boolean;
}

export function compileFinisher(
  finisher: FinisherSpec | null | undefined,
  pb: PriceBook,
): FinisherParams {
  if (finisher === null || finisher === undefined) {
    return {
      divineExtraCostEx: 0,
      divineExpectedRetries: 0,
      divineRollHitProb: 1.0,
      divineUnitCostEx: pb.divineRateEx,
      corruptCostEx: 0,
      corruptSuccessProb: 1.0,
      label: "",
      hasCorruptStep: false,
      hasCorruptBrick: false,
    };
  }
  const divineP =
    finisher.divineRollHitProb !== undefined &&
    finisher.divineRollHitProb > 0 &&
    finisher.divineRollHitProb < 1
      ? finisher.divineRollHitProb
      : 1.0;
  const divineExpectedRetries = divineP < 1.0 ? 1.0 / divineP - 1.0 : 0;
  const divineExtra = divineExpectedRetries * pb.divineRateEx;
  const hasCorruptStep =
    finisher.finalCorruptSuccessProb !== undefined || finisher.finalCorruptCostEx !== undefined;
  const corruptP =
    finisher.finalCorruptSuccessProb !== undefined &&
    finisher.finalCorruptSuccessProb > 0 &&
    finisher.finalCorruptSuccessProb < 1
      ? finisher.finalCorruptSuccessProb
      : 1.0;
  const vaalDefault =
    pb.pricesByKey.get("vaal_orb") ?? PriceBook.build().pricesByKey.get("vaal_orb");
  const corruptCost = hasCorruptStep ? (finisher.finalCorruptCostEx ?? vaalDefault ?? 0) : 0;
  return {
    divineExtraCostEx: divineExtra,
    divineExpectedRetries,
    divineRollHitProb: divineP,
    divineUnitCostEx: pb.divineRateEx,
    corruptCostEx: corruptCost,
    corruptSuccessProb: corruptP,
    label: finisher.label ?? "终局收尾（调Roll/腐化）",
    hasCorruptStep,
    hasCorruptBrick: corruptP < 1.0,
  };
}

export interface ReplayOutcome {
  readonly sortedCosts: readonly number[];
  readonly completedCount: number;
  readonly restartRate: number;
  readonly meanCostEx: number;
  readonly completionRate: number;
}

export function replayRouteMonteCarlo(
  graph: PrunedHypergraph,
  policyIdx: Int32Array,
  moneyValues: Float64Array,
  expectedClicks: number,
  baseCostEx: number,
  chargeInitialBase: boolean,
  finisher: FinisherParams,
  nSims: number,
  seed: number,
): ReplayOutcome {
  const rng = Xorshift64Star.fromSeed(seed === 0 ? 1 : Math.abs(Math.trunc(seed)));
  const runs = Math.max(20, nSims);
  const maxSteps = Math.min(30_000, Math.max(2000, Math.ceil(Math.max(1, expectedClicks) * 12)));
  const completedCosts: number[] = [];
  const allCosts: number[] = [];
  let restarts = 0;
  let completed = 0;
  let sumCompletedCosts = 0;
  let sumAllCosts = 0;

  for (let sim = 0; sim < runs; sim += 1) {
    let cur = graph.startId;
    let total = chargeInitialBase ? baseCostEx : 0;
    let didRestart = false;
    let finished = false;

    for (let step = 0; step < maxSteps; step += 1) {
      if (graph.goalIds.has(cur)) {
        if (finisher.divineRollHitProb < 1.0) {
          const u = Math.max(1e-12, 1.0 - rng.nextFloat());
          const rolls = Math.floor(Math.log(u) / Math.log(1.0 - finisher.divineRollHitProb));
          total += rolls * finisher.divineUnitCostEx;
        }
        total += finisher.corruptCostEx;
        if (!finisher.hasCorruptBrick || rng.nextFloat() <= finisher.corruptSuccessProb) {
          finished = true;
          break;
        }
        cur = graph.freshId;
        total += baseCostEx;
        didRestart = true;
        continue;
      }
      const pi = policyIdx[cur] ?? -1;
      const act = pi >= 0 ? graph.actionsBySid[cur]?.[pi] : undefined;
      if (act === undefined || act.kind === "restart") {
        cur = graph.freshId;
        total += baseCostEx;
        didRestart = true;
        continue;
      }
      total += act.currencyCostEx;
      const r = rng.nextFloat();
      let acc = 0;
      let nextSid = graph.freshId;
      for (const [ns, p] of act.transitions) {
        acc += p;
        if (r <= acc || acc >= 1 - 1e-9) {
          nextSid = graph.stateIndexByCode.get(encodeV2State(ns)) ?? graph.freshId;
          break;
        }
      }
      if (nextSid === graph.freshId && act.replacementReturnProb > 1e-12) {
        const replCondProb =
          act.freshReturnProb > 1e-12
            ? Math.min(1, act.replacementReturnProb / act.freshReturnProb)
            : 1;
        if (replCondProb >= 1 - 1e-12 || rng.nextFloat() <= replCondProb) {
          didRestart = true;
          const uJp = rng.nextFloat();
          let jpMatched = false;
          if (act.jackpotOutcomes !== undefined && act.jackpotOutcomes.length > 0) {
            let jpAcc = 0;
            for (const [p, resale] of act.jackpotOutcomes) {
              jpAcc += p / act.replacementReturnProb;
              if (uJp <= jpAcc) {
                total +=
                  resale > 0
                    ? computeJackpotNetRestartCost(
                        baseCostEx,
                        resale,
                        act.jackpotHaircut,
                        act.jackpotMinNetRestartEx,
                      )
                    : baseCostEx;
                jpMatched = true;
                break;
              }
            }
          } else {
            const jpCondProb = Math.min(1, act.jackpotProb / act.replacementReturnProb);
            if (jpCondProb > 0 && act.jackpotAvgResaleEx > 0 && uJp <= jpCondProb) {
              total += computeJackpotNetRestartCost(
                baseCostEx,
                act.jackpotAvgResaleEx,
                act.jackpotHaircut,
                act.jackpotMinNetRestartEx,
              );
              jpMatched = true;
            }
          }
          if (!jpMatched) {
            total += baseCostEx;
          }
        }
      }
      cur = nextSid;
    }
    if (finished) {
      completed += 1;
      completedCosts.push(total);
      sumCompletedCosts += total;
    } else {
      const rem = moneyValues[cur] ?? 0;
      if (Number.isFinite(rem) && rem < AFFINE_INF_COST / 2) {
        total += rem;
      }
    }
    allCosts.push(total);
    sumAllCosts += total;
    if (didRestart) restarts += 1;
  }
  completedCosts.sort((a, b) => a - b);
  return {
    sortedCosts: completedCosts,
    completedCount: completed,
    restartRate: restarts / runs,
    meanCostEx:
      completedCosts.length > 0 ? sumCompletedCosts / completedCosts.length : sumAllCosts / runs,
    completionRate: completed / runs,
  };
}

function buildStepBadges(
  act: HyperedgeAction,
  gate: HumanGateConfig,
  stockTightOverride: boolean,
): StepRiskBadge[] {
  const badges: StepRiskBadge[] = [];
  if (act.kind === "lever" && act.progressProb > 0 && act.progressProb < gate.stepProbGate) {
    badges.push({
      code: "LOW_PROB_STEP",
      severity: act.progressProb < 0.03 ? "high" : "warning",
      message: `单步推进概率偏低 (${(act.progressProb * 100).toFixed(2)}% < ${(gate.stepProbGate * 100).toFixed(0)}% 风险预警线，注意波动与权重误差)`,
    });
  }
  if (act.confidence === "empirical_estimate") {
    badges.push({
      code: "EMPIRICAL_WEIGHT",
      severity: "warning",
      message: "依赖社区经验估算权重（深渊混合池），实际期望成本可能上下浮动",
    });
  } else if (act.confidence === "unmeasured") {
    badges.push({
      code: "UNMEASURED_WEIGHT",
      severity: "high",
      message: "依赖未实测黑盒权重池，建议优先考虑确定性精华/预兆方案",
    });
  }
  if (act.whittleTieRisk) {
    badges.push({
      code: "WHITTLE_TIE_RISK",
      severity: "high",
      message: "削切预兆存在同最低需求等级平局，有 50% 概率误伤目标词缀",
    });
  }
  if (act.stockTight || stockTightOverride) {
    badges.push({
      code: "STOCK_TIGHT",
      severity: "warning",
      message: act.stockWarning ?? "市集在售库存偏紧，批量消耗可能触发阶梯涨价",
    });
  }
  return badges;
}

function collectMissBranches(
  graph: PrunedHypergraph,
  policyIdx: Int32Array,
  otherPairs: readonly (readonly [SspV2State, number])[],
  isTargetProgress: (ns: SspV2State) => boolean,
): SspV2MissBranch[] {
  const byKey = new Map<string, { outcomeStage: string; prob: number; recoveryAction: string }>();
  for (const [mSt, prob] of otherPairs) {
    if (prob < 1e-4 || isTargetProgress(mSt)) continue;
    const mSid = graph.stateIndexByCode.get(encodeV2State(mSt));
    const mPi = mSid !== undefined ? (policyIdx[mSid] ?? -1) : -1;
    const mAct = mSid !== undefined && mPi >= 0 ? graph.actionsBySid[mSid]?.[mPi] : undefined;
    let outcomeStage: string;
    let recoveryAction: string;
    if (mSid === graph.freshId || mAct === undefined || mAct.kind === "restart") {
      outcomeStage =
        mSid === graph.freshId
          ? "白底重开"
          : `${mSt.rarity} ${mSt.nPref}P/${mSt.nSuff}S${mSt.hasDesecrated && mSt.desecratedJunkSide !== null ? "(废亵渎)" : ""}`;
      recoveryAction = "止损重开（换白底重新起手）";
    } else {
      const om = mAct.omens.length > 0 ? ` + ${mAct.omens.join(" + ")}` : "";
      const descTag = mSt.hasDesecrated && mSt.desecratedJunkSide !== null ? "(废亵渎)" : "";
      outcomeStage = `${mSt.rarity} ${mSt.nPref}P/${mSt.nSuff}S${descTag}`;
      recoveryAction = `${mAct.leverName}${om}`;
    }
    const key = `${outcomeStage}\0${recoveryAction}`;
    const prev = byKey.get(key);
    if (prev !== undefined) {
      prev.prob += prob;
    } else {
      byKey.set(key, { outcomeStage, prob, recoveryAction });
    }
  }
  return [...byKey.values()]
    .sort((a, b) => b.prob - a.prob)
    .slice(0, 4)
    .map((entry) => ({
      outcomeStage: entry.outcomeStage,
      probability: roundDecimals(entry.prob, 4),
      recoveryAction: entry.recoveryAction,
    }));
}

export function extractPlaybookSteps(
  graph: PrunedHypergraph,
  policyIdx: Int32Array,
  stateValues: Float64Array,
  goalSet: ResolvedGoalSet,
  gate: HumanGateConfig,
  finisher: FinisherParams,
  baseStockTight: boolean,
  effBaseCostEx?: number,
  expectedClicks?: number,
  expectedRestarts?: number,
): { readonly steps: SspV2PlaybookStep[]; readonly complete: boolean } {
  const steps: SspV2PlaybookStep[] = [];
  const seen = new Set<number>();
  let cur = graph.startId;
  let hasStochasticBranch = false;
  const isContinuingSid = (sid: number | undefined): boolean => {
    if (sid === undefined) return false;
    if (graph.goalIds.has(sid)) return true;
    const pi = policyIdx[sid] ?? -1;
    return pi >= 0 && graph.actionsBySid[sid]?.[pi]?.kind !== "restart";
  };

  for (let stepIdx = 1; stepIdx <= 12; stepIdx += 1) {
    if (graph.goalIds.has(cur) || seen.has(cur)) break;
    seen.add(cur);
    const curState = graph.states[cur];
    const pi = policyIdx[cur] ?? -1;
    const act = pi >= 0 ? graph.actionsBySid[cur]?.[pi] : undefined;
    if (curState === undefined || act === undefined) break;

    const curHits = popcountBits(curState.hitMask);
    const curMust = popcountBits(curState.hitMask & goalSet.mustHaveMask);
    const isTargetProgress = (ns: typeof curState): boolean =>
      isGoalSatisfiedV2(ns.hitMask, goalSet) ||
      popcountBits(ns.hitMask & goalSet.mustHaveMask) > curMust ||
      popcountBits(ns.hitMask) > curHits ||
      (curState.fracturedTargetIdx < 0 && ns.fracturedTargetIdx >= 0);
    const isStageProgress = (ns: typeof curState): boolean =>
      isTargetProgress(ns) || (curState.rarity === "NORMAL" && ns.rarity === "MAGIC");

    const targetProg = act.transitions.filter(([ns]) => isTargetProgress(ns));
    const prog =
      targetProg.length > 0 ? targetProg : act.transitions.filter(([ns]) => isStageProgress(ns));
    let nextState = act.transitions[0]?.[0];
    let nextProb = act.transitions[0]?.[1] ?? 0;
    if (prog.length > 0) {
      prog.sort((a, b) => {
        const sidA = graph.stateIndexByCode.get(encodeV2State(a[0]));
        const sidB = graph.stateIndexByCode.get(encodeV2State(b[0]));
        const contDiff = (isContinuingSid(sidB) ? 1 : 0) - (isContinuingSid(sidA) ? 1 : 0);
        if (contDiff !== 0) return contDiff;
        const goalDiff =
          (sidB !== undefined && graph.goalIds.has(sidB) ? 1 : 0) -
          (sidA !== undefined && graph.goalIds.has(sidA) ? 1 : 0);
        if (goalDiff !== 0) return goalDiff;
        const vA = sidA !== undefined ? (stateValues[sidA] ?? AFFINE_INF_COST) : AFFINE_INF_COST;
        const vB = sidB !== undefined ? (stateValues[sidB] ?? AFFINE_INF_COST) : AFFINE_INF_COST;
        if (Math.abs(vA - vB) > 1e-3) return vA - vB;
        return b[1] - a[1];
      });
      nextState = prog[0]?.[0];
      nextProb = prog[0]?.[1] ?? 0;
    }
    if (nextState === undefined) break;
    const nextCode = encodeV2State(nextState);
    const nextSid = graph.stateIndexByCode.get(nextCode);

    const otherPairs = act.transitions.filter(([ns]) => encodeV2State(ns) !== nextCode);
    if (
      otherPairs.length > 0 ||
      act.replacementReturnProb > 1e-6 ||
      (act.kind === "lever" && act.progressProb < 1 - 1e-6)
    ) {
      hasStochasticBranch = true;
    }

    const missBranches = collectMissBranches(graph, policyIdx, otherPairs, isTargetProgress);
    const missPairs = otherPairs.filter(([ns]) => {
      const nSid = graph.stateIndexByCode.get(encodeV2State(ns));
      return nSid !== graph.freshId && !isTargetProgress(ns);
    });
    const missPair = missPairs[0];
    let onMiss =
      otherPairs.length === 0
        ? "确定性推进（无失手分支）"
        : act.transitions.every(([ns]) => isTargetProgress(ns))
          ? "全部分支均命中目标（无失手重开）"
          : "止损重开（换白底重新起手）";
    if (missPair !== undefined) {
      const mSid = graph.stateIndexByCode.get(encodeV2State(missPair[0]));
      const mPi = mSid !== undefined ? (policyIdx[mSid] ?? -1) : -1;
      const mAct = mSid !== undefined && mPi >= 0 ? graph.actionsBySid[mSid]?.[mPi] : undefined;
      if (mSid !== graph.freshId && mAct !== undefined && mAct.kind === "lever") {
        const om = mAct.omens.length > 0 ? ` + ${mAct.omens.join(" + ")}` : "";
        const mSt = missPair[0];
        const branchTag = `${mSt.rarity} ${mSt.nPref}P/${mSt.nSuff}S`;
        const extraHint = missPairs.length > 1 ? "；其他失手分支见下方决策树" : "";
        onMiss = `抢救(${branchTag}): ${mAct.leverName}${om}${extraHint}`;
      }
    }

    const newBits = nextState.hitMask & ~curState.hitMask;
    const hitLabels: string[] = [];
    for (let i = 0; i < goalSet.allTargets.length; i += 1) {
      if ((newBits & (1 << i)) !== 0) {
        const lbl = goalSet.allTargets[i]?.label;
        if (lbl !== undefined) hitLabels.push(lbl);
      }
    }

    const restartDisplayCost = effBaseCostEx ?? act.baseCostEx;
    // Show the selected displayed branch's exact transition probability for target-hitting steps,
    // while keeping total `act.progressProb` for 0%-hit prep steps and low-prob risk badges.
    const stepHitProb =
      act.kind === "restart" ? 1.0 : targetProg.length > 0 ? nextProb : act.progressProb;
    steps.push({
      stepIndex: stepIdx,
      stage: `${curState.rarity} (${curState.nPref}P/${curState.nSuff}S)`,
      action: act.leverName,
      omens: act.omens,
      goal: hitLabels.length > 0 ? hitLabels.join(", ") : "推进稀有度/锁词检查点",
      stepCostEx: roundDecimals(
        act.kind === "restart" ? restartDisplayCost : act.currencyCostEx,
        2,
      ),
      hitProbability: roundDecimals(stepHitProb, 6),
      onMiss,
      ...(missBranches.length > 0 ? { missBranches } : {}),
      weightConfidence: act.confidence,
      riskBadges: buildStepBadges(act, gate, baseStockTight && act.kind === "restart"),
    });

    if (nextSid === undefined) break;
    cur = nextSid;
  }

  const reachedGoal = graph.goalIds.has(cur);
  if (reachedGoal && (finisher.divineExtraCostEx > 0 || finisher.hasCorruptStep)) {
    const hasDivine = finisher.divineRollHitProb < 1.0;
    if (hasDivine || finisher.hasCorruptBrick) {
      hasStochasticBranch = true;
    }
    const finBadges: StepRiskBadge[] = [];
    if (finisher.hasCorruptBrick) {
      finBadges.push({
        code: "FINISHER_BRICK_RISK",
        severity: "high",
        message: `终局腐化/圣化存在 ${((1 - finisher.corruptSuccessProb) * 100).toFixed(1)}% 砖掉重开风险`,
      });
    }
    const finHitProb =
      hasDivine && !finisher.hasCorruptStep
        ? finisher.divineRollHitProb
        : finisher.corruptSuccessProb;
    const finGoal =
      hasDivine && finisher.hasCorruptStep
        ? `神圣调Roll(单次 ${(finisher.divineRollHitProb * 100).toFixed(1)}%) + 终局腐化(成功 ${(finisher.corruptSuccessProb * 100).toFixed(1)}%)`
        : hasDivine
          ? `神圣调Roll达成数值阈值（单次命中 ${(finisher.divineRollHitProb * 100).toFixed(1)}%）`
          : "达成数值阈值 / 终局腐化收尾";
    steps.push({
      stepIndex: steps.length + 1,
      stage: "GOAL -> FINISHER",
      action: finisher.label,
      omens: [],
      goal: finGoal,
      stepCostEx: roundDecimals(finisher.divineExtraCostEx + finisher.corruptCostEx, 2),
      hitProbability: roundDecimals(finHitProb, 4),
      onMiss:
        hasDivine && finisher.hasCorruptBrick
          ? "神圣调Roll未达标继续消耗神圣石重Roll；终局腐化砖掉则换白底重新制作"
          : finisher.hasCorruptBrick
            ? "装备砖掉 -> 换白底重新制作"
            : hasDivine
              ? "继续消耗神圣石重Roll"
              : "确定性终局收尾（无砖掉风险）",
      weightConfidence:
        hasDivine || finisher.hasCorruptBrick ? "empirical_estimate" : "exact_deterministic",
      riskBadges: finBadges,
    });
  }
  const linearClickMatch = expectedClicks === undefined || expectedClicks <= steps.length + 0.05;
  const zeroRestarts = expectedRestarts === undefined || expectedRestarts <= 1e-6;
  const complete = reachedGoal && !hasStochasticBranch && linearClickMatch && zeroRestarts;
  return { steps, complete };
}
