// SPDX-License-Identifier: GPL-3.0-only

export {
  type FalseFriendRule,
  POE1_ZH_TO_POE2_ALIAS,
  SAME_NAME_FALSE_FRIENDS_POE2,
  VERSION_DRIFT_BLOCKS_POE2,
  type VersionDriftBlockRule,
  ZH_COLLISION_ADVISORIES,
  type ZhCollisionAdvisory,
} from "./advisories.js";
export {
  COOKBOOK_PREFILL_MAX_CHARS,
  decodeCookbookPrefill,
  encodeCookbookPrefill,
} from "./cookbook_prefill.js";
export {
  auditCookbookKnowledge,
  type CookbookBuildSignals,
  type CookbookKnowledgeCoverage,
  EMPTY_COOKBOOK_RUNTIME_BUNDLE,
  type GroundCookbookMatch,
  matchCookbookForBuild,
  queryCookbookEntries,
} from "./cookbook_runtime.js";
export {
  type CookbookOverlapCandidate,
  type CookbookOverlapWarning,
  type CookbookSubmissionErrorCode,
  hasForbiddenSubmissionControlChars,
  hasPrototypePollutionKey,
  validateCookbookSubmissionV2,
} from "./cookbook_submission.js";
export {
  type CookbookValidationIssue,
  isCookbookPatchStale,
  isDenylistedCookbookSourceRef,
  scanCookbookInjection,
  validateCookbookCollection,
  validateCookbookEntry,
} from "./cookbook_validation.js";
export {
  buildFactCardIndex,
  evaluateFactCardAssertionValue,
  FACT_CARD_PROBE_ASSERTIONS,
  type FactCard,
  type FactCardIndex,
  type FactCardProbeAssertion,
  type FactCardProbeComparator,
  type FactCardProbeKind,
  type FactCardProbeOutcome,
  type FactCardProbeRunner,
  type FactCardSelfCheckStatus,
  type GroundQueryResult,
  type GroundVerificationReport,
  getFactCardProbeAssertions,
  parseFactCards,
  type QueryFactCardsOptions,
  queryFactCards,
  type VerifiedFactCardEntry,
  validateFactProvenance,
} from "./fact_cards.js";
export {
  normalizePoe2EquipmentSlot,
  POE1_ONLY_CLASSES,
  POE2_1_0_SHARED_CLASSES,
  POE2_ONLY_CLASSES,
  resolvePoe2SlotName,
  URL_GATE_RULES,
  type UrlGateRule,
  VALID_POE2_EQUIPMENT_SLOTS,
  type ValidateBuildXmlOptions,
  validateBuildXml,
  validateCommand,
  validateUrl,
} from "./gates.js";
export {
  auditFactKnowledge,
  classifyFactProvenance,
  type FactKnowledgeCoverage,
  type FactProvenance,
  type KnowledgeSourceKind,
  type KnowledgeTrust,
  unquotableFactSlugs,
} from "./knowledge_facts.js";
export {
  auditMemory,
  isMemoryStale,
  isQuotable,
  type MemoryAudit,
  type MemoryContext,
  type MemoryEntry,
  type MemoryEvidence,
  type MemorySource,
  type MemorySourceKind,
  type MemoryTrust,
  memoryStaleness,
  parseMemoryStore,
  parsePromotionEvidence,
  selectMemoryForTopic,
  validateMemoryEntry,
} from "./knowledge_memory.js";
export {
  extractScannableItemParts,
  GUARDRAIL_SCOPES,
  type GuardrailScope,
  matchPhraseZh,
  matchWordEn,
  normalizeGuardrailText,
  normalizeZhCompact,
  POB_COLOR_CODE_RE,
  type ScannableItemParts,
  stripPobColorCodes,
  stripScopeSuffix,
} from "./matcher.js";
export {
  DOMAIN_GUARDRAIL_RULES,
  type DomainGuardrailKind,
  type DomainGuardrailRule,
  getGuardrailRulesByKind,
  lookupGuardrailRule,
} from "./policy_rules.js";
export { checkInput, checkInputItemRaw, resolvePoe1ZhAlias } from "./rules.js";
export {
  checkPoe1BaseHallucination,
  detectStaleBase,
  detectStaleBaseInItemText,
  findPoe1OnlyBase,
  POE1_ONLY_BASES,
} from "./stale_base.js";
export {
  POE1_ONLY_TRAPS_FOR_POB2,
  POE2_ONLY_REVERSE_TRAPS_FOR_POB1,
  type TrapRule,
} from "./traps.js";
