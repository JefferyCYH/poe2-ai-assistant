// SPDX-License-Identifier: GPL-3.0-only
/**
 * Deterministic stochastic state transition sampler for `ModPoolEngine`.
 * Pure isomorphic module (0 node:* imports).
 */

import type { Xorshift64Star } from "../prng.js";
import {
  blockedFamiliesOf,
  cloneCraftingState,
  craftingModFromEntry,
  hasAbyssMark,
  hasCraftedMod,
  hasDesecratedMod,
  hasFracturedMod,
  withFracturedMod,
} from "../rules/state_helpers.js";
import type { AffixSide, CraftingState, ModEntry } from "../types.js";
import type { PoolActionHost } from "./actions.js";
import { validateAndParseOmens } from "./outcomes.js";

function weightedPick(
  pool: ReadonlyArray<readonly [ModEntry, number]>,
  rng: Xorshift64Star,
): ModEntry | null {
  let tot = 0;
  for (const [, w] of pool) tot += w;
  if (tot <= 0) return null;
  const r = rng.nextFloat() * tot;
  let acc = 0;
  for (const [m, w] of pool) {
    acc += w;
    if (r <= acc) return m;
  }
  return pool[pool.length - 1]?.[0] ?? null;
}

function sampleBoneTransition(
  eng: PoolActionHost,
  nxt: CraftingState,
  sideCon: AffixSide | null,
  bossCon: string | null,
  hasEchoes: boolean,
  floor: number,
  desiredModIds: ReadonlySet<string>,
  rng: Xorshift64Star,
): CraftingState {
  if (hasAbyssMark(nxt)) {
    nxt.mods = nxt.mods.filter((m) => !m.isAbyssMark);
  } else if (nxt.mods.length >= nxt.base.maxPrefixes + nxt.base.maxSuffixes) {
    const rem = eng.removableIndices(nxt, { sideConstraint: sideCon });
    if (rem.length > 0) {
      const idx = rem[rng.nextInt(rem.length)];
      if (idx !== undefined) nxt.mods.splice(idx, 1);
    }
  }
  const combinedElig = eng.eligiblePool(nxt, {
    sourcePool: "desecrated_combined",
    sideConstraint: sideCon,
    minModLevel: floor,
  });
  const bossElig =
    bossCon !== null
      ? eng.eligiblePool(nxt, {
          sourcePool: "desecrated",
          sideConstraint: sideCon,
          minModLevel: floor,
          bossTag: bossCon,
        })
      : null;
  let picks: ModEntry[] = [];
  const attempts = hasEchoes ? 2 : 1;
  for (let a = 0; a < attempts; a += 1) {
    let loc = [...combinedElig];
    picks = [];
    if (bossElig !== null && bossElig.length > 0) {
      const bPick = weightedPick(bossElig, rng);
      if (bPick !== null) {
        picks.push(bPick);
        loc = loc.filter(([m]) => m.modId !== bPick.modId);
      }
    }
    const remainingDraws = Math.min(3 - picks.length, loc.length);
    for (let k = 0; k < remainingDraws; k += 1) {
      const c = weightedPick(loc, rng);
      if (c === null) break;
      picks.push(c);
      loc = loc.filter(([m]) => m.modId !== c.modId);
    }
    if (picks.some((c) => desiredModIds.has(c.modId))) break;
  }
  const sel = picks.find((c) => desiredModIds.has(c.modId)) ?? picks[0] ?? null;
  if (sel !== null) {
    nxt.mods.push(craftingModFromEntry(sel, { isDesecrated: true, isCrafted: false }));
  }
  return nxt;
}

export function sampleTransitionImpl(
  eng: PoolActionHost,
  state: CraftingState,
  leverName: string,
  omens: readonly string[] | undefined,
  desiredModIds: ReadonlySet<string>,
  rng: Xorshift64Star,
): CraftingState {
  const lever = eng.resolveLever(leverName);
  const omenEntries = (omens ?? []).map((o) => eng.resolveLever(o));
  const nxt = cloneCraftingState(state);
  if (nxt.corrupted || nxt.sanctified) return nxt;
  const p = validateAndParseOmens(lever, omenEntries, state.base.poe2dbSlug);
  const floor = lever.minModLevelFloor ?? 1;

  if (lever.name.includes("Transmutation") && nxt.rarity === "NORMAL") {
    nxt.rarity = "MAGIC";
    const pick = weightedPick(eng.eligiblePool(nxt, { minModLevel: floor }), rng);
    if (pick !== null) nxt.mods.push(craftingModFromEntry(pick));
    return nxt;
  }
  if (lever.name.includes("Augmentation") && nxt.rarity === "MAGIC") {
    const pick = weightedPick(eng.eligiblePool(nxt, { minModLevel: floor }), rng);
    if (pick !== null) nxt.mods.push(craftingModFromEntry(pick));
    return nxt;
  }
  if (lever.name.includes("Regal") && nxt.rarity === "MAGIC") {
    nxt.rarity = "RARE";
    const pick = weightedPick(
      eng.eligiblePool(nxt, { sideConstraint: p.sideConstraint, minModLevel: floor }),
      rng,
    );
    if (pick !== null) nxt.mods.push(craftingModFromEntry(pick));
    return nxt;
  }
  if (lever.name.includes("Exalted") && nxt.rarity === "RARE") {
    const draws = p.extraMods ? 2 : 1;
    for (let k = 0; k < draws; k += 1) {
      const pick = weightedPick(
        eng.eligiblePool(nxt, {
          sideConstraint: p.sideConstraint,
          minModLevel: floor,
          useCatalyst: p.hasCatalyst && k === 0,
        }),
        rng,
      );
      if (p.hasCatalyst && k === 0) nxt.quality = 0;
      if (pick === null) break;
      nxt.mods.push(craftingModFromEntry(pick));
    }
    return nxt;
  }
  if (lever.name === "Orb of Alchemy" && nxt.rarity === "NORMAL") {
    nxt.rarity = "RARE";
    for (let i = 0; i < 4; i += 1) {
      const pick = weightedPick(eng.eligiblePool(nxt, { sideConstraint: p.sideConstraint }), rng);
      if (pick !== null) nxt.mods.push(craftingModFromEntry(pick));
    }
    return nxt;
  }
  if (lever.name === "Orb of Annulment") {
    const rem = eng.removableIndices(nxt, {
      sideConstraint: p.sideConstraint,
      onlyDesecrated: p.hasLight,
    });
    if (rem.length > 0) {
      const idx = rem[rng.nextInt(rem.length)];
      if (idx !== undefined) nxt.mods.splice(idx, 1);
    }
    return nxt;
  }
  if (lever.name.includes("Chaos") && nxt.rarity === "RARE") {
    const rem = eng.removableIndices(nxt, {
      sideConstraint: p.sideConstraint,
      whittling: p.hasWhittling,
    });
    if (rem.length > 0) {
      const idx = rem[rng.nextInt(rem.length)];
      if (idx !== undefined) nxt.mods.splice(idx, 1);
      const pick = weightedPick(eng.eligiblePool(nxt, { minModLevel: floor }), rng);
      if (pick !== null) nxt.mods.push(craftingModFromEntry(pick));
    }
    return nxt;
  }
  if (lever.category === "essence" && nxt.rarity === "MAGIC" && !hasCraftedMod(nxt)) {
    nxt.rarity = "RARE";
    const forced = eng.lookupForcedModEntry(nxt.base, lever);
    if (forced !== null && !forced.families.some((f) => blockedFamiliesOf(nxt).has(f))) {
      nxt.mods.push(craftingModFromEntry(forced, { isCrafted: true }));
    }
    return nxt;
  }
  if (
    (lever.category === "perfect_or_corrupted_essence" ||
      lever.category === "alloy" ||
      lever.category === "liquid_emotion") &&
    nxt.rarity === "RARE"
  ) {
    const isMark = lever.name === "Essence of the Abyss";
    if (!isMark && hasCraftedMod(nxt)) return nxt;
    if (isMark && hasAbyssMark(nxt)) return nxt;
    const forced = eng.lookupForcedModEntry(nxt.base, lever);
    const rem = eng.removableIndices(nxt, { sideConstraint: p.sideConstraint });
    if (forced !== null && rem.length > 0) {
      const idx = rem[rng.nextInt(rem.length)];
      const removedSide = idx !== undefined ? nxt.mods[idx]?.affixSide : undefined;
      if (idx !== undefined) nxt.mods.splice(idx, 1);
      if (!forced.families.some((f) => blockedFamiliesOf(nxt).has(f))) {
        nxt.mods.push(
          craftingModFromEntry(forced, {
            isCrafted: !isMark,
            ...(isMark && removedSide !== undefined ? { affixSide: removedSide } : {}),
          }),
        );
      }
    }
    return nxt;
  }
  if (
    lever.name === "Fracturing Orb" &&
    nxt.rarity === "RARE" &&
    nxt.mods.length >= 4 &&
    !hasFracturedMod(nxt)
  ) {
    const idx = rng.nextInt(nxt.mods.length);
    const target = nxt.mods[idx];
    if (target !== undefined) nxt.mods[idx] = withFracturedMod(target);
    return nxt;
  }
  if (lever.category === "bone" && nxt.rarity === "RARE" && !hasDesecratedMod(nxt)) {
    return sampleBoneTransition(
      eng,
      nxt,
      p.sideConstraint,
      p.bossConstraint,
      p.hasEchoes,
      floor,
      desiredModIds,
      rng,
    );
  }
  return nxt;
}
