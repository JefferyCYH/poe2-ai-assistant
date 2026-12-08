// SPDX-License-Identifier: GPL-3.0-only
import type {
  AffixSide,
  BaseItemEntry,
  CraftingMod,
  CraftingState,
  ItemRarity,
  ModEntry,
  ModValueRange,
  TargetSpec,
  WeightConfidence,
} from "../types.js";
import { CRAFT_VERSION_RULES } from "./version_rules.js";

export const MARK_OF_ABYSS_MOD_ID = "MarkOfTheAbyssalLord";

export const CRAFTED_SOURCE_POOLS: ReadonlySet<string> = new Set([
  "essence",
  "perfect_essence",
  "alloy",
  "liquid",
  "crafted",
]);

const CONFIDENCE_RANK: Readonly<Record<WeightConfidence, number>> = {
  exact_deterministic: 3,
  verified_community: 2,
  empirical_estimate: 1,
  unmeasured: 0,
};

export function lowestConfidence(values: readonly WeightConfidence[]): WeightConfidence {
  if (values.length === 0) {
    return "unmeasured";
  }
  let best: WeightConfidence = values[0] ?? "unmeasured";
  let bestRank = CONFIDENCE_RANK[best];
  for (let i = 1; i < values.length; i += 1) {
    const cur = values[i];
    if (cur !== undefined) {
      const r = CONFIDENCE_RANK[cur];
      if (r < bestRank) {
        best = cur;
        bestRank = r;
      }
    }
  }
  return best;
}

const MOD_PAREN_RANGE_RE = /([+-]?)\(\s*([+-]?\d+(?:\.\d+)?)\s*-\s*([+-]?\d+(?:\.\d+)?)\s*\)/g;
const MOD_ADDS_FIXED_RE = /\badds\s+([+-]?\d+(?:\.\d+)?)\s+to\s+([+-]?\d+(?:\.\d+)?)\b/i;
const MOD_NUM_RE = /(?<![A-Za-z0-9_.])([+-]?\d+(?:\.\d+)?)/;

function cleanNum(val: number): number {
  return Number.isInteger(val) ? val : Math.round(val * 10_000) / 10_000;
}

export function extractModValueRange(statText: string): ModValueRange | null {
  if (!statText) {
    return null;
  }
  const pairs: Array<readonly [number, number]> = [];
  MOD_PAREN_RANGE_RE.lastIndex = 0;
  let m = MOD_PAREN_RANGE_RE.exec(statText);
  while (m !== null) {
    const outerNeg = m[1] === "-";
    const ra = m[2] ?? "0";
    const rb = m[3] ?? "0";
    const fa = outerNeg && !ra.startsWith("-") && !ra.startsWith("+") ? -Number(ra) : Number(ra);
    const fb = outerNeg && !rb.startsWith("-") && !rb.startsWith("+") ? -Number(rb) : Number(rb);
    pairs.push([cleanNum(Math.min(fa, fb)), cleanNum(Math.max(fa, fb))]);
    m = MOD_PAREN_RANGE_RE.exec(statText);
  }
  if (pairs.length === 1 && pairs[0] !== undefined) {
    return pairs[0];
  }
  if (pairs.length > 1) {
    return pairs;
  }

  const fixedPairs: Array<readonly [number, number]> = [];
  for (const rawLn of statText.split(/\r?\n/)) {
    const ln = rawLn.trim();
    if (ln.length === 0) {
      continue;
    }
    const mAdds = MOD_ADDS_FIXED_RE.exec(ln);
    if (mAdds !== null) {
      const va = cleanNum(Number(mAdds[1]));
      const vb = cleanNum(Number(mAdds[2]));
      fixedPairs.push([va, va], [vb, vb]);
      continue;
    }
    const mNum = MOD_NUM_RE.exec(ln);
    if (mNum !== null) {
      const vn = cleanNum(Number(mNum[1]));
      fixedPairs.push([vn, vn]);
    }
  }
  if (fixedPairs.length === 0) {
    return null;
  }
  if (fixedPairs.length === 1 && fixedPairs[0] !== undefined) {
    return fixedPairs[0];
  }
  return fixedPairs;
}

// ============================================================================
// CraftingMod & CraftingState Helpers
// ============================================================================

export function isModEntryCraftedPool(
  modId: string,
  statText: string,
  sourcePool: string,
  isAlloy: boolean,
): boolean {
  if (modId === MARK_OF_ABYSS_MOD_ID || statText.includes("Mark of the Abyssal Lord")) {
    return false;
  }
  return CRAFTED_SOURCE_POOLS.has(sourcePool) || isAlloy;
}

export function craftingModFromEntry(
  entry: ModEntry,
  options?: {
    readonly fractured?: boolean;
    readonly isCrafted?: boolean;
    readonly isDesecrated?: boolean;
    readonly affixSide?: AffixSide;
  },
): CraftingMod {
  const isMark =
    entry.statText.includes("Mark of the Abyssal Lord") || entry.modId === MARK_OF_ABYSS_MOD_ID;
  const isDesecrated =
    options?.isDesecrated !== undefined ? options.isDesecrated : entry.sourcePool === "desecrated";
  const isCrafted =
    options?.isCrafted !== undefined
      ? options.isCrafted
      : isMark || isDesecrated
        ? false
        : entry.isCraftedPool;
  return {
    modId: entry.modId,
    modType: entry.modType,
    familyId: entry.familyId,
    families: entry.families,
    affixSide: options?.affixSide ?? entry.affixSide,
    displayTier: entry.displayTier,
    requiredLevel: entry.requiredLevel,
    statText: entry.statText,
    sourcePool: entry.sourcePool,
    addsTags: entry.addsTags,
    modTags: entry.modTags,
    fractured: options?.fractured ?? false,
    isCrafted,
    isDesecrated,
    isAbyssMark: isMark,
  };
}

/** Fracturing a mod locks it forever and PRESERVES `isCrafted` (PoE2 0.5.0+ rule). */
export function withFracturedMod(mod: CraftingMod): CraftingMod {
  return {
    ...mod,
    fractured: true,
  };
}

export function createCraftingState(
  base: BaseItemEntry,
  ilvl: number,
  options?: {
    readonly rarity?: ItemRarity;
    readonly mods?: readonly CraftingMod[];
    readonly quality?: number;
    readonly catalystTag?: string | null;
    readonly corrupted?: boolean;
    readonly sanctified?: boolean;
  },
): CraftingState {
  return {
    base,
    ilvl,
    rarity: options?.rarity ?? "NORMAL",
    mods: options?.mods ? [...options.mods] : [],
    quality: options?.quality ?? 0,
    catalystTag: options?.catalystTag ?? null,
    corrupted: options?.corrupted ?? false,
    sanctified: options?.sanctified ?? false,
  };
}

export function cloneCraftingState(state: CraftingState): CraftingState {
  return {
    base: state.base,
    ilvl: state.ilvl,
    rarity: state.rarity,
    mods: [...state.mods],
    quality: state.quality,
    catalystTag: state.catalystTag,
    corrupted: state.corrupted,
    sanctified: state.sanctified,
  };
}

export function maxSlotsForRarity(
  state: CraftingState,
  rarity?: ItemRarity,
): readonly [number, number] {
  const rar = rarity ?? state.rarity;
  if (rar === "NORMAL") {
    return [0, 0];
  }
  if (rar === "MAGIC") {
    return [1, 1];
  }
  return [state.base.maxPrefixes, state.base.maxSuffixes];
}

export function countPrefixes(state: CraftingState): number {
  let n = 0;
  for (const m of state.mods) {
    if (m.affixSide === "prefix") {
      n += 1;
    }
  }
  return n;
}

export function countSuffixes(state: CraftingState): number {
  let n = 0;
  for (const m of state.mods) {
    if (m.affixSide === "suffix") {
      n += 1;
    }
  }
  return n;
}

export function hasOpenPrefix(state: CraftingState, rarity?: ItemRarity): boolean {
  const [maxP] = maxSlotsForRarity(state, rarity);
  return countPrefixes(state) < maxP;
}

export function hasOpenSuffix(state: CraftingState, rarity?: ItemRarity): boolean {
  const [, maxS] = maxSlotsForRarity(state, rarity);
  return countSuffixes(state) < maxS;
}

export function countCraftedMods(state: CraftingState): number {
  let n = 0;
  for (const m of state.mods) {
    if (m.isCrafted) {
      n += 1;
    }
  }
  return n;
}

export function hasCraftedMod(state: CraftingState): boolean {
  return countCraftedMods(state) >= CRAFT_VERSION_RULES.singleItemModCaps.maxCrafted;
}

export function hasFracturedMod(state: CraftingState): boolean {
  return state.mods.some((m) => m.fractured);
}

export function hasFracturedCraftedMod(state: CraftingState): boolean {
  return state.mods.some((m) => m.isCrafted && m.fractured);
}

export function countDesecratedMods(state: CraftingState): number {
  let n = 0;
  for (const m of state.mods) {
    if (m.isDesecrated) {
      n += 1;
    }
  }
  return n;
}

export function hasDesecratedMod(state: CraftingState): boolean {
  return countDesecratedMods(state) >= CRAFT_VERSION_RULES.singleItemModCaps.maxDesecrated;
}

export function hasAbyssMark(state: CraftingState): boolean {
  return state.mods.some((m) => m.isAbyssMark);
}

export function blockedFamiliesOf(state: CraftingState): Set<string> {
  const blocked = new Set<string>();
  for (const m of state.mods) {
    for (const f of m.families) {
      blocked.add(f);
    }
  }
  return blocked;
}

export function effectiveTagsOf(state: CraftingState): Set<string> {
  const tags = new Set<string>(state.base.tags);
  for (const m of state.mods) {
    for (const t of m.addsTags) {
      tags.add(t);
    }
  }
  tags.add("default");
  return tags;
}

export function isTargetSatisfied(target: TargetSpec, state: CraftingState): boolean {
  return state.mods.some((m) => target.matchingModIds.has(m.modId));
}
