// SPDX-License-Identifier: GPL-3.0-only
export {
  COMPLEXITY_BUDGET_AUTH,
  COMPLEXITY_BUDGET_GUEST,
  consolidatePseudoStats,
  estimateQueryComplexity,
  MAX_SHARDS_PER_COMMAND,
  PSEUDO_TOTAL_ATTRIBUTES_ID,
  PSEUDO_TOTAL_ELEMENTAL_RESISTANCE_ID,
  prepareDualModeQuery,
  shardCountCandidates,
} from "./complexity.js";
export {
  buildWeightedQueryFromGradients,
  FORBIDDEN_WEIGHTED_STAT_IDS,
  type GradDimEntry,
  type LoadBearingResistDeficit,
  type LoadBearingSlotReport,
  type SlotBuildContext,
  type TradeFocusMode,
} from "./grad_mapper.js";
export {
  assertNoCookieCliArgs,
  createTrade2AuthProvider,
  isAllowedRealmCookieTarget,
  type Trade2AuthProvider,
} from "./live/auth_guard.js";
export {
  type CompactListingRow,
  compactTradeListing,
  computeRobustPriceBand,
  deduplicateListingsByAccount,
  tradeListingToPob2ItemText,
} from "./live/listings_valuation.js";
export {
  type EvaluatedCandidateItem,
  priceSingleItem,
  recommendForSlot,
} from "./live/single_pricer.js";
export {
  type SearchSpecialJewelsResult,
  searchSpecialJewelsLive,
} from "./live/special_jewels_live.js";
export { createTrade2Client, Trade2Client } from "./live/trade2_client.js";
export {
  findPackagedTrade2MetaDir,
  findRepoTrade2MetaDir,
  loadTrade2MetaBundle,
  type RawTrade2RealmDocs,
  readTrade2RealmDocs,
  resolveTrade2MetaFixtureDir,
} from "./meta_store.js";
export {
  buildBasicSecurableQuery,
  buildItemPricerQuery,
  parseItemTextToSecurableQuery,
} from "./query_builders.js";
export {
  applyTradeFilters,
  assertSecurableStatusOnly,
  buildTrade2Shortlink,
  decodeTrade2Shortlink,
  extractWeightedBodyFromPobQuery,
  lockSecurableQuery,
  TRADE2_REALM_HOSTS,
} from "./securable.js";
export {
  type AppraiseReportResult,
  buildAppraiseReport,
  buildShoppingList,
  extractCleanUniqueName,
  type ShoppingGemInput,
  type ShoppingItemInput,
  type ShoppingListInput,
  type ShoppingListResult,
} from "./shopping_list.js";
export {
  buildControlledMetamorphosisQuery,
  buildFromNothingQuery,
  buildMegalomaniacQuery,
  buildQueryFromSpecialJewelDescriptor,
  buildTimeLostJewelQuery,
  buildTimelessJewelQuery,
  isKnownTrade2StatId,
  OFFICIAL_TRADE2_STAT_ID_RE,
  type SpecialJewelTradeDescriptor,
  type SpecialJewelTradeFilterInput,
} from "./special_jewels.js";
export { stripConsumablesFromItemRaw } from "./strip_consumables.js";
