// SPDX-License-Identifier: GPL-3.0-only
/**
 * Next-step ModFamily outcome distribution (`craft odds --outcomes`) and matched tier details.
 * Pure isomorphic module (0 node:* imports).
 */

import { stripNumbersToPattern } from "../catalog/slug_compiler.js";
import {
  cloneCraftingState,
  extractModValueRange,
  hasCraftedMod,
  hasDesecratedMod,
  hasOpenPrefix,
  hasOpenSuffix,
  lowestConfidence,
} from "../rules/state_helpers.js";
import { CRAFT_VERSION_RULES } from "../rules/version_rules.js";
import type {
  AffixSide,
  CraftingState,
  ItemRarity,
  LeverEntry,
  ModEntry,
  ModValueRange,
  TargetSpec,
  WeightConfidence,
} from "../types.js";
import {
  CRAFTED_LEVER_CATEGORIES,
  cleanModPhrase,
  exactBossOmenUnveilProb,
  exactThreeChoiceUnveilProb,
} from "./math.js";
import { validateAndParseOmens } from "./omen_validation.js";

export {
  CRAFTED_LEVER_CATEGORIES,
  cleanModPhrase,
  exactBossOmenUnveilProb,
  exactThreeChoiceUnveilProb,
  exactTwoDrawAddProb,
  filterPoolWithFamilyExemption,
  parseOmens,
  rankTargetSuggestions,
} from "./math.js";
export { validateAndParseOmens } from "./omen_validation.js";

export interface OutcomeTierDetail {
  readonly modId: string;
  readonly tier: string;
  readonly displayTier: number;
  readonly ilvlReq: number;
  readonly valueRange: ModValueRange | null;
  readonly statText: string;
  readonly weight: number;
  readonly probability: number;
}

export interface OutcomeFamilyEntry {
  readonly familyId: string;
  readonly modType: string;
  readonly name: string;
  readonly statPattern: string;
  readonly slot: AffixSide;
  readonly sourcePool: string;
  readonly weight: number;
  readonly probability: number;
  readonly tierCount: number;
  readonly tierRange: string;
  readonly reqLevelRange: readonly [number, number];
  readonly exemptedBelowFloor: boolean;
  readonly tiers: readonly OutcomeTierDetail[];
  readonly unveilHitProbability?: number;
}

export interface NextStepOutcomesReport {
  readonly game: "poe2";
  readonly patch: string;
  readonly base: string;
  readonly baseSlug: string;
  readonly ilvl: number;
  readonly rarity: ItemRarity;
  readonly lever: string;
  readonly omens: readonly string[];
  readonly minModLevelFloor: number;
  readonly totalPoolWeight: number;
  readonly familyCount: number;
  readonly probabilitySum: number;
  readonly weightConfidence: WeightConfidence;
  /**
   * Mod id the boss omen slot is guaranteed to offer (uniform draw over a single-mod boss pool),
   * i.e. a "必中" fact kept separate from `weightConfidence`, which only tracks weight provenance.
   */
  readonly deterministicBossSlotModId: string | null;
  readonly outcomes: readonly OutcomeFamilyEntry[];
}

export interface PoolQueryDelegate {
  readonly patch: string;
  resolveLever(nameOrId: string, allowLegacy?: boolean): LeverEntry;
  lookupForcedModEntry(base: CraftingState["base"], lever: LeverEntry): ModEntry | null;
  eligiblePool(
    state: CraftingState,
    opts?: {
      readonly sourcePool?: string;
      readonly targetRarity?: ItemRarity;
      readonly sideConstraint?: AffixSide | null;
      readonly minModLevel?: number;
      readonly bossTag?: string | null;
      readonly useCatalyst?: boolean;
    },
  ): Array<readonly [ModEntry, number]>;
  removableIndices(
    state: CraftingState,
    opts?: {
      readonly sideConstraint?: AffixSide | null;
      readonly onlyDesecrated?: boolean;
      readonly whittling?: boolean;
    },
  ): number[];
}

export function defaultRarityForLever(lever: LeverEntry | null): ItemRarity {
  if (lever === null) return "NORMAL";
  const nm = lever.name;
  if (nm.includes("Transmutation") || nm === "Orb of Alchemy") return "NORMAL";
  if (nm.includes("Augmentation") || nm.includes("Regal") || lever.category === "essence") {
    return "MAGIC";
  }
  return "RARE";
}

function defaultNextLeverName(state: CraftingState): string {
  if (state.rarity === "NORMAL") return "Orb of Transmutation";
  if (state.rarity === "MAGIC") {
    return hasOpenPrefix(state, "MAGIC") || hasOpenSuffix(state, "MAGIC")
      ? "Orb of Augmentation"
      : "Regal Orb";
  }
  if (state.rarity === "RARE") return "Exalted Orb";
  throw new Error(`Cannot compute crafting outcomes on ${state.rarity} item.`);
}

function fmtWeight(w: number): number {
  return Math.round(w * 10_000) / 10_000;
}

function groupWeightedOutcomes(
  weighted: ReadonlyArray<readonly [ModEntry, number]>,
  floor: number,
  unveilPool?: ReadonlyArray<readonly [ModEntry, number]>,
  hasEchoes = false,
  bossPool?: ReadonlyArray<readonly [ModEntry, number]>,
): { readonly outcomes: OutcomeFamilyEntry[]; readonly totalWeight: number } {
  let totW = 0;
  for (const [, w] of weighted) {
    if (w > 0) totW += w;
  }
  if (totW <= 0) {
    return { outcomes: [], totalWeight: 0 };
  }

  const groups = new Map<
    string,
    {
      readonly spool: string;
      readonly side: AffixSide;
      readonly famId: string;
      readonly pat: string;
      readonly members: Array<readonly [ModEntry, number]>;
    }
  >();
  for (const [m, w] of weighted) {
    if (w <= 0) continue;
    const pat = stripNumbersToPattern(m.statText);
    const key = `${m.sourcePool}\0${m.affixSide}\0${m.familyId}\0${pat}`;
    let g = groups.get(key);
    if (g === undefined) {
      g = { spool: m.sourcePool, side: m.affixSide, famId: m.familyId, pat, members: [] };
      groups.set(key, g);
    }
    g.members.push([m, w]);
  }

  const outcomes: OutcomeFamilyEntry[] = [];
  for (const { spool, side, famId, pat, members } of groups.values()) {
    members.sort(
      (a, b) =>
        a[0].displayTier - b[0].displayTier ||
        b[0].requiredLevel - a[0].requiredLevel ||
        a[0].modId.localeCompare(b[0].modId),
    );
    const rep = members[0]?.[0];
    if (rep === undefined) continue;
    let famW = 0;
    let minT = Infinity;
    let maxT = -Infinity;
    let minReq = Infinity;
    let maxReq = -Infinity;
    const tiers: OutcomeTierDetail[] = [];
    for (const [m, w] of members) {
      famW += w;
      if (m.displayTier < minT) minT = m.displayTier;
      if (m.displayTier > maxT) maxT = m.displayTier;
      if (m.requiredLevel < minReq) minReq = m.requiredLevel;
      if (m.requiredLevel > maxReq) maxReq = m.requiredLevel;
      tiers.push({
        modId: m.modId,
        tier: `T${m.displayTier}`,
        displayTier: m.displayTier,
        ilvlReq: m.requiredLevel,
        valueRange: extractModValueRange(m.statText),
        statText: m.statText,
        weight: fmtWeight(w),
        probability: Math.round((w / totW) * 1e8) / 1e8,
      });
    }
    let unveilHitProbability: number | undefined;
    if (unveilPool !== undefined) {
      const famIds = new Set(members.map(([m]) => m.modId));
      let p3 =
        bossPool !== undefined
          ? exactBossOmenUnveilProb(bossPool, unveilPool, famIds)
          : exactThreeChoiceUnveilProb(unveilPool, famIds);
      if (hasEchoes) p3 = 1.0 - (1.0 - p3) ** 2;
      unveilHitProbability = Math.round(p3 * 1e8) / 1e8;
    }
    outcomes.push({
      familyId: famId,
      modType: rep.modType,
      name: cleanModPhrase(rep.statText, famId),
      statPattern: pat || rep.statText,
      slot: side,
      sourcePool: spool,
      weight: fmtWeight(famW),
      probability: Math.round((famW / totW) * 1e8) / 1e8,
      tierCount: members.length,
      tierRange: minT !== maxT ? `T${minT}-T${maxT}` : `T${minT}`,
      reqLevelRange: [minReq, maxReq],
      exemptedBelowFloor: floor > 1 && maxReq < floor,
      tiers,
      ...(unveilHitProbability !== undefined ? { unveilHitProbability } : {}),
    });
  }

  outcomes.sort(
    (a, b) =>
      b.probability - a.probability ||
      a.slot.localeCompare(b.slot) ||
      a.familyId.localeCompare(b.familyId) ||
      a.name.localeCompare(b.name),
  );
  return { outcomes, totalWeight: totW };
}

function computeChaosOutcomeDist(
  eng: PoolQueryDelegate,
  state: CraftingState,
  sideCon: AffixSide | null,
  hasWhittle: boolean,
  floor: number,
): { outcomes: OutcomeFamilyEntry[]; totW: number; conf: WeightConfidence } {
  const rem = eng.removableIndices(state, { sideConstraint: sideCon, whittling: hasWhittle });
  if (rem.length === 0) {
    const elig = eng.eligiblePool(state, {
      targetRarity: "RARE",
      sideConstraint: sideCon,
      minModLevel: floor,
    });
    const grouped = groupWeightedOutcomes(elig, floor);
    const conf =
      elig.length > 0 ? lowestConfidence(elig.map(([m]) => m.weightConfidence)) : "unmeasured";
    return { outcomes: grouped.outcomes, totW: grouped.totalWeight, conf };
  }
  const accProb = new Map<string, { mod: ModEntry; prob: number }>();
  const confs: WeightConfidence[] = [];
  let avgTw = 0.0;
  for (const idx of rem) {
    const sub = cloneCraftingState(state);
    sub.mods.splice(idx, 1);
    const elig = eng.eligiblePool(sub, { targetRarity: "RARE", minModLevel: floor });
    let tw = 0;
    for (const [, w] of elig) tw += w;
    avgTw += tw / rem.length;
    if (elig.length > 0) confs.push(lowestConfidence(elig.map(([m]) => m.weightConfidence)));
    if (tw > 0) {
      const pBranch = 1.0 / rem.length;
      for (const [m, w] of elig) {
        const prev = accProb.get(m.modId);
        accProb.set(m.modId, { mod: m, prob: (prev?.prob ?? 0.0) + pBranch * (w / tw) });
      }
    }
  }
  const scaled: Array<readonly [ModEntry, number]> = [...accProb.values()].map((v) => [
    v.mod,
    v.prob * Math.max(1.0, avgTw),
  ]);
  const grouped = groupWeightedOutcomes(scaled, floor);
  return {
    outcomes: grouped.outcomes,
    totW: grouped.totalWeight,
    conf: confs.length > 0 ? lowestConfidence(confs) : "unmeasured",
  };
}

export function computeNextStepOutcomes(
  eng: PoolQueryDelegate,
  state: CraftingState,
  opts?: { readonly leverName?: string; readonly omens?: readonly string[] },
): NextStepOutcomesReport {
  if (state.corrupted || state.sanctified) {
    throw new Error("Item is Corrupted or Sanctified; no further currency outcomes are legal.");
  }
  const effLeverName = opts?.leverName ?? defaultNextLeverName(state);
  const lever = eng.resolveLever(effLeverName);
  const omenEntries = (opts?.omens ?? []).map((om) => eng.resolveLever(om));
  if (lever.maxItemLevel !== null && state.ilvl > lever.maxItemLevel) {
    throw new Error(
      `${lever.name} has max item level ${lever.maxItemLevel}, got ilvl=${state.ilvl}`,
    );
  }
  const parsed = validateAndParseOmens(lever, omenEntries, state.base.poe2dbSlug);
  const floor = lever.minModLevelFloor ?? 1;

  let outcomes: OutcomeFamilyEntry[] = [];
  let totW = 0;
  let conf: WeightConfidence = "unmeasured";
  let deterministicBossSlotModId: string | null = null;

  if (CRAFTED_LEVER_CATEGORIES.has(lever.category)) {
    const forced = eng.lookupForcedModEntry(state.base, lever);
    if (forced === null) {
      throw new Error(`${lever.name} has no forced modifier on \`${state.base.poe2dbSlug}\`.`);
    }
    if (lever.name !== "Essence of the Abyss" && hasCraftedMod(state)) {
      throw new Error(
        `${lever.name} blocked: item already has ${CRAFT_VERSION_RULES.singleItemModCaps.maxCrafted} Crafted modifier (0.5.0+ limit).`,
      );
    }
    const grouped = groupWeightedOutcomes([[forced, 1.0]], 1);
    outcomes = grouped.outcomes;
    totW = grouped.totalWeight;
    conf = "exact_deterministic";
  } else if (lever.category === "bone") {
    if (state.rarity !== "RARE") {
      throw new Error(`${lever.name} requires a RARE item (got ${state.rarity}).`);
    }
    if (hasDesecratedMod(state)) {
      throw new Error(
        `Item already has ${CRAFT_VERSION_RULES.singleItemModCaps.maxDesecrated} Desecrated modifier.`,
      );
    }
    const combinedElig = eng.eligiblePool(state, {
      sourcePool: "desecrated_combined",
      targetRarity: "RARE",
      sideConstraint: parsed.sideConstraint,
      minModLevel: floor,
    });
    const bossElig =
      parsed.bossConstraint !== null
        ? eng.eligiblePool(state, {
            sourcePool: "desecrated",
            targetRarity: "RARE",
            sideConstraint: parsed.sideConstraint,
            minModLevel: floor,
            bossTag: parsed.bossConstraint,
          })
        : undefined;
    const grouped = groupWeightedOutcomes(
      combinedElig,
      floor,
      combinedElig,
      parsed.hasEchoes,
      bossElig,
    );
    outcomes = grouped.outcomes;
    totW = grouped.totalWeight;
    // Confidence tracks the weight provenance of every mod that can be offered, never whether
    // the boss slot happens to be a guaranteed hit (that determinism is reported separately).
    const unveilWeights = bossElig === undefined ? combinedElig : [...combinedElig, ...bossElig];
    conf =
      unveilWeights.length > 0
        ? lowestConfidence(unveilWeights.map(([m]) => m.weightConfidence))
        : "unmeasured";
    deterministicBossSlotModId =
      parsed.bossConstraint !== null && bossElig !== undefined && bossElig.length === 1
        ? (bossElig[0]?.[0].modId ?? null)
        : null;
  } else if (lever.name.includes("Chaos Orb")) {
    if (state.rarity !== "RARE") {
      throw new Error(`${lever.name} requires a RARE item (got ${state.rarity}).`);
    }
    const ch = computeChaosOutcomeDist(
      eng,
      state,
      parsed.sideConstraint,
      parsed.hasWhittling,
      floor,
    );
    outcomes = ch.outcomes;
    totW = ch.totW;
    conf = ch.conf;
  } else {
    const reqRar: ItemRarity =
      lever.name.includes("Transmutation") || lever.name === "Orb of Alchemy"
        ? "NORMAL"
        : lever.name.includes("Augmentation") || lever.name.includes("Regal")
          ? "MAGIC"
          : "RARE";
    const nextRar: ItemRarity =
      lever.name.includes("Transmutation") || lever.name.includes("Augmentation")
        ? "MAGIC"
        : "RARE";
    if (state.rarity !== reqRar) {
      throw new Error(`${lever.name} requires ${reqRar} item (got ${state.rarity}).`);
    }
    const elig = eng.eligiblePool(state, {
      targetRarity: nextRar,
      sideConstraint: parsed.sideConstraint,
      minModLevel: floor,
      useCatalyst: parsed.hasCatalyst,
    });
    const grouped = groupWeightedOutcomes(elig, floor);
    outcomes = grouped.outcomes;
    totW = grouped.totalWeight;
    conf = elig.length > 0 ? lowestConfidence(elig.map(([m]) => m.weightConfidence)) : "unmeasured";
    // Consumed catalyst quality rides on an unpublished weight scalar, so those odds can never
    // claim a verified weight source; a quality-0 item boosts nothing, so the omen alone must not
    // downgrade the report.
    if (parsed.hasCatalyst && state.quality > 0)
      conf = lowestConfidence([conf, "empirical_estimate"]);
  }

  let probSum = 0;
  for (const o of outcomes) probSum += o.probability;
  return {
    game: "poe2",
    patch: eng.patch,
    base: state.base.name,
    baseSlug: state.base.poe2dbSlug,
    ilvl: state.ilvl,
    rarity: state.rarity,
    lever: lever.name,
    omens: omenEntries.map((o) => o.name),
    minModLevelFloor: floor,
    totalPoolWeight: fmtWeight(totW),
    familyCount: outcomes.length,
    probabilitySum: Math.round(probSum * 1e6) / 1e6,
    weightConfidence: conf,
    deterministicBossSlotModId,
    outcomes,
  };
}

export function computeMatchedTiersForState(
  eng: PoolQueryDelegate,
  state: CraftingState,
  targets: readonly TargetSpec[],
  opts?: { readonly leverName?: string; readonly omens?: readonly string[] },
): OutcomeTierDetail[] {
  const wantedIds = new Set<string>();
  for (const ts of targets) {
    for (const mid of ts.matchingModIds) wantedIds.add(mid);
  }
  const weightById = new Map<string, readonly [number, number]>();
  try {
    const dist = computeNextStepOutcomes(eng, state, opts);
    for (const fam of dist.outcomes) {
      for (const t of fam.tiers) {
        if (wantedIds.has(t.modId)) weightById.set(t.modId, [t.weight, t.probability]);
      }
    }
  } catch {
    // Fallback below
  }
  if (weightById.size === 0) {
    const effRar: ItemRarity = state.rarity === "NORMAL" ? "MAGIC" : state.rarity;
    const elig = eng.eligiblePool(state, { targetRarity: effRar });
    let totW = 0;
    for (const [, w] of elig) totW += w;
    for (const [m, w] of elig) {
      if (wantedIds.has(m.modId)) {
        weightById.set(m.modId, [w, totW > 0 ? Math.round((w / totW) * 1e8) / 1e8 : 0.0]);
      }
    }
  }

  const seen = new Set<string>();
  const ordered: ModEntry[] = [];
  for (const ts of targets) {
    for (const m of ts.matchingEntries) {
      if (!seen.has(m.modId)) {
        seen.add(m.modId);
        ordered.push(m);
      }
    }
  }
  ordered.sort(
    (a, b) =>
      a.displayTier - b.displayTier ||
      b.requiredLevel - a.requiredLevel ||
      a.modId.localeCompare(b.modId),
  );

  return ordered.map((m) => {
    const pair = weightById.get(m.modId);
    return {
      modId: m.modId,
      tier: `T${m.displayTier}`,
      displayTier: m.displayTier,
      ilvlReq: m.requiredLevel,
      valueRange: extractModValueRange(m.statText),
      statText: m.statText,
      weight: pair !== undefined ? pair[0] : m.weight,
      probability: pair !== undefined ? pair[1] : 0.0,
    };
  });
}
