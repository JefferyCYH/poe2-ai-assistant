// SPDX-License-Identifier: GPL-3.0-only
/**
 * CraftSolver v2 (`ssp_v2`) mod-pool probability cache with 22-bit whittle-level tracking,
 * heavy-pad denominator adjustment, and jackpot byproduct probability extraction.
 * Pure isomorphic module (0 node:* imports, 0 coupling to `mdp/*`).
 */

import type { ModPoolEngine } from "../pool/engine.js";
import { bossOmenAllowedOnBaseSlug } from "../pool/omen_validation.js";
import {
  exactBossOmenUnveilProb,
  exactThreeChoiceUnveilProb,
  filterPoolWithFamilyExemption,
} from "../pool/outcomes.js";
import { catalysingModWeight, DEFAULT_CATALYST_REFILL_COST_EX } from "../rules/catalyst_rules.js";
import { lowestConfidence } from "../rules/state_helpers.js";
import type { BaseItemEntry, LeverEntry, ModEntry, WeightConfidence } from "../types.js";
import type { CompiledJackpotPool } from "./jackpot_whitelist.js";
import type { OrderBookPriceModel } from "./orderbook_prices.js";
import {
  buildAddTransitions,
  isUnitDistribution,
  mergeTransitions,
  type V2AddProbs,
} from "./pool_transitions.js";
import { HEAVY_PAD_WEIGHT_THRESHOLD } from "./state_codec.js";
import type { ResolvedGoalSet } from "./types.js";

export { buildAddTransitions, isUnitDistribution, mergeTransitions, type V2AddProbs };

const JAWBONE_SLUGS: ReadonlySet<string> = new Set([
  "Claws",
  "Daggers",
  "Wands",
  "One_Hand_Swords",
  "One_Hand_Axes",
  "One_Hand_Maces",
  "Sceptres",
  "Spears",
  "Flails",
  "Bows",
  "Staves",
  "Two_Hand_Swords",
  "Two_Hand_Axes",
  "Two_Hand_Maces",
  "Quarterstaves",
  "Crossbows",
  "Talismans",
  "Quivers",
]);

const RIB_PREFIXES: readonly string[] = [
  "Body_Armours",
  "Helmets",
  "Gloves",
  "Boots",
  "Shields",
  "Bucklers",
  "Foci",
];

const JEWEL_SLUGS: ReadonlySet<string> = new Set(["Ruby", "Emerald", "Sapphire", "Diamond"]);

const BOSS_TAG_TO_OMEN: Readonly<Record<string, string>> = {
  amanamu: "Omen of the Liege",
  kurgal: "Omen of the Blackblooded",
  ulaman: "Omen of the Sovereign",
};

export interface RelevantBossOmen {
  readonly bossTag: string;
  readonly omenName: string;
  readonly targetIndices: readonly number[];
  readonly hasPrefixTarget: boolean;
  readonly hasSuffixTarget: boolean;
}

export interface RelevantCatalystTag {
  readonly tag: string;
  readonly targetIndices: readonly number[];
  readonly hasPrefixTarget: boolean;
  readonly hasSuffixTarget: boolean;
}

const CATALYST_ELIGIBLE_SLUGS: ReadonlySet<string> = new Set(["Rings", "Amulets"]);
const CATALYST_TAGS: ReadonlySet<string> = new Set([
  "life",
  "mana",
  "defence",
  "physical",
  "fire",
  "cold",
  "lightning",
  "chaos",
  "attack",
  "caster",
  "speed",
  "attribute",
]);

export function boneFamilyForBaseSlug(slug: string): string | null {
  if (slug === "Amulets" || slug === "Rings" || slug === "Belts") return "Collarbone";
  if (JEWEL_SLUGS.has(slug)) return "Cranium";
  if (slug.startsWith("Waystones")) return "Vertebrae";
  for (const pref of RIB_PREFIXES) {
    if (slug.startsWith(pref)) return "Rib";
  }
  return JAWBONE_SLUGS.has(slug) ? "Jawbone" : null;
}

export class V2PoolCache {
  readonly engine: ModPoolEngine;
  readonly base: BaseItemEntry;
  readonly ilvl: number;
  readonly goalSet: ResolvedGoalSet;
  readonly priceModel: OrderBookPriceModel;
  readonly jackpot: CompiledJackpotPool;
  readonly matchingEssences = new Map<number, LeverEntry[]>();
  readonly matchingPerfEssences = new Map<number, LeverEntry[]>();
  readonly relevantBossOmens: readonly RelevantBossOmen[];
  readonly relevantCatalystTags: readonly RelevantCatalystTag[];
  /** Ex cost of one 20-catalyst refill charged on every Catalysing Exaltation hyperedge. */
  readonly catalystRefillCostEx: number;
  readonly minTargetReqLevel: number;
  readonly targetMinReqLevelByIdx: readonly number[];
  readonly modWeightsById: ReadonlyMap<string, number>;

  private readonly normalPool: readonly ModEntry[];
  private readonly desecratedPool: readonly ModEntry[];
  private readonly effectiveTags: ReadonlySet<string>;
  private readonly normalCache = new Map<string, V2AddProbs>();
  private readonly desecrateCache = new Map<string, V2AddProbs>();
  private readonly leverCache = new Map<string, LeverEntry | null>();
  private readonly avgHeavyPadWeight: number;

  constructor(
    engine: ModPoolEngine,
    base: BaseItemEntry,
    ilvl: number,
    goalSet: ResolvedGoalSet,
    priceModel: OrderBookPriceModel,
    jackpot: CompiledJackpotPool,
    opts?: { readonly catalystRefillCostEx?: number | undefined },
  ) {
    this.engine = engine;
    this.base = base;
    this.ilvl = ilvl;
    this.goalSet = goalSet;
    this.priceModel = priceModel;
    this.jackpot = jackpot;
    const refill = opts?.catalystRefillCostEx;
    this.catalystRefillCostEx =
      refill !== undefined && Number.isFinite(refill) && refill >= 0
        ? refill
        : DEFAULT_CATALYST_REFILL_COST_EX;
    this.normalPool = engine.getModTiers(base.poe2dbSlug, "normal");
    this.desecratedPool = engine.getModTiers(base.poe2dbSlug, "desecrated");
    this.effectiveTags = new Set<string>([...base.tags, "default"]);

    const wMap = new Map<string, number>();
    let heavySum = 0;
    let heavyCnt = 0;
    for (const m of this.normalPool) {
      wMap.set(m.modId, m.weight);
      if (m.requiredLevel <= ilvl && m.weight >= HEAVY_PAD_WEIGHT_THRESHOLD) {
        heavySum += m.weight;
        heavyCnt += 1;
      }
    }
    this.modWeightsById = wMap;
    this.avgHeavyPadWeight = heavyCnt > 0 ? heavySum / heavyCnt : 0;

    let minTargetLvl = ilvl;
    const perTargetMin: number[] = [];
    for (const t of goalSet.allTargets) {
      let tMin = ilvl;
      for (const m of t.matchingEntries) {
        if (m.requiredLevel > 0 && m.requiredLevel < tMin) {
          tMin = m.requiredLevel;
        }
      }
      perTargetMin.push(tMin);
      if (tMin < minTargetLvl) minTargetLvl = tMin;
    }
    this.targetMinReqLevelByIdx = perTargetMin;
    this.minTargetReqLevel = minTargetLvl;

    const bossMap = new Map<string, { readonly indices: number[]; hasP: boolean; hasS: boolean }>();
    // Boss omens only exist for Weapon/Jewellery Desecration: on armour/jewel bases the game
    // ignores them, so `relevantBossOmens` must stay empty instead of emitting an illegal branch.
    if (bossOmenAllowedOnBaseSlug(base.poe2dbSlug)) {
      for (let i = 0; i < goalSet.allTargets.length; i += 1) {
        const t = goalSet.allTargets[i];
        if (t === undefined) continue;
        for (const m of t.matchingEntries) {
          if (m.sourcePool !== "desecrated" || m.bossTag === null || m.requiredLevel > ilvl) {
            continue;
          }
          if (BOSS_TAG_TO_OMEN[m.bossTag] === undefined) continue;
          const cur = bossMap.get(m.bossTag) ?? { indices: [], hasP: false, hasS: false };
          if (!cur.indices.includes(i)) cur.indices.push(i);
          if (m.affixSide === "prefix") cur.hasP = true;
          else if (m.affixSide === "suffix") cur.hasS = true;
          bossMap.set(m.bossTag, cur);
        }
      }
    }
    this.relevantBossOmens = [...bossMap.entries()].map(([bossTag, info]) => ({
      bossTag,
      omenName: BOSS_TAG_TO_OMEN[bossTag] ?? "",
      targetIndices: info.indices,
      hasPrefixTarget: info.hasP,
      hasSuffixTarget: info.hasS,
    }));

    const catMap = new Map<string, { readonly indices: number[]; hasP: boolean; hasS: boolean }>();
    if (CATALYST_ELIGIBLE_SLUGS.has(base.poe2dbSlug)) {
      for (let i = 0; i < goalSet.allTargets.length; i += 1) {
        const t = goalSet.allTargets[i];
        if (t === undefined) continue;
        for (const m of t.matchingEntries) {
          if (m.sourcePool !== "normal" || m.requiredLevel > ilvl) continue;
          for (const tag of m.modTags) {
            if (!CATALYST_TAGS.has(tag)) continue;
            const cur = catMap.get(tag) ?? { indices: [], hasP: false, hasS: false };
            if (!cur.indices.includes(i)) cur.indices.push(i);
            if (m.affixSide === "prefix") cur.hasP = true;
            else if (m.affixSide === "suffix") cur.hasS = true;
            catMap.set(tag, cur);
          }
        }
      }
    }
    this.relevantCatalystTags = [...catMap.entries()].map(([tag, info]) => ({
      tag,
      targetIndices: info.indices,
      hasPrefixTarget: info.hasP,
      hasSuffixTarget: info.hasS,
    }));

    const slug = base.poe2dbSlug;
    for (const lv of engine.listLevers(undefined, true)) {
      if (priceModel.baseBook.isExcluded(lv)) continue;
      const mid = lv.forcedMods[slug];
      if (!mid) continue;
      for (let i = 0; i < goalSet.allTargets.length; i += 1) {
        const t = goalSet.allTargets[i];
        if (t === undefined || !t.matchingModIds.has(mid)) continue;
        if (lv.category === "essence") {
          const list = this.matchingEssences.get(i) ?? [];
          list.push(lv);
          this.matchingEssences.set(i, list);
        } else if (
          lv.category === "perfect_or_corrupted_essence" ||
          lv.category === "alloy" ||
          lv.category === "liquid_emotion"
        ) {
          const list = this.matchingPerfEssences.get(i) ?? [];
          list.push(lv);
          this.matchingPerfEssences.set(i, list);
        }
      }
    }
  }

  private minHeldTargetReqLevel(hitMask: number): number {
    if (hitMask === 0) return this.minTargetReqLevel;
    let minLvl = this.ilvl;
    let found = false;
    for (let i = 0; i < this.targetMinReqLevelByIdx.length; i += 1) {
      if ((hitMask & (1 << i)) === 0) continue;
      const lvl = this.targetMinReqLevelByIdx[i] ?? this.ilvl;
      if (!found || lvl < minLvl) {
        minLvl = lvl;
        found = true;
      }
    }
    return found ? minLvl : this.minTargetReqLevel;
  }

  resolveLeverSafe(name: string): LeverEntry | null {
    const cached = this.leverCache.get(name);
    if (cached !== undefined) return cached;
    try {
      const lv = this.engine.resolveLever(name);
      this.leverCache.set(name, lv);
      return lv;
    } catch {
      this.leverCache.set(name, null);
      return null;
    }
  }

  normalAddProbs(
    openP: boolean,
    openS: boolean,
    floor: number,
    hitMask: number,
    heavyPad: boolean,
    resultRarity: "MAGIC" | "RARE" = "RARE",
    allowJackpotLiquidation = true,
    catalystTag: string | null = null,
    catalystQuality = 0,
  ): V2AddProbs {
    const key = `${openP ? 1 : 0}:${openS ? 1 : 0}:${floor}:${hitMask}:${heavyPad ? 1 : 0}:${resultRarity}:${allowJackpotLiquidation ? 1 : 0}:${catalystTag ?? ""}:${catalystQuality}`;
    const cached = this.normalCache.get(key);
    if (cached !== undefined) return cached;

    const blocked = new Set<string>();
    for (let i = 0; i < this.goalSet.allTargets.length; i += 1) {
      if ((hitMask & (1 << i)) !== 0) {
        const fam = this.goalSet.allTargets[i]?.familyId;
        if (fam !== undefined) blocked.add(fam);
      }
    }

    const preMods: ModEntry[] = [];
    for (const m of this.normalPool) {
      const sideOk = (m.affixSide === "prefix" && openP) || (m.affixSide === "suffix" && openS);
      if (!sideOk || m.weight <= 0) continue;
      if (m.families.some((f) => blocked.has(f))) continue;
      if (!this.engine.isTagEligible(m, this.effectiveTags)) continue;
      preMods.push(m);
    }

    const mods = filterPoolWithFamilyExemption(preMods, this.ilvl, floor);
    const weightOf = (m: ModEntry): number =>
      catalystTag !== null && catalystQuality > 0 && m.modTags.includes(catalystTag)
        ? catalysingModWeight(m.weight, catalystQuality)
        : m.weight;
    let rawTotW = 0;
    for (const m of mods) rawTotW += weightOf(m);

    const targetWeightsByIdx = new Map<number, number>();
    const targetModIds = new Set<string>();
    let totalTargetW = 0;
    for (let i = 0; i < this.goalSet.allTargets.length; i += 1) {
      if ((hitMask & (1 << i)) !== 0) continue;
      const t = this.goalSet.allTargets[i];
      if (t === undefined) continue;
      let wI = 0;
      for (const m of mods) {
        if (t.matchingModIds.has(m.modId)) {
          wI += weightOf(m);
          targetModIds.add(m.modId);
        }
      }
      if (wI > 0) {
        targetWeightsByIdx.set(i, wI);
        totalTargetW += wI;
      }
    }

    const nonTargetW = Math.max(0, rawTotW - totalTargetW);
    const padDeduction = heavyPad ? Math.min(nonTargetW * 0.2, this.avgHeavyPadWeight) : 0;
    const totW = Math.max(1, rawTotW - padDeduction);
    const hitProbs = new Map<number, number>();
    for (const [i, wI] of targetWeightsByIdx.entries()) {
      hitProbs.set(i, Math.min(1.0, wI / totW));
    }

    const heldCutoffLvl = this.minHeldTargetReqLevel(hitMask);
    let missPLowW = 0;
    let missPEqW = 0;
    let missPHighW = 0;
    let missSLowW = 0;
    let missSEqW = 0;
    let missSHighW = 0;
    let heavyMissPrefW = 0;
    let heavyMissSuffW = 0;
    let jpW = 0;
    let jpResaleWeighted = 0;
    const jpWeightByResale = new Map<number, number>();

    for (const m of mods) {
      if (targetModIds.has(m.modId)) continue;
      const mw = weightOf(m);
      if (
        allowJackpotLiquidation &&
        hitMask === 0 &&
        this.jackpot.enabled &&
        this.jackpot.valuationSource === "user_assumption" &&
        this.jackpot.jackpotModIds.has(m.modId)
      ) {
        const resale =
          resultRarity === "MAGIC"
            ? (this.jackpot.magicResaleByModId.get(m.modId) ?? 0)
            : (this.jackpot.rareResaleByModId.get(m.modId) ?? 0);
        if (resale > 0) {
          jpW += mw;
          jpResaleWeighted += mw * resale;
          jpWeightByResale.set(resale, (jpWeightByResale.get(resale) ?? 0) + mw);
          continue;
        }
      }
      const isHeavy = m.weight >= HEAVY_PAD_WEIGHT_THRESHOLD;
      if (m.affixSide === "prefix") {
        if (isHeavy) heavyMissPrefW += mw;
        if (m.requiredLevel < heldCutoffLvl) missPLowW += mw;
        else if (m.requiredLevel === heldCutoffLvl) missPEqW += mw;
        else missPHighW += mw;
      } else {
        if (isHeavy) heavyMissSuffW += mw;
        if (m.requiredLevel < heldCutoffLvl) missSLowW += mw;
        else if (m.requiredLevel === heldCutoffLvl) missSEqW += mw;
        else missSHighW += mw;
      }
    }

    const totalMissPrefW = missPLowW + missPEqW + missPHighW;
    const totalMissSuffW = missSLowW + missSEqW + missSHighW;
    const totalMissW = totalMissPrefW + totalMissSuffW;
    const heavyMissW = heavyMissPrefW + heavyMissSuffW;
    const hitSum = [...hitProbs.values()].reduce((acc, v) => acc + v, 0);
    // Allocate heavyPad deduction proportionally across all non-target outcomes (jackpot + junk)
    // so undiscounted jackpot weight cannot extinguish ordinary miss mass.
    const remNonTargetProb = Math.max(0, 1 - hitSum);
    const totalNonTargetPoolW = jpW + totalMissW;
    const nonTargetScale = totalNonTargetPoolW > 0 ? remNonTargetProb / totalNonTargetPoolW : 0;
    const jpProb = jpW * nonTargetScale;
    const jackpotOutcomes: Array<readonly [number, number]> = [];
    for (const [resale, w] of jpWeightByResale.entries()) {
      const p = w * nonTargetScale;
      if (p > 1e-12) jackpotOutcomes.push([p, resale]);
    }
    const conf: WeightConfidence =
      mods.length > 0 ? lowestConfidence(mods.map((m) => m.weightConfidence)) : "unmeasured";

    const res: V2AddProbs = {
      hitProbs,
      missPrefLowLvl: missPLowW * nonTargetScale,
      missPrefEqLvl: missPEqW * nonTargetScale,
      missPrefHighLvl: missPHighW * nonTargetScale,
      missSuffLowLvl: missSLowW * nonTargetScale,
      missSuffEqLvl: missSEqW * nonTargetScale,
      missSuffHighLvl: missSHighW * nonTargetScale,
      heavyMissFrac: totalMissW > 0 ? heavyMissW / totalMissW : 0,
      heavyMissPrefFrac: totalMissPrefW > 0 ? heavyMissPrefW / totalMissPrefW : 0,
      heavyMissSuffFrac: totalMissSuffW > 0 ? heavyMissSuffW / totalMissSuffW : 0,
      jackpotProb: jpProb,
      jackpotAvgResaleEx: jpW > 0 ? jpResaleWeighted / jpW : 0,
      jackpotOutcomes,
      confidence: conf,
      guaranteedModId: null,
    };
    this.normalCache.set(key, res);
    return res;
  }

  desecrateProbs(
    openP: boolean,
    openS: boolean,
    floor: number,
    hitMask: number,
    echoes: boolean,
    bossTag: string | null = null,
  ): V2AddProbs {
    const key = `${openP ? 1 : 0}:${openS ? 1 : 0}:${floor}:${hitMask}:${echoes ? 1 : 0}:${bossTag ?? ""}`;
    const cached = this.desecrateCache.get(key);
    if (cached !== undefined) return cached;

    const blocked = new Set<string>();
    for (let i = 0; i < this.goalSet.allTargets.length; i += 1) {
      if ((hitMask & (1 << i)) !== 0) {
        const fam = this.goalSet.allTargets[i]?.familyId;
        if (fam !== undefined) blocked.add(fam);
      }
    }

    const elig: Array<readonly [ModEntry, number]> = [];
    const bossElig: Array<readonly [ModEntry, number]> = [];
    for (const pool of [this.normalPool, this.desecratedPool]) {
      const pre: ModEntry[] = [];
      for (const m of pool) {
        const sideOk = (m.affixSide === "prefix" && openP) || (m.affixSide === "suffix" && openS);
        if (!sideOk || m.weight <= 0) continue;
        if (m.families.some((f) => blocked.has(f))) continue;
        if (!this.engine.isTagEligible(m, this.effectiveTags)) continue;
        pre.push(m);
      }
      for (const m of filterPoolWithFamilyExemption(pre, this.ilvl, floor)) {
        elig.push([m, m.weight]);
        if (bossTag !== null && m.sourcePool === "desecrated" && m.bossTag === bossTag) {
          bossElig.push([m, 1000]);
        }
      }
    }

    let totW = 0;
    for (const [, w] of elig) {
      totW += w;
    }

    if (totW <= 0 || (bossTag !== null && bossElig.length === 0)) {
      const emptyRes: V2AddProbs = {
        hitProbs: new Map<number, number>(),
        missPrefLowLvl: 0,
        missPrefEqLvl: 0,
        missPrefHighLvl: 0,
        missSuffLowLvl: 0,
        missSuffEqLvl: 0,
        missSuffHighLvl: 0,
        heavyMissFrac: 0,
        heavyMissPrefFrac: 0,
        heavyMissSuffFrac: 0,
        jackpotProb: 0,
        jackpotAvgResaleEx: 0,
        jackpotOutcomes: [],
        confidence: "empirical_estimate",
        guaranteedModId: null,
      };
      this.desecrateCache.set(key, emptyRes);
      return emptyRes;
    }

    // Exact joint 3-choice unveil allocation under target priority order:
    // P(pick target_i) = P(any of target_0..i in offer) - P(any of target_0..i-1 in offer).
    // Under Abyssal Echoes, we reroll iff NO target appeared in offer 1 (prob 1 - P_all),
    // multiplying every target's acceptance probability by (1 + (1 - P_all)).
    const cumIds = new Set<string>();
    const rawPicks: Array<readonly [number, number]> = [];
    let prevCumProb = 0;
    for (let i = 0; i < this.goalSet.allTargets.length; i += 1) {
      if ((hitMask & (1 << i)) !== 0) continue;
      const t = this.goalSet.allTargets[i];
      if (t === undefined) continue;
      for (const id of t.matchingModIds) cumIds.add(id);
      const cumProb =
        bossTag !== null
          ? exactBossOmenUnveilProb(bossElig, elig, cumIds)
          : exactThreeChoiceUnveilProb(elig, cumIds);
      const delta = Math.max(0, cumProb - prevCumProb);
      if (delta > 1e-12) {
        rawPicks.push([i, delta]);
      }
      prevCumProb = Math.max(prevCumProb, cumProb);
    }
    const singleMissProb = Math.max(0, 1.0 - prevCumProb);
    const echoMult = echoes ? 1.0 + singleMissProb : 1.0;
    const hitProbs = new Map<number, number>();
    for (const [i, p] of rawPicks) {
      hitProbs.set(i, p * echoMult);
    }
    const rem = echoes ? singleMissProb * singleMissProb : singleMissProb;

    // Derive miss-side & required-level split strictly from non-target choices
    const heldCutoffLvl = this.minHeldTargetReqLevel(hitMask);
    let nonTargetTotW = 0;
    let ntPLow = 0;
    let ntPEq = 0;
    let ntPHigh = 0;
    let ntSLow = 0;
    let ntSEq = 0;
    let ntSHigh = 0;
    for (const [m, w] of elig) {
      if (cumIds.has(m.modId)) continue;
      nonTargetTotW += w;
      if (m.affixSide === "prefix") {
        if (m.requiredLevel < heldCutoffLvl) ntPLow += w;
        else if (m.requiredLevel === heldCutoffLvl) ntPEq += w;
        else ntPHigh += w;
      } else {
        if (m.requiredLevel < heldCutoffLvl) ntSLow += w;
        else if (m.requiredLevel === heldCutoffLvl) ntSEq += w;
        else ntSHigh += w;
      }
    }
    const ntScale = nonTargetTotW > 0 ? rem / nonTargetTotW : 0;
    // Confidence reflects the weight provenance of the offered pool (desecrated weights are
    // community estimates), not whether the boss slot happens to be a guaranteed hit; that
    // determinism is surfaced through `guaranteedModId` and the caller's note.
    const conf =
      elig.length > 0
        ? lowestConfidence(elig.map(([m]) => m.weightConfidence))
        : "empirical_estimate";
    const guaranteedModId =
      bossTag !== null && bossElig.length === 1 ? (bossElig[0]?.[0].modId ?? null) : null;
    const res: V2AddProbs = {
      hitProbs,
      missPrefLowLvl: ntPLow * ntScale,
      missPrefEqLvl: ntPEq * ntScale,
      missPrefHighLvl: nonTargetTotW > 0 ? ntPHigh * ntScale : openP ? rem : 0,
      missSuffLowLvl: ntSLow * ntScale,
      missSuffEqLvl: ntSEq * ntScale,
      missSuffHighLvl: nonTargetTotW > 0 ? ntSHigh * ntScale : openP ? 0 : rem,
      heavyMissFrac: 0,
      heavyMissPrefFrac: 0,
      heavyMissSuffFrac: 0,
      jackpotProb: 0,
      jackpotAvgResaleEx: 0,
      jackpotOutcomes: [],
      confidence: conf,
      guaranteedModId,
    };
    this.desecrateCache.set(key, res);
    return res;
  }
}
