// SPDX-License-Identifier: GPL-3.0-only
/**
 * CraftSolver v2 (`ssp_v2`) transition distribution builders and merging helpers.
 * Pure isomorphic module (0 node:* imports, 0 coupling to `mdp/*`).
 */

import { encodeV2State } from "./state_codec.js";
import type { ResolvedGoalSet, SspV2Rarity, SspV2State, WhittleSafetyCode } from "./types.js";

export interface V2AddProbs {
  readonly hitProbs: ReadonlyMap<number, number>;
  readonly missPrefLowLvl: number;
  readonly missPrefEqLvl: number;
  readonly missPrefHighLvl: number;
  readonly missSuffLowLvl: number;
  readonly missSuffEqLvl: number;
  readonly missSuffHighLvl: number;
  readonly heavyMissFrac: number;
  readonly heavyMissPrefFrac: number;
  readonly heavyMissSuffFrac: number;
  readonly jackpotProb: number;
  readonly jackpotAvgResaleEx: number;
  readonly jackpotOutcomes: ReadonlyArray<readonly [number, number]>;
  readonly confidence: import("../types.js").WeightConfidence;
  /**
   * Mod id a boss omen is guaranteed to offer (its slot draws from a single-mod boss pool), or
   * null. Kept out of `confidence` so "weight source is exact" and "this outcome is certain"
   * stay separate signals.
   */
  readonly guaranteedModId?: string | null;
}

/** True when a transition list sums to 1 (within 1e-6); never silently renormalize a gap away. */
export function isUnitDistribution(items: ReadonlyArray<readonly [SspV2State, number]>): boolean {
  let tot = 0;
  for (const [, p] of items) tot += p;
  return Math.abs(tot - 1.0) <= 1e-6;
}

export function mergeTransitions(
  items: ReadonlyArray<readonly [SspV2State, number]>,
): Array<readonly [SspV2State, number]> {
  const acc = new Map<number, { st: SspV2State; p: number }>();
  let tot = 0;
  for (const [st, p] of items) {
    if (p <= 1e-12) continue;
    const code = encodeV2State(st);
    const prev = acc.get(code);
    if (prev !== undefined) prev.p += p;
    else acc.set(code, { st, p });
    tot += p;
  }
  if (tot <= 0) return [];
  const inv = Math.abs(tot - 1.0) <= 1e-9 ? 1.0 : 1.0 / tot;
  return [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => [v.st, v.p * inv]);
}

function combineWhittleWithNewJunk(
  cur: WhittleSafetyCode,
  rel: "low" | "eq" | "high",
): WhittleSafetyCode {
  if (rel === "low") return 1;
  if (cur === 1) return 1;
  if (rel === "eq") return 2;
  if (cur === 2) return 2;
  return 3;
}

function minTargetReqLevel(goalSet: ResolvedGoalSet, idx: number): number {
  const entries = goalSet.allTargets[idx]?.matchingEntries ?? [];
  let minLvl = 100;
  for (const m of entries) {
    if (m.requiredLevel > 0 && m.requiredLevel < minLvl) minLvl = m.requiredLevel;
  }
  return minLvl;
}

export function buildAddTransitions(
  st: SspV2State,
  freshState: SspV2State,
  goalSet: ResolvedGoalSet,
  probs: V2AddProbs,
  opts?: { readonly nextRarity?: SspV2Rarity; readonly setDesecrated?: boolean },
): Array<readonly [SspV2State, number]> {
  const rar = opts?.nextRarity ?? st.rarity;
  const setDes = opts?.setDesecrated === true;
  const des = setDes ? true : st.hasDesecrated;
  const keepDesJunkSide = st.hasDesecrated ? (st.desecratedJunkSide ?? null) : null;
  const curSideW = st.sideWhittleMask ?? 0;
  const dist: Array<readonly [SspV2State, number]> = [];

  const pushMiss = (isPref: boolean, rel: "low" | "eq" | "high", p: number): void => {
    if (p <= 1e-12) return;
    const nextW = combineWhittleWithNewJunk(st.whittleState, rel);
    // `sideWhittleMask` now survives every branch that still holds junk. A bit is only *added*
    // for a freshly landed junk while the global whittle is unsafe (nextW >= 2): once nextW === 1
    // the plain `Omen of Whittling` edge already removes that same lowest junk, so the extra bit
    // would duplicate it and multiply the state space (it pushed the Soaring Spear graph past the
    // 8k forward cap and lost a cheaper route).
    const keepSideW =
      rar === "RARE" && st.hitMask !== 0 && nextW !== 0
        ? rel === "low" && nextW !== 1
          ? curSideW | (isPref ? 1 : 2)
          : curSideW
        : 0;
    const sideHeavyFrac = isPref ? probs.heavyMissPrefFrac : probs.heavyMissSuffFrac;
    const baseNext: SspV2State = {
      ...st,
      rarity: rar,
      nPref: st.nPref + (isPref ? 1 : 0),
      nSuff: st.nSuff + (isPref ? 0 : 1),
      whittleState: nextW,
      sideWhittleMask: keepSideW,
      hasDesecrated: des,
      desecratedJunkSide: setDes ? (isPref ? "prefix" : "suffix") : keepDesJunkSide,
    };
    if (st.heavyPad || sideHeavyFrac <= 1e-9 || sideHeavyFrac >= 1 - 1e-9) {
      dist.push([{ ...baseNext, heavyPad: st.heavyPad || sideHeavyFrac >= 1 - 1e-9 }, p]);
    } else {
      dist.push([{ ...baseNext, heavyPad: true }, p * sideHeavyFrac]);
      dist.push([{ ...baseNext, heavyPad: false }, p * (1 - sideHeavyFrac)]);
    }
  };

  let curHeldMinLvl = 100;
  for (let h = 0; h < goalSet.allTargets.length; h += 1) {
    if ((st.hitMask & (1 << h)) !== 0) {
      const lvl = minTargetReqLevel(goalSet, h);
      if (lvl < curHeldMinLvl) curHeldMinLvl = lvl;
    }
  }

  for (const [idx, p] of probs.hitProbs.entries()) {
    const isP = goalSet.allTargets[idx]?.affixSide === "prefix";
    const newTargetLvl = minTargetReqLevel(goalSet, idx);
    // Conservatively drop Whittle safety guarantee if the newly landed target can sit below
    // previously held targets (so it might now be the lowest-level affix on the item).
    const nextW: WhittleSafetyCode =
      (st.whittleState === 1 || st.whittleState === 2) &&
      (st.hitMask === 0 || newTargetLvl < curHeldMinLvl)
        ? 3
        : st.whittleState;
    const nextSideW = curSideW & ~(isP ? 1 : 2);
    dist.push([
      {
        ...st,
        rarity: rar,
        hitMask: st.hitMask | (1 << idx),
        nPref: st.nPref + (isP ? 1 : 0),
        nSuff: st.nSuff + (isP ? 0 : 1),
        whittleState: nextW,
        sideWhittleMask: nextSideW,
        hasDesecrated: des,
        desecratedJunkSide: setDes ? null : keepDesJunkSide,
      },
      p,
    ]);
  }

  pushMiss(true, "low", probs.missPrefLowLvl);
  pushMiss(true, "eq", probs.missPrefEqLvl);
  pushMiss(true, "high", probs.missPrefHighLvl);
  pushMiss(false, "low", probs.missSuffLowLvl);
  pushMiss(false, "eq", probs.missSuffEqLvl);
  pushMiss(false, "high", probs.missSuffHighLvl);
  if (probs.jackpotProb > 1e-12) {
    dist.push([freshState, probs.jackpotProb]);
  }
  return mergeTransitions(dist);
}
