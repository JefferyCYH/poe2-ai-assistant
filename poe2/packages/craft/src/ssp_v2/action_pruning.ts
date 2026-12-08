// SPDX-License-Identifier: GPL-3.0-only
/**
 * CraftSolver v2 (`ssp_v2`) exact action money-cost evaluation, progress probability,
 * and identical-distribution dominance pruning. Pure isomorphic module (0 node:*).
 */

import type { AffixSide, WeightConfidence } from "../types.js";
import { computeJackpotNetRestartCost } from "./jackpot_whitelist.js";
import { buildAddTransitions, mergeTransitions, type V2PoolCache } from "./pool_cache.js";
import { countJunkSides, encodeV2State, isGoalSatisfiedV2, popcountBits } from "./state_codec.js";
import type { ResolvedGoalSet, SspV2State } from "./types.js";

export type PushLeverFn = (
  leverName: string,
  omens: readonly string[],
  trans: Array<readonly [SspV2State, number]>,
  confidence: WeightConfidence,
  opts?: {
    readonly whittleTieRisk?: boolean;
    readonly replacementReturnProb?: number;
    readonly jackpotProb?: number;
    readonly jackpotResaleEx?: number;
    readonly jackpotOutcomes?: ReadonlyArray<readonly [number, number]>;
    readonly extraCurrencyCostEx?: number;
    readonly note?: string;
  },
) => void;

export interface HyperedgeAction {
  readonly kind: "lever" | "restart";
  readonly leverName: string;
  readonly omens: readonly string[];
  /** Pure currency/omen cost (Ex); 0 for pure restart actions. */
  readonly currencyCostEx: number;
  /** Expected total single-step cost (Ex) at initial baseCostEx (currency + replacement - jackpot). */
  readonly baseCostEx: number;
  /** Total transition probability returning directly to `freshState`. */
  readonly freshReturnProb: number;
  /** Transition probability that consumes a replacement base (restart, jackpot, fracture miss, brick). */
  readonly replacementReturnProb: number;
  /** Jackpot liquidation probability subset of `replacementReturnProb`. */
  readonly jackpotProb: number;
  /** Per-resale-tier `[prob, resaleEx]` breakdown so floor applies before averaging. */
  readonly jackpotOutcomes?: ReadonlyArray<readonly [number, number]>;
  readonly jackpotAvgResaleEx: number;
  readonly jackpotHaircut: number;
  readonly jackpotMinNetRestartEx: number;
  readonly transitions: ReadonlyArray<readonly [SspV2State, number]>;
  readonly progressProb: number;
  readonly confidence: WeightConfidence;
  readonly stockTight: boolean;
  readonly stockWarning: string | null;
  readonly whittleTieRisk: boolean;
  readonly jackpotOffsetEx: number;
  readonly note: string;
}

/**
 * Exact expected single-step money cost (Ex) at `effBaseCost` for any hyperedge action,
 * charging replacement bases on every return to `freshState` (restart, fracture miss,
 * whittle tie-brick, jackpot liquidation) and applying strictly positive net jackpot floor.
 */
export function computeActionExpectedMoneyCost(act: HyperedgeAction, effBaseCost: number): number {
  const safeBase = Math.max(0.1, effBaseCost);
  if (act.kind === "restart") return safeBase;
  const nonJpReplace = Math.max(0, act.replacementReturnProb - act.jackpotProb);
  let jpCost = 0;
  if (act.jackpotOutcomes !== undefined && act.jackpotOutcomes.length > 0) {
    for (const [p, resaleEx] of act.jackpotOutcomes) {
      if (p <= 1e-12) continue;
      jpCost +=
        resaleEx > 0
          ? p *
            computeJackpotNetRestartCost(
              safeBase,
              resaleEx,
              act.jackpotHaircut,
              act.jackpotMinNetRestartEx,
            )
          : p * safeBase;
    }
  } else if (act.jackpotProb > 1e-12) {
    jpCost =
      act.jackpotAvgResaleEx > 0
        ? act.jackpotProb *
          computeJackpotNetRestartCost(
            safeBase,
            act.jackpotAvgResaleEx,
            act.jackpotHaircut,
            act.jackpotMinNetRestartEx,
          )
        : act.jackpotProb * safeBase;
  }
  return act.currencyCostEx + nonJpReplace * safeBase + jpCost;
}

export function calcProgressProb(
  cur: SspV2State,
  trans: ReadonlyArray<readonly [SspV2State, number]>,
  goalSet: ResolvedGoalSet,
): number {
  const curHits = popcountBits(cur.hitMask);
  const curMust = popcountBits(cur.hitMask & goalSet.mustHaveMask);
  const curGoal = isGoalSatisfiedV2(cur.hitMask, goalSet);
  let p = 0;
  for (const [ns, prob] of trans) {
    if (
      (!curGoal && isGoalSatisfiedV2(ns.hitMask, goalSet)) ||
      popcountBits(ns.hitMask & goalSet.mustHaveMask) > curMust ||
      popcountBits(ns.hitMask) > curHits ||
      (cur.fracturedTargetIdx < 0 && ns.fracturedTargetIdx >= 0)
    ) {
      p += prob;
    }
  }
  return p;
}

const CONFIDENCE_ORDER: Readonly<Record<WeightConfidence, number>> = {
  exact_deterministic: 3,
  verified_community: 2,
  empirical_estimate: 1,
  unmeasured: 0,
};

function actionDominanceBucket(a: HyperedgeAction): string {
  const nm = a.leverName;
  const family = nm.includes("Transmutation")
    ? "transmute"
    : nm.includes("Augmentation")
      ? "augment"
      : nm.includes("Regal")
        ? "regal"
        : nm.includes("Exalted")
          ? "exalt"
          : nm.includes("Chaos")
            ? "chaos"
            : nm.includes("Annulment")
              ? "annul"
              : nm.includes("Jawbone") ||
                  nm.includes("Rib") ||
                  nm.includes("Collarbone") ||
                  nm.includes("Cranium") ||
                  nm.includes("Vertebrae")
                ? "bone"
                : nm;
  const sideTag = a.omens.some((o) => o.includes("Sinistral"))
    ? "L"
    : a.omens.some((o) => o.includes("Dextral"))
      ? "R"
      : "B";
  const parts: string[] = [];
  if (a.omens.includes("Omen of Whittling")) parts.push("W");
  if (a.omens.includes("Omen of Abyssal Echoes")) parts.push("E");
  if (a.omens.includes("Omen of Light")) parts.push("LGT");
  if (a.omens.includes("Omen of Catalysing Exaltation")) parts.push("CAT");
  if (a.omens.includes("Omen of Greater Exaltation")) parts.push("GRT");
  if (a.leverName === "Essence of the Abyss") parts.push("ABY");
  if (a.omens.includes("Omen of the Liege")) parts.push("LIE");
  if (a.omens.includes("Omen of the Blackblooded")) parts.push("BLK");
  if (a.omens.includes("Omen of the Sovereign")) parts.push("SOV");
  const specialTag = parts.join("+");
  const hitSig = a.transitions.reduce((acc, [ns]) => acc | ns.hitMask, 0);
  const slotSig = a.transitions.reduce((acc, [ns]) => acc | (1 << (ns.nPref * 4 + ns.nSuff)), 0);
  return `${family}:${sideTag}:${specialTag}:${hitSig}:${slotSig}`;
}

function hasEquivalentTransitions(a: HyperedgeAction, b: HyperedgeAction): boolean {
  if (a.transitions.length !== b.transitions.length) return false;
  const mapA = new Map<number, number>();
  for (const [ns, p] of a.transitions) {
    const code = encodeV2State(ns);
    mapA.set(code, (mapA.get(code) ?? 0) + p);
  }
  const mapB = new Map<number, number>();
  for (const [ns, p] of b.transitions) {
    const code = encodeV2State(ns);
    mapB.set(code, (mapB.get(code) ?? 0) + p);
  }
  if (mapA.size !== mapB.size) return false;
  for (const [code, pA] of mapA.entries()) {
    const pB = mapB.get(code);
    if (pB === undefined) return false;
    const tol = 1e-12 * Math.max(pA, pB, 1e-15);
    if (Math.abs(pA - pB) > tol) return false;
  }
  return true;
}

function collectDominanceBreakpoints(a: HyperedgeAction, b: HyperedgeAction): number[] {
  const pts = [0.1, 1e6];
  for (const act of [a, b]) {
    if (act.jackpotOutcomes !== undefined && act.jackpotOutcomes.length > 0) {
      for (const [, resale] of act.jackpotOutcomes) {
        if (resale > 0) {
          const bp = act.jackpotHaircut * resale + act.jackpotMinNetRestartEx;
          if (Number.isFinite(bp) && bp > 0.1 && bp < 1e6) pts.push(bp);
        }
      }
    } else if (act.jackpotProb > 1e-12 && act.jackpotAvgResaleEx > 0) {
      const bp = act.jackpotHaircut * act.jackpotAvgResaleEx + act.jackpotMinNetRestartEx;
      if (Number.isFinite(bp) && bp > 0.1 && bp < 1e6) pts.push(bp);
    }
  }
  return pts;
}

/**
 * Exact dominance pruning: only discard an action when another action in the same bucket has
 * an IDENTICAL successor state distribution, no worse weight confidence/whittle safety, and
 * no higher expected cost at EVERY piecewise-linear breakpoint over [0.1, 1e6] Ex.
 */
export function pruneParetoDominatedActions(raw: readonly HyperedgeAction[]): HyperedgeAction[] {
  const buckets = new Map<string, HyperedgeAction[]>();
  for (const act of raw) {
    const key = actionDominanceBucket(act);
    const list = buckets.get(key) ?? [];
    list.push(act);
    buckets.set(key, list);
  }
  const kept: HyperedgeAction[] = [];
  for (const list of buckets.values()) {
    if (list.length <= 1) {
      for (const a of list) kept.push(a);
      continue;
    }
    for (let i = 0; i < list.length; i += 1) {
      const cand = list[i];
      if (cand === undefined) continue;
      let dominated = false;
      for (let j = 0; j < list.length; j += 1) {
        if (i === j) continue;
        const other = list[j];
        if (other === undefined) continue;
        if (CONFIDENCE_ORDER[other.confidence] < CONFIDENCE_ORDER[cand.confidence]) continue;
        if (other.whittleTieRisk && !cand.whittleTieRisk) continue;
        if (!hasEquivalentTransitions(other, cand)) continue;
        if (other.replacementReturnProb > cand.replacementReturnProb + 1e-12) continue;
        // Check EVERY piecewise-linear breakpoint of both actions' jackpot floors plus endpoints;
        // piecewise-linear dominance holds globally on [0.1, 1e6] iff it holds at all breakpoints.
        const bps = collectDominanceBreakpoints(other, cand);
        let allNoWorse = true;
        let strictlyBetterSomewhere = other.baseCostEx < cand.baseCostEx - 1e-9;
        for (const bp of bps) {
          const oCost = computeActionExpectedMoneyCost(other, bp);
          const cCost = computeActionExpectedMoneyCost(cand, bp);
          if (oCost > cCost + 1e-9) {
            allNoWorse = false;
            break;
          }
          if (oCost < cCost - 1e-9) strictlyBetterSomewhere = true;
        }
        if (!allNoWorse) continue;
        const cheaper =
          strictlyBetterSomewhere ||
          (Math.abs(other.baseCostEx - cand.baseCostEx) <= 1e-9 && j < i);
        if (cheaper) {
          dominated = true;
          break;
        }
      }
      if (!dominated) kept.push(cand);
    }
  }
  return kept;
}

export function appendFullRareBoneOverwrite(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  boneTiers: ReadonlyArray<{ readonly name: string; readonly minModLevelFloor: number }>,
  pushLever: PushLeverFn,
  onlySide?: AffixSide,
): void {
  const base = cache.base;
  const { goalSet } = cache;
  const { junkP, junkS } = countJunkSides(st, goalSet);
  const junkTot = junkP + junkS;
  const fracIdx = st.fracturedTargetIdx;
  const fracSide =
    fracIdx >= 0 && (st.hitMask & (1 << fracIdx)) !== 0
      ? (goalSet.allTargets[fracIdx]?.affixSide ?? null)
      : null;
  const variants: Array<readonly [readonly string[], AffixSide | null, boolean, string | null]> =
    onlySide === "prefix"
      ? [
          [["Omen of Sinistral Necromancy"], "prefix", false, null],
          [["Omen of Sinistral Necromancy", "Omen of Abyssal Echoes"], "prefix", true, null],
        ]
      : onlySide === "suffix"
        ? [
            [["Omen of Dextral Necromancy"], "suffix", false, null],
            [["Omen of Dextral Necromancy", "Omen of Abyssal Echoes"], "suffix", true, null],
          ]
        : [
            [[], null, false, null],
            [["Omen of Sinistral Necromancy"], "prefix", false, null],
            [["Omen of Dextral Necromancy"], "suffix", false, null],
            [["Omen of Abyssal Echoes"], null, true, null],
            [["Omen of Sinistral Necromancy", "Omen of Abyssal Echoes"], "prefix", true, null],
            [["Omen of Dextral Necromancy", "Omen of Abyssal Echoes"], "suffix", true, null],
          ];

  for (const boss of cache.relevantBossOmens) {
    if (!boss.targetIndices.some((i) => (st.hitMask & (1 << i)) === 0)) continue;
    if (onlySide === "prefix") {
      if (boss.hasPrefixTarget) {
        variants.push([
          [boss.omenName, "Omen of Sinistral Necromancy"],
          "prefix",
          false,
          boss.bossTag,
        ]);
        variants.push([
          [boss.omenName, "Omen of Sinistral Necromancy", "Omen of Abyssal Echoes"],
          "prefix",
          true,
          boss.bossTag,
        ]);
      }
    } else if (onlySide === "suffix") {
      if (boss.hasSuffixTarget) {
        variants.push([
          [boss.omenName, "Omen of Dextral Necromancy"],
          "suffix",
          false,
          boss.bossTag,
        ]);
        variants.push([
          [boss.omenName, "Omen of Dextral Necromancy", "Omen of Abyssal Echoes"],
          "suffix",
          true,
          boss.bossTag,
        ]);
      }
    } else {
      variants.push([[boss.omenName], null, false, boss.bossTag]);
      variants.push([[boss.omenName, "Omen of Abyssal Echoes"], null, true, boss.bossTag]);
      if (boss.hasPrefixTarget) {
        variants.push([
          [boss.omenName, "Omen of Sinistral Necromancy"],
          "prefix",
          false,
          boss.bossTag,
        ]);
        variants.push([
          [boss.omenName, "Omen of Sinistral Necromancy", "Omen of Abyssal Echoes"],
          "prefix",
          true,
          boss.bossTag,
        ]);
      }
      if (boss.hasSuffixTarget) {
        variants.push([
          [boss.omenName, "Omen of Dextral Necromancy"],
          "suffix",
          false,
          boss.bossTag,
        ]);
        variants.push([
          [boss.omenName, "Omen of Dextral Necromancy", "Omen of Abyssal Echoes"],
          "suffix",
          true,
          boss.bossTag,
        ]);
      }
    }
  }

  for (const boneSpec of boneTiers) {
    for (const [omens, sideOnly, ech, bossTag] of variants) {
      const remP = sideOnly !== "suffix" ? st.nPref - (fracSide === "prefix" ? 1 : 0) : 0;
      const remS = sideOnly !== "prefix" ? st.nSuff - (fracSide === "suffix" ? 1 : 0) : 0;
      const remTot = remP + remS;
      if (remTot <= 0) continue;
      const dist: Array<readonly [SspV2State, number]> = [];
      let conf: WeightConfidence = "empirical_estimate";
      const addSub = (sub: SspV2State, weight: number): void => {
        const allowP = sideOnly !== "suffix" && sub.nPref < base.maxPrefixes;
        const allowS = sideOnly !== "prefix" && sub.nSuff < base.maxSuffixes;
        const probs = cache.desecrateProbs(
          allowP,
          allowS,
          boneSpec.minModLevelFloor,
          sub.hitMask,
          ech,
          bossTag,
        );
        conf = probs.confidence;
        for (const [ns, p] of buildAddTransitions(sub, freshState, goalSet, probs, {
          setDesecrated: true,
        })) {
          dist.push([ns, (weight / remTot) * p]);
        }
      };
      if (remP > 0 && junkP > 0) {
        const nextJunk = junkTot - 1;
        addSub(
          {
            ...st,
            nPref: st.nPref - 1,
            whittleState: nextJunk > 0 ? 3 : 0,
            heavyPad: nextJunk > 0 ? st.heavyPad : false,
          },
          junkP,
        );
      }
      if (remS > 0 && junkS > 0) {
        const nextJunk = junkTot - 1;
        addSub(
          {
            ...st,
            nSuff: st.nSuff - 1,
            whittleState: nextJunk > 0 ? 3 : 0,
            heavyPad: nextJunk > 0 ? st.heavyPad : false,
          },
          junkS,
        );
      }
      for (let i = 0; i < goalSet.allTargets.length; i += 1) {
        const t = goalSet.allTargets[i];
        if (t === undefined || (st.hitMask & (1 << i)) === 0 || i === fracIdx) continue;
        if (sideOnly !== null && t.affixSide !== sideOnly) continue;
        const dp = t.affixSide === "prefix" ? 1 : 0;
        addSub(
          {
            ...st,
            hitMask: st.hitMask & ~(1 << i),
            nPref: st.nPref - dp,
            nSuff: st.nSuff - (1 - dp),
          },
          1,
        );
      }
      const rawProbSum = dist.reduce((acc, [, p]) => acc + p, 0);
      if (Math.abs(rawProbSum - 1.0) <= 1e-6) {
        pushLever(boneSpec.name, omens, mergeTransitions(dist), conf);
      }
    }
  }
}

export function pushNormalAddWithOptionalLiquidation(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
  leverName: string,
  omens: readonly string[],
  openP: boolean,
  openS: boolean,
  floor: number,
  resultRarity: "MAGIC" | "RARE",
  nextRarity?: "MAGIC" | "RARE",
): void {
  const { goalSet } = cache;
  const hitMask = st.rarity === "NORMAL" ? 0 : st.hitMask;
  const heavyPad = st.rarity === "NORMAL" ? false : st.heavyPad;
  const opts = nextRarity !== undefined ? { nextRarity } : undefined;
  const probs = cache.normalAddProbs(openP, openS, floor, hitMask, heavyPad, resultRarity, true);
  pushLever(
    leverName,
    omens,
    buildAddTransitions(st, freshState, goalSet, probs, opts),
    probs.confidence,
    {
      replacementReturnProb: probs.jackpotProb,
      jackpotProb: probs.jackpotProb,
      jackpotResaleEx: probs.jackpotAvgResaleEx,
      jackpotOutcomes: probs.jackpotOutcomes,
    },
  );
  // Liquidation is an optional player decision; emit the non-liquidating variant alongside it
  // so Bellman optimality guarantees V*(jackpot) <= V*(no-jackpot) on every state.
  if (probs.jackpotProb > 1e-12) {
    const keep = cache.normalAddProbs(openP, openS, floor, hitMask, heavyPad, resultRarity, false);
    pushLever(
      leverName,
      omens,
      buildAddTransitions(st, freshState, goalSet, keep, opts),
      keep.confidence,
    );
  }
}
