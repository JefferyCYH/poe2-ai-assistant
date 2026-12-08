// SPDX-License-Identifier: GPL-3.0-only
/**
 * Rare-item and Annul hyperedge action synthesis helpers for CraftSolver v2 (`ssp_v2`).
 * Pure isomorphic module (0 node:* imports, 0 coupling to `mdp/*`).
 */

import { CHAOS_ORB_FLOORS, CRAFT_VERSION_RULES, EXALT_ORB_FLOORS } from "../rules/version_rules.js";
import type { AffixSide, WeightConfidence } from "../types.js";
import {
  appendFullRareBoneOverwrite,
  type PushLeverFn,
  pushNormalAddWithOptionalLiquidation,
} from "./action_pruning.js";
import {
  boneFamilyForBaseSlug,
  buildAddTransitions,
  mergeTransitions,
  type V2PoolCache,
} from "./pool_cache.js";
import { countJunkSides } from "./state_codec.js";
import type { SspV2State } from "./types.js";

export function appendRareExaltAndDesecrate(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
): void {
  const base = cache.base;
  const { goalSet } = cache;
  const openP = st.nPref < base.maxPrefixes;
  const openS = st.nSuff < base.maxSuffixes;

  if (openP || openS) {
    const exaltVariants: ReadonlyArray<readonly [readonly string[], boolean, boolean]> = [
      [[], openP, openS],
      [["Omen of Sinistral Exaltation"], openP, false],
      [["Omen of Dextral Exaltation"], false, openS],
    ];
    for (const [lname, floor] of EXALT_ORB_FLOORS) {
      for (const [omens, op, os] of exaltVariants) {
        if (!op && !os) continue;
        pushNormalAddWithOptionalLiquidation(
          st,
          freshState,
          cache,
          pushLever,
          lname,
          omens,
          op,
          os,
          floor,
          "RARE",
        );
      }
    }
  }

  const bfam = boneFamilyForBaseSlug(base.poe2dbSlug);
  if (bfam !== null && !st.hasDesecrated) {
    const boneTiers: Array<{ readonly name: string; readonly minModLevelFloor: number }> = [];
    if (bfam === "Cranium" || bfam === "Vertebrae") {
      boneTiers.push({
        name: `Preserved ${bfam}`,
        minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
      });
    } else {
      if (cache.ilvl <= CRAFT_VERSION_RULES.boneMaxItemLevels.gnawed) {
        boneTiers.push({
          name: `Gnawed ${bfam}`,
          minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.gnawed,
        });
      }
      boneTiers.push({
        name: `Preserved ${bfam}`,
        minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
      });
      if (cache.ilvl >= CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient) {
        boneTiers.push({
          name: `Ancient ${bfam}`,
          minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
        });
      }
    }
    if (openP || openS) {
      const boneVariants: Array<
        readonly [readonly string[], boolean, boolean, boolean, string | null]
      > = [
        [[], openP, openS, false, null],
        [["Omen of Sinistral Necromancy"], openP, false, false, null],
        [["Omen of Dextral Necromancy"], false, openS, false, null],
        [["Omen of Abyssal Echoes"], openP, openS, true, null],
        [["Omen of Sinistral Necromancy", "Omen of Abyssal Echoes"], openP, false, true, null],
        [["Omen of Dextral Necromancy", "Omen of Abyssal Echoes"], false, openS, true, null],
      ];
      for (const boss of cache.relevantBossOmens) {
        if (!boss.targetIndices.some((i) => (st.hitMask & (1 << i)) === 0)) continue;
        boneVariants.push([[boss.omenName], openP, openS, false, boss.bossTag]);
        boneVariants.push([
          [boss.omenName, "Omen of Abyssal Echoes"],
          openP,
          openS,
          true,
          boss.bossTag,
        ]);
        if (openP && boss.hasPrefixTarget) {
          boneVariants.push([
            [boss.omenName, "Omen of Sinistral Necromancy"],
            true,
            false,
            false,
            boss.bossTag,
          ]);
          boneVariants.push([
            [boss.omenName, "Omen of Sinistral Necromancy", "Omen of Abyssal Echoes"],
            true,
            false,
            true,
            boss.bossTag,
          ]);
        }
        if (openS && boss.hasSuffixTarget) {
          boneVariants.push([
            [boss.omenName, "Omen of Dextral Necromancy"],
            false,
            true,
            false,
            boss.bossTag,
          ]);
          boneVariants.push([
            [boss.omenName, "Omen of Dextral Necromancy", "Omen of Abyssal Echoes"],
            false,
            true,
            true,
            boss.bossTag,
          ]);
        }
      }
      for (const boneSpec of boneTiers) {
        for (const [omens, op, os, ech, bossTag] of boneVariants) {
          if (!op && !os) continue;
          const probs = cache.desecrateProbs(
            op,
            os,
            boneSpec.minModLevelFloor,
            st.hitMask,
            ech,
            bossTag,
          );
          const trans = buildAddTransitions(st, freshState, goalSet, probs, {
            setDesecrated: true,
          });
          pushLever(boneSpec.name, omens, trans, probs.confidence);
        }
      }
      // Side-constrained Necromancy omen on a full side overwrites that side even when opposite side is open
      if (!openP && openS) {
        appendFullRareBoneOverwrite(st, freshState, cache, boneTiers, pushLever, "prefix");
      } else if (openP && !openS) {
        appendFullRareBoneOverwrite(st, freshState, cache, boneTiers, pushLever, "suffix");
      }
    } else {
      appendFullRareBoneOverwrite(st, freshState, cache, boneTiers, pushLever);
    }
  }

  const totalMods = st.nPref + st.nSuff;
  if (
    totalMods >= CRAFT_VERSION_RULES.singleItemModCaps.fractureMinMods &&
    st.fracturedTargetIdx < 0 &&
    st.hitMask !== 0
  ) {
    const fracDist: Array<readonly [SspV2State, number]> = [];
    let lockedCount = 0;
    for (let i = 0; i < goalSet.allTargets.length; i += 1) {
      if ((st.hitMask & (1 << i)) === 0) continue;
      lockedCount += 1;
      fracDist.push([{ ...st, fracturedTargetIdx: i }, 1.0 / totalMods]);
    }
    const missProb = Math.max(0, (totalMods - lockedCount) / totalMods);
    if (missProb > 1e-12) {
      fracDist.push([freshState, missProb]);
    }
    pushLever("Fracturing Orb", [], mergeTransitions(fracDist), "exact_deterministic", {
      replacementReturnProb: missProb,
    });
  }
}

export function splitDesecratedJunkRemoval(
  st: SspV2State,
  removedSide: AffixSide,
  junkOnRemovedSide: number,
  nextBase: SspV2State,
  prob: number,
): Array<readonly [SspV2State, number]> {
  if (!st.hasDesecrated || st.desecratedJunkSide !== removedSide || junkOnRemovedSide <= 0) {
    return [[nextBase, prob]];
  }
  const pClear = 1.0 / junkOnRemovedSide;
  const out: Array<readonly [SspV2State, number]> = [
    [{ ...nextBase, hasDesecrated: false, desecratedJunkSide: null }, prob * pClear],
  ];
  if (junkOnRemovedSide > 1) {
    out.push([nextBase, prob * (1.0 - pClear)]);
  }
  return out;
}

export function appendRareWhittleAndAnnul(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
): void {
  const base = cache.base;
  const { goalSet } = cache;
  const { junkP, junkS, hitP, hitS } = countJunkSides(st, goalSet);
  const junkTot = junkP + junkS;
  const fracIdx = st.fracturedTargetIdx;
  const fracSide =
    fracIdx >= 0 && (st.hitMask & (1 << fracIdx)) !== 0
      ? (goalSet.allTargets[fracIdx]?.affixSide ?? null)
      : null;

  if (junkTot > 0 && (st.whittleState === 1 || st.whittleState === 2)) {
    const pSafe = st.whittleState === 1 ? 1.0 : 0.5;
    const whittleConfigs: Array<readonly [readonly string[], number, number, string]> = [
      [
        ["Omen of Whittling"],
        junkP / junkTot,
        junkS / junkTot,
        st.whittleState === 1
          ? "最低需求等级为废词，削切预兆 100% 精准剔除废词"
          : "废词与目标词最低等级平局，削切存在 50% 误伤风险",
      ],
    ];
    // Only the global `Omen of Whittling` lives here. `Whittling + Sinistral/Dextral Erasure`
    // is owned by `appendPerSideWhittleActions`, which alone can prove a side is safe via
    // `sideWhittleMask`; the global whittleState only proves `min(all junk) < min(all targets)`.
    for (const [omens, pJp, pJs, note] of whittleConfigs) {
      for (const [lname, floor] of CHAOS_ORB_FLOORS) {
        const dist: Array<readonly [SspV2State, number]> = [];
        let conf: WeightConfidence = "verified_community";
        let totalJpProb = 0;
        let totalJpResaleW = 0;
        const jpByResale = new Map<number, number>();
        for (const [remP, ws] of [
          [true, pJp],
          [false, pJs],
        ] as const) {
          if (ws <= 0) continue;
          const nextWhittle = junkTot - 1 > 0 ? 3 : 0;
          const baseSub: SspV2State = {
            ...st,
            nPref: st.nPref - (remP ? 1 : 0),
            nSuff: st.nSuff - (remP ? 0 : 1),
            whittleState: nextWhittle,
            // The removed side may still hold junk, but no longer a proven-safe lowest one: keep
            // the mask honest so the solver cannot chain "free" per-side whittles.
            sideWhittleMask: (st.sideWhittleMask ?? 0) & ~(remP ? 1 : 2),
            heavyPad: junkTot - 1 > 0 ? st.heavyPad : false,
          };
          const subBranches = splitDesecratedJunkRemoval(
            st,
            remP ? "prefix" : "suffix",
            remP ? junkP : junkS,
            baseSub,
            ws,
          );
          for (const [sub, subW] of subBranches) {
            const probs = cache.normalAddProbs(
              sub.nPref < base.maxPrefixes,
              sub.nSuff < base.maxSuffixes,
              floor,
              st.hitMask,
              sub.heavyPad,
            );
            conf = probs.confidence;
            if (probs.jackpotProb > 0) {
              totalJpProb += pSafe * subW * probs.jackpotProb;
              totalJpResaleW += pSafe * subW * probs.jackpotProb * probs.jackpotAvgResaleEx;
              for (const [jpP, resale] of probs.jackpotOutcomes) {
                jpByResale.set(resale, (jpByResale.get(resale) ?? 0) + pSafe * subW * jpP);
              }
            }
            for (const [ns, p] of buildAddTransitions(sub, freshState, goalSet, probs)) {
              dist.push([ns, pSafe * subW * p]);
            }
          }
        }
        const tieBrickProb = st.whittleState === 2 ? 1 - pSafe : 0;
        if (tieBrickProb > 0) dist.push([freshState, tieBrickProb]);
        const jpOutcomes: Array<readonly [number, number]> = [...jpByResale.entries()].map(
          ([resale, p]) => [p, resale] as const,
        );
        pushLever(lname, omens, mergeTransitions(dist), conf, {
          whittleTieRisk: st.whittleState === 2,
          replacementReturnProb: tieBrickProb + totalJpProb,
          jackpotProb: totalJpProb,
          jackpotResaleEx: totalJpProb > 0 ? totalJpResaleW / totalJpProb : 0,
          jackpotOutcomes: jpOutcomes,
          note,
        });
      }
    }
  }

  // Side-restricted Erasure Chaos: protects completed/occupied opposite side (e.g. finished suffixes + Sinistral Erasure)
  const erasureSides: ReadonlyArray<readonly [AffixSide, string, number, number, boolean]> = [
    [
      "prefix",
      "Omen of Sinistral Erasure",
      junkP,
      st.nPref - (fracSide === "prefix" ? 1 : 0),
      hitS > 0 || st.nSuff >= base.maxSuffixes,
    ],
    [
      "suffix",
      "Omen of Dextral Erasure",
      junkS,
      st.nSuff - (fracSide === "suffix" ? 1 : 0),
      hitP > 0 || st.nPref >= base.maxPrefixes,
    ],
  ];
  for (const [side, omenName, sideJunk, remTot, protectOpp] of erasureSides) {
    if (!protectOpp || sideJunk <= 0 || remTot <= 0) continue;
    for (const [lname, floor] of CHAOS_ORB_FLOORS) {
      const dist: Array<readonly [SspV2State, number]> = [];
      let conf: WeightConfidence = "verified_community";
      const subSources: Array<readonly [SspV2State, number]> = [];
      const nextJunk = junkTot - 1;
      const baseJunkSub: SspV2State = {
        ...st,
        nPref: st.nPref - (side === "prefix" ? 1 : 0),
        nSuff: st.nSuff - (side === "suffix" ? 1 : 0),
        whittleState: nextJunk > 0 ? 3 : 0,
        heavyPad: nextJunk > 0 ? st.heavyPad : false,
      };
      for (const b of splitDesecratedJunkRemoval(
        st,
        side,
        sideJunk,
        baseJunkSub,
        sideJunk / remTot,
      )) {
        subSources.push(b);
      }
      for (let i = 0; i < goalSet.allTargets.length; i += 1) {
        const t = goalSet.allTargets[i];
        if (t === undefined || (st.hitMask & (1 << i)) === 0 || i === fracIdx) continue;
        if (t.affixSide !== side) continue;
        subSources.push([
          {
            ...st,
            hitMask: st.hitMask & ~(1 << i),
            nPref: st.nPref - (side === "prefix" ? 1 : 0),
            nSuff: st.nSuff - (side === "suffix" ? 1 : 0),
          },
          1.0 / remTot,
        ]);
      }
      let totalJpProb = 0;
      let totalJpResaleW = 0;
      const jpByResale = new Map<number, number>();
      for (const [sub, w] of subSources) {
        const probs = cache.normalAddProbs(
          sub.nPref < base.maxPrefixes,
          sub.nSuff < base.maxSuffixes,
          floor,
          sub.hitMask,
          sub.heavyPad,
        );
        conf = probs.confidence;
        if (probs.jackpotProb > 0) {
          totalJpProb += w * probs.jackpotProb;
          totalJpResaleW += w * probs.jackpotProb * probs.jackpotAvgResaleEx;
          for (const [jpP, resale] of probs.jackpotOutcomes) {
            jpByResale.set(resale, (jpByResale.get(resale) ?? 0) + w * jpP);
          }
        }
        for (const [ns, p] of buildAddTransitions(sub, freshState, goalSet, probs)) {
          dist.push([ns, w * p]);
        }
      }
      const jpOutcomes: Array<readonly [number, number]> = [...jpByResale.entries()].map(
        ([resale, p]) => [p, resale] as const,
      );
      pushLever(lname, [omenName], mergeTransitions(dist), conf, {
        replacementReturnProb: totalJpProb,
        jackpotProb: totalJpProb,
        jackpotResaleEx: totalJpProb > 0 ? totalJpResaleW / totalJpProb : 0,
        jackpotOutcomes: jpOutcomes,
        note: `${omenName} 仅抹除${side === "prefix" ? "前缀" : "后缀"}，保护对侧已成词缀`,
      });
    }
  }
}

export function appendAnnulActions(
  st: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
): void {
  const { goalSet } = cache;
  const { junkP, junkS } = countJunkSides(st, goalSet);
  const junkTot = junkP + junkS;

  // Deterministic Omen of Light removal of a missed/junk desecrated mod (reversible desecration loop!)
  if (
    st.rarity === "RARE" &&
    st.hasDesecrated &&
    st.desecratedJunkSide !== null &&
    st.desecratedJunkSide !== undefined
  ) {
    const isP = st.desecratedJunkSide === "prefix";
    if ((isP && st.nPref > 0 && junkP > 0) || (!isP && st.nSuff > 0 && junkS > 0)) {
      const nextJunk = junkTot - 1;
      const cleaned: SspV2State = {
        ...st,
        nPref: st.nPref - (isP ? 1 : 0),
        nSuff: st.nSuff - (isP ? 0 : 1),
        whittleState: nextJunk > 0 ? 3 : 0,
        heavyPad: nextJunk > 0 ? st.heavyPad : false,
        hasDesecrated: false,
        desecratedJunkSide: null,
      };
      pushLever("Orb of Annulment", ["Omen of Light"], [[cleaned, 1.0]], "exact_deterministic", {
        note: "光明预兆 + 剥离石：100% 精准剥离废亵渎词缀，开启可逆深渊重洗循环",
      });
    }
  }

  const annulVariants: ReadonlyArray<readonly [readonly string[], AffixSide | null]> = [
    [[], null],
    [["Omen of Sinistral Annulment"], "prefix"],
    [["Omen of Dextral Annulment"], "suffix"],
  ];
  for (const [omens, sideOnly] of annulVariants) {
    const remP = sideOnly !== "suffix" ? st.nPref : 0;
    const remS = sideOnly !== "prefix" ? st.nSuff : 0;
    const fracIdx = st.fracturedTargetIdx;
    const fracLock =
      fracIdx >= 0 &&
      (st.hitMask & (1 << fracIdx)) !== 0 &&
      (sideOnly === null || goalSet.allTargets[fracIdx]?.affixSide === sideOnly);
    const remTot = remP + remS - (fracLock ? 1 : 0);
    if (remTot <= 0) continue;
    const dist: Array<readonly [SspV2State, number]> = [];
    if (remP > 0 && junkP > 0) {
      const nextJunk = junkTot - 1;
      const nextBase: SspV2State = {
        ...st,
        nPref: st.nPref - 1,
        whittleState: nextJunk > 0 ? 3 : 0,
        heavyPad: nextJunk > 0 ? st.heavyPad : false,
      };
      for (const b of splitDesecratedJunkRemoval(st, "prefix", junkP, nextBase, junkP / remTot)) {
        dist.push(b);
      }
    }
    if (remS > 0 && junkS > 0) {
      const nextJunk = junkTot - 1;
      const nextBase: SspV2State = {
        ...st,
        nSuff: st.nSuff - 1,
        whittleState: nextJunk > 0 ? 3 : 0,
        heavyPad: nextJunk > 0 ? st.heavyPad : false,
      };
      for (const b of splitDesecratedJunkRemoval(st, "suffix", junkS, nextBase, junkS / remTot)) {
        dist.push(b);
      }
    }
    for (let i = 0; i < goalSet.allTargets.length; i += 1) {
      const t = goalSet.allTargets[i];
      if (t === undefined || (st.hitMask & (1 << i)) === 0) continue;
      if (sideOnly !== null && t.affixSide !== sideOnly) continue;
      if (i === fracIdx) continue;
      const dp = t.affixSide === "prefix" ? 1 : 0;
      dist.push([
        {
          ...st,
          hitMask: st.hitMask & ~(1 << i),
          nPref: st.nPref - dp,
          nSuff: st.nSuff - (1 - dp),
        },
        1.0 / remTot,
      ]);
    }
    pushLever("Orb of Annulment", omens, mergeTransitions(dist), "exact_deterministic");
  }
}

export function appendRarePerfectEssences(
  st: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
): void {
  if (st.hasCrafted || st.nPref + st.nSuff <= 0) return;
  const base = cache.base;
  const { goalSet } = cache;
  const { junkP, junkS } = countJunkSides(st, goalSet);
  const fracIdx = st.fracturedTargetIdx;
  const fracSide =
    fracIdx >= 0 && (st.hitMask & (1 << fracIdx)) !== 0
      ? (goalSet.allTargets[fracIdx]?.affixSide ?? null)
      : null;
  const crystVariants: ReadonlyArray<readonly [readonly string[], AffixSide | null]> = [
    [[], null],
    [["Omen of Sinistral Crystallisation"], "prefix"],
    [["Omen of Dextral Crystallisation"], "suffix"],
  ];

  for (const [idx, plist] of cache.matchingPerfEssences.entries()) {
    if ((st.hitMask & (1 << idx)) !== 0) continue;
    const isP = goalSet.allTargets[idx]?.affixSide === "prefix";
    const dpAdd = isP ? 1 : 0;
    const dsAdd = isP ? 0 : 1;
    for (const lv of plist.slice(0, 2)) {
      for (const [omens, sideOnly] of crystVariants) {
        const remP = sideOnly !== "suffix" ? st.nPref - (fracSide === "prefix" ? 1 : 0) : 0;
        const remS = sideOnly !== "prefix" ? st.nSuff - (fracSide === "suffix" ? 1 : 0) : 0;
        const remTot = remP + remS;
        if (remTot <= 0) continue;
        // When the forced side is already full, removing an opposite-side affix cannot free a slot;
        // never renormalize away opposite-side removals into a free Crystallisation omen.
        if (isP && st.nPref >= base.maxPrefixes && remS > 0) continue;
        if (!isP && st.nSuff >= base.maxSuffixes && remP > 0) continue;
        const dist: Array<readonly [SspV2State, number]> = [];
        const junkTot = junkP + junkS;
        const nextJunkAfterRem = junkTot - 1;
        const nextWhittleAfterJunk =
          nextJunkAfterRem > 0 ? (st.whittleState === 1 ? 3 : st.whittleState) : 0;
        const nextHeavyAfterJunk = nextJunkAfterRem > 0 ? st.heavyPad : false;
        if (
          remP > 0 &&
          junkP > 0 &&
          ((isP && st.nPref - 1 < base.maxPrefixes) || (!isP && st.nSuff < base.maxSuffixes))
        ) {
          dist.push([
            {
              ...st,
              hitMask: st.hitMask | (1 << idx),
              nPref: st.nPref - 1 + dpAdd,
              nSuff: st.nSuff + dsAdd,
              whittleState: nextWhittleAfterJunk,
              heavyPad: nextHeavyAfterJunk,
              hasCrafted: true,
            },
            junkP / remTot,
          ]);
        }
        if (
          remS > 0 &&
          junkS > 0 &&
          ((!isP && st.nSuff - 1 < base.maxSuffixes) || (isP && st.nPref < base.maxPrefixes))
        ) {
          dist.push([
            {
              ...st,
              hitMask: st.hitMask | (1 << idx),
              nPref: st.nPref + dpAdd,
              nSuff: st.nSuff - 1 + dsAdd,
              whittleState: nextWhittleAfterJunk,
              heavyPad: nextHeavyAfterJunk,
              hasCrafted: true,
            },
            junkS / remTot,
          ]);
        }
        for (let hI = 0; hI < goalSet.allTargets.length; hI += 1) {
          const ht = goalSet.allTargets[hI];
          if (ht === undefined || (st.hitMask & (1 << hI)) === 0) continue;
          if (sideOnly !== null && ht.affixSide !== sideOnly) continue;
          if (hI === fracIdx) continue;
          const dp = ht.affixSide === "prefix" ? 1 : 0;
          const np2 = st.nPref - dp + dpAdd;
          const ns2 = st.nSuff - (1 - dp) + dsAdd;
          if (np2 <= base.maxPrefixes && ns2 <= base.maxSuffixes) {
            dist.push([
              {
                ...st,
                hitMask: (st.hitMask & ~(1 << hI)) | (1 << idx),
                nPref: np2,
                nSuff: ns2,
                hasCrafted: true,
              },
              1.0 / remTot,
            ]);
          }
        }
        const pSum = dist.reduce((acc, [, p]) => acc + p, 0);
        if (Math.abs(pSum - 1.0) > 1e-6) continue;
        pushLever(lv.name, omens, mergeTransitions(dist), "exact_deterministic");
      }
    }
  }
}
