// SPDX-License-Identifier: GPL-3.0-only
/**
 * @pob4agents/craft — Pure Isomorphic PoE2 0.5.5+ Crafting Engine, Trilingual ItemDocument Parser,
 * Bellman MDP Solver, Workload S1 Reference Engine, and Legal-ilvl Sweetspot Solver.
 *
 * ZERO `node:*` imports in `src/**`. Pass parsed `CraftingDataCatalog` payloads into constructors.
 */

import { AppError, EXIT_CODES, err } from "@pob4agents/core";
import type { CraftCaseSpec, CraftSolver, CraftTargetMod } from "./types.js";

// ============================================================================
// Phase 0 Backward-Compatible Exports
// ============================================================================

export function normalizeCraftTargets(targets: readonly CraftTargetMod[]): CraftTargetMod[] {
  const seen = new Set<string>();
  const normalized: CraftTargetMod[] = [];
  for (const target of targets) {
    const trimmedId = target.modId.trim();
    if (trimmedId.length === 0) {
      continue;
    }
    const key = `${target.slot}:${trimmedId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const entry: CraftTargetMod =
      target.minTier !== undefined
        ? { modId: trimmedId, slot: target.slot, minTier: target.minTier }
        : { modId: trimmedId, slot: target.slot };
    normalized.push(entry);
  }
  return normalized.sort((a, b) => a.modId.localeCompare(b.modId));
}

export function createSkeletonCraftSolver(): CraftSolver {
  return {
    solve(spec: CraftCaseSpec) {
      return err(
        new AppError(
          "POE2-NOT-IMPLEMENTED",
          "NotImplemented",
          `Craft MDP solver is scheduled for Wave 1B (caseId=${spec.caseId})`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    },
  };
}

// ============================================================================
// Domain Types & State Helpers
// ============================================================================

export { CrossGameBaseError, RemovedLeverError, UnknownBaseError } from "./rules/errors.js";
export {
  craftingModFromEntry,
  createCraftingState,
  hasAbyssMark,
  hasCraftedMod,
  hasDesecratedMod,
  hasFracturedCraftedMod,
  withFracturedMod,
} from "./rules/state_helpers.js";
export type {
  ActionEval,
  AffixSide,
  AffixSlot,
  BaseItemEntry,
  BaseResolutionResult,
  BuyVsCraftComparison,
  BuyVsCraftOption,
  BuyVsCraftVerdict,
  CraftBoundaryDisclosure,
  CraftCaseSpec,
  CraftingMod,
  CraftingState,
  CraftPlan,
  CraftPolicyStep,
  CraftRealm,
  CraftSolveResult,
  CraftSolver,
  CraftStructuredWarning,
  CraftTargetMod,
  ItemCategory,
  ItemRarity,
  LeverEntry,
  ModDomain,
  ModEntry,
  PolicyStep,
  StaleBaseWarning,
  TargetSpec,
  WeightConfidence,
  WhittlingReport,
  WhittlingTarget,
} from "./types.js";

// ============================================================================
// Catalog Schemas, PRNG & Han Folding
// ============================================================================

export type {
  CraftingDataCatalog,
  CraftL10nRawData,
  ModWeightOverride,
  RawClassEntry,
  RawClassPools,
  RawModEntry,
  RawModsViewData,
  WeightsOverridesData,
  WorkloadCraftCase,
  WorkloadCraftCasesDoc,
  WorkloadCraftTarget,
  WorkloadSolveResult,
} from "./catalog/schemas.js";
export { parseCraftingDataCatalog, parseWorkloadCraftCasesDoc } from "./catalog/schemas.js";

export { roundDecimals, Xorshift64Star } from "./prng.js";

// ============================================================================
// Base Catalog, Localization & Data Store
// ============================================================================

export type {
  SpecialBaseSpec,
  TriRealmBaseEntry,
  UniqueTabletMeta,
} from "./catalog/base_catalog.js";

export {
  checkPoe1BaseHallucination,
  getLocalizedBaseName,
  RELIC_BASE_ENTRIES,
  TABLET_BASE_ENTRIES,
  UNIQUE_TABLET_REGISTRY,
} from "./catalog/base_catalog.js";
export type { InspectorSlugIndex } from "./catalog/data_store.js";
export { CraftDataStore } from "./catalog/data_store.js";
export { translateExactZhTarget } from "./catalog/target_aliases.js";

// ============================================================================
// Trilingual ItemDocument Clipboard Parser & Inspector (#12, #34-B1..B6)
// ============================================================================

export type { ItemDocument, ParsedModLine } from "./item/clipboard_parser.js";
export {
  parseItemDocument,
  parseItemDocuments,
  splitClipboardItems,
} from "./item/clipboard_parser.js";

export type {
  BasePoolInspectionReport,
  CraftedSlotSummary,
  InspectedMod,
  ItemInspectionReport,
} from "./item/inspector.js";
export { inspectBasePool, inspectItemText } from "./item/inspector.js";

// ============================================================================
// Mod Pool Engine, Outcomes & Target Resolution
// ============================================================================

export { ModPoolEngine } from "./pool/engine.js";
export type { ParsedOmens } from "./pool/math.js";
export { bossOmenAllowedOnBaseSlug } from "./pool/omen_validation.js";
export {
  buildOmenCatalog,
  OMEN_UNMODELLED_REASONS,
  type OmenCatalogEntry,
  type OmenCatalogSummary,
  summarizeOmenCatalog,
} from "./pool/omens.js";
export type {
  NextStepOutcomesReport,
  OutcomeFamilyEntry,
  OutcomeTierDetail,
} from "./pool/outcomes.js";
export {
  computeMatchedTiersForState,
  computeNextStepOutcomes,
  defaultRarityForLever,
  exactBossOmenUnveilProb,
  exactThreeChoiceUnveilProb,
  exactTwoDrawAddProb,
  filterPoolWithFamilyExemption,
  validateAndParseOmens,
} from "./pool/outcomes.js";
export type { TargetQueryInput } from "./pool/target_resolver.js";

// ============================================================================
// Price Book, #23 Buy-vs-Craft, #17 Sweetspot & MDP Solvers (Workload S1 + Prod)
// ============================================================================

export type { BellmanSolution } from "./mdp/bellman.js";

export type { AddProbSummary, MdpAction, MdpState } from "./mdp/cache.js";
export { createFreshMdpState, PoolStatsCache, resolveBuiltInLever } from "./mdp/cache.js";
export type { PlanCraftOptions } from "./mdp/solver.js";
export { CraftMdpSolver } from "./mdp/solver.js";
export { actionsForMdpState } from "./mdp/transitions.js";
export { solveCraftWorkloadCase } from "./mdp/workload.js";

export type {
  SweetspotDilutionMod,
  SweetspotIlvlPoint,
  SweetspotOptions,
  SweetspotReport,
  SweetspotTargetSummary,
} from "./pool/sweetspot.js";
export { computeIlvlSweetspot } from "./pool/sweetspot.js";
export type {
  BuyVsCraftInput,
  PriceBookBuildOptions,
} from "./price_book.js";
export {
  compareBuyVsCraft,
  DEFAULT_CRAFTING_PRICES_EX,
  DEFAULT_DIVINE_RATE_EX,
  MIN_TRUSTED_VOLUME_DIV,
  PriceBook,
  parseGggCxSnapshot,
  parsePoeNinjaExchangePayload,
} from "./price_book.js";
export {
  CATALYSING_EXALT_WEIGHT_PER_QUALITY,
  CATALYSING_EXALT_WEIGHT_PER_QUALITY_ABOVE_CAP,
  CATALYSING_QUALITY_BASE_CAP,
  CATALYST_REFILL_QUALITY,
  catalysingModWeight,
  catalysingWeightScalar,
  DEFAULT_CATALYST_REFILL_COST_EX,
} from "./rules/catalyst_rules.js";
export type {
  BoneLevelFloors,
  CraftVersionRules,
  DisabledCraftingCurrencyRule,
  SingleItemModCaps,
  TieredOrbFloors,
} from "./rules/version_rules.js";
export {
  AUGMENT_ORB_FLOORS,
  CHAOS_ORB_FLOORS,
  CRAFT_VERSION_RULES,
  EXALT_ORB_FLOORS,
  REGAL_ORB_FLOORS,
  selectBoneTierForIlvl,
  TRANSMUTE_ORB_FLOORS,
} from "./rules/version_rules.js";

// ============================================================================
// Standalone Alternative Engine: CraftSolver v2 (`ssp_v2`, zero `mdp/*` coupling)
// Minimal public surface consumed by `@pob4agents/analyzer` & `@pob4agents/pob2-cli`.
// ============================================================================

export {
  type CraftEmulateActionInput,
  type CraftEmulateHistoryEntry,
  type CraftEmulateHoverReport,
  type CraftEmulateSession,
  type EmulateHoverRemovableMod,
  emulateApply,
  emulateDeserialize,
  emulateHover,
  emulateSerialize,
  emulateStart,
} from "./playbook/emulator.js";
export {
  type CraftPlaybookSpec,
  type CraftPlaybookStepSpec,
  type CraftPlaybookVerifyReport,
  type PlaybookLegalityIssue,
  type PlaybookStepAttribution,
  verifyCraftPlaybook,
} from "./playbook/playbook_verifier.js";
export {
  type ParseJackpotWhitelistOptions,
  parseJackpotWhitelistDoc,
} from "./ssp_v2/jackpot_whitelist.js";
export { evaluateMagicSeedComparison, type MagicSeedEvalInput } from "./ssp_v2/magic_seed.js";
export { CraftSspV2Solver } from "./ssp_v2/ssp_solver.js";
export { resolveGoalSet } from "./ssp_v2/state_codec.js";
export {
  DEFAULT_V2_GATE_CONFIG,
  type FinisherSpec,
  type FlexibleGoalGroupInput,
  type FracturedComparisonInfo,
  type GoalSetInput,
  type HumanGateConfig,
  type JackpotWhitelistDoc,
  type MagicSeedComparisonInfo,
  type SspV2MissBranch,
  type SspV2PlanReport,
  type SspV2ProfileId,
  type SspV2RoutePlan,
  type SspV2SolveOptions,
  type StockDepthEntry,
} from "./ssp_v2/types.js";
