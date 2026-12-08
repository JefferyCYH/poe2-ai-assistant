// SPDX-License-Identifier: GPL-3.0-only
/**
 * High-end PoE2 crafting hyperedges for CraftSolver v2 (`ssp_v2`):
 * - Omen of Catalysing Exaltation (consumed jewellery catalyst quality -> tag weight boost)
 * - Omen of Greater Exaltation (exact 2-draw Exalted Orb composition)
 * - Essence of the Abyss (6th-mod Mark isolation -> 0%-risk Bone replacement)
 * - Per-side Whittling + Sinistral/Dextral Erasure (same-side lowest required level)
 * - Orb of Alchemy 4-mod Rare opener
 * Pure isomorphic module (0 node:* imports, 0 coupling to `mdp/*`).
 *
 * `Omen of Whittling` + `Omen of Sinistral/Dextral Erasure` on one Chaos Orb is verified: Craft of
 * Exile's live PoE 2 0.5.5.5 emulator (`beta.craftofexile.com/packages/files/package_poe2.js`)
 * exposes `OmenOnChaosLowestLevelMod` together with `OmenOnChaosPrefix`/`OmenOnChaosSuffix`, its
 * `omenIncompatibilities` table (~byte 470001) only excludes Prefix-vs-Suffix, and `poe2_chaos()`
 * (~byte 496150) consumes both, filters out fractured and off-side affixes, then removes the
 * lowest `minlvl` one (ties uniformly at random) before rolling a new affix. Live reports agree.
 */

import { CATALYST_REFILL_QUALITY } from "../rules/catalyst_rules.js";
import { lowestConfidence } from "../rules/state_helpers.js";
import { CHAOS_ORB_FLOORS, CRAFT_VERSION_RULES, EXALT_ORB_FLOORS } from "../rules/version_rules.js";
import type { AffixSide, WeightConfidence } from "../types.js";
import type { PushLeverFn } from "./action_pruning.js";
import {
  boneFamilyForBaseSlug,
  buildAddTransitions,
  isUnitDistribution,
  mergeTransitions,
  type V2PoolCache,
} from "./pool_cache.js";
import { splitDesecratedJunkRemoval } from "./rare_actions.js";
import { countJunkSides, encodeV2State } from "./state_codec.js";
import type { SspV2State } from "./types.js";

/** Compose N sequential normal-pool add draws (used for Greater Exaltation=2 and Orb of Alchemy=4). */
function composeMultiNormalDraws(
  startState: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  draws: number,
  sideOnly: AffixSide | null,
  floor: number,
  nextRarity: "RARE",
): {
  readonly transitions: Array<readonly [SspV2State, number]>;
  readonly confidence: WeightConfidence;
} {
  const { base, goalSet } = cache;
  let frontier: Array<readonly [SspV2State, number]> = [[startState, 1.0]];
  let conf: WeightConfidence = "verified_community";
  const freshCode = encodeV2State(freshState);

  for (let d = 0; d < draws; d += 1) {
    const nextAcc: Array<readonly [SspV2State, number]> = [];
    for (const [cur, pCur] of frontier) {
      if (pCur <= 1e-12) continue;
      if (d > 0 && encodeV2State(cur) === freshCode) {
        nextAcc.push([cur, pCur]);
        continue;
      }
      const openP = sideOnly !== "suffix" && cur.nPref < base.maxPrefixes;
      const openS = sideOnly !== "prefix" && cur.nSuff < base.maxSuffixes;
      if (!openP && !openS) {
        nextAcc.push([cur, pCur]);
        continue;
      }
      const probs = cache.normalAddProbs(
        openP,
        openS,
        floor,
        cur.hitMask,
        cur.heavyPad,
        nextRarity,
        false,
      );
      conf = probs.confidence;
      const stepTrans = buildAddTransitions(cur, freshState, goalSet, probs, { nextRarity });
      for (const [ns, pStep] of stepTrans) {
        nextAcc.push([ns, pCur * pStep]);
      }
    }
    frontier = mergeTransitions(nextAcc);
  }
  return { transitions: frontier, confidence: conf };
}

export function appendNormalAlchemyOpener(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  baseCostEx: number,
  pushLever: PushLeverFn,
): void {
  // Only useful when base is non-trivial (>=15 Ex); on cheap bases Transmute+Augment dominates.
  if (baseCostEx < 15) return;
  const composed = composeMultiNormalDraws(st, freshState, cache, 4, null, 1, "RARE");
  if (composed.transitions.length > 0) {
    // Collapse 0-hit Alchemy whiffs directly into freshState replacement to prevent 4-mod junk fanout
    const pruned: Array<readonly [SspV2State, number]> = [];
    let missFreshProb = 0;
    for (const [ns, p] of composed.transitions) {
      if (ns.hitMask === 0) {
        missFreshProb += p;
      } else {
        pruned.push([ns, p]);
      }
    }
    if (missFreshProb > 1e-12) {
      pruned.push([freshState, missFreshProb]);
    }
    pushLever("Orb of Alchemy", [], mergeTransitions(pruned), composed.confidence, {
      replacementReturnProb: missFreshProb,
      note: "点金石直接生成 4 词稀有装起手",
    });
  }
}

export function appendCatalysingAndGreaterExalt(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
): void {
  if (st.hitMask === 0) return;
  const { base, goalSet } = cache;
  const openPCount = Math.max(0, base.maxPrefixes - st.nPref);
  const openSCount = Math.max(0, base.maxSuffixes - st.nSuff);
  const openP = openPCount > 0;
  const openS = openSCount > 0;
  if (!openP && !openS) return;

  // 1. Omen of Catalysing Exaltation (consumed matching catalyst quality -> tag weight boost)
  const refillCostEx = cache.catalystRefillCostEx;
  if (cache.relevantCatalystTags.length > 0) {
    for (const cat of cache.relevantCatalystTags) {
      if (!cat.targetIndices.some((i) => (st.hitMask & (1 << i)) === 0)) continue;
      const catVariants: ReadonlyArray<readonly [readonly string[], boolean, boolean]> = [
        [["Omen of Catalysing Exaltation"], openP, openS],
        [
          ["Omen of Catalysing Exaltation", "Omen of Sinistral Exaltation"],
          openP && cat.hasPrefixTarget,
          false,
        ],
        [
          ["Omen of Catalysing Exaltation", "Omen of Dextral Exaltation"],
          false,
          openS && cat.hasSuffixTarget,
        ],
      ];
      for (const [lname, floor] of EXALT_ORB_FLOORS) {
        for (const [omens, op, os] of catVariants) {
          if (!op && !os) continue;
          const probs = cache.normalAddProbs(
            op,
            os,
            floor,
            st.hitMask,
            st.heavyPad,
            "RARE",
            false,
            cat.tag,
            CATALYST_REFILL_QUALITY,
          );
          const trans = buildAddTransitions(st, freshState, goalSet, probs);
          pushLever(
            lname,
            omens,
            trans,
            // The weight scalar is an unpublished community calibration, so a catalyst-boosted
            // action can never be more confident than `empirical_estimate`.
            lowestConfidence([probs.confidence, "empirical_estimate"]),
            {
              extraCurrencyCostEx: refillCostEx,
              note: `消耗 ${CATALYST_REFILL_QUALITY}% ${cat.tag} 催化剂品质 + 催化崇高预兆（权重标量为社区/CoE 校准值，另计 ${refillCostEx.toFixed(2)} Ex 催化剂补涂成本）`,
            },
          );
        }
      }
    }
  }

  // 2. Omen of Greater Exaltation (exact 2-draw Exalted Orb when >=2 open slots remain)
  if (openPCount + openSCount >= 2) {
    const greaterVariants: ReadonlyArray<readonly [readonly string[], AffixSide | null]> = [
      [["Omen of Greater Exaltation"], null],
      ...(openPCount >= 2
        ? ([[["Omen of Greater Exaltation", "Omen of Sinistral Exaltation"], "prefix"]] as const)
        : []),
      ...(openSCount >= 2
        ? ([[["Omen of Greater Exaltation", "Omen of Dextral Exaltation"], "suffix"]] as const)
        : []),
    ];
    for (const [lname, floor] of EXALT_ORB_FLOORS) {
      for (const [omens, sideOnly] of greaterVariants) {
        const composed = composeMultiNormalDraws(st, freshState, cache, 2, sideOnly, floor, "RARE");
        pushLever(lname, omens, composed.transitions, composed.confidence, {
          note: "高阶崇高预兆：单次消耗追加 2 条词缀",
        });
      }
    }
  }
}

export function appendAbyssMarkActions(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
): void {
  const { base, goalSet } = cache;
  const bfam = boneFamilyForBaseSlug(base.poe2dbSlug);
  if (bfam === null || st.hasDesecrated) return;

  const { junkP, junkS } = countJunkSides(st, goalSet);
  const fracIdx = st.fracturedTargetIdx;
  const fracSide =
    fracIdx >= 0 && (st.hitMask & (1 << fracIdx)) !== 0
      ? (goalSet.allTargets[fracIdx]?.affixSide ?? null)
      : null;

  // Phase A: Apply Essence of the Abyss on a 5..6-mod Rare item with >=2 hits & junk to mark a junk slot
  const hitCount = st.nPref + st.nSuff - junkP - junkS;
  if (!st.hasAbyssMark && st.nPref + st.nSuff >= 5 && hitCount >= 2 && (junkP > 0 || junkS > 0)) {
    const abyssVariants: ReadonlyArray<readonly [readonly string[], AffixSide]> = [
      ...(junkP > 0 ? ([[["Omen of Sinistral Crystallisation"], "prefix"]] as const) : []),
      ...(junkS > 0 ? ([[["Omen of Dextral Crystallisation"], "suffix"]] as const) : []),
    ];
    for (const [omens, side] of abyssVariants) {
      const sideJunk = side === "prefix" ? junkP : junkS;
      const remTot = (side === "prefix" ? st.nPref : st.nSuff) - (fracSide === side ? 1 : 0);
      if (remTot <= 0 || sideJunk <= 0) continue;
      // Only synthesize when this side has pure junk (100% safe) or 1 removable target max
      const dist: Array<readonly [SspV2State, number]> = [
        [{ ...st, hasAbyssMark: true }, sideJunk / remTot],
      ];
      for (let i = 0; i < goalSet.allTargets.length; i += 1) {
        const t = goalSet.allTargets[i];
        if (t === undefined || (st.hitMask & (1 << i)) === 0 || i === fracIdx) continue;
        if (t.affixSide !== side) continue;
        dist.push([{ ...st, hitMask: st.hitMask & ~(1 << i), hasAbyssMark: true }, 1.0 / remTot]);
      }
      // A non-target, non-junk affix on that side (crafted/desecrated filler) has no branch here;
      // never let a distribution summing to < 1 leak an under-counted cost into the solver.
      if (!isUnitDistribution(dist)) continue;
      pushLever("Essence of the Abyss", omens, mergeTransitions(dist), "exact_deterministic", {
        note: `深渊精华 + ${omens[0]}：将${side === "prefix" ? "前缀" : "后缀"}废词转为深渊领主之印，供后续骨头零风险定点替换`,
      });
    }
    return;
  }

  // Phase B: Replace Mark of the Abyssal Lord with a Desecration Bone (0% risk to all target mods!)
  if (st.hasAbyssMark && (junkP > 0 || junkS > 0)) {
    const boneSpec =
      bfam === "Cranium" || bfam === "Vertebrae"
        ? {
            name: `Preserved ${bfam}`,
            minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
          }
        : cache.ilvl >= CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient
          ? {
              name: `Ancient ${bfam}`,
              minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
            }
          : {
              name: `Preserved ${bfam}`,
              minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
            };
    const sub: SspV2State = {
      ...st,
      nPref: junkP > 0 ? st.nPref - 1 : st.nPref,
      nSuff: junkP > 0 ? st.nSuff : st.nSuff - 1,
      hasAbyssMark: false,
    };
    const openP = sub.nPref < base.maxPrefixes;
    const openS = sub.nSuff < base.maxSuffixes;
    const markVariants: ReadonlyArray<readonly [readonly string[], boolean, boolean, boolean]> = [
      [[], openP, openS, false],
      [["Omen of Abyssal Echoes"], openP, openS, true],
      ...(openP
        ? ([
            [["Omen of Sinistral Necromancy", "Omen of Abyssal Echoes"], true, false, true],
          ] as const)
        : []),
      ...(openS
        ? ([[["Omen of Dextral Necromancy", "Omen of Abyssal Echoes"], false, true, true]] as const)
        : []),
    ];
    for (const [omens, op, os, ech] of markVariants) {
      if (!op && !os) continue;
      const probs = cache.desecrateProbs(op, os, boneSpec.minModLevelFloor, sub.hitMask, ech, null);
      const trans = buildAddTransitions(sub, freshState, goalSet, probs, { setDesecrated: true });
      pushLever(boneSpec.name, omens, trans, probs.confidence, {
        note: "骨头 100% 定点吞掉深渊领主之印（零误伤其余 5 词）",
      });
    }
  }
}

/**
 * Chaos Orb + `Omen of Whittling` + `Omen of Sinistral/Dextral Erasure`: the pair is legal and the
 * removal is the lowest required-level affix *of that side* (fractured and off-side affixes are
 * filtered first, ties are uniform). Only generated when `sideWhittleMask` proved that side has
 * junk strictly below that side's targets; a tie (`whittleState === 2`) is handled by
 * `appendRareWhittleAndAnnul`, which models the uniform tie risk.
 */
export function appendPerSideWhittleActions(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
): void {
  const sideW = st.sideWhittleMask ?? 0;
  if (sideW === 0) return;
  const { base, goalSet } = cache;
  const { junkP, junkS } = countJunkSides(st, goalSet);
  const junkTot = junkP + junkS;
  const configs: ReadonlyArray<readonly [boolean, string, number]> = [
    ...((sideW & 1) !== 0 && junkP > 0
      ? ([[true, "Omen of Sinistral Erasure", junkP]] as const)
      : []),
    ...((sideW & 2) !== 0 && junkS > 0
      ? ([[false, "Omen of Dextral Erasure", junkS]] as const)
      : []),
  ];
  for (const [remP, erasureOmen, sideJunk] of configs) {
    const nextJunk = junkTot - 1;
    const sub: SspV2State = {
      ...st,
      nPref: st.nPref - (remP ? 1 : 0),
      nSuff: st.nSuff - (remP ? 0 : 1),
      whittleState: nextJunk > 0 ? 3 : 0,
      sideWhittleMask: sideW & ~(remP ? 1 : 2),
      heavyPad: nextJunk > 0 ? st.heavyPad : false,
    };
    for (const [lname, floor] of CHAOS_ORB_FLOORS) {
      const dist: Array<readonly [SspV2State, number]> = [];
      let conf: WeightConfidence = "verified_community";
      let jpProb = 0;
      let jpResaleW = 0;
      const jpByResale = new Map<number, number>();
      // Same desecrated-junk split and jackpot accounting as `appendRareWhittleAndAnnul`.
      for (const [branch, branchW] of splitDesecratedJunkRemoval(
        st,
        remP ? "prefix" : "suffix",
        sideJunk,
        sub,
        1.0,
      )) {
        const probs = cache.normalAddProbs(
          branch.nPref < base.maxPrefixes,
          branch.nSuff < base.maxSuffixes,
          floor,
          branch.hitMask,
          branch.heavyPad,
        );
        conf = probs.confidence;
        for (const [ns, p] of buildAddTransitions(branch, freshState, goalSet, probs)) {
          dist.push([ns, branchW * p]);
        }
        if (probs.jackpotProb > 0) {
          jpProb += branchW * probs.jackpotProb;
          jpResaleW += branchW * probs.jackpotProb * probs.jackpotAvgResaleEx;
          for (const [jpP, resale] of probs.jackpotOutcomes) {
            jpByResale.set(resale, (jpByResale.get(resale) ?? 0) + branchW * jpP);
          }
        }
      }
      const jpOutcomes: Array<readonly [number, number]> = [...jpByResale.entries()].map(
        ([resale, p]) => [p, resale] as const,
      );
      pushLever(lname, ["Omen of Whittling", erasureOmen], mergeTransitions(dist), conf, {
        replacementReturnProb: jpProb,
        jackpotProb: jpProb,
        jackpotResaleEx: jpProb > 0 ? jpResaleW / jpProb : 0,
        jackpotOutcomes: jpOutcomes,
        note: `分侧削切（Whittling + ${erasureOmen}）：按同侧最低需求等级定点剔除${remP ? "前缀" : "后缀"}废词，跨侧保护对侧低级毕业词（平级不置安全位，不给该侧边）`,
      });
    }
  }
}
