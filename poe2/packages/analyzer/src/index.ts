// SPDX-License-Identifier: GPL-3.0-only
// ============================================================================
// Worker Adapter & Version Stamp
// ============================================================================

export {
  createBridgeClientWorkerAdapter,
  createBuildSourceResolver,
  type ExportBuildFromWorkerOptions,
  type ExportedBuildData,
  ensureCodeAndXml,
  exportBuildFromWorker,
  extractNotesFromXmlFallback,
  parseBuildInfoFromXml,
  resolveFullPoe2BuildSource,
} from "./bridge_adapter.js";
export {
  augmentPostLoadFixups,
  type BridgeLoadClient,
  type BridgeLoadWithFixupsResult,
  buildLoadFixupExtras,
  computeTreeDisconnectedFixup,
  detectNonShamanBondedFromXml,
  mergeUniqueWarnings,
  runBridgeLoadWithFixups,
} from "./load_fixups.js";
export {
  cxToCraftPriceBook,
  findRepoSsotFile,
  loadCraftEngineFromDir,
  loadCraftJackpotWhitelistFromFile,
  loadRelicPoolFromFile,
  loadRuneInstillCatalogFromDir,
  loadTrade2MetaBundleFromDir,
  loadWaystoneBricksFromFile,
  resolveDefaultLeagueFromMetaDir,
  type SsotFixtureFile,
} from "./ssot_loaders.js";
export { buildVersionStamp, TARGET_GAME_PATCH } from "./version_stamp.js";
export {
  type AnalyzerWorker,
  createInMemorySlotHistory,
  createTransportWorkerAdapter,
  makeNoOpError,
  roundTo,
  type SlotHistoryAdapter,
} from "./worker_adapter.js";

// ============================================================================
// Core Build Inspection (`summary`, `notes`, `items`, `skills`, `tree`, `config`, `sets`)
// ============================================================================

export {
  type BuildSetsResult,
  type EvaluateSetSwitchOptions,
  evaluateSetSwitch,
  inspectBuildSets,
  type SetSwitchResult,
  type SetSwitchTargetSpec,
} from "./build_sets.js";
export {
  type BuildConfigResult,
  buildSummary,
  type EquippedItemsResult,
  extractBuildNotes,
  type InspectItemsOptions,
  inspectBaseline,
  inspectBuildConfig,
  inspectEquippedItems,
} from "./inspect.js";
export {
  resolveActiveSkillDetails,
  resolveAllocatedTreeHighlights,
} from "./inspect_details.js";
export {
  type AllocatedTreeResult,
  type InspectSkillsOptions,
  type InspectTreeOptions,
  inspectAllocatedTree,
  inspectSkillGroups,
  type SkillGroupsResult,
} from "./inspect_tree_skills.js";

// ============================================================================
// Deep Audit, 4-Dim Dehydration, #36, #19, #15 & `diagnose`
// ============================================================================

export {
  loadConfigOptionsFromEngine,
  type NativeConfigOptionMeta,
  parseConfigOptionsLuaText,
} from "./audit/config_options.js";
export { diagnoseBuild, runDeepAudit } from "./audit/deep_audit.js";
export {
  auditCampaignQuestRewards,
  auditLineageSupportConflicts,
} from "./audit/l2_quest_lineage.js";
export {
  auditIncursionLimbs,
  compareIncursionLimbs,
  detectQualityBreakpoints,
  evaluateManaSustainabilityCurve,
} from "./audit/mana_limbs.js";
export {
  probeAndTriageRedText,
  triageRedTextProbe,
  triageRedTextWithCookbook,
} from "./audit/red_text.js";
export {
  appendRedTextGateWarningIfNeeded,
  clearSlotRedTextGate,
  ensureSlotRedTextGate,
  markSlotRedTextProbeDegraded,
  RED_TEXT_PROBE_DEGRADED_PREFIX,
  RED_TEXT_PROBE_DEGRADED_WARNING,
  type RedTextGateSlotState,
  recordSlotRedTextAck,
  refreshSlotRedTextGate,
  resolveSlotRedTextGateWarning,
  updateSlotRedTextGate,
} from "./audit/red_text_gate.js";
export { detectWorkerResOverrideLines } from "./audit/res_override.js";
export {
  auditDirtyConfigAttribution,
  auditPaddingEhpSupports,
  evaluateResistancesCapOvercap,
  PADDING_EHP_SUPPORT_GEMS,
} from "./audit/rules.js";

// ============================================================================
// 5-Dim Compare, Tree Diff, Unique Ranker, #37 Ablation & Live Rune/Instill Eval
// ============================================================================

export {
  compareBuilds,
  diffBuilds,
  diffBuildXmls,
  type ResolvedBuildSource,
} from "./compare/compare.js";
export { computeTreeDiff } from "./compare/tree_diff.js";
export {
  ablateItemAffixes,
  generateItemAblationVariants,
  rankUniquesForBuild,
} from "./eval/items_eval.js";
export {
  evaluateInstillsLive,
  evaluateRunesLive,
  parseTooltipMetricDelta,
} from "./eval/live_eval.js";

// ============================================================================
// CoW `what-if` (`equip | tree | skill | config | apply`) + #TG-TS3 `POE2-NO-OP`
// ============================================================================

export type { WhatIfMutationSpec } from "./what_if/spec.js";
export {
  parseConfigValue,
  runWhatIf,
  runWhatIfVariants,
  whatIfApply,
  whatIfConfig,
  whatIfEquip,
  whatIfSkill,
  whatIfTree,
} from "./what_if/what_if.js";

// ============================================================================
// `verify --expect up|down|flat` expectation maths (pure)
// ============================================================================

export {
  DEFAULT_FLAT_TOLERANCE,
  type ExpectationInput,
  type ExpectationOptions,
  type ExpectationOutcome,
  evaluateExpectation,
  PRIMARY_METRIC_ORDER,
  parseExpectation,
  resolveVerifyMetric,
  selectPrimaryMetric,
  type VerifyExpectation,
} from "./verify/expectation.js";

// ============================================================================
// `ablate` — rank what the build loses without each contribution
// ============================================================================

export {
  ABLATE_KINDS,
  type AblateCandidate,
  type AblateKind,
  type AblateMetric,
  type AblateState,
  capCandidates,
  collectCandidates,
  configCandidates,
  gemCandidates,
  isAblateKind,
  isAblateMetric,
  itemCandidates,
  nodeCandidates,
} from "./ablate/candidates.js";
export {
  ABLATE_SKIP_RATIO_LIMIT,
  type AblateOptions,
  type AblateReport,
  runAblate,
} from "./ablate/index.js";
export {
  type AblateCoverage,
  type AblateMeasurement,
  type AblatePair,
  type AblateRow,
  coverageOf,
  DPS_METRIC_KEYS,
  EHP_METRIC_KEYS,
  type HonestyFlags,
  honestyFlags,
  pairCombinations,
  pairInteractions,
  rankMeasurements,
  readDpsDelta,
  readEhpDelta,
} from "./ablate/rank.js";

// ============================================================================
// #14 Anti-1.0 Special Jewel Radar & #23/#18 Buy-vs-Craft / Craft For-Slot
// ============================================================================

export {
  type BuyVsCraftOrchestratorReport,
  type CraftBaseQuoteRarity,
  type CraftForSlotReport,
  type CraftSlotCandidateBundle,
  optimizeCraftForSlot,
  orchestrateBuyVsCraft,
  type SecurableMarketPricer,
  type SecurablePriceQuote,
  type SecurableQuoteFlexGroup,
  type SecurableQuoteRequest,
} from "./craft_orchestrator.js";
export {
  orchestrateCraftV2,
  type V1ComparisonSnapshot,
} from "./craft_v2_orchestrator.js";
export {
  assessRingListings,
  RING_MEDIAN_PRICE_FACTOR,
  RING_MIN_COMPARABLE_SELLERS,
  type RingStats,
  readRingStats,
  resolveRingFloors,
} from "./eval/ring_upgrade.js";
export {
  computeShortestPathHops,
  discoverRuntimeTreeTopology,
  findNodesInRadius,
  JEWEL_RADIUS_SIZES,
  type JewelTradeQueryDescriptor,
  parseTreeTopologyFromLua,
  SPECIAL_JEWEL_FAMILIES,
  type SpecialJewelFamily,
  scanSpecialJewelRadar,
} from "./jewel/radar.js";
export { topologyToTreeGraph } from "./jewel/solver_graph.js";
