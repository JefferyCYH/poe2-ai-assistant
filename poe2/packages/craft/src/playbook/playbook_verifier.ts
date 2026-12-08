// SPDX-License-Identifier: GPL-3.0-only
/**
 * Custom Crafting Playbook Monte Carlo Verifier (`pob2 craft verify-playbook`).
 * Statically validates every step's 0.5.5+ legality (removed PoE1 levers, omen pairing,
 * ilvl caps, target resolution) and runs deterministic Xorshift64* Monte Carlo replay
 * with per-step cost attribution. Pure isomorphic module (0 node:*).
 */

import type { ModPoolEngine } from "../pool/engine.js";
import { validateAndParseOmens } from "../pool/outcomes.js";
import { PriceBook } from "../price_book.js";
import { roundDecimals, Xorshift64Star } from "../prng.js";
import { createCraftingState, hasAbyssMark } from "../rules/state_helpers.js";
import type { BaseItemEntry, CraftingState, LeverEntry, TargetSpec } from "../types.js";

export interface CraftPlaybookStepSpec {
  readonly id: string;
  readonly lever: string;
  readonly omens?: readonly string[] | undefined;
  readonly quality?: number | undefined;
  readonly catalyst?: string | undefined;
  readonly targetMods?: readonly string[] | undefined;
  readonly onHit?: string | undefined;
  readonly onMiss?: string | undefined;
  readonly maxAttempts?: number | undefined;
}

export interface CraftPlaybookSpec {
  readonly base: string;
  readonly ilvl: number;
  readonly baseCostEx?: number | undefined;
  readonly goalTargets: readonly string[];
  readonly steps: readonly CraftPlaybookStepSpec[];
}

export interface PlaybookLegalityIssue {
  readonly stepId: string;
  readonly code: string;
  readonly message: string;
}

export interface PlaybookStepAttribution {
  readonly stepId: string;
  readonly lever: string;
  readonly omens: readonly string[];
  readonly avgClicks: number;
  readonly avgCostEx: number;
  readonly costSharePct: number;
}

export interface CraftPlaybookVerifyReport {
  readonly ok: true;
  readonly game: "poe2";
  readonly valid: boolean;
  readonly baseType: string;
  readonly baseSlug: string;
  readonly ilvl: number;
  readonly goalTargets: readonly string[];
  readonly nSims: number;
  readonly seed: number;
  readonly legalityIssues: readonly PlaybookLegalityIssue[];
  readonly expectedCostEx: number | null;
  readonly p50CostEx: number | null;
  readonly p80CostEx: number | null;
  readonly p95CostEx: number | null;
  readonly expectedClicks: number | null;
  readonly expectedRestarts: number | null;
  readonly completionRate: number;
  readonly restartRate: number;
  readonly perStepAttribution: readonly PlaybookStepAttribution[];
  readonly warnings: readonly string[];
}

interface CompiledStep {
  readonly spec: CraftPlaybookStepSpec;
  readonly lever: LeverEntry;
  readonly omens: readonly string[];
  readonly stepCostEx: number;
  readonly desiredModIds: ReadonlySet<string>;
  readonly stepTargetSpecs: readonly TargetSpec[];
  readonly onHit: string;
  readonly onMiss: string;
  readonly maxAttempts: number;
}

function countSatisfiedTargets(state: CraftingState, targets: readonly TargetSpec[]): number {
  let count = 0;
  for (const t of targets) {
    if (state.mods.some((m) => t.matchingModIds.has(m.modId))) count += 1;
  }
  return count;
}

function rarityRank(rarity: CraftingState["rarity"]): number {
  return rarity === "NORMAL" ? 0 : rarity === "MAGIC" ? 1 : 2;
}

function quantile(sorted: readonly number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
  return roundDecimals(sorted[idx] ?? 0, 2);
}

function withStepCatalyst(state: CraftingState, step: CraftPlaybookStepSpec): CraftingState {
  if (step.quality === undefined && step.catalyst === undefined) return state;
  return {
    ...state,
    quality: step.quality ?? state.quality,
    catalystTag: step.catalyst ?? state.catalystTag,
  };
}

function compilePlaybookSteps(
  engine: ModPoolEngine,
  bEntry: BaseItemEntry,
  spec: CraftPlaybookSpec,
  pb: PriceBook,
): {
  readonly goalSpecs: TargetSpec[];
  readonly compiled: CompiledStep[];
  readonly stepIndexById: Map<string, number>;
  readonly issues: PlaybookLegalityIssue[];
} {
  const issues: PlaybookLegalityIssue[] = [];
  if (spec.steps.length === 0) {
    issues.push({ stepId: "root", code: "EMPTY_STEPS", message: "Playbook has no steps." });
  }
  const goalSpecs: TargetSpec[] = [];
  for (const gt of spec.goalTargets) {
    try {
      goalSpecs.push(engine.resolveTarget(bEntry.poe2dbSlug, gt, spec.ilvl));
    } catch (err) {
      issues.push({
        stepId: "root",
        code: "INVALID_GOAL",
        message: `Goal '${gt}': ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
  if (goalSpecs.length === 0) {
    issues.push({
      stepId: "root",
      code: "EMPTY_GOALS",
      message: "Playbook must define at least one resolvable goalTarget.",
    });
  }

  const stepIds = new Set(spec.steps.map((s) => s.id));
  const stepIndexById = new Map<string, number>();
  spec.steps.forEach((s, i) => {
    if (stepIndexById.has(s.id)) {
      issues.push({
        stepId: s.id,
        code: "DUPLICATE_STEP_ID",
        message: `Duplicate step id '${s.id}'.`,
      });
    }
    stepIndexById.set(s.id, i);
  });

  const allGoalModIds = new Set<string>();
  for (const g of goalSpecs) {
    for (const id of g.matchingModIds) allGoalModIds.add(id);
  }

  const compiled: CompiledStep[] = [];
  for (const step of spec.steps) {
    const omens = step.omens ?? [];
    let lever: LeverEntry;
    try {
      lever = engine.resolveLever(step.lever);
    } catch (err) {
      issues.push({
        stepId: step.id,
        code: "INVALID_LEVER",
        message: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    if (lever.maxItemLevel !== null && spec.ilvl > lever.maxItemLevel) {
      issues.push({
        stepId: step.id,
        code: "ILVL_EXCEEDS_LEVER_CAP",
        message: `${lever.name} requires ilvl <= ${lever.maxItemLevel}, but base is ilvl ${spec.ilvl}.`,
      });
    }
    const omenEntries: LeverEntry[] = [];
    let omenValid = true;
    for (const o of omens) {
      try {
        omenEntries.push(engine.resolveLever(o));
      } catch (err) {
        issues.push({
          stepId: step.id,
          code: "INVALID_OMEN",
          message: err instanceof Error ? err.message : String(err),
        });
        omenValid = false;
      }
    }
    if (omenValid) {
      try {
        validateAndParseOmens(lever, omenEntries, bEntry.poe2dbSlug);
      } catch (err) {
        issues.push({
          stepId: step.id,
          code: "INVALID_OMEN_COMBO",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    const onHit = step.onHit ?? "next";
    const onMiss = step.onMiss ?? "loop";
    if (onHit !== "next" && onHit !== "end" && !stepIds.has(onHit)) {
      issues.push({
        stepId: step.id,
        code: "INVALID_JUMP",
        message: `onHit target '${onHit}' does not exist.`,
      });
    }
    if (
      onMiss !== "loop" &&
      onMiss !== "restart" &&
      onMiss !== "next" &&
      onMiss !== "end" &&
      !stepIds.has(onMiss)
    ) {
      issues.push({
        stepId: step.id,
        code: "INVALID_JUMP",
        message: `onMiss target '${onMiss}' does not exist.`,
      });
    }
    const stepTargetSpecs: TargetSpec[] = [];
    const desiredModIds = new Set<string>(allGoalModIds);
    for (const tm of step.targetMods ?? []) {
      try {
        const resolved = engine.resolveTarget(bEntry.poe2dbSlug, tm, spec.ilvl);
        stepTargetSpecs.push(resolved);
        for (const id of resolved.matchingModIds) desiredModIds.add(id);
      } catch (err) {
        issues.push({
          stepId: step.id,
          code: "INVALID_STEP_TARGET",
          message: `targetMod '${tm}': ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    compiled.push({
      spec: step,
      lever,
      omens,
      stepCostEx: pb.actionCost(lever, omenEntries),
      desiredModIds,
      stepTargetSpecs,
      onHit,
      onMiss,
      maxAttempts: Math.max(1, Math.min(200, Math.trunc(step.maxAttempts ?? 40))),
    });
  }
  return { goalSpecs, compiled, stepIndexById, issues };
}

function runPlaybookMonteCarlo(
  engine: ModPoolEngine,
  bEntry: BaseItemEntry,
  ilvl: number,
  baseCostEx: number,
  goalSpecs: readonly TargetSpec[],
  compiled: readonly CompiledStep[],
  stepIndexById: ReadonlyMap<string, number>,
  nSims: number,
  seed: number,
): {
  readonly completedCosts: number[];
  readonly sumAllCost: number;
  readonly totalClicks: number;
  readonly totalRestarts: number;
  readonly runsWithRestart: number;
  readonly completedRuns: number;
  readonly illegalEncountered: number;
  readonly stepClicks: Float64Array;
  readonly stepCosts: Float64Array;
} {
  const rng = Xorshift64Star.fromSeed(seed === 0 ? 1 : Math.abs(Math.trunc(seed)));
  const stepClicks = new Float64Array(compiled.length);
  const stepCosts = new Float64Array(compiled.length);
  const completedCosts: number[] = [];
  let sumAllCost = 0;
  let totalClicks = 0;
  let totalRestarts = 0;
  let runsWithRestart = 0;
  let completedRuns = 0;
  let illegalEncountered = 0;
  const maxStepsPerRun = 2000;

  for (let sim = 0; sim < nSims; sim += 1) {
    let state = createCraftingState(bEntry, ilvl, { rarity: "NORMAL" });
    let runCost = baseCostEx;
    let curIdx = 0;
    let attemptsOnCur = 0;
    let didRestart = false;

    for (let tick = 0; tick < maxStepsPerRun; tick += 1) {
      if (countSatisfiedTargets(state, goalSpecs) >= goalSpecs.length) {
        completedRuns += 1;
        completedCosts.push(runCost);
        break;
      }
      const step = compiled[curIdx];
      if (step === undefined) break;

      const evalState = withStepCatalyst(state, step.spec);
      let isStepLegal = true;
      try {
        engine.evaluateAction(evalState, step.desiredModIds, step.lever.name, step.omens);
      } catch {
        isStepLegal = false;
      }
      if (!isStepLegal) {
        illegalEncountered += 1;
        if (step.onMiss === "restart" || step.onMiss === "loop") {
          state = createCraftingState(bEntry, ilvl, { rarity: "NORMAL" });
          runCost += baseCostEx;
          totalRestarts += 1;
          didRestart = true;
          curIdx = 0;
          attemptsOnCur = 0;
        } else if (step.onMiss === "end") {
          break;
        } else {
          curIdx =
            step.onMiss === "next"
              ? curIdx + 1
              : (stepIndexById.get(step.onMiss) ?? compiled.length);
          attemptsOnCur = 0;
        }
        continue;
      }

      const prevHits =
        step.stepTargetSpecs.length > 0
          ? countSatisfiedTargets(evalState, step.stepTargetSpecs)
          : countSatisfiedTargets(evalState, goalSpecs);
      const prevRank = rarityRank(evalState.rarity);
      const prevAbyss = hasAbyssMark(evalState);
      const nextState = engine.sampleTransition(
        evalState,
        step.lever.name,
        step.omens,
        step.desiredModIds,
        rng,
      );
      runCost += step.stepCostEx;
      stepClicks[curIdx] = (stepClicks[curIdx] ?? 0) + 1;
      stepCosts[curIdx] = (stepCosts[curIdx] ?? 0) + step.stepCostEx;
      totalClicks += 1;
      attemptsOnCur += 1;
      state = nextState;

      if (countSatisfiedTargets(state, goalSpecs) >= goalSpecs.length) {
        completedRuns += 1;
        completedCosts.push(runCost);
        break;
      }

      const nextHits =
        step.stepTargetSpecs.length > 0
          ? countSatisfiedTargets(nextState, step.stepTargetSpecs)
          : countSatisfiedTargets(nextState, goalSpecs);
      const isHit =
        step.stepTargetSpecs.length > 0
          ? nextHits > prevHits
          : nextHits > prevHits ||
            rarityRank(nextState.rarity) > prevRank ||
            (!prevAbyss && hasAbyssMark(nextState));

      if (isHit) {
        if (step.onHit === "end") break;
        curIdx =
          step.onHit === "next" ? curIdx + 1 : (stepIndexById.get(step.onHit) ?? compiled.length);
        attemptsOnCur = 0;
      } else if (attemptsOnCur >= step.maxAttempts || step.onMiss === "restart") {
        state = createCraftingState(bEntry, ilvl, { rarity: "NORMAL" });
        runCost += baseCostEx;
        totalRestarts += 1;
        didRestart = true;
        curIdx = 0;
        attemptsOnCur = 0;
      } else if (step.onMiss === "end") {
        break;
      } else if (step.onMiss !== "loop") {
        curIdx =
          step.onMiss === "next" ? curIdx + 1 : (stepIndexById.get(step.onMiss) ?? compiled.length);
        attemptsOnCur = 0;
      }
    }
    if (didRestart) runsWithRestart += 1;
    sumAllCost += runCost;
  }
  completedCosts.sort((a, b) => a - b);
  return {
    completedCosts,
    sumAllCost,
    totalClicks,
    totalRestarts,
    runsWithRestart,
    completedRuns,
    illegalEncountered,
    stepClicks,
    stepCosts,
  };
}

export function verifyCraftPlaybook(
  engine: ModPoolEngine,
  spec: CraftPlaybookSpec,
  opts?: {
    readonly priceBook?: PriceBook | undefined;
    readonly nSims?: number | undefined;
    readonly seed?: number | undefined;
  },
): CraftPlaybookVerifyReport {
  const pb = opts?.priceBook ?? PriceBook.build();
  const nSims = Math.max(20, Math.min(20_000, Math.trunc(opts?.nSims ?? 1000)));
  const seed = opts?.seed ?? 42;
  const baseCostEx = spec.baseCostEx ?? 2.0;
  const warnings: string[] = [];

  let bEntry: BaseItemEntry;
  try {
    bEntry = engine.resolveBase(spec.base);
  } catch (err) {
    return {
      ok: true,
      game: "poe2",
      valid: false,
      baseType: spec.base,
      baseSlug: "",
      ilvl: spec.ilvl,
      goalTargets: spec.goalTargets,
      nSims,
      seed,
      legalityIssues: [
        {
          stepId: "root",
          code: "UNKNOWN_BASE",
          message: err instanceof Error ? err.message : String(err),
        },
      ],
      expectedCostEx: null,
      p50CostEx: null,
      p80CostEx: null,
      p95CostEx: null,
      expectedClicks: null,
      expectedRestarts: null,
      completionRate: 0,
      restartRate: 0,
      perStepAttribution: [],
      warnings,
    };
  }

  const { goalSpecs, compiled, stepIndexById, issues } = compilePlaybookSteps(
    engine,
    bEntry,
    spec,
    pb,
  );
  if (issues.length > 0) {
    return {
      ok: true,
      game: "poe2",
      valid: false,
      baseType: bEntry.name,
      baseSlug: bEntry.poe2dbSlug,
      ilvl: spec.ilvl,
      goalTargets: goalSpecs.map((g) => g.label),
      nSims,
      seed,
      legalityIssues: issues,
      expectedCostEx: null,
      p50CostEx: null,
      p80CostEx: null,
      p95CostEx: null,
      expectedClicks: null,
      expectedRestarts: null,
      completionRate: 0,
      restartRate: 0,
      perStepAttribution: [],
      warnings,
    };
  }

  const sim = runPlaybookMonteCarlo(
    engine,
    bEntry,
    spec.ilvl,
    baseCostEx,
    goalSpecs,
    compiled,
    stepIndexById,
    nSims,
    seed,
  );
  const meanCost =
    sim.completedCosts.length > 0
      ? sim.completedCosts.reduce((acc, v) => acc + v, 0) / sim.completedCosts.length
      : sim.sumAllCost / nSims;
  const totalStepCostSum = sim.stepCosts.reduce((acc, v) => acc + v, 0);
  const perStepAttribution: PlaybookStepAttribution[] = compiled.map((step, i) => ({
    stepId: step.spec.id,
    lever: step.lever.name,
    omens: step.omens,
    avgClicks: roundDecimals((sim.stepClicks[i] ?? 0) / nSims, 2),
    avgCostEx: roundDecimals((sim.stepCosts[i] ?? 0) / nSims, 2),
    costSharePct:
      totalStepCostSum > 0
        ? roundDecimals(((sim.stepCosts[i] ?? 0) / totalStepCostSum) * 100, 1)
        : 0,
  }));

  if (sim.illegalEncountered > 0) {
    warnings.push(
      `模拟期间有 ${sim.illegalEncountered} 次遇到当前物品状态下步骤不合法（如词缀已满或稀有度不匹配），已按 onMiss 分支回退/重开。`,
    );
  }
  if (sim.completedRuns < nSims) {
    warnings.push(
      `仅 ${sim.completedRuns}/${nSims} 次模拟在 2000 步内达成全部目标（完成率 ${((sim.completedRuns / nSims) * 100).toFixed(1)}%），请检查 onMiss 闭环或放宽 maxAttempts。`,
    );
  }

  return {
    ok: true,
    game: "poe2",
    valid: true,
    baseType: bEntry.name,
    baseSlug: bEntry.poe2dbSlug,
    ilvl: spec.ilvl,
    goalTargets: goalSpecs.map((g) => g.label),
    nSims,
    seed,
    legalityIssues: [],
    expectedCostEx: roundDecimals(meanCost, 2),
    p50CostEx: quantile(sim.completedCosts, 0.5),
    p80CostEx: quantile(sim.completedCosts, 0.8),
    p95CostEx: quantile(sim.completedCosts, 0.95),
    expectedClicks: roundDecimals(sim.totalClicks / nSims, 2),
    expectedRestarts: roundDecimals(sim.totalRestarts / nSims, 2),
    completionRate: roundDecimals(sim.completedRuns / nSims, 4),
    restartRate: roundDecimals(sim.runsWithRestart / nSims, 4),
    perStepAttribution,
    warnings,
  };
}
