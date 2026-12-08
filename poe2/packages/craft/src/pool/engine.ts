// SPDX-License-Identifier: GPL-3.0-only
/**
 * Pure isomorphic PoE2 0.5.5+ Crafting Modifier Pool Engine.
 * Zero `node:*` imports.
 */

import { CraftDataStore } from "../catalog/data_store.js";
import type { CraftingDataCatalog } from "../catalog/schemas.js";
import type { Xorshift64Star } from "../prng.js";
import { catalysingModWeight } from "../rules/catalyst_rules.js";
import {
  blockedFamiliesOf,
  effectiveTagsOf,
  hasOpenPrefix,
  hasOpenSuffix,
  MARK_OF_ABYSS_MOD_ID,
} from "../rules/state_helpers.js";
import type {
  AffixSide,
  BaseItemEntry,
  BaseResolutionResult,
  CraftingState,
  ItemRarity,
  LeverEntry,
  ModEntry,
  PoolEvalResult,
  TargetSpec,
  WhittlingReport,
  WhittlingTarget,
} from "../types.js";
import { evaluateActionImpl, type PoolActionHost } from "./actions.js";
import { filterPoolWithFamilyExemption } from "./outcomes.js";
import { sampleTransitionImpl } from "./sampler.js";
import {
  resolveLeverEntry,
  resolveTargetSpec,
  suggestTargetQueries,
  type TargetQueryInput,
} from "./target_resolver.js";

export class ModPoolEngine implements PoolActionHost {
  readonly store: CraftDataStore;

  constructor(storeOrCatalog: CraftDataStore | CraftingDataCatalog) {
    this.store =
      storeOrCatalog instanceof CraftDataStore
        ? storeOrCatalog
        : new CraftDataStore(storeOrCatalog);
  }

  get patch(): string {
    return this.store.patch;
  }

  listLevers(category?: string, activeOnly = true): LeverEntry[] {
    let out = [...this.store.levers];
    if (category !== undefined) {
      out = out.filter((lv) => lv.category === category);
    }
    if (activeOnly) {
      out = out.filter((lv) => lv.isActiveDropInPatch);
    }
    return out;
  }

  resolveLever(nameOrId: string, allowLegacy = false): LeverEntry {
    return resolveLeverEntry(this.store, nameOrId, allowLegacy);
  }

  resolveBase(baseNameOrSlug: string): BaseItemEntry {
    return this.store.resolveBase(baseNameOrSlug);
  }

  resolveBaseDetailed(baseNameOrSlug: string): BaseResolutionResult {
    return this.store.resolveBaseDetailed(baseNameOrSlug);
  }

  getModTiers(baseSlug: string, sourcePool?: string): ModEntry[] {
    const mods = this.store.getModsForSlug(baseSlug);
    if (sourcePool === undefined) {
      return [...mods];
    }
    return mods.filter((m) => m.sourcePool === sourcePool);
  }

  resolveTarget(baseSlug: string, target: TargetQueryInput, ilvl = 82): TargetSpec {
    return resolveTargetSpec(this.getModTiers(baseSlug), baseSlug, target, ilvl);
  }

  suggestTargets(baseSlug: string, query: string, ilvl = 82, limit = 6): string[] {
    return suggestTargetQueries(this.getModTiers(baseSlug), query, ilvl, limit);
  }

  isTagEligible(mod: ModEntry, effectiveTags: ReadonlySet<string>): boolean {
    if (mod.modTags.includes("caster") || mod.statText.includes("Spell")) {
      for (const el of ["fire", "cold", "lightning", "chaos", "physical"]) {
        if (mod.modTags.includes(el) && effectiveTags.has(`no_${el}_spell_mods`)) {
          return false;
        }
      }
    }
    return true;
  }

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
  ): Array<readonly [ModEntry, number]> {
    const sourcePool = opts?.sourcePool ?? "normal";
    const effRar = opts?.targetRarity ?? state.rarity;
    const sideCon = opts?.sideConstraint ?? null;
    const minModLevel = opts?.minModLevel ?? 1;
    const bossTag = opts?.bossTag ?? null;
    const useCatalyst = opts?.useCatalyst ?? false;

    let openP = hasOpenPrefix(state, effRar);
    let openS = hasOpenSuffix(state, effRar);
    if (sideCon === "prefix") openS = false;
    else if (sideCon === "suffix") openP = false;
    if (!openP && !openS) return [];

    const blocked = blockedFamiliesOf(state);
    const effTags = effectiveTagsOf(state);
    const pools = sourcePool === "desecrated_combined" ? ["normal", "desecrated"] : [sourcePool];
    const out: Array<readonly [ModEntry, number]> = [];

    for (const pname of pools) {
      const preFiltered: ModEntry[] = [];
      for (const mod of this.getModTiers(state.base.poe2dbSlug, pname)) {
        if (mod.affixSide === "prefix" && !openP) continue;
        if (mod.affixSide === "suffix" && !openS) continue;
        if (mod.affixSide !== "prefix" && mod.affixSide !== "suffix") continue;
        if (bossTag !== null && mod.bossTag !== bossTag) continue;
        if (mod.families.some((f) => blocked.has(f))) continue;
        if (!this.isTagEligible(mod, effTags)) continue;
        const wBase = bossTag !== null && pname === "desecrated" ? 1000 : mod.weight;
        if (wBase <= 0) continue;
        preFiltered.push(mod);
      }
      for (const mod of filterPoolWithFamilyExemption(preFiltered, state.ilvl, minModLevel)) {
        let w = bossTag !== null && pname === "desecrated" ? 1000 : mod.weight;
        if (
          useCatalyst &&
          state.catalystTag !== null &&
          state.quality > 0 &&
          mod.modTags.includes(state.catalystTag)
        ) {
          // Community/CoE-calibrated scalar (see `rules/catalyst_rules.ts`); unpublished by GGG.
          w = catalysingModWeight(w, state.quality);
        }
        out.push([mod, w]);
      }
    }
    return out;
  }

  lookupForcedModEntry(base: BaseItemEntry, lever: LeverEntry): ModEntry | null {
    if (lever.name === "Essence of the Abyss") {
      return {
        modId: MARK_OF_ABYSS_MOD_ID,
        modType: MARK_OF_ABYSS_MOD_ID,
        familyId: MARK_OF_ABYSS_MOD_ID,
        families: [MARK_OF_ABYSS_MOD_ID],
        baseGroupSlug: base.poe2dbSlug,
        sourcePool: "perfect_essence",
        affixSide: "suffix",
        affixName: "of the Abyss",
        internalRankAsc: 1,
        displayTier: 1,
        requiredLevel: 1,
        weight: 0,
        weightConfidence: "exact_deterministic",
        bossTag: null,
        currencyName: lever.name,
        isAlloy: false,
        removesMod: true,
        addsTags: [],
        modTags: [],
        statText: "Bears the Mark of the Abyssal Lord",
        isCraftedPool: false,
      };
    }
    const modId = lever.forcedMods[base.poe2dbSlug];
    if (modId === undefined || modId.length === 0) return null;
    const tiers = this.getModTiers(base.poe2dbSlug);
    const exact = tiers.find((m) => m.modId === modId && m.currencyName === lever.name);
    return exact ?? tiers.find((m) => m.modId === modId) ?? null;
  }

  removableIndices(
    state: CraftingState,
    opts?: {
      readonly sideConstraint?: AffixSide | null;
      readonly onlyDesecrated?: boolean;
      readonly whittling?: boolean;
    },
  ): number[] {
    const sideCon = opts?.sideConstraint ?? null;
    const onlyDes = opts?.onlyDesecrated ?? false;
    const whittling = opts?.whittling ?? false;
    let idxs: number[] = [];
    for (let i = 0; i < state.mods.length; i += 1) {
      const m = state.mods[i];
      if (m === undefined || m.fractured) continue;
      if (sideCon !== null && m.affixSide !== sideCon) continue;
      if (onlyDes && !m.isDesecrated) continue;
      idxs.push(i);
    }
    if (whittling && idxs.length > 0) {
      let minLvl = Infinity;
      for (const idx of idxs) {
        const lvl = state.mods[idx]?.requiredLevel ?? Infinity;
        if (lvl < minLvl) minLvl = lvl;
      }
      idxs = idxs.filter((idx) => (state.mods[idx]?.requiredLevel ?? -1) === minLvl);
    }
    return idxs;
  }

  analyzeWhittling(
    state: CraftingState,
    protectedModIds?: ReadonlySet<string>,
    sideConstraint: AffixSide | null = null,
  ): WhittlingReport {
    const prot = protectedModIds ?? new Set<string>();
    const rem = this.removableIndices(state, { sideConstraint, whittling: true });
    if (rem.length === 0) {
      return {
        minRequiredLevel: null,
        targets: [],
        collateralRisk: 0.0,
        isTied: false,
        collateralAlert: false,
        summary: "无可削切的非破裂词缀",
      };
    }
    const minLvl = state.mods[rem[0] ?? 0]?.requiredLevel ?? 1;
    const pEach = 1.0 / rem.length;
    const targets: WhittlingTarget[] = [];
    let collat = 0.0;
    for (const idx of rem) {
      const m = state.mods[idx];
      if (m === undefined) continue;
      const isProt = prot.has(m.modId);
      if (isProt) collat += pEach;
      targets.push({
        modId: m.modId,
        statText: m.statText.split(/\r?\n/)[0] ?? m.statText,
        affixSide: m.affixSide,
        displayTier: m.displayTier,
        requiredLevel: m.requiredLevel,
        isProtected: isProt,
        removeProbability: pEach,
      });
    }
    const isTied = targets.length > 1;
    const alert = collat > 0.0;
    const names = targets
      .map(
        (t) =>
          `${t.statText} [T${t.displayTier}, req_lvl=${t.requiredLevel}${t.isProtected ? " · 受保护!" : ""}]`,
      )
      .join(", ");
    const prefix = alert ? "[高危误伤预警] " : "";
    const tieTag = isTied ? `（${targets.length} 条同级平局随机）` : "";
    return {
      minRequiredLevel: minLvl,
      targets,
      collateralRisk: collat,
      isTied,
      collateralAlert: alert,
      summary: `${prefix}削切预兆锁定最低需求等级 req_lvl=${minLvl}${tieTag}: ${names}`,
    };
  }

  evaluateAction(
    state: CraftingState,
    targetModIds: ReadonlySet<string>,
    leverName: string,
    omens?: readonly string[],
    protectedModIds?: ReadonlySet<string>,
  ): PoolEvalResult {
    return evaluateActionImpl(this, state, targetModIds, leverName, omens, protectedModIds);
  }

  sampleTransition(
    state: CraftingState,
    leverName: string,
    omens: readonly string[] | undefined,
    desiredModIds: ReadonlySet<string>,
    rng: Xorshift64Star,
  ): CraftingState {
    return sampleTransitionImpl(this, state, leverName, omens, desiredModIds, rng);
  }
}
