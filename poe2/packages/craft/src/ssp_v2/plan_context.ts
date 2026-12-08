// SPDX-License-Identifier: GPL-3.0-only
/**
 * `planCraftV2` prologue: base/goal/goal-slot resolution, price model, jackpot pool and the v2
 * pool cache. Kept in its own module so `ssp_solver.ts` stays inside the code budget and so the
 * catalyst refill cost (and any future cost assumption) is threaded in exactly one place.
 * Pure isomorphic module (0 node:* imports, 0 coupling to `mdp/*`).
 */

import type { ModPoolEngine } from "../pool/engine.js";
import { PriceBook } from "../price_book.js";
import { DEFAULT_CATALYST_REFILL_COST_EX } from "../rules/catalyst_rules.js";
import { cloneCraftingState, createCraftingState } from "../rules/state_helpers.js";
import type { BaseItemEntry, CraftingState, ModEntry } from "../types.js";
import { type CompiledJackpotPool, compileJackpotPoolForBase } from "./jackpot_whitelist.js";
import { OrderBookPriceModel } from "./orderbook_prices.js";
import { V2PoolCache } from "./pool_cache.js";
import { resolveGoalSet, validateStartingStateMatch } from "./state_codec.js";
import {
  DEFAULT_V2_GATE_CONFIG,
  type GoalSetInput,
  type HumanGateConfig,
  type ResolvedGoalSet,
  type SspV2SolveOptions,
} from "./types.js";

export interface PlanContext {
  readonly bEntry: BaseItemEntry;
  readonly gate: HumanGateConfig;
  readonly priceBook: PriceBook;
  readonly priceModel: OrderBookPriceModel;
  readonly callerSuppliedStart: boolean;
  readonly goalSet: ResolvedGoalSet;
  readonly mustHaveLabels: readonly string[];
  readonly flexibleSummaries: readonly string[];
  readonly startCrafting: CraftingState;
  readonly normalPool: readonly ModEntry[];
  readonly jackpotPool: CompiledJackpotPool;
  readonly cache: V2PoolCache;
  readonly baseCostEx: number;
}

export function resolveGateConfig(cfg?: Partial<HumanGateConfig>): HumanGateConfig {
  return {
    stepProbGate: cfg?.stepProbGate ?? DEFAULT_V2_GATE_CONFIG.stepProbGate,
    minFallbackActionsPerState:
      cfg?.minFallbackActionsPerState ?? DEFAULT_V2_GATE_CONFIG.minFallbackActionsPerState,
    maxExpectedRestarts: cfg?.maxExpectedRestarts ?? DEFAULT_V2_GATE_CONFIG.maxExpectedRestarts,
    maxExpectedClicks: cfg?.maxExpectedClicks ?? DEFAULT_V2_GATE_CONFIG.maxExpectedClicks,
    secondaryMaxExpectedRestarts:
      cfg?.secondaryMaxExpectedRestarts ?? DEFAULT_V2_GATE_CONFIG.secondaryMaxExpectedRestarts,
    secondaryMaxExpectedClicks:
      cfg?.secondaryMaxExpectedClicks ?? DEFAULT_V2_GATE_CONFIG.secondaryMaxExpectedClicks,
  };
}

export function buildPlanContext(
  engine: ModPoolEngine,
  base: string | BaseItemEntry,
  ilvl: number,
  goalInput: GoalSetInput,
  options: SspV2SolveOptions | undefined,
): PlanContext {
  const bEntry = typeof base === "string" ? engine.resolveBase(base) : base;
  const gate = resolveGateConfig(options?.gateConfig);
  const priceBook =
    options?.priceBook ??
    PriceBook.build(
      options?.currencyPricesEx,
      options?.excluded !== undefined && options.excluded !== null
        ? { excluded: options.excluded }
        : undefined,
    );
  const priceModel = new OrderBookPriceModel(
    priceBook,
    options?.stockDepth,
    options?.baseStockCount,
  );
  const callerSuppliedStart =
    options?.startingState !== undefined && options.startingState !== null;
  if (callerSuppliedStart) {
    validateStartingStateMatch(options.startingState, bEntry, ilvl);
  }
  const {
    resolved: goalSet,
    mustHaveLabels,
    flexibleSummaries,
  } = resolveGoalSet(engine, bEntry.poe2dbSlug, ilvl, goalInput, {
    maxPrefixes: bEntry.maxPrefixes,
    maxSuffixes: bEntry.maxSuffixes,
  });
  const startCrafting = callerSuppliedStart
    ? cloneCraftingState(options.startingState)
    : createCraftingState(bEntry, ilvl, { rarity: "NORMAL" });
  const normalPool = engine.getModTiers(bEntry.poe2dbSlug, "normal");
  const jackpotPool = compileJackpotPoolForBase(
    options?.jackpotWhitelist,
    options?.enableJackpot === true,
    bEntry.poe2dbSlug,
    normalPool,
    goalSet.allTargets,
    options?.jackpotResaleOverridesEx,
    engine.patch,
  );
  const refill = options?.catalystRefillCostEx;
  const cache = new V2PoolCache(engine, bEntry, ilvl, goalSet, priceModel, jackpotPool, {
    catalystRefillCostEx:
      refill !== undefined && Number.isFinite(refill) && refill >= 0
        ? refill
        : DEFAULT_CATALYST_REFILL_COST_EX,
  });
  return {
    bEntry,
    gate,
    priceBook,
    priceModel,
    callerSuppliedStart,
    goalSet,
    mustHaveLabels,
    flexibleSummaries,
    startCrafting,
    normalPool,
    jackpotPool,
    cache,
    baseCostEx: options?.baseCostEx ?? 2.0,
  };
}
