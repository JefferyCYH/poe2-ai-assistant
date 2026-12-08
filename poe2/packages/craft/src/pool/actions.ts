// SPDX-License-Identifier: GPL-3.0-only
/**
 * Action probability evaluation and deterministic stochastic state transitions
 * for `ModPoolEngine`. Pure isomorphic module (0 node:* imports).
 */

import {
  blockedFamiliesOf,
  cloneCraftingState,
  countPrefixes,
  countSuffixes,
  hasAbyssMark,
  hasCraftedMod,
  hasDesecratedMod,
  hasFracturedCraftedMod,
  hasFracturedMod,
  hasOpenPrefix,
  hasOpenSuffix,
  lowestConfidence,
  MARK_OF_ABYSS_MOD_ID,
} from "../rules/state_helpers.js";
import { CRAFT_VERSION_RULES } from "../rules/version_rules.js";
import type {
  AffixSide,
  CraftingState,
  ItemRarity,
  LeverEntry,
  ModEntry,
  PoolEvalResult,
  WeightConfidence,
  WhittlingReport,
} from "../types.js";
import {
  CRAFTED_LEVER_CATEGORIES,
  exactBossOmenUnveilProb,
  exactThreeChoiceUnveilProb,
  exactTwoDrawAddProb,
  type PoolQueryDelegate,
  validateAndParseOmens,
} from "./outcomes.js";

export interface PoolActionHost extends PoolQueryDelegate {
  analyzeWhittling(
    state: CraftingState,
    protectedModIds?: ReadonlySet<string>,
    sideConstraint?: AffixSide | null,
  ): WhittlingReport;
}

function poolConfidence(
  elig: ReadonlyArray<readonly [ModEntry, number]>,
  bossCon: string | null = null,
): WeightConfidence {
  if (bossCon !== null) return "exact_deterministic";
  if (elig.length === 0) return "unmeasured";
  return lowestConfidence(elig.map(([m]) => m.weightConfidence));
}

function zeroEval(
  lever: LeverEntry,
  omens: readonly LeverEntry[],
  notes: string,
  conf: WeightConfidence = "exact_deterministic",
  whittling: WhittlingReport | null = null,
): PoolEvalResult {
  return {
    lever,
    omens,
    hitProbability: 0,
    collateralRemoveProbability: 0,
    eligiblePoolWeight: 0,
    targetWeight: 0,
    matchingTiers: [],
    weightConfidence: conf,
    notes,
    whittling,
  };
}

function evalAddOrb(
  eng: PoolActionHost,
  state: CraftingState,
  lever: LeverEntry,
  omens: readonly LeverEntry[],
  targetIds: ReadonlySet<string>,
  sideCon: AffixSide | null,
  hasCat: boolean,
  extraMods: boolean,
  floor: number,
): PoolEvalResult {
  const reqRar: ItemRarity = lever.name.includes("Transmutation")
    ? "NORMAL"
    : lever.name.includes("Augmentation") || lever.name.includes("Regal")
      ? "MAGIC"
      : "RARE";
  const nextRar: ItemRarity =
    lever.name.includes("Transmutation") || lever.name.includes("Augmentation") ? "MAGIC" : "RARE";
  if (state.rarity !== reqRar) return zeroEval(lever, omens, `Requires ${reqRar} item`);
  const elig = eng.eligiblePool(state, {
    targetRarity: nextRar,
    sideConstraint: sideCon,
    minModLevel: floor,
    useCatalyst: hasCat,
  });
  let totW = 0;
  let hitW = 0;
  const hits: ModEntry[] = [];
  for (const [m, w] of elig) {
    totW += w;
    if (targetIds.has(m.modId)) {
      hitW += w;
      hits.push(m);
    }
  }
  let p1 = totW > 0 ? hitW / totW : 0.0;
  let extraNote = "";
  if (extraMods && totW > 0) {
    const openP =
      sideCon === "suffix" ? 0 : Math.max(0, state.base.maxPrefixes - countPrefixes(state));
    const openS =
      sideCon === "prefix" ? 0 : Math.max(0, state.base.maxSuffixes - countSuffixes(state));
    p1 = exactTwoDrawAddProb(elig, targetIds, openP, openS);
    if (openP + openS <= 1) {
      extraNote += ", capped_by_open_slots=1";
    }
  }
  if (hasCat && (state.quality <= 0 || state.catalystTag === null)) {
    extraNote += ", catalyst_inactive=set --quality <1..40> and --catalyst <tag>";
  }
  return {
    lever,
    omens,
    hitProbability: p1,
    collateralRemoveProbability: 0,
    eligiblePoolWeight: totW,
    targetWeight: hitW,
    matchingTiers: hits,
    // Consumed catalyst quality rides on an unpublished weight curve, so a catalyst-boosted
    // action can never claim a verified weight source (see `rules/catalyst_rules.ts`). A quality-0
    // item cannot boost anything, so the omen alone must not downgrade the report.
    weightConfidence:
      hasCat && state.quality > 0
        ? lowestConfidence([poolConfidence(elig), "empirical_estimate"])
        : poolConfidence(elig),
    notes: `floor=${floor}${sideCon !== null ? `, side=${sideCon}` : ""}${extraNote}`,
    whittling: null,
  };
}

function evalChaosOrb(
  eng: PoolActionHost,
  state: CraftingState,
  lever: LeverEntry,
  omens: readonly LeverEntry[],
  targetIds: ReadonlySet<string>,
  prot: ReadonlySet<string>,
  sideCon: AffixSide | null,
  hasWhittling: boolean,
  floor: number,
): PoolEvalResult {
  if (state.rarity !== "RARE") return zeroEval(lever, omens, "Requires Rare item");
  const wRep = hasWhittling ? eng.analyzeWhittling(state, prot, sideCon) : null;
  const rem = eng.removableIndices(state, { sideConstraint: sideCon, whittling: hasWhittling });
  if (rem.length === 0) {
    return zeroEval(lever, omens, "No removable mods", "exact_deterministic", wRep);
  }
  let totalP = 0;
  let collat = 0;
  let lastTw = 0;
  let lastHw = 0;
  const matched = new Map<string, ModEntry>();
  const confs: WeightConfidence[] = [];
  for (const idx of rem) {
    const pRem = 1.0 / rem.length;
    if (prot.has(state.mods[idx]?.modId ?? "")) {
      collat += pRem;
      continue;
    }
    const sub = cloneCraftingState(state);
    sub.mods.splice(idx, 1);
    const elig = eng.eligiblePool(sub, { targetRarity: "RARE", minModLevel: floor });
    confs.push(poolConfidence(elig));
    let tw = 0;
    let hw = 0;
    for (const [m, w] of elig) {
      tw += w;
      if (targetIds.has(m.modId)) {
        hw += w;
        matched.set(m.modId, m);
      }
    }
    lastTw = tw;
    lastHw = hw;
    if (tw > 0) totalP += pRem * (hw / tw);
  }
  return {
    lever,
    omens,
    hitProbability: totalP,
    collateralRemoveProbability: collat,
    eligiblePoolWeight: lastTw,
    targetWeight: lastHw,
    matchingTiers: [...matched.values()],
    weightConfidence: confs.length > 0 ? lowestConfidence(confs) : "exact_deterministic",
    notes: wRep !== null ? wRep.summary : `floor=${floor}`,
    whittling: wRep,
  };
}

function evalCraftedLever(
  eng: PoolActionHost,
  state: CraftingState,
  lever: LeverEntry,
  omens: readonly LeverEntry[],
  targetIds: ReadonlySet<string>,
  prot: ReadonlySet<string>,
  sideCon: AffixSide | null,
): PoolEvalResult {
  const isAbyssMark = lever.name === "Essence of the Abyss";
  if (!isAbyssMark && hasCraftedMod(state)) {
    const detail = hasFracturedCraftedMod(state)
      ? "（该 Crafted 词缀已被 Fracturing Orb 破裂锁死，永久占用唯一 Crafted 名额）"
      : "（须先剥离现有 Crafted 词缀才可再次使用精华/合金/涂灌）";
    return zeroEval(
      lever,
      omens,
      `[0.5.0+ 硬上限拦截] 单件装备最多持有 1 条 Crafted 保底词缀${detail}`,
    );
  }
  const forced = eng.lookupForcedModEntry(state.base, lever);
  if (forced === null) return zeroEval(lever, omens, "Not applicable to base");
  if (lever.category === "essence") {
    if (state.rarity !== "MAGIC") return zeroEval(lever, omens, "Requires Magic item");
    const blocked = blockedFamiliesOf(state);
    if (forced.families.some((f) => blocked.has(f))) {
      return zeroEval(lever, omens, "Mod family already present");
    }
    const hit = targetIds.has(forced.modId) ? 1.0 : 0.0;
    return {
      lever,
      omens,
      hitProbability: hit,
      collateralRemoveProbability: 0,
      eligiblePoolWeight: 1,
      targetWeight: hit > 0 ? 1 : 0,
      matchingTiers: hit > 0 ? [forced] : [],
      weightConfidence: "exact_deterministic",
      notes: `Deterministic Magic->Rare Crafted: ${forced.statText}`,
      whittling: null,
    };
  }
  if (state.rarity !== "RARE") return zeroEval(lever, omens, "Requires Rare item");
  if (isAbyssMark && hasAbyssMark(state)) {
    return zeroEval(lever, omens, "Item already bears the Mark of the Abyssal Lord");
  }
  const rem = eng.removableIndices(state, { sideConstraint: sideCon });
  if (rem.length === 0) return zeroEval(lever, omens, "No removable mods");
  let validHits = 0;
  let collat = 0;
  for (const idx of rem) {
    if (prot.has(state.mods[idx]?.modId ?? "")) {
      collat += 1;
      continue;
    }
    const sub = cloneCraftingState(state);
    sub.mods.splice(idx, 1);
    if (isAbyssMark) {
      if (!hasOpenPrefix(sub, "RARE") && !hasOpenSuffix(sub, "RARE")) continue;
    } else {
      if (forced.affixSide === "prefix" && !hasOpenPrefix(sub, "RARE")) continue;
      if (forced.affixSide === "suffix" && !hasOpenSuffix(sub, "RARE")) continue;
    }
    const blocked = blockedFamiliesOf(sub);
    if (forced.families.some((f) => blocked.has(f))) continue;
    if (targetIds.has(forced.modId) || forced.modId === MARK_OF_ABYSS_MOD_ID) validHits += 1;
  }
  return {
    lever,
    omens,
    hitProbability: validHits / rem.length,
    collateralRemoveProbability: collat / rem.length,
    eligiblePoolWeight: rem.length,
    targetWeight: validHits,
    matchingTiers: validHits > 0 ? [forced] : [],
    weightConfidence: "exact_deterministic",
    notes: `Removes 1 (${sideCon ?? "any"}) + forces ${forced.statText}`,
    whittling: null,
  };
}

function evalBoneAction(
  eng: PoolActionHost,
  state: CraftingState,
  lever: LeverEntry,
  omens: readonly LeverEntry[],
  targetIds: ReadonlySet<string>,
  prot: ReadonlySet<string>,
  sideCon: AffixSide | null,
  bossCon: string | null,
  hasEchoes: boolean,
  floor: number,
): PoolEvalResult {
  if (state.rarity !== "RARE") return zeroEval(lever, omens, "Requires Rare item");
  if (hasDesecratedMod(state)) {
    return zeroEval(
      lever,
      omens,
      "Item already has 1 Desecrated mod (use Annul + Omen of Light first)",
    );
  }
  const unveil = (subSt: CraftingState) => {
    const combinedElig = eng.eligiblePool(subSt, {
      sourcePool: "desecrated_combined",
      targetRarity: "RARE",
      sideConstraint: sideCon,
      minModLevel: floor,
    });
    const bossElig =
      bossCon !== null
        ? eng.eligiblePool(subSt, {
            sourcePool: "desecrated",
            targetRarity: "RARE",
            sideConstraint: sideCon,
            minModLevel: floor,
            bossTag: bossCon,
          })
        : null;
    let p3 =
      bossElig !== null
        ? exactBossOmenUnveilProb(bossElig, combinedElig, targetIds)
        : exactThreeChoiceUnveilProb(combinedElig, targetIds);
    if (hasEchoes) p3 = 1.0 - (1.0 - p3) ** 2;
    let tw = 0;
    let hw = 0;
    const mt: ModEntry[] = [];
    for (const [m, w] of combinedElig) {
      tw += w;
      if (targetIds.has(m.modId)) {
        hw += w;
        mt.push(m);
      }
    }
    const conf: WeightConfidence =
      bossElig !== null &&
      bossElig.length === 1 &&
      bossElig[0] !== undefined &&
      targetIds.has(bossElig[0][0].modId)
        ? "exact_deterministic"
        : "empirical_estimate";
    return { p3, tw, hw, mt, conf };
  };

  if (hasAbyssMark(state)) {
    const sub = cloneCraftingState(state);
    sub.mods = sub.mods.filter((m) => !m.isAbyssMark);
    const u = unveil(sub);
    return {
      lever,
      omens,
      hitProbability: u.p3,
      collateralRemoveProbability: 0,
      eligiblePoolWeight: u.tw,
      targetWeight: u.hw,
      matchingTiers: u.mt,
      weightConfidence: u.conf,
      notes: `Replaces Mark of the Abyssal Lord + 3-choice unveil${hasEchoes ? " + Echoes" : ""}`,
      whittling: null,
    };
  }
  let needsRem = state.mods.length >= state.base.maxPrefixes + state.base.maxSuffixes;
  if (sideCon === "prefix" && !hasOpenPrefix(state, "RARE")) needsRem = true;
  if (sideCon === "suffix" && !hasOpenSuffix(state, "RARE")) needsRem = true;
  if (needsRem) {
    const rem = eng.removableIndices(state, { sideConstraint: sideCon });
    if (rem.length === 0) return zeroEval(lever, omens, "No removable mods", "empirical_estimate");
    let pAcc = 0;
    let collat = 0;
    let tw = 0;
    let hw = 0;
    let mt: ModEntry[] = [];
    let conf: WeightConfidence = "empirical_estimate";
    for (const idx of rem) {
      if (prot.has(state.mods[idx]?.modId ?? "")) {
        collat += 1.0 / rem.length;
        continue;
      }
      const sub = cloneCraftingState(state);
      sub.mods.splice(idx, 1);
      const u = unveil(sub);
      tw = u.tw;
      hw = u.hw;
      mt = u.mt;
      conf = u.conf;
      pAcc += (1.0 / rem.length) * u.p3;
    }
    return {
      lever,
      omens,
      hitProbability: pAcc,
      collateralRemoveProbability: collat,
      eligiblePoolWeight: tw,
      targetWeight: hw,
      matchingTiers: mt,
      weightConfidence: conf,
      notes: `Full-affix overwrite + 3-choice unveil (floor=${floor})`,
      whittling: null,
    };
  }
  const u = unveil(state);
  return {
    lever,
    omens,
    hitProbability: u.p3,
    collateralRemoveProbability: 0,
    eligiblePoolWeight: u.tw,
    targetWeight: u.hw,
    matchingTiers: u.mt,
    weightConfidence: u.conf,
    notes: `3-choice unveil (floor=${floor})`,
    whittling: null,
  };
}

export function evaluateActionImpl(
  eng: PoolActionHost,
  state: CraftingState,
  targetModIds: ReadonlySet<string>,
  leverName: string,
  omens?: readonly string[],
  protectedModIds?: ReadonlySet<string>,
): PoolEvalResult {
  const lever = eng.resolveLever(leverName);
  const omenEntries = (omens ?? []).map((o) => eng.resolveLever(o));
  const prot = protectedModIds ?? new Set<string>();
  if (state.corrupted || state.sanctified) {
    return zeroEval(lever, omenEntries, "物品已腐化或神圣化，无法继续制作");
  }
  if (lever.maxItemLevel !== null && state.ilvl > lever.maxItemLevel) {
    throw new Error(
      `${lever.name} has max item level ${lever.maxItemLevel}, got ilvl=${state.ilvl}`,
    );
  }
  const p = validateAndParseOmens(lever, omenEntries, state.base.poe2dbSlug);
  const floor = lever.minModLevelFloor ?? 1;

  if (
    lever.name.includes("Transmutation") ||
    lever.name.includes("Augmentation") ||
    lever.name.includes("Regal") ||
    lever.name.includes("Exalted")
  ) {
    return evalAddOrb(
      eng,
      state,
      lever,
      omenEntries,
      targetModIds,
      p.sideConstraint,
      p.hasCatalyst,
      p.extraMods,
      floor,
    );
  }
  if (lever.name === "Orb of Annulment") {
    if (state.rarity !== "MAGIC" && state.rarity !== "RARE") {
      return zeroEval(lever, omenEntries, "Requires Magic/Rare");
    }
    const rem = eng.removableIndices(state, {
      sideConstraint: p.sideConstraint,
      onlyDesecrated: p.hasLight,
    });
    if (rem.length === 0) return zeroEval(lever, omenEntries, "No removable mods");
    const good = rem.filter((i) => !prot.has(state.mods[i]?.modId ?? "")).length;
    const collat = rem.filter((i) => prot.has(state.mods[i]?.modId ?? "")).length / rem.length;
    return {
      lever,
      omens: omenEntries,
      hitProbability: good / rem.length,
      collateralRemoveProbability: collat,
      eligiblePoolWeight: rem.length,
      targetWeight: good,
      matchingTiers: [],
      weightConfidence: "exact_deterministic",
      notes: `Removes 1 non-protected mod${p.hasLight ? " (Desecrated only)" : ""}`,
      whittling: null,
    };
  }
  if (lever.name.includes("Chaos Orb")) {
    return evalChaosOrb(
      eng,
      state,
      lever,
      omenEntries,
      targetModIds,
      prot,
      p.sideConstraint,
      p.hasWhittling,
      floor,
    );
  }
  if (CRAFTED_LEVER_CATEGORIES.has(lever.category)) {
    return evalCraftedLever(eng, state, lever, omenEntries, targetModIds, prot, p.sideConstraint);
  }
  if (lever.name === "Fracturing Orb") {
    const minMods = CRAFT_VERSION_RULES.singleItemModCaps.fractureMinMods;
    if (state.rarity !== "RARE" || state.mods.length < minMods || hasFracturedMod(state)) {
      return zeroEval(lever, omenEntries, `Requires unfractured Rare item with >= ${minMods} mods`);
    }
    const k = state.mods.length;
    const hitsN = state.mods.filter((m) => targetModIds.has(m.modId)).length;
    return {
      lever,
      omens: omenEntries,
      hitProbability: hitsN / k,
      collateralRemoveProbability: 0,
      eligiblePoolWeight: k,
      targetWeight: hitsN,
      matchingTiers: [],
      weightConfidence: "exact_deterministic",
      notes: `1/${k} fracture lock`,
      whittling: null,
    };
  }
  if (lever.category === "bone") {
    return evalBoneAction(
      eng,
      state,
      lever,
      omenEntries,
      targetModIds,
      prot,
      p.sideConstraint,
      p.bossConstraint,
      p.hasEchoes,
      floor,
    );
  }
  if (lever.name === "Orb of Alchemy") {
    if (state.rarity !== "NORMAL") return zeroEval(lever, omenEntries, "Requires Normal item");
    const elig = eng.eligiblePool(state, {
      targetRarity: "RARE",
      sideConstraint: p.sideConstraint,
    });
    let tw = 0;
    let hw = 0;
    const hits: ModEntry[] = [];
    for (const [m, w] of elig) {
      tw += w;
      if (targetModIds.has(m.modId)) {
        hw += w;
        hits.push(m);
      }
    }
    const ps = tw > 0 ? hw / tw : 0.0;
    const draws = p.sideConstraint !== null ? 3 : 4;
    return {
      lever,
      omens: omenEntries,
      hitProbability: 1.0 - (1.0 - ps) ** draws,
      collateralRemoveProbability: 0,
      eligiblePoolWeight: tw,
      targetWeight: hw,
      matchingTiers: hits,
      weightConfidence: poolConfidence(elig),
      notes: "4-mod Rare opener",
      whittling: null,
    };
  }
  return zeroEval(lever, omenEntries, "Unsupported action", "unmeasured");
}
