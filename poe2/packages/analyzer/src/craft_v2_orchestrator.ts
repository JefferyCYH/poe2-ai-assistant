// SPDX-License-Identifier: GPL-3.0-only
/**
 * Standalone L2 orchestrator for CraftSolver v2 (`ssp_v2`).
 * Completely decoupled from legacy `craft_orchestrator.ts` so v1 remains untouched,
 * while supporting live securable market pricing, stock depth injection, and optional
 * side-by-side `v1 vs v2` A/B benchmarking in real environments.
 */

import { GAME_ID } from "@pob4agents/core";
import {
  CraftMdpSolver,
  type CraftPlan,
  CraftSspV2Solver,
  type FinisherSpec,
  type GoalSetInput,
  type HumanGateConfig,
  type JackpotWhitelistDoc,
  type ModPoolEngine,
  PriceBook,
  resolveGoalSet,
  type SspV2PlanReport,
  type StockDepthEntry,
  type TargetQueryInput,
} from "@pob4agents/craft";
import { TRADE2_LOCKED_STATUS, type Trade2AuthTier, type Trade2Realm } from "@pob4agents/schema";
import type {
  CraftBaseQuoteRarity,
  SecurableMarketPricer,
  SecurablePriceQuote,
  SecurableQuoteFlexGroup,
  SecurableQuoteRequest,
} from "./craft_orchestrator.js";
import { roundTo } from "./worker_adapter.js";

export interface V1ComparisonSnapshot {
  readonly expectedCostEx: number;
  readonly p50CostEx: number;
  readonly p80CostEx: number;
  readonly p95CostEx: number;
  readonly restartRate: number;
  readonly mdpStatesSolved: number;
  readonly recommendation: CraftPlan["recommendation"];
  readonly stepCount: number;
  readonly deltaExpectedExVsV2Recommended: number;
}

export interface CraftV2OrchestratorInput {
  readonly engine: ModPoolEngine;
  readonly baseName: string;
  readonly ilvl: number;
  readonly goalSet: GoalSetInput;
  readonly startingState?: Parameters<CraftSspV2Solver["planCraftV2"]>[3] extends infer O
    ? O extends { readonly startingState?: infer S }
      ? S
      : never
    : never;
  readonly realm?: Trade2Realm | undefined;
  readonly pricer?: SecurableMarketPricer | undefined;
  readonly priceBook?: PriceBook | undefined;
  readonly stockDepth?: Readonly<Record<string, StockDepthEntry>> | null | undefined;
  readonly baseCostEx?: number | undefined;
  readonly baseRarity?: CraftBaseQuoteRarity | undefined;
  readonly baseStockCount?: number | null | undefined;
  readonly buyPriceEx?: number | null | undefined;
  readonly fracturedBaseBuyoutEx?: number | null | undefined;
  readonly fracturedTarget?: TargetQueryInput | null | undefined;
  readonly magicSeedBuyoutEx?: number | null | undefined;
  readonly gateConfig?: Partial<HumanGateConfig> | undefined;
  readonly finisher?: FinisherSpec | null | undefined;
  readonly jackpotWhitelist?: JackpotWhitelistDoc | null | undefined;
  readonly jackpotResaleOverridesEx?: Readonly<Record<string, number>> | null | undefined;
  readonly enableJackpot?: boolean | undefined;
  /** Ex cost of one 20% Catalyst Quality refill charged on Catalysing Exaltation steps. */
  readonly catalystRefillCostEx?: number | undefined;
  readonly compareWithV1?: boolean | undefined;
  readonly nSims?: number | undefined;
  readonly seed?: number | undefined;
}

export interface CraftV2OrchestratorReport {
  readonly ok: true;
  readonly game: "poe2";
  readonly engine: "ssp_v2";
  readonly securableLocked: true;
  readonly authTier: Trade2AuthTier;
  readonly plan: SspV2PlanReport;
  readonly finishedQuote: SecurablePriceQuote | null;
  readonly normalBaseQuote: SecurablePriceQuote | null;
  readonly v1Comparison: V1ComparisonSnapshot | null;
  readonly warnings: readonly string[];
}

const RANGE_OR_NUM_RE = /\(\s*(-?\d+(?:\.\d+)?)\s*[-–]\s*(-?\d+(?:\.\d+)?)\s*\)|(-?\d+(?:\.\d+)?)/g;

function extractStatMinRoll(statText: string): number | undefined {
  // Use the primary stat line so multi-line hybrid/Alloy mods never average numbers across lines
  const primaryLine =
    statText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s.length > 0) ?? statText;
  const mins: number[] = [];
  RANGE_OR_NUM_RE.lastIndex = 0;
  let m = RANGE_OR_NUM_RE.exec(primaryLine);
  while (m !== null) {
    const raw = m[1] ?? m[3];
    if (raw !== undefined) {
      const val = Number(raw);
      if (Number.isFinite(val)) mins.push(Math.abs(val));
    }
    m = RANGE_OR_NUM_RE.exec(primaryLine);
  }
  if (mins.length === 0) return undefined;
  if (mins.length === 2 && /\badds\b.*\bto\b/i.test(primaryLine)) {
    return Math.floor(((mins[0] ?? 0) + (mins[1] ?? 0)) / 2);
  }
  return mins[0];
}

function minAcceptedRollForTarget(spec: {
  readonly matchingEntries: readonly { readonly statText: string }[];
}): number | undefined {
  let minVal: number | undefined;
  for (const entry of spec.matchingEntries) {
    const roll = extractStatMinRoll(entry.statText);
    if (roll !== undefined && roll > 0 && (minVal === undefined || roll < minVal)) {
      minVal = roll;
    }
  }
  return minVal;
}

function buildQuoteTargetInputs(resolvedGoal: ReturnType<typeof resolveGoalSet>): {
  readonly targetLabelsForQuote: readonly string[];
  readonly targetMinThresholds: readonly (number | undefined)[];
  readonly flexGroupsForQuote: readonly SecurableQuoteFlexGroup[];
} {
  const targetLabelsForQuote = resolvedGoal.mustHaveLabels;
  const targetMinThresholds: Array<number | undefined> = [];
  for (let i = 0; i < resolvedGoal.resolved.allTargets.length; i += 1) {
    if ((resolvedGoal.resolved.mustHaveMask & (1 << i)) === 0) continue;
    const spec = resolvedGoal.resolved.allTargets[i];
    targetMinThresholds.push(spec !== undefined ? minAcceptedRollForTarget(spec) : undefined);
  }
  const flexGroupsForQuote: SecurableQuoteFlexGroup[] = resolvedGoal.resolved.flexibleGroups
    .map((grp) => {
      const targets: string[] = [];
      const minThresholds: Array<number | undefined> = [];
      for (const idx of grp.candidateIndices) {
        const spec = resolvedGoal.resolved.allTargets[idx];
        if (spec === undefined || spec.label.length === 0) continue;
        targets.push(spec.label);
        minThresholds.push(minAcceptedRollForTarget(spec));
      }
      return { minCount: grp.minCount, targets, minThresholds };
    })
    .filter((grp) => grp.targets.length > 0);
  return { targetLabelsForQuote, targetMinThresholds, flexGroupsForQuote };
}

function snapshotGoalInput(goalSet: GoalSetInput): GoalSetInput {
  return {
    mustHave: [...goalSet.mustHave],
    ...(goalSet.flexibleGroups !== undefined
      ? {
          flexibleGroups: goalSet.flexibleGroups.map((g) => ({
            ...g,
            candidates: [...g.candidates],
          })),
        }
      : {}),
    ...(goalSet.minOpenPrefixes !== undefined ? { minOpenPrefixes: goalSet.minOpenPrefixes } : {}),
    ...(goalSet.minOpenSuffixes !== undefined ? { minOpenSuffixes: goalSet.minOpenSuffixes } : {}),
  };
}

function runOptionalV1Comparison(
  input: CraftV2OrchestratorInput,
  goalSnapshot: GoalSetInput,
  baseEntry: ReturnType<ModPoolEngine["resolveBase"]>,
  pb: PriceBook,
  baseCostEx: number,
  buyPriceEx: number | null,
  plan: SspV2PlanReport,
  warnings: string[],
): V1ComparisonSnapshot | null {
  if (input.compareWithV1 !== true || !plan.feasible) return null;
  const hasFlex = (goalSnapshot.flexibleGroups?.length ?? 0) > 0;
  const hasFinisher = input.finisher !== undefined && input.finisher !== null;
  if (goalSnapshot.mustHave.length === 0 || hasFlex || hasFinisher) {
    warnings.push(
      "[compare-v1-skipped] v1 仅支持纯刚需目标且不支持弹性终点圈(--flex)或终局收尾，为避免不同口径误导已跳过 v1 对照。",
    );
    return null;
  }
  if (plan.jackpotValuationSource === "user_assumption") {
    warnings.push(
      "[compare-v1-skipped] v2 当前启用了自定义副产物止盈抵扣(--jackpot-resale)，而 v1 不含副产物折抵，为避免跨口径对比误导已跳过 v1 对照；如需同口径对比请移除 --jackpot-resale 后重跑。",
    );
    return null;
  }
  try {
    const solverV1 = new CraftMdpSolver(input.engine);
    const v1Plan = solverV1.planCraft(baseEntry, input.ilvl, goalSnapshot.mustHave, {
      startingState: input.startingState ?? null,
      priceBook: pb,
      baseCostEx,
      buyPriceEx,
      nSims: input.nSims ?? 600,
      seed: input.seed ?? 42,
    });
    // Legacy v1 always adds baseCostEx once for NORMAL starts even when caller already owns the base;
    // align v1 benchmark cost, percentiles & buy verdict to v2's owned-start basis without modifying legacy mdp/*.
    const ownedNormalOffset =
      input.startingState !== undefined &&
      input.startingState !== null &&
      input.startingState.rarity === "NORMAL"
        ? baseCostEx
        : 0;
    const v1Expected = Math.max(0, v1Plan.expectedCostEx - ownedNormalOffset);
    const v1P50 = Math.max(0, v1Plan.p50CostEx - ownedNormalOffset);
    const v1P80 = Math.max(0, v1Plan.p80CostEx - ownedNormalOffset);
    const v1P95 = Math.max(0, v1Plan.p95CostEx - ownedNormalOffset);
    const v1Recommendation: "craft" | "buy" | "stop_loss_restart" =
      ownedNormalOffset > 0
        ? buyPriceEx !== null && buyPriceEx > 0 && buyPriceEx < v1Expected * 0.95
          ? "buy"
          : "craft"
        : v1Plan.recommendation;
    const v2Primary =
      plan.routes.find((r) => r.profileId === plan.recommendedProfile) ?? plan.routes[0];
    const v2Cost = v2Primary?.expectedCostEx ?? 0;
    return {
      expectedCostEx: roundTo(v1Expected, 2),
      p50CostEx: roundTo(v1P50, 2),
      p80CostEx: roundTo(v1P80, 2),
      p95CostEx: roundTo(v1P95, 2),
      restartRate: roundTo(v1Plan.restartRate, 4),
      mdpStatesSolved: v1Plan.mdpStatesSolved,
      recommendation: v1Recommendation,
      stepCount: v1Plan.policySteps.length,
      deltaExpectedExVsV2Recommended: roundTo(v2Cost - v1Expected, 2),
    };
  } catch (err) {
    warnings.push(
      `[compare-v1-skipped] Legacy v1 comparison unavailable: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

export async function orchestrateCraftV2(
  input: CraftV2OrchestratorInput,
): Promise<CraftV2OrchestratorReport> {
  const baseEntry = input.engine.resolveBase(input.baseName);
  const pb = input.priceBook ?? PriceBook.build();
  const warnings: string[] = [];

  let baseCostEx = input.baseCostEx ?? 2.0;
  let baseStockCount = input.baseStockCount ?? null;
  let buyPriceEx = input.buyPriceEx ?? null;
  let finishedQuote: SecurablePriceQuote | null = null;
  let normalBaseQuote: SecurablePriceQuote | null = null;
  let authTier: Trade2AuthTier = "none";

  // Freeze goalSet snapshot at entry so concurrent caller mutation during async quoting
  // cannot cause finished-item quotes and the solver to evaluate different goals.
  const goalSnapshot = snapshotGoalInput(input.goalSet);
  const resolvedGoal = resolveGoalSet(
    input.engine,
    baseEntry.poe2dbSlug,
    input.ilvl,
    goalSnapshot,
    { maxPrefixes: baseEntry.maxPrefixes, maxSuffixes: baseEntry.maxSuffixes },
  );
  const { targetLabelsForQuote, targetMinThresholds, flexGroupsForQuote } =
    buildQuoteTargetInputs(resolvedGoal);
  const baseRarity: CraftBaseQuoteRarity = input.baseRarity ?? "normal";

  if (input.pricer === undefined && baseRarity !== "normal") {
    const hasStartingState = input.startingState !== undefined && input.startingState !== null;
    warnings.push(
      hasStartingState
        ? `[base-rarity-ignored] --base-rarity ${baseRarity} 仅在配合 --compare-market 查询重开底材参考价时生效；当前未开启 --compare-market，求解仍基于当前物品状态继续。如需查询非白底参考行情请补加 --compare-market，或手动传入 --base-cost <ex>。`
        : `[base-rarity-ignored] --base-rarity ${baseRarity} 仅在配合 --compare-market 查询市集参考价时生效；当前未开启 --compare-market，已按白底起手求解。如需查询非白底参考行情请补加 --compare-market，或手动传入 --base-cost <ex> / 使用 craft next-v2 从已有蓝底继续做装。`,
    );
  }

  if (input.pricer !== undefined) {
    const req: SecurableQuoteRequest = {
      baseName: baseEntry.name,
      ilvl: input.ilvl,
      targets: targetLabelsForQuote,
      ...(targetMinThresholds.length > 0 ? { targetMinThresholds } : {}),
      ...(flexGroupsForQuote.length > 0 ? { flexibleGroups: flexGroupsForQuote } : {}),
      baseRarity,
      requireStatFilters: true,
      realm: input.realm ?? "intl",
      statusOption: TRADE2_LOCKED_STATUS,
    };

    if (typeof input.pricer.quoteNormalBase === "function") {
      try {
        normalBaseQuote = await input.pricer.quoteNormalBase(req);
        authTier = normalBaseQuote.authTier;
        const realTotal = normalBaseQuote.totalListings;
        if (baseRarity === "normal") {
          if (
            input.baseCostEx === undefined &&
            normalBaseQuote.medianEx !== null &&
            normalBaseQuote.medianEx > 0
          ) {
            baseCostEx = normalBaseQuote.medianEx;
          }
          if (
            baseStockCount === null &&
            realTotal !== undefined &&
            realTotal !== null &&
            realTotal >= 0
          ) {
            baseStockCount = realTotal;
          }
        } else if (input.baseCostEx === undefined) {
          const refText =
            normalBaseQuote.medianEx !== null && normalBaseQuote.medianEx > 0
              ? `中位参考价 ${normalBaseQuote.medianEx.toFixed(1)} Ex（${realTotal ?? normalBaseQuote.sampleCount} 条现货）`
              : "暂无有效现货报价";
          warnings.push(
            `[base-rarity-reference] --base-rarity ${baseRarity} 查询结果为非纯白底参考行情（${refText}），未自动注入白底起手成本/库存；如需按此价格建模请显式传入 --base-cost <ex>，或粘贴具体蓝底装备使用 craft next-v2。`,
          );
        }
        if (
          baseRarity === "normal" &&
          normalBaseQuote.degradedReason === undefined &&
          normalBaseQuote.sampleCount === 0 &&
          realTotal === 0
        ) {
          warnings.push(
            `市集当前无 ilvl>=${input.ilvl} 的纯白底 ${baseEntry.name} 现货（total=0），可尝试 --base-rarity magic 或 --base-rarity any 查询蓝底/非暗金底材价。`,
          );
        }
      } catch (err) {
        warnings.push(
          `[craft-v2-degraded] Normal base securable quote failed (${err instanceof Error ? err.message : String(err)}).`,
        );
      }
    }

    // Match compileFinisher's exact corruption & divine predicates
    const hasCorruptFinisher =
      input.finisher !== undefined &&
      input.finisher !== null &&
      (input.finisher.finalCorruptSuccessProb !== undefined ||
        input.finisher.finalCorruptCostEx !== undefined);
    const hasDivineFinisher =
      input.finisher !== undefined &&
      input.finisher !== null &&
      input.finisher.divineRollHitProb !== undefined &&
      input.finisher.divineRollHitProb > 0 &&
      input.finisher.divineRollHitProb < 1;
    if (hasCorruptFinisher) {
      warnings.push(
        "[finished-quote-skipped-corrupt] 终局腐化方案与市集默认未腐化(corrupted=false)成品检索不可比，已跳过自动成品查价；如需对比成品请显式传入同口径 --buy-price <ex>。",
      );
    } else if (hasDivineFinisher) {
      warnings.push(
        "[finished-quote-skipped-divine] 终局神圣石调Roll方案(--divine-prob < 1)的目标数值阈值超出 Trade2 档位下限筛选范围，已跳过自动成品查价；如需对比成品请显式传入同口径 --buy-price <ex>。",
      );
    } else if (targetLabelsForQuote.length > 0 || flexGroupsForQuote.length > 0) {
      try {
        finishedQuote = await input.pricer.quoteFinishedItem(req);
        authTier = finishedQuote.authTier;
        if (
          buyPriceEx === null &&
          finishedQuote.statsFilterApplied === true &&
          finishedQuote.medianEx !== null &&
          finishedQuote.medianEx > 0
        ) {
          buyPriceEx = finishedQuote.medianEx;
        }
        if (
          finishedQuote.statsFilterApplied === true &&
          finishedQuote.degradedReason === undefined &&
          finishedQuote.medianEx === null &&
          finishedQuote.totalListings === 0
        ) {
          warnings.push(
            `市集当前无同时满足全部目标词缀的 ${baseEntry.name} 成品现货（total=0），已保留精确检索链接，未自动覆盖 --buy-price。`,
          );
        }
        if (finishedQuote.degradedReason !== undefined) {
          warnings.push(`Finished item quote degraded (${finishedQuote.degradedReason}).`);
        }
      } catch (err) {
        warnings.push(
          `[craft-v2-degraded] Finished item securable quote failed (${err instanceof Error ? err.message : String(err)}).`,
        );
      }
    }
  }

  const solverV2 = new CraftSspV2Solver(input.engine);
  const plan = solverV2.planCraftV2(baseEntry, input.ilvl, goalSnapshot, {
    startingState: input.startingState,
    priceBook: pb,
    stockDepth: input.stockDepth,
    baseCostEx,
    baseStockCount,
    buyPriceEx,
    fracturedBaseBuyoutEx: input.fracturedBaseBuyoutEx,
    fracturedTarget: input.fracturedTarget,
    magicSeedBuyoutEx: input.magicSeedBuyoutEx,
    gateConfig: input.gateConfig,
    finisher: input.finisher,
    jackpotWhitelist: input.jackpotWhitelist,
    jackpotResaleOverridesEx: input.jackpotResaleOverridesEx,
    enableJackpot: input.enableJackpot,
    catalystRefillCostEx: input.catalystRefillCostEx,
    nSims: input.nSims ?? 600,
    seed: input.seed ?? 42,
  });

  const v1Comparison = runOptionalV1Comparison(
    input,
    goalSnapshot,
    baseEntry,
    pb,
    baseCostEx,
    buyPriceEx,
    plan,
    warnings,
  );

  return {
    ok: true,
    game: GAME_ID,
    engine: "ssp_v2",
    securableLocked: true,
    authTier,
    plan,
    finishedQuote,
    normalBaseQuote,
    v1Comparison,
    warnings: [...new Set([...plan.warnings, ...warnings])],
  };
}
