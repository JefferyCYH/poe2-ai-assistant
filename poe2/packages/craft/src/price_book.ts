// SPDX-License-Identifier: GPL-3.0-only
import { isRecord, ownValue } from "@pob4agents/core";

/**
 * Pure isomorphic anti-poisoning crafting price book, GGG CX / poe.ninja JSON parsers,
 * and #23 deterministic Buy-vs-Craft comparison helper (ZERO market arbitrage per B-01~B-05).
 */

import { normKey } from "./catalog/slug_compiler.js";
import { roundDecimals } from "./prng.js";
import type { BuyVsCraftComparison, BuyVsCraftOption, LeverEntry } from "./types.js";

export const MIN_TRUSTED_VOLUME_DIV = 0.08;
export const DEFAULT_DIVINE_RATE_EX = 450.0;

/** Strictly positive Patch 0.5.5 Exalted-equivalent baseline prices. */
export const DEFAULT_CRAFTING_PRICES_EX: Readonly<Record<string, number>> = {
  "Exalted Orb": 1.0,
  "Greater Exalted Orb": 4.5,
  "Perfect Exalted Orb": 38.0,
  "Orb of Transmutation": 0.05,
  "Greater Orb of Transmutation": 0.3,
  "Perfect Orb of Transmutation": 2.5,
  "Orb of Augmentation": 0.05,
  "Greater Orb of Augmentation": 0.3,
  "Perfect Orb of Augmentation": 2.5,
  "Regal Orb": 0.2,
  "Greater Regal Orb": 1.0,
  "Perfect Regal Orb": 6.5,
  "Chaos Orb": 12.0,
  "Greater Chaos Orb": 30.0,
  "Perfect Chaos Orb": 95.0,
  "Orb of Alchemy": 0.25,
  "Orb of Annulment": 18.0,
  "Fracturing Orb": 180.0,
  "Divine Orb": 450.0,
  "Vaal Orb": 0.5,
  "Omen of Sinistral Exaltation": 14.0,
  "Omen of Dextral Exaltation": 14.0,
  "Omen of Greater Exaltation": 22.0,
  "Omen of Catalysing Exaltation": 16.0,
  "Omen of Sinistral Coronation": 6.0,
  "Omen of Dextral Coronation": 6.0,
  "Omen of Sinistral Alchemy": 4.0,
  "Omen of Dextral Alchemy": 4.0,
  "Omen of Sinistral Annulment": 40.0,
  "Omen of Dextral Annulment": 40.0,
  "Omen of Greater Annulment": 45.0,
  "Omen of Sinistral Erasure": 35.0,
  "Omen of Dextral Erasure": 35.0,
  "Omen of Whittling": 140.0,
  "Omen of Sinistral Crystallisation": 32.0,
  "Omen of Dextral Crystallisation": 32.0,
  "Omen of Sinistral Necromancy": 18.0,
  "Omen of Dextral Necromancy": 18.0,
  "Omen of Light": 45.0,
  "Omen of Abyssal Echoes": 55.0,
  "Omen of the Liege": 65.0,
  "Omen of the Blackblooded": 65.0,
  "Omen of the Sovereign": 65.0,
  "Omen of Sanctification": 90.0,
  "Omen of Corruption": 12.0,
  "Gnawed Jawbone": 0.5,
  "Preserved Jawbone": 4.0,
  "Ancient Jawbone": 32.0,
  "Gnawed Rib": 0.5,
  "Preserved Rib": 3.5,
  "Ancient Rib": 28.0,
  "Gnawed Collarbone": 0.8,
  "Preserved Collarbone": 5.0,
  "Ancient Collarbone": 36.0,
  "Preserved Cranium": 8.0,
  "Preserved Vertebrae": 2.0,
  "Altered Collarbone": 60.0,
  "Architect's Orb": 120.0,
  "Kamasa's Orb of Sacrifice": 45.0,
  "Yaomac's Orb of Sacrifice": 45.0,
  "Kopec's Orb of Sacrifice": 45.0,
  "Yugul's Orb of Sacrifice": 45.0,
  "Vaal Catalysing Infuser": 35.0,
  "Blazing Flux": 25.0,
  "Chilling Flux": 25.0,
  "Crackling Flux": 25.0,
  "Void Flux": 25.0,
  "Essence of the Abyss": 45.0,
  "Essence of Horror": 80.0,
  "Essence of Hysteria": 80.0,
  "Essence of Insanity": 80.0,
  "Essence of Delirium": 80.0,
  "Essence of the Breach": 65.0,
};

const TIERED_CHAINS: ReadonlyArray<readonly [string, string, string]> = [
  ["orb_of_transmutation", "greater_orb_of_transmutation", "perfect_orb_of_transmutation"],
  ["orb_of_augmentation", "greater_orb_of_augmentation", "perfect_orb_of_augmentation"],
  ["regal_orb", "greater_regal_orb", "perfect_regal_orb"],
  ["exalted_orb", "greater_exalted_orb", "perfect_exalted_orb"],
  ["chaos_orb", "greater_chaos_orb", "perfect_chaos_orb"],
];

const THIN_BOOK_FLOORS: Readonly<Record<string, number>> = {
  omen_of_the_liege: 25.0,
  omen_of_the_blackblooded: 25.0,
  omen_of_the_sovereign: 25.0,
  omen_of_whittling: 50.0,
  fracturing_orb: 50.0,
};

const CX_ID_TO_KEY: Readonly<Record<string, string>> = {
  exalted: "exalted_orb",
  divine: "divine_orb",
  chaos: "chaos_orb",
  regal: "regal_orb",
  annul: "orb_of_annulment",
  alch: "orb_of_alchemy",
  transmute: "orb_of_transmutation",
  aug: "orb_of_augmentation",
  vaal: "vaal_orb",
};

function thinFloorForKey(key: string): number | null {
  const direct = ownValue(THIN_BOOK_FLOORS, key);
  if (direct !== undefined) return direct;
  if (key.endsWith("_alloy")) return 25.0;
  if (key.startsWith("perfect_essence_of_")) return 15.0;
  return null;
}

function enforceTieredMonotonicity(
  table: Map<string, number>,
  volumesDiv: ReadonlyMap<string, number>,
): void {
  for (const [lowK, midK, highK] of TIERED_CHAINS) {
    const pLow = table.get(lowK);
    let pMid = table.get(midK);
    const pHigh = table.get(highK);
    if (pLow !== undefined && pMid !== undefined && pMid < pLow) {
      if ((volumesDiv.get(midK) ?? 0.0) < 0.5) {
        pMid = roundDecimals(pLow * 1.25, 4);
        table.set(midK, pMid);
      }
    }
    if (pMid !== undefined && pHigh !== undefined && pHigh < pMid) {
      if ((volumesDiv.get(highK) ?? 0.0) < 0.5) {
        table.set(highK, roundDecimals(pMid * 1.5, 4));
      }
    }
  }
}

export interface PriceBookBuildOptions {
  readonly volumesDiv?: Readonly<Record<string, number>>;
  readonly useFallbackPrices?: boolean;
  readonly excluded?: readonly string[];
  readonly sourceSummary?: string;
  readonly extraWarnings?: readonly string[];
}

export class PriceBook {
  readonly pricesByKey: ReadonlyMap<string, number>;
  readonly divineRateEx: number;
  readonly usedFallback: boolean;
  readonly sourceSummary: string;
  readonly excludedKeys: ReadonlySet<string>;
  readonly warnings: readonly string[];

  constructor(
    pricesByKey: ReadonlyMap<string, number>,
    opts?: {
      readonly divineRateEx?: number;
      readonly usedFallback?: boolean;
      readonly sourceSummary?: string;
      readonly excludedKeys?: ReadonlySet<string>;
      readonly warnings?: readonly string[];
    },
  ) {
    this.pricesByKey = pricesByKey;
    this.divineRateEx = opts?.divineRateEx ?? DEFAULT_DIVINE_RATE_EX;
    this.usedFallback = opts?.usedFallback ?? true;
    this.sourceSummary = opts?.sourceSummary ?? "offline_baseline";
    this.excludedKeys = opts?.excludedKeys ?? new Set<string>();
    this.warnings = opts?.warnings ?? [];
  }

  static build(
    currencyPricesEx?: Readonly<Record<string, number>> | null,
    opts?: PriceBookBuildOptions,
  ): PriceBook {
    const useFallback = opts?.useFallbackPrices ?? true;
    const table = new Map<string, number>();
    const warns: string[] = [...(opts?.extraWarnings ?? [])];
    let usedFb = false;

    if (useFallback) {
      for (const [name, val] of Object.entries(DEFAULT_CRAFTING_PRICES_EX)) {
        if (val > 0) table.set(normKey(name), val);
      }
      usedFb =
        currencyPricesEx === undefined ||
        currencyPricesEx === null ||
        Object.keys(currencyPricesEx).length < 10;
    }

    const volMap = new Map<string, number>();
    if (opts?.volumesDiv !== undefined) {
      for (const [k, v] of Object.entries(opts.volumesDiv)) {
        if (Number.isFinite(v)) volMap.set(normKey(k), v);
      }
    }

    if (currencyPricesEx !== undefined && currencyPricesEx !== null) {
      for (const [rawK, rawV] of Object.entries(currencyPricesEx)) {
        const nk = normKey(rawK);
        const key = ownValue(CX_ID_TO_KEY, nk) ?? nk;
        if (!Number.isFinite(rawV) || rawV <= 0.0) {
          warns.push(`Ignored non-positive quote for ${JSON.stringify(rawK)} (${rawV})`);
          continue;
        }
        let price = rawV;
        const vol = volMap.get(key);
        if (vol !== undefined && vol < MIN_TRUSTED_VOLUME_DIV) {
          const floorP = thinFloorForKey(key);
          if (floorP !== null && price < floorP) {
            warns.push(
              `Thin-volume (${vol.toFixed(3)} Div) quote for ${JSON.stringify(rawK)} (${price.toFixed(2)} Ex) clamped to anti-poisoning floor ${floorP.toFixed(2)} Ex`,
            );
            price = floorP;
          }
        }
        table.set(key, price);
      }
    }

    enforceTieredMonotonicity(table, volMap);
    if (!table.has("exalted_orb")) table.set("exalted_orb", 1.0);
    let divRate = table.get("divine_orb") ?? DEFAULT_DIVINE_RATE_EX;
    if (divRate <= 0) divRate = DEFAULT_DIVINE_RATE_EX;

    const excl = new Set<string>();
    for (const x of opts?.excluded ?? []) {
      if (x.trim().length > 0) excl.add(normKey(x));
    }
    const src = opts?.sourceSummary ?? (usedFb ? "offline_baseline" : "live_override");
    return new PriceBook(table, {
      divineRateEx: divRate,
      usedFallback: usedFb,
      sourceSummary: src,
      excludedKeys: excl,
      warnings: warns,
    });
  }

  isExcluded(lever: LeverEntry): boolean {
    if (this.excludedKeys.size === 0) return false;
    return (
      this.excludedKeys.has(lever.leverId) ||
      this.excludedKeys.has(normKey(lever.name)) ||
      this.excludedKeys.has(normKey(lever.category))
    );
  }

  priceOf(lever: LeverEntry, useCategoryFallback = true): number | null {
    const direct = this.pricesByKey.get(lever.leverId) ?? this.pricesByKey.get(normKey(lever.name));
    if (direct !== undefined && direct > 0.0) return direct;
    if (!useCategoryFallback) return null;
    if (lever.category === "essence") {
      if (lever.name.startsWith("Lesser ")) return 0.2;
      if (lever.name.startsWith("Greater ")) return 3.5;
      return 1.0;
    }
    if (lever.category === "perfect_or_corrupted_essence") return 42.0;
    if (lever.category === "alloy") return 55.0;
    if (lever.category === "liquid_emotion") return 15.0;
    return null;
  }

  actionCost(lever: LeverEntry, omens: readonly LeverEntry[], useCategoryFallback = true): number {
    const baseP = this.priceOf(lever, useCategoryFallback);
    if (baseP === null || baseP <= 0.0) {
      throw new Error(
        `Missing positive price for ${JSON.stringify(lever.name)}; refusing to price unknown currencies at 0 Ex.`,
      );
    }
    let total = baseP;
    for (const om of omens) {
      const op = this.priceOf(om, useCategoryFallback);
      if (op === null || op <= 0.0) {
        throw new Error(
          `Missing positive price for ${JSON.stringify(om.name)}; refusing to price unknown currencies at 0 Ex.`,
        );
      }
      total += op;
    }
    return total;
  }
}

/** Parse official unauthenticated GGG Currency Exchange hourly snapshot into `(pricesEx, volumesDiv)`. */
export function parseGggCxSnapshot(
  payload: unknown,
  league?: string,
): { readonly pricesEx: Record<string, number>; readonly volumesDiv: Record<string, number> } {
  if (!isRecord(payload) || !Array.isArray(payload.markets)) {
    return { pricesEx: {}, volumesDiv: {} };
  }
  const pricesEx: Record<string, number> = { exalted_orb: 1.0 };
  const volumesDiv: Record<string, number> = {};
  let divPerEx: number | null = null;

  for (const m of payload.markets) {
    if (!isRecord(m)) continue;
    if (league !== undefined && String(m.league ?? "").toLowerCase() !== league.toLowerCase()) {
      continue;
    }
    const pair = typeof m.market_id === "string" ? m.market_id : "";
    const sepIdx = pair.indexOf("|");
    if (sepIdx < 0) continue;
    const left = pair.slice(0, sepIdx).trim().toLowerCase();
    const right = pair
      .slice(sepIdx + 1)
      .trim()
      .toLowerCase();
    const volObj = isRecord(m.volume_traded) ? m.volume_traded : {};
    const vLeft = typeof volObj[left] === "number" ? volObj[left] : 0;
    const vRight = typeof volObj[right] === "number" ? volObj[right] : 0;
    if (vLeft <= 0 || vRight <= 0) continue;

    if (right === "exalted") {
      const nk = normKey(left);
      const k = ownValue(CX_ID_TO_KEY, nk) ?? nk;
      const ratio = vRight / vLeft;
      pricesEx[k] = ratio;
      if (left === "divine") divPerEx = ratio;
      volumesDiv[k] = vRight / (divPerEx ?? DEFAULT_DIVINE_RATE_EX);
    } else if (left === "exalted") {
      const nk = normKey(right);
      const k = ownValue(CX_ID_TO_KEY, nk) ?? nk;
      const ratio = vLeft / vRight;
      pricesEx[k] = ratio;
      if (right === "divine") divPerEx = ratio;
      volumesDiv[k] = vLeft / (divPerEx ?? DEFAULT_DIVINE_RATE_EX);
    }
  }
  return { pricesEx, volumesDiv };
}

/** Parse a `poe.ninja/poe2` Currency Exchange JSON overview into `(pricesEx, volumesDiv)`. */
export function parsePoeNinjaExchangePayload(
  payload: unknown,
  divineRateEx = DEFAULT_DIVINE_RATE_EX,
): { readonly pricesEx: Record<string, number>; readonly volumesDiv: Record<string, number> } {
  if (!isRecord(payload) || !Array.isArray(payload.lines)) {
    return { pricesEx: {}, volumesDiv: {} };
  }
  const core = isRecord(payload.core) ? payload.core : {};
  const rates = isRecord(core.rates) ? core.rates : {};
  const exPerPrimary =
    typeof rates.exalted === "number" && rates.exalted > 0 ? rates.exalted : divineRateEx;

  const idToName = new Map<string, string>();
  if (Array.isArray(payload.items)) {
    for (const it of payload.items) {
      if (isRecord(it) && typeof it.id === "string" && typeof it.name === "string") {
        idToName.set(it.id, it.name);
      }
    }
  }

  const pricesEx: Record<string, number> = {};
  const volumesDiv: Record<string, number> = {};
  for (const row of payload.lines) {
    if (!isRecord(row) || typeof row.id !== "string") continue;
    const primaryVal = typeof row.primaryValue === "number" ? row.primaryValue : 0;
    if (primaryVal <= 0) continue;
    const exVal = primaryVal * exPerPrimary;
    const volPrimary = typeof row.volumePrimaryValue === "number" ? row.volumePrimaryValue : 0;
    const nk = normKey(row.id);
    const key = ownValue(CX_ID_TO_KEY, nk) ?? nk;
    pricesEx[key] = exVal;
    volumesDiv[key] = volPrimary;
    const named = idToName.get(row.id);
    if (named !== undefined) {
      const nameKey = normKey(named);
      pricesEx[nameKey] = exVal;
      volumesDiv[nameKey] = volPrimary;
    }
  }
  return { pricesEx, volumesDiv };
}

// ============================================================================
// #23 Pure Deterministic Buy-vs-Craft Comparison (ZERO market arbitrage per B-01~B-05)
// ============================================================================

export interface BuyVsCraftInput {
  readonly normalBaseCostEx: number;
  readonly normalCraftExpectedCostEx: number;
  readonly finishedBuyoutEx?: number | null;
  readonly fracturedBaseBuyoutEx?: number | null;
  readonly fracturedCraftExpectedCostEx?: number | null;
}

/**
 * Deterministic comparison of:
 *   1. Buying finished item (`securable` buyout),
 *   2. Buying fractured base + finishing via MDP,
 *   3. Crafting from fresh normal base via MDP.
 * Strictly personal gear acquisition math — ZERO market flipping/arbitrage (B-01~B-05).
 */
export function compareBuyVsCraft(input: BuyVsCraftInput): BuyVsCraftComparison {
  const options: BuyVsCraftOption[] = [
    {
      strategy: "craft_from_normal",
      baseCostEx: roundDecimals(input.normalBaseCostEx, 2),
      craftCostEx: roundDecimals(
        Math.max(0, input.normalCraftExpectedCostEx - input.normalBaseCostEx),
        2,
      ),
      totalExpectedEx: roundDecimals(input.normalCraftExpectedCostEx, 2),
    },
  ];

  if (
    input.fracturedBaseBuyoutEx !== undefined &&
    input.fracturedBaseBuyoutEx !== null &&
    input.fracturedBaseBuyoutEx > 0 &&
    input.fracturedCraftExpectedCostEx !== undefined &&
    input.fracturedCraftExpectedCostEx !== null &&
    input.fracturedCraftExpectedCostEx >= 0
  ) {
    const tot = input.fracturedBaseBuyoutEx + input.fracturedCraftExpectedCostEx;
    options.push({
      strategy: "craft_from_fractured",
      baseCostEx: roundDecimals(input.fracturedBaseBuyoutEx, 2),
      craftCostEx: roundDecimals(input.fracturedCraftExpectedCostEx, 2),
      totalExpectedEx: roundDecimals(tot, 2),
    });
  }

  if (
    input.finishedBuyoutEx !== undefined &&
    input.finishedBuyoutEx !== null &&
    input.finishedBuyoutEx > 0
  ) {
    options.push({
      strategy: "buy_finished",
      baseCostEx: roundDecimals(input.finishedBuyoutEx, 2),
      craftCostEx: 0,
      totalExpectedEx: roundDecimals(input.finishedBuyoutEx, 2),
    });
  }

  options.sort((a, b) => a.totalExpectedEx - b.totalExpectedEx);
  const best = options[0];
  const second = options[1];
  const recommendation = best?.strategy ?? "craft_from_normal";
  const bestExpectedEx = best?.totalExpectedEx ?? roundDecimals(input.normalCraftExpectedCostEx, 2);
  const savingsVsSecondBestEx =
    second !== undefined ? roundDecimals(second.totalExpectedEx - bestExpectedEx, 2) : 0;

  const notes =
    recommendation === "buy_finished"
      ? `Buying finished item (${bestExpectedEx} Ex) beats crafting by ${savingsVsSecondBestEx} Ex.`
      : recommendation === "craft_from_fractured"
        ? `Buying fractured base + self-crafting (${bestExpectedEx} Ex) saves ${savingsVsSecondBestEx} Ex vs next best option.`
        : `Crafting from fresh normal base (${bestExpectedEx} Ex) is optimal${second !== undefined ? ` (saves ${savingsVsSecondBestEx} Ex)` : ""}.`;

  return {
    recommendation,
    bestExpectedEx,
    savingsVsSecondBestEx,
    options,
    notes,
  };
}
