// SPDX-License-Identifier: GPL-3.0-only
import { isRecord, isUnknownArray, readOptionalNumber, readStringOr } from "@pob4agents/core";
import { type CompactListingRow, resolveCxCanonicalKey } from "@pob4agents/importers";
import type { Trade2Currency } from "@pob4agents/schema";

export const RING_RESISTS = ["FireResist", "ColdResist", "LightningResist", "ChaosResist"] as const;
const RING_STATS = [...RING_RESISTS, "Str", "Dex", "Int"] as const;
type RingStat = (typeof RING_STATS)[number];
export type RingStats = Partial<Record<RingStat, number>>;

export function readRingStats(raw: unknown): RingStats {
  const values: RingStats = {};
  if (!isRecord(raw)) return values;
  for (const stat of RING_STATS) {
    const value = readOptionalNumber(raw, stat);
    if (value !== undefined) values[stat] = value;
  }
  return values;
}

/** Resist floors default to current effective resists, not to 75 or uncapped resistance. */
export function resolveRingFloors(baseline: RingStats, requested: RingStats): RingStats | null {
  const floors: RingStats = { ...requested };
  for (const stat of RING_RESISTS) {
    const floor = requested[stat] ?? baseline[stat];
    if (floor === undefined) return null;
    floors[stat] = floor;
  }
  return floors;
}

interface RingPolicy {
  readonly budget: number;
  readonly currency: Trade2Currency;
  readonly floors: RingStats;
  readonly minDpsPct: number;
  readonly minEhpPct: number;
}

function candidateOutcome(engine: Record<string, unknown>, policy: RingPolicy) {
  const after = readRingStats(engine.after);
  const dpsPct = readOptionalNumber(engine, "dpsPct");
  const ehpPct = readOptionalNumber(engine, "ehpPct");
  const scoreDelta = readOptionalNumber(engine, "scoreDelta");
  const violations: string[] = [];
  if (engine.valid !== true)
    violations.push(readStringOr(engine, "reason") || "not_verified_by_pob");
  for (const stat of RING_STATS) {
    const floor = policy.floors[stat];
    const value = after[stat];
    if (floor !== undefined) {
      if (value === undefined) violations.push(`${stat}:missing`);
      else if (value < floor) violations.push(`${stat}:${value}<${floor}`);
    }
  }
  if (dpsPct === undefined) violations.push("dps_missing");
  else if (dpsPct < policy.minDpsPct) violations.push("dps_below_minimum");
  if (ehpPct === undefined) violations.push("ehp_missing");
  else if (ehpPct < policy.minEhpPct) violations.push("ehp_below_minimum");
  if (scoreDelta === undefined || scoreDelta <= 0 || !((dpsPct ?? 0) > 0 || (ehpPct ?? 0) > 0)) {
    violations.push("no_positive_upgrade");
  }
  return {
    after,
    dpsPct: dpsPct ?? null,
    ehpPct: ehpPct ?? null,
    scoreDelta: scoreDelta ?? null,
    violations,
  };
}

interface ComparableRing {
  readonly id: string;
  readonly baseType: string;
  readonly rarity: string;
  readonly corrupted: boolean;
  readonly seller: string;
  readonly price: number | null;
  readonly scoreDelta: number | null;
  readonly violations: readonly string[];
}

export const RING_MIN_COMPARABLE_SELLERS = 3;
export const RING_MEDIAN_PRICE_FACTOR = 0.9;

function comparableQuote(
  candidate: ComparableRing,
  rows: readonly ComparableRing[],
  budget: number,
) {
  const bySeller = new Map<string, number>();
  const score = candidate.scoreDelta;
  if (
    candidate.seller &&
    candidate.baseType &&
    candidate.rarity &&
    score !== null &&
    score > 0 &&
    candidate.violations.length === 0
  ) {
    for (const row of rows) {
      if (
        row.id === candidate.id ||
        !row.seller ||
        row.seller === candidate.seller ||
        row.baseType !== candidate.baseType ||
        row.rarity !== candidate.rarity ||
        row.corrupted !== candidate.corrupted ||
        row.violations.length !== 0 ||
        row.price === null ||
        row.scoreDelta === null ||
        row.scoreDelta < score * 0.8 ||
        row.scoreDelta > score * 1.25
      )
        continue;
      bySeller.set(row.seller, Math.min(row.price, bySeller.get(row.seller) ?? row.price));
    }
  }
  const prices = [...bySeller.values()].sort((a, b) => a - b);
  const count = prices.length;
  if (count < RING_MIN_COMPARABLE_SELLERS) return { count, median: null, maxSuggestedPrice: null };
  const lo = prices[Math.floor((count - 1) / 2)];
  const hi = prices[Math.floor(count / 2)];
  if (lo === undefined || hi === undefined) return { count, median: null, maxSuggestedPrice: null };
  const median = lo + (hi - lo) / 2;
  // Round down; a displayed cap must never exceed the actual cap or budget.
  const cap = Math.min(budget, median * RING_MEDIAN_PRICE_FACTOR);
  return { count, median, maxSuggestedPrice: Math.floor(cap * 10_000) / 10_000 };
}

export function assessRingListings(
  listings: readonly CompactListingRow[],
  engineRows: unknown,
  policy: RingPolicy,
) {
  const byId = new Map<string, Record<string, unknown>>();
  if (isUnknownArray(engineRows)) {
    for (const row of engineRows) {
      if (isRecord(row) && typeof row.id === "string") byId.set(row.id, row);
    }
  }
  const assessed = listings.map((listing) => {
    const result = candidateOutcome(byId.get(listing.id) ?? {}, policy);
    if (listing.rarity.toLowerCase() !== "rare") result.violations.push("not_rare");
    const amount = listing.priceAmount;
    const price =
      amount !== null &&
      Number.isFinite(amount) &&
      amount > 0 &&
      resolveCxCanonicalKey(listing.priceCurrency) === resolveCxCanonicalKey(policy.currency)
        ? amount
        : null;
    if (price === null) result.violations.push("price_missing_or_wrong_currency");
    else if (price > policy.budget) result.violations.push("over_budget");
    const { accountKey, id, baseType, rarity, corrupted, name, goldFee, mods } = listing;
    return {
      id,
      baseType,
      rarity,
      corrupted,
      name,
      goldFee,
      mods,
      price,
      seller: accountKey === id ? "" : accountKey,
      ...result,
    };
  });
  return assessed
    .map(({ seller, ...row }) => {
      const quote = comparableQuote({ seller, ...row }, assessed, policy.budget);
      const buy =
        row.price !== null &&
        quote.maxSuggestedPrice !== null &&
        row.price <= quote.maxSuggestedPrice;
      return { ...row, quote, buy };
    })
    .sort(
      (a, b) =>
        Number(b.buy) - Number(a.buy) ||
        Number(a.violations.length > 0) - Number(b.violations.length > 0) ||
        (b.scoreDelta ?? 0) - (a.scoreDelta ?? 0) ||
        (a.price ?? Number.MAX_VALUE) - (b.price ?? Number.MAX_VALUE),
    );
}
