// SPDX-License-Identifier: GPL-3.0-only
/**
 * 29-Bit lossless integer state codec for CraftSolver v2 (`ssp_v2`).
 * Bit layout (unsigned 31-bit SMI-safe, 0 string allocation in hot loops):
 *   [28..27] rarity (0=NORMAL, 1=MAGIC, 2=RARE)
 *   [26..19] hitMask (8 bits, up to 8 tracked target/flexible mods)
 *   [18..16] nPref (3 bits, 0..3)
 *   [15..13] nSuff (3 bits, 0..3)
 *   [12..11] whittleState (2 bits: 0=none, 1=safe_junk, 2=tied, 3=self_brick)
 *   [10..9]  sideWhittleMask (2 bits: bit0=prefWhittleSafe, bit1=suffWhittleSafe)
 *   [8]      heavyPad (1 bit: high-weight junk mod blocks pool denominator)
 *   [7]      hasCrafted (1 bit: 0.5.0+ max-1 Crafted slot lock)
 *   [6]      hasAbyssMark (1 bit: Mark of the Abyssal Lord present for 0%-risk Bone replace)
 *   [5..4]   desecratedSlot (2 bits: 0=none, 1=junk_prefix, 2=junk_suffix, 3=target_desecrated)
 *   [3..0]   fracturedTargetIdx + 1 (4 bits: 0=none, 1..8=locked target index 0..7)
 */

import { AppError, EXIT_CODES } from "@pob4agents/core";
import type { ModPoolEngine } from "../pool/engine.js";
import {
  countPrefixes,
  countSuffixes,
  hasAbyssMark,
  hasCraftedMod,
  hasDesecratedMod,
} from "../rules/state_helpers.js";
import type { AffixSide, CraftingState, TargetSpec } from "../types.js";
import type {
  GoalSetInput,
  ResolvedFlexibleGroup,
  ResolvedGoalSet,
  SspV2Rarity,
  SspV2State,
  WhittleSafetyCode,
} from "./types.js";

export const SSP_V2_MAX_TARGETS = 8;
export const HEAVY_PAD_WEIGHT_THRESHOLD = 2000;

export function createFreshV2State(): SspV2State {
  return {
    rarity: "NORMAL",
    hitMask: 0,
    nPref: 0,
    nSuff: 0,
    whittleState: 0,
    sideWhittleMask: 0,
    heavyPad: false,
    hasCrafted: false,
    hasAbyssMark: false,
    hasDesecrated: false,
    desecratedJunkSide: null,
    fracturedTargetIdx: -1,
  };
}

export function encodeV2State(st: SspV2State): number {
  const rar = st.rarity === "NORMAL" ? 0 : st.rarity === "MAGIC" ? 1 : 2;
  const fracCode =
    st.fracturedTargetIdx >= 0 && st.fracturedTargetIdx < SSP_V2_MAX_TARGETS
      ? st.fracturedTargetIdx + 1
      : 0;
  const desCode = !st.hasDesecrated
    ? 0
    : st.desecratedJunkSide === "prefix"
      ? 1
      : st.desecratedJunkSide === "suffix"
        ? 2
        : 3;
  const sideW = (st.sideWhittleMask ?? 0) & 3;
  return (
    ((rar & 3) << 27) |
    ((st.hitMask & 0xff) << 19) |
    ((st.nPref & 7) << 16) |
    ((st.nSuff & 7) << 13) |
    ((st.whittleState & 3) << 11) |
    (sideW << 9) |
    (st.heavyPad ? 1 << 8 : 0) |
    (st.hasCrafted ? 1 << 7 : 0) |
    (st.hasAbyssMark ? 1 << 6 : 0) |
    ((desCode & 3) << 4) |
    (fracCode & 0xf)
  );
}

export function decodeV2State(code: number): SspV2State {
  const rarBits = (code >>> 27) & 3;
  const rarity: SspV2Rarity = rarBits === 0 ? "NORMAL" : rarBits === 1 ? "MAGIC" : "RARE";
  const whittleRaw = (code >>> 11) & 3;
  const whittleState: WhittleSafetyCode =
    whittleRaw === 1 ? 1 : whittleRaw === 2 ? 2 : whittleRaw === 3 ? 3 : 0;
  const desCode = (code >>> 4) & 3;
  const desecratedJunkSide: AffixSide | null =
    desCode === 1 ? "prefix" : desCode === 2 ? "suffix" : null;
  const fracCode = code & 0xf;
  const fracturedTargetIdx = fracCode >= 1 && fracCode <= SSP_V2_MAX_TARGETS ? fracCode - 1 : -1;
  return {
    rarity,
    hitMask: (code >>> 19) & 0xff,
    nPref: (code >>> 16) & 7,
    nSuff: (code >>> 13) & 7,
    whittleState,
    sideWhittleMask: (code >>> 9) & 3,
    heavyPad: ((code >>> 8) & 1) !== 0,
    hasCrafted: ((code >>> 7) & 1) !== 0,
    hasAbyssMark: ((code >>> 6) & 1) !== 0,
    hasDesecrated: desCode !== 0,
    desecratedJunkSide,
    fracturedTargetIdx,
  };
}

export function popcountBits(mask: number): number {
  let x = mask >>> 0;
  let c = 0;
  while (x !== 0) {
    x &= x - 1;
    c += 1;
  }
  return c;
}

export function isGoalSatisfiedV2(hitMask: number, goalSet: ResolvedGoalSet): boolean {
  if ((hitMask & goalSet.mustHaveMask) !== goalSet.mustHaveMask) {
    return false;
  }
  for (const grp of goalSet.flexibleGroups) {
    let matched = 0;
    for (const idx of grp.candidateIndices) {
      if ((hitMask & (1 << idx)) !== 0) {
        matched += 1;
      }
    }
    if (matched < grp.minCount) {
      return false;
    }
  }
  return true;
}

/** Full state goal check including optional `minOpenPrefixes` / `minOpenSuffixes` constraints. */
export function isStateGoalSatisfiedV2(
  st: SspV2State,
  goalSet: ResolvedGoalSet,
  maxPrefixes = 3,
  maxSuffixes = 3,
): boolean {
  if (!isGoalSatisfiedV2(st.hitMask, goalSet)) return false;
  const reqOpenP = goalSet.minOpenPrefixes ?? 0;
  const reqOpenS = goalSet.minOpenSuffixes ?? 0;
  if (reqOpenP > 0 && maxPrefixes - st.nPref < reqOpenP) return false;
  if (reqOpenS > 0 && maxSuffixes - st.nSuff < reqOpenS) return false;
  return true;
}

export function countJunkSides(
  st: SspV2State,
  goalSet: ResolvedGoalSet,
): {
  readonly junkP: number;
  readonly junkS: number;
  readonly hitP: number;
  readonly hitS: number;
} {
  let hitP = 0;
  let hitS = 0;
  for (let i = 0; i < goalSet.allTargets.length; i += 1) {
    if ((st.hitMask & (1 << i)) === 0) continue;
    const t = goalSet.allTargets[i];
    if (t?.affixSide === "prefix") hitP += 1;
    else if (t?.affixSide === "suffix") hitS += 1;
  }
  return {
    junkP: Math.max(0, st.nPref - hitP),
    junkS: Math.max(0, st.nSuff - hitS),
    hitP,
    hitS,
  };
}

/**
 * Project a concrete parsed `CraftingState` (from clipboard/base) into a 22-bit `SspV2State`,
 * faithfully computing `whittleState` from actual mod `requiredLevel` values and `heavyPad` from weights.
 */
export function craftingStateToV2State(
  state: CraftingState,
  goalSet: ResolvedGoalSet,
  modWeightsById?: ReadonlyMap<string, number>,
): SspV2State {
  if (state.rarity === "UNIQUE") {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "CraftSolver v2 does not support UNIQUE items (only NORMAL, MAGIC, and RARE bases).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (state.corrupted || state.sanctified) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Cannot craft further on an already ${state.corrupted ? "corrupted" : "sanctified"} item.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const v2Rarity: SspV2Rarity = state.rarity;
  let hitMask = 0;
  let fracturedTargetIdx = -1;
  const targetModIds = new Set<string>();

  for (let i = 0; i < goalSet.allTargets.length; i += 1) {
    const t = goalSet.allTargets[i];
    if (t === undefined) continue;
    const found = state.mods.find((m) => t.matchingModIds.has(m.modId));
    if (found !== undefined) {
      hitMask |= 1 << i;
      targetModIds.add(found.modId);
      if (found.fractured) {
        fracturedTargetIdx = i;
      }
    }
  }

  const fracturedMods = state.mods.filter((m) => m.fractured);
  if (fracturedMods.length > 1) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `CraftSolver v2 supports at most 1 fractured affix (found ${fracturedMods.length}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const singleFrac = fracturedMods[0];
  if (singleFrac !== undefined && !targetModIds.has(singleFrac.modId)) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `已分裂词缀 "${singleFrac.statText}" 不在当前目标词缀列表中；ssp_v2 要求已分裂词缀必须属于目标列表，请先将该词缀加入 --want 目标（或改用 pob2 craft next 精确求解非目标分裂底）。`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  let minTargetLvl = Infinity;
  let minJunkLvl = Infinity;
  let minTargetPref = Infinity;
  let minJunkPref = Infinity;
  let minTargetSuff = Infinity;
  let minJunkSuff = Infinity;
  let junkCount = 0;
  let junkPrefCount = 0;
  let junkSuffCount = 0;
  let heavyPad = false;

  for (const m of state.mods) {
    if (m.fractured) continue;
    if (targetModIds.has(m.modId)) {
      if (m.requiredLevel < minTargetLvl) minTargetLvl = m.requiredLevel;
      if (m.affixSide === "prefix" && m.requiredLevel < minTargetPref) {
        minTargetPref = m.requiredLevel;
      } else if (m.affixSide === "suffix" && m.requiredLevel < minTargetSuff) {
        minTargetSuff = m.requiredLevel;
      }
    } else {
      junkCount += 1;
      if (m.requiredLevel < minJunkLvl) minJunkLvl = m.requiredLevel;
      if (m.affixSide === "prefix") {
        junkPrefCount += 1;
        if (m.requiredLevel < minJunkPref) minJunkPref = m.requiredLevel;
      } else if (m.affixSide === "suffix") {
        junkSuffCount += 1;
        if (m.requiredLevel < minJunkSuff) minJunkSuff = m.requiredLevel;
      }
      const w = modWeightsById?.get(m.modId) ?? 0;
      if (w >= HEAVY_PAD_WEIGHT_THRESHOLD) {
        heavyPad = true;
      }
    }
  }

  let whittleState: WhittleSafetyCode = 0;
  if (junkCount > 0) {
    if (minJunkLvl < minTargetLvl) {
      whittleState = 1;
    } else if (minJunkLvl === minTargetLvl) {
      whittleState = 2;
    } else {
      whittleState = 3;
    }
  }
  const sideWhittleMask =
    (junkPrefCount > 0 && minJunkPref < minTargetPref ? 1 : 0) |
    (junkSuffCount > 0 && minJunkSuff < minTargetSuff ? 2 : 0);

  let desecratedJunkSide: AffixSide | null = null;
  for (const m of state.mods) {
    if (m.isDesecrated && !m.fractured && !targetModIds.has(m.modId)) {
      desecratedJunkSide = m.affixSide;
      break;
    }
  }

  return {
    rarity: v2Rarity,
    hitMask,
    nPref: Math.min(countPrefixes(state), state.base.maxPrefixes),
    nSuff: Math.min(countSuffixes(state), state.base.maxSuffixes),
    whittleState,
    sideWhittleMask,
    heavyPad,
    hasCrafted: hasCraftedMod(state),
    hasAbyssMark: hasAbyssMark(state),
    hasDesecrated: hasDesecratedMod(state),
    desecratedJunkSide,
    fracturedTargetIdx,
  };
}

/**
 * Isolate Alloy-exclusive hybrid targets strictly by `modType` so sharing a `familyId`
 * (e.g., IncreasedCastSpeed or AttackSpeed/CastSpeed Alloy pairs) never lets unrelated
 * normal or other-Alloy mods satisfy an Alloy-exclusive target.
 */
function sanitizeResolvedTargetSpec(spec: TargetSpec): TargetSpec {
  const hasAlloyPrimary = spec.matchingEntries.some((e) => e.modType === spec.modType && e.isAlloy);
  if (!hasAlloyPrimary) {
    return spec;
  }
  const filtered = spec.matchingEntries.filter((e) => e.modType === spec.modType);
  if (filtered.length === 0 || filtered.length === spec.matchingEntries.length) {
    return spec;
  }
  return {
    ...spec,
    matchingEntries: filtered,
    matchingModIds: new Set(filtered.map((e) => e.modId)),
  };
}

export function validateStartingStateMatch(
  state: CraftingState,
  expectedBase: {
    readonly name: string;
    readonly poe2dbSlug: string;
    readonly maxPrefixes: number;
    readonly maxSuffixes: number;
    readonly tags: readonly string[];
  },
  expectedIlvl: number,
): void {
  const tagsMatch =
    state.base.tags.length === expectedBase.tags.length &&
    state.base.tags.every((t) => expectedBase.tags.includes(t));
  if (
    state.base.name !== expectedBase.name ||
    state.base.poe2dbSlug !== expectedBase.poe2dbSlug ||
    state.base.maxPrefixes !== expectedBase.maxPrefixes ||
    state.base.maxSuffixes !== expectedBase.maxSuffixes ||
    !tagsMatch
  ) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Starting item base '${state.base.name}' (${state.base.poe2dbSlug}) is incompatible with requested base '${expectedBase.name}' (${expectedBase.poe2dbSlug}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (state.ilvl !== expectedIlvl) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Starting item ilvl (${state.ilvl}) does not match requested ilvl (${expectedIlvl}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
}

function assertNoOverlappingTarget(
  spec: TargetSpec,
  existingTargets: readonly TargetSpec[],
  seenFamilyKeys: ReadonlySet<string>,
): void {
  const famKey = `${spec.affixSide}:${spec.familyId}`;
  if (seenFamilyKeys.has(famKey)) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Duplicate or overlapping target family '${spec.familyId}' (${spec.label}); mandatory and flexible targets must use distinct mod families.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  for (const prev of existingTargets) {
    for (const mid of spec.matchingModIds) {
      if (prev.matchingModIds.has(mid)) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Target '${spec.label}' overlaps modifier '${mid}' with '${prev.label}'; overlapping targets are not allowed.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
    }
  }
}

export function resolveGoalSet(
  engine: ModPoolEngine,
  baseSlug: string,
  ilvl: number,
  input: GoalSetInput,
  slotLimits?: { readonly maxPrefixes: number; readonly maxSuffixes: number },
): {
  readonly resolved: ResolvedGoalSet;
  readonly mustHaveLabels: readonly string[];
  readonly flexibleSummaries: readonly string[];
} {
  const maxPrefixes = slotLimits?.maxPrefixes ?? 3;
  const maxSuffixes = slotLimits?.maxSuffixes ?? 3;
  const allTargets: TargetSpec[] = [];
  const mustHaveLabels: string[] = [];
  const seenFamilies = new Set<string>();
  let mustHaveMask = 0;
  let mustPrefCount = 0;
  let mustSuffCount = 0;

  for (const q of input.mustHave) {
    if (allTargets.length >= SSP_V2_MAX_TARGETS) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `CraftSolver v2 supports at most ${SSP_V2_MAX_TARGETS} tracked targets (mustHave + flexible candidates).`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const spec = sanitizeResolvedTargetSpec(engine.resolveTarget(baseSlug, q, ilvl));
    assertNoOverlappingTarget(spec, allTargets, seenFamilies);
    seenFamilies.add(`${spec.affixSide}:${spec.familyId}`);
    if (spec.affixSide === "prefix") mustPrefCount += 1;
    else mustSuffCount += 1;
    mustHaveMask |= 1 << allTargets.length;
    allTargets.push(spec);
    mustHaveLabels.push(spec.label);
  }

  if (mustPrefCount > maxPrefixes) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Requested ${mustPrefCount} mandatory prefixes on '${baseSlug}', exceeding maximum ${maxPrefixes} prefixes.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (mustSuffCount > maxSuffixes) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Requested ${mustSuffCount} mandatory suffixes on '${baseSlug}', exceeding maximum ${maxSuffixes} suffixes.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  let minReqPref = mustPrefCount;
  let minReqSuff = mustSuffCount;
  const flexibleGroups: ResolvedFlexibleGroup[] = [];
  const flexibleSummaries: string[] = [];
  for (const grp of input.flexibleGroups ?? []) {
    if (!Number.isInteger(grp.minCount) || grp.minCount < 1) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Flexible group minCount must be a positive integer (got ${String(grp.minCount)}).`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (grp.candidates.length === 0 || grp.minCount > grp.candidates.length) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Flexible group requires minCount=${grp.minCount}, exceeding its ${grp.candidates.length} candidate(s).`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const indices: number[] = [];
    const labels: string[] = [];
    let prefCands = 0;
    let suffCands = 0;
    for (const q of grp.candidates) {
      if (allTargets.length >= SSP_V2_MAX_TARGETS) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `CraftSolver v2 supports at most ${SSP_V2_MAX_TARGETS} tracked targets total.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      const spec = sanitizeResolvedTargetSpec(engine.resolveTarget(baseSlug, q, ilvl));
      assertNoOverlappingTarget(spec, allTargets, seenFamilies);
      seenFamilies.add(`${spec.affixSide}:${spec.familyId}`);
      if (spec.affixSide === "prefix") prefCands += 1;
      else suffCands += 1;
      indices.push(allTargets.length);
      allTargets.push(spec);
      labels.push(spec.label);
    }
    minReqPref += Math.max(0, grp.minCount - suffCands);
    minReqSuff += Math.max(0, grp.minCount - prefCands);
    flexibleGroups.push({ candidateIndices: indices, minCount: grp.minCount });
    flexibleSummaries.push(`任选 ${grp.minCount}/${indices.length}: [${labels.join(" | ")}]`);
  }

  const minOpenPrefixes = Math.max(0, Math.trunc(input.minOpenPrefixes ?? 0));
  const minOpenSuffixes = Math.max(0, Math.trunc(input.minOpenSuffixes ?? 0));
  const totalMinMods =
    mustPrefCount + mustSuffCount + flexibleGroups.reduce((acc, g) => acc + g.minCount, 0);
  if (
    minReqPref + minOpenPrefixes > maxPrefixes ||
    minReqSuff + minOpenSuffixes > maxSuffixes ||
    totalMinMods + minOpenPrefixes + minOpenSuffixes > maxPrefixes + maxSuffixes
  ) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Combined mandatory, flexible, and open-slot targets require at least ${minReqPref + minOpenPrefixes}P/${minReqSuff + minOpenSuffixes}S, exceeding '${baseSlug}' cap (${maxPrefixes}P/${maxSuffixes}S).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  if (allTargets.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "CraftSolver v2 requires at least one target modifier (--want or --flex).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return {
    resolved: {
      allTargets,
      mustHaveMask,
      flexibleGroups,
      ...(minOpenPrefixes > 0 ? { minOpenPrefixes } : {}),
      ...(minOpenSuffixes > 0 ? { minOpenSuffixes } : {}),
    },
    mustHaveLabels,
    flexibleSummaries,
  };
}

export function collectExtremeLowWeightWarnings(
  goalSet: ResolvedGoalSet,
  matchingEssences: ReadonlyMap<number, readonly unknown[]>,
  matchingPerfEssences: ReadonlyMap<number, readonly unknown[]>,
  normalPool: readonly {
    readonly modId: string;
    readonly requiredLevel: number;
    readonly weight: number;
  }[],
  baseSlug: string,
  ilvl: number,
  warnings: string[],
): void {
  for (let idx = 0; idx < goalSet.allTargets.length; idx += 1) {
    const tgt = goalSet.allTargets[idx];
    if (tgt === undefined) continue;
    const hasDeterministic =
      (matchingEssences.get(idx)?.length ?? 0) > 0 ||
      (matchingPerfEssences.get(idx)?.length ?? 0) > 0;
    if (hasDeterministic) continue;
    let maxNormalWeight = 0;
    let hasNormalMatch = false;
    for (const m of normalPool) {
      if (m.requiredLevel <= ilvl && tgt.matchingModIds.has(m.modId)) {
        hasNormalMatch = true;
        if (m.weight > maxNormalWeight) maxNormalWeight = m.weight;
      }
    }
    if (hasNormalMatch && maxNormalWeight > 0 && maxNormalWeight <= 5) {
      warnings.push(
        `[EXTREME_LOW_WEIGHT] 目标 \`${tgt.label}\` 在 \`${baseSlug}\` 常规池中权重极低 (maxWeight=${maxNormalWeight})，自然命中率极低（可能为上游权重占位或需其他途径获取），成本估算仅供参考。`,
      );
    }
  }
}

export function validateNSims(rawNSims: number | undefined): number {
  if (
    rawNSims !== undefined &&
    (!Number.isFinite(rawNSims) || !Number.isInteger(rawNSims) || rawNSims < 1 || rawNSims > 50_000)
  ) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `nSims must be a finite integer in [1, 50000] (got ${String(rawNSims)}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return rawNSims ?? 600;
}
