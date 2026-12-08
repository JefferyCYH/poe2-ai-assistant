// SPDX-License-Identifier: GPL-3.0-only
/**
 * CraftSolver v2 (`ssp_v2`) standalone domain contracts & default human-ergonomic gates.
 * Pure isomorphic module (0 node:* imports, 0 coupling to legacy `mdp/*`).
 */

import type { TargetQueryInput } from "../pool/target_resolver.js";
import type { PriceBook } from "../price_book.js";
import type {
  AffixSide,
  BuyVsCraftComparison,
  CraftingState,
  TargetSpec,
  WeightConfidence,
} from "../types.js";

/** Non-unique crafting rarity supported by CraftSolver v2 (`ssp_v2`). */
export type SspV2Rarity = "NORMAL" | "MAGIC" | "RARE";

/**
 * 2-bit whittling relation encoded in the 22-bit compressed state:
 * - 0: no junk mods present (whittling would hit a target mod)
 * - 1: strictly lower-reqLevel junk mod exists -> Omen of Whittling is 100% safe on junk
 * - 2: lowest reqLevel is tied between junk and target -> collateral risk
 * - 3: lowest reqLevel is strictly a target mod -> Omen of Whittling guarantees self-brick
 */
export type WhittleSafetyCode = 0 | 1 | 2 | 3;

export interface SspV2State {
  readonly rarity: SspV2Rarity;
  /** Up to 8 tracked target / flexible candidate bits [0..255]. */
  readonly hitMask: number;
  readonly nPref: number;
  readonly nSuff: number;
  readonly whittleState: WhittleSafetyCode;
  /**
   * Per-side safe-whittle bitmask: bit 0 = prefix junk strictly below prefix targets, bit 1 = suffix
   * junk strictly below suffix targets (a tie does not set the bit). Drives the
   * `Omen of Whittling` + `Sinistral/Dextral Erasure` hyperedges in `appendPerSideWhittleActions`.
   */
  readonly sideWhittleMask?: number | undefined;
  /** Whether an existing junk affix belongs to a heavy-weight pool family (weight >= 2000). */
  readonly heavyPad: boolean;
  readonly hasCrafted: boolean;
  /** Whether the item currently bears `Mark of the Abyssal Lord` (Essence of the Abyss; next Bone replaces it with 0% collateral risk). */
  readonly hasAbyssMark?: boolean | undefined;
  readonly hasDesecrated: boolean;
  /** When `hasDesecrated` is true and the desecrated affix is non-target junk, records its side for Omen of Light removal. */
  readonly desecratedJunkSide?: AffixSide | null | undefined;
  /** Target index [0..7] locked by Fracturing Orb, or -1 if unfractured. */
  readonly fracturedTargetIdx: number;
}

export interface FlexibleGoalGroupInput {
  readonly candidates: readonly TargetQueryInput[];
  readonly minCount: number;
}

export interface GoalSetInput {
  readonly mustHave: readonly TargetQueryInput[];
  readonly flexibleGroups?: readonly FlexibleGoalGroupInput[] | undefined;
  /** Optional minimum open prefix slots required in the goal state (e.g. 1 for leaving room for a later craft). */
  readonly minOpenPrefixes?: number | undefined;
  /** Optional minimum open suffix slots required in the goal state. */
  readonly minOpenSuffixes?: number | undefined;
}

export interface ResolvedFlexibleGroup {
  readonly candidateIndices: readonly number[];
  readonly minCount: number;
}

export interface ResolvedGoalSet {
  /** Unified indexed target specs (max 8 entries: mustHave indices followed by flexible candidates). */
  readonly allTargets: readonly TargetSpec[];
  readonly mustHaveMask: number;
  readonly flexibleGroups: readonly ResolvedFlexibleGroup[];
  readonly minOpenPrefixes?: number | undefined;
  readonly minOpenSuffixes?: number | undefined;
}

export interface HumanGateConfig {
  /** Display-only single-step low-probability risk warning threshold (default 0.10 = 10%). */
  readonly stepProbGate: number;
  /** Retained for config compatibility (Pareto pruning replaces Top-K hard truncation). */
  readonly minFallbackActionsPerState: number;
  /** Primary (best) ergonomic budget for expected restarts per finished item (default 30). */
  readonly maxExpectedRestarts: number;
  /** Primary (best) ergonomic budget for expected total currency clicks (default 150). */
  readonly maxExpectedClicks: number;
  /** Secondary (fallback) ergonomic budget for expected restarts when primary is infeasible (default 100). */
  readonly secondaryMaxExpectedRestarts?: number | undefined;
  /** Secondary (fallback) ergonomic budget for expected clicks when primary is infeasible (default 1000). */
  readonly secondaryMaxExpectedClicks?: number | undefined;
}

export const DEFAULT_V2_GATE_CONFIG: HumanGateConfig = {
  stepProbGate: 0.1,
  minFallbackActionsPerState: 3,
  maxExpectedRestarts: 30,
  maxExpectedClicks: 150,
  secondaryMaxExpectedRestarts: 100,
  secondaryMaxExpectedClicks: 1000,
} as const;

export interface FinisherSpec {
  /**
   * Probability a single Divine Orb roll lands inside the desired value threshold (0 < p <= 1).
   * Counts expected retry rolls (`1 / p - 1`) before hitting the threshold; `1` adds 0 retries.
   */
  readonly divineRollHitProb?: number | undefined;
  /** Survival/success probability of a final Vaal Corruption / Sanctification step (0 < p <= 1). */
  readonly finalCorruptSuccessProb?: number | undefined;
  /**
   * Currency cost of one corruption/sanctification attempt in Ex.
   * Defaults to the `vaal_orb` quote (or 0.5 Ex fallback); pass explicitly for Sanctification.
   */
  readonly finalCorruptCostEx?: number | undefined;
  /** Label shown in the final playbook step. */
  readonly label?: string | undefined;
}

export interface JackpotWhitelistEntry {
  readonly id: string;
  readonly baseSlugs: readonly string[];
  readonly label: string;
  readonly minRarity: "MAGIC" | "RARE";
  readonly requiredFamilies: readonly string[];
  readonly matchMode: "all" | "any";
  readonly maxDisplayTier: number;
  /** Optional user-supplied resale assumption in Ex; omitted in classification-only SSOT assets. */
  readonly estimatedResaleEx?: number | undefined;
}

export type JackpotValuationSource = "none" | "classification_only" | "user_assumption";

export interface JackpotWhitelistDoc {
  readonly schemaVersion: number;
  readonly patch: string;
  readonly defaultResaleHaircut: number;
  readonly minNetRestartCostEx: number;
  readonly notes: string;
  readonly entries: readonly JackpotWhitelistEntry[];
}

export interface StockDepthEntry {
  /** Number of securable listings currently available on the market. */
  readonly availableStock: number;
  /** Optional higher unit price once demand exceeds the thin-depth threshold. */
  readonly escalatedPriceEx?: number | undefined;
}

export type SspV2ProfileId = "safe_steady" | "min_cost" | "min_clicks";

export type RiskBadgeCode =
  | "LOW_PROB_STEP"
  | "EMPIRICAL_WEIGHT"
  | "UNMEASURED_WEIGHT"
  | "STOCK_TIGHT"
  | "WHITTLE_TIE_RISK"
  | "FINISHER_BRICK_RISK";

export interface StepRiskBadge {
  readonly code: RiskBadgeCode;
  readonly severity: "info" | "warning" | "high";
  readonly message: string;
}

export interface SspV2MissBranch {
  readonly outcomeStage: string;
  readonly probability: number;
  readonly recoveryAction: string;
}

export interface SspV2PlaybookStep {
  readonly stepIndex: number;
  readonly stage: string;
  readonly action: string;
  readonly omens: readonly string[];
  readonly goal: string;
  readonly stepCostEx: number;
  readonly hitProbability: number;
  readonly onMiss: string;
  readonly missBranches?: readonly SspV2MissBranch[] | undefined;
  readonly weightConfidence: WeightConfidence;
  readonly riskBadges: readonly StepRiskBadge[];
}

export type GateTierStatus = "best" | "secondary" | "infeasible";

export interface SspV2RoutePlan {
  readonly profileId: SspV2ProfileId;
  readonly profileLabel: string;
  readonly expectedCostEx: number;
  readonly expectedCostDiv: number | null;
  readonly p50CostEx: number | null;
  readonly p80CostEx: number | null;
  readonly p95CostEx: number | null;
  readonly expectedClicks: number;
  readonly expectedRestarts: number;
  readonly restartRate: number;
  readonly gateTier: GateTierStatus;
  readonly exceedsHumanGate: boolean;
  readonly gateNotes: readonly string[];
  readonly converged: boolean;
  readonly playbookComplete: boolean;
  readonly weightConfidence: WeightConfidence;
  readonly policySteps: readonly SspV2PlaybookStep[];
  readonly riskSummary: readonly StepRiskBadge[];
}

export interface SspV2GraphStats {
  readonly forwardReachableCount: number;
  readonly backwardViableCount: number;
  readonly intersectionStateCount: number;
  readonly prunedDeadEnds: number;
  readonly gatedOutActions: number;
  readonly fallbackExemptStates: number;
  readonly jackpotBranchesActive: number;
  readonly truncated: boolean;
}

export interface FracturedComparisonInfo {
  readonly targetLabel: string;
  readonly selectionMode: "auto_rarest" | "user_specified";
  readonly inGoalSet: boolean;
  readonly fracturedBaseBuyoutEx: number;
  readonly craftExpectedCostEx: number;
  readonly totalExpectedEx: number;
}

export interface MagicSeedComparisonInfo {
  readonly targetLabel: string;
  readonly magicSeedBuyoutEx: number;
  readonly craftExpectedCostEx: number;
  readonly totalExpectedEx: number;
  readonly savesVsNormalEx: number | null;
}

export interface SspV2SolveOptions {
  readonly startingState?: CraftingState | null | undefined;
  readonly priceBook?: PriceBook | null | undefined;
  readonly currencyPricesEx?: Readonly<Record<string, number>> | null | undefined;
  readonly stockDepth?: Readonly<Record<string, StockDepthEntry>> | null | undefined;
  readonly excluded?: readonly string[] | null | undefined;
  readonly baseCostEx?: number | undefined;
  readonly baseStockCount?: number | null | undefined;
  readonly buyPriceEx?: number | null | undefined;
  readonly fracturedBaseBuyoutEx?: number | null | undefined;
  readonly fracturedTarget?: TargetQueryInput | null | undefined;
  readonly magicSeedBuyoutEx?: number | null | undefined;
  readonly gateConfig?: Partial<HumanGateConfig> | undefined;
  readonly finisher?: FinisherSpec | null | undefined;
  readonly jackpotWhitelist?: JackpotWhitelistDoc | null | undefined;
  /** User-supplied resale assumptions keyed by whitelist entry id; rejected if whitelist is absent. */
  readonly jackpotResaleOverridesEx?: Readonly<Record<string, number>> | null | undefined;
  readonly enableJackpot?: boolean | undefined;
  /**
   * Ex cost charged per Catalysing Exaltation for refilling 20% Catalyst Quality (default
   * `DEFAULT_CATALYST_REFILL_COST_EX`; Catalysts have no PriceBook quote).
   */
  readonly catalystRefillCostEx?: number | undefined;
  readonly nSims?: number | undefined;
  readonly seed?: number | undefined;
}

export interface SspV2PlanReport {
  readonly ok: true;
  readonly game: "poe2";
  readonly engine: "ssp_v2";
  readonly patch: string;
  readonly baseType: string;
  readonly baseSlug: string;
  readonly ilvl: number;
  readonly mustHaveTargets: readonly string[];
  readonly flexibleGoalsSummary: readonly string[];
  readonly gateConfig: HumanGateConfig;
  readonly jackpotEnabled: boolean;
  readonly jackpotValuationSource: JackpotValuationSource;
  readonly finisherApplied: boolean;
  readonly feasible: boolean;
  readonly infeasibleReason: string | null;
  readonly graphStats: SspV2GraphStats;
  readonly recommendedProfile: SspV2ProfileId | null;
  readonly verdict: "craft" | "buy" | "stop_loss_restart" | "infeasible";
  readonly routes: readonly SspV2RoutePlan[];
  readonly buyPriceEx: number | null;
  readonly buyVsCraft: BuyVsCraftComparison | null;
  readonly fracturedComparison: FracturedComparisonInfo | null;
  readonly magicSeedComparison?: MagicSeedComparisonInfo | null | undefined;
  readonly modelNotes: readonly string[];
  readonly warnings: readonly string[];
}
