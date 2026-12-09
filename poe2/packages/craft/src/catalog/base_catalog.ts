// SPDX-License-Identifier: GPL-3.0-only
import { foldHan } from "@pob4agents/core";
/**
 * Static PoE2 0.5.5+ base specs, tri-realm Tablet & Relic dictionaries (#34-B6),
 * stale 0.1 base prefix detection (#34-B3), and boundary disclosures (#34-B5).
 * Pure isomorphic module (0 node:* imports).
 */

import type {
  CraftBoundaryDisclosure,
  CraftRealm,
  ItemCategory,
  StaleBaseWarning,
} from "../types.js";

export {
  buildStaticLevers,
  checkPoe1BaseHallucination,
  FALLBACK_BASE_SUGGESTIONS,
  REMOVED_LEVER_MESSAGES,
} from "../rules/poe1_guard.js";

const NO_EXCEPT_FIRE = [
  "no_cold_spell_mods",
  "no_lightning_spell_mods",
  "no_chaos_spell_mods",
  "no_physical_spell_mods",
] as const;

const NO_EXCEPT_COLD = [
  "no_fire_spell_mods",
  "no_lightning_spell_mods",
  "no_chaos_spell_mods",
  "no_physical_spell_mods",
] as const;

const NO_EXCEPT_LIGHTNING = [
  "no_fire_spell_mods",
  "no_cold_spell_mods",
  "no_chaos_spell_mods",
  "no_physical_spell_mods",
] as const;

const NO_EXCEPT_CHAOS = [
  "no_fire_spell_mods",
  "no_cold_spell_mods",
  "no_lightning_spell_mods",
  "no_physical_spell_mods",
] as const;

const NO_EXCEPT_PHYS = [
  "no_fire_spell_mods",
  "no_cold_spell_mods",
  "no_lightning_spell_mods",
  "no_chaos_spell_mods",
] as const;

export const ELEMENT_LOCK_MAP: Readonly<Record<string, readonly string[]>> = {
  fire: NO_EXCEPT_FIRE,
  cold: NO_EXCEPT_COLD,
  lightning: NO_EXCEPT_LIGHTNING,
  chaos: NO_EXCEPT_CHAOS,
  physical: NO_EXCEPT_PHYS,
};

export interface SpecialBaseSpec {
  readonly name: string;
  readonly slug: string;
  readonly dropLevel: number;
  readonly tags: readonly string[];
}

export const SPECIAL_BASE_SPECS: Readonly<Record<string, SpecialBaseSpec>> = {
  "attuned wand": {
    name: "Attuned Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: ["wand", "onehand", "default"],
  },
  "siphoning wand": {
    name: "Siphoning Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: ["wand", "onehand", "default"],
  },
  "dueling wand": {
    name: "Dueling Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: ["wand", "onehand", "default"],
  },
  "withered wand": {
    name: "Withered Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: [...NO_EXCEPT_CHAOS, "wand", "onehand", "default"],
  },
  "primordial wand": {
    name: "Primordial Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: [...NO_EXCEPT_CHAOS, "wand", "onehand", "default"],
  },
  "bone wand": {
    name: "Bone Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: [...NO_EXCEPT_PHYS, "wand", "onehand", "default"],
  },
  "offering wand": {
    name: "Offering Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: [...NO_EXCEPT_PHYS, "wand", "onehand", "default"],
  },
  "volatile wand": {
    name: "Volatile Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: [...NO_EXCEPT_FIRE, "wand", "onehand", "default"],
  },
  "galvanic wand": {
    name: "Galvanic Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: [...NO_EXCEPT_LIGHTNING, "wand", "onehand", "default"],
  },
  "frigid wand": {
    name: "Frigid Wand",
    slug: "Wands",
    dropLevel: 1,
    tags: [...NO_EXCEPT_COLD, "wand", "onehand", "default"],
  },
  "ashen staff": {
    name: "Ashen Staff",
    slug: "Staves",
    dropLevel: 1,
    tags: [...NO_EXCEPT_FIRE, "staff", "twohand", "default"],
  },
  "pyrophyte staff": {
    name: "Pyrophyte Staff",
    slug: "Staves",
    dropLevel: 1,
    tags: [...NO_EXCEPT_FIRE, "staff", "twohand", "default"],
  },
  "voltaic staff": {
    name: "Voltaic Staff",
    slug: "Staves",
    dropLevel: 1,
    tags: [...NO_EXCEPT_LIGHTNING, "staff", "twohand", "default"],
  },
  "paralysing staff": {
    name: "Paralysing Staff",
    slug: "Staves",
    dropLevel: 1,
    tags: [...NO_EXCEPT_LIGHTNING, "staff", "twohand", "default"],
  },
  "gelid staff": {
    name: "Gelid Staff",
    slug: "Staves",
    dropLevel: 1,
    tags: [...NO_EXCEPT_COLD, "staff", "twohand", "default"],
  },
  "icicle staff": {
    name: "Icicle Staff",
    slug: "Staves",
    dropLevel: 1,
    tags: [...NO_EXCEPT_COLD, "staff", "twohand", "default"],
  },
  "reaping staff": {
    name: "Reaping Staff",
    slug: "Staves",
    dropLevel: 1,
    tags: [...NO_EXCEPT_PHYS, "staff", "twohand", "default"],
  },
  "rending staff": {
    name: "Rending Staff",
    slug: "Staves",
    dropLevel: 1,
    tags: [...NO_EXCEPT_CHAOS, "staff", "twohand", "default"],
  },
};

// ============================================================================
// #34-B6: Tri-Realm Map Device Tablet (8) & Sekhema Relic (7) Base Dictionary
// ============================================================================

export interface TriRealmBaseEntry {
  readonly canonicalEn: string;
  readonly slug: string;
  readonly category: "tablet" | "relic";
  readonly tw: string;
  readonly cn: string;
  readonly enAliases: readonly string[];
  readonly zhAliases: readonly string[];
  readonly gridSize?: readonly [number, number];
}

export const TABLET_BASE_ENTRIES: readonly TriRealmBaseEntry[] = [
  {
    canonicalEn: "Irradiated Tablet",
    slug: "Irradiated_Tablet",
    category: "tablet",
    tw: "輻照碑牌",
    cn: "能量辐照石板",
    enAliases: ["Irradiated Precursor Tablet", "Precursor Tablet"],
    zhAliases: ["辐照碑牌", "辐照石板", "先驱碑牌", "先驱石板"],
  },
  {
    canonicalEn: "Breach Tablet",
    slug: "Breach_Tablet",
    category: "tablet",
    tw: "裂痕碑牌",
    cn: "裂隙石板",
    enAliases: ["Breach Precursor Tablet"],
    zhAliases: ["裂痕碑牌", "裂隙碑牌", "裂痕石板"],
  },
  {
    canonicalEn: "Ritual Tablet",
    slug: "Ritual_Tablet",
    category: "tablet",
    tw: "祭祀碑牌",
    cn: "驱灵仪式石板",
    enAliases: ["Ritual Precursor Tablet"],
    zhAliases: ["祭祀碑牌", "祭祀石板", "驱灵仪式碑牌"],
  },
  {
    canonicalEn: "Delirium Tablet",
    slug: "Delirium_Tablet",
    category: "tablet",
    tw: "譫妄碑牌",
    cn: "惊悸迷雾石板",
    enAliases: ["Delirium Precursor Tablet"],
    zhAliases: ["谵妄碑牌", "谵妄石板", "惊悸迷雾碑牌"],
  },
  {
    canonicalEn: "Expedition Tablet",
    slug: "Expedition_Tablet",
    category: "tablet",
    tw: "探險碑牌",
    cn: "先祖秘藏石板",
    enAliases: ["Expedition Precursor Tablet"],
    zhAliases: ["探险碑牌", "探险石板", "先祖秘藏碑牌"],
  },
  {
    canonicalEn: "Abyss Tablet",
    slug: "Abyss_Tablet",
    category: "tablet",
    tw: "深淵碑牌",
    cn: "深渊石板",
    enAliases: ["Abyss Precursor Tablet"],
    zhAliases: ["深渊碑牌"],
  },
  {
    canonicalEn: "Overseer Tablet",
    slug: "Overseer_Tablet",
    category: "tablet",
    tw: "總督碑牌",
    cn: "霸主石板",
    enAliases: ["Overseer Precursor Tablet"],
    zhAliases: ["总督碑牌", "总督石板", "霸主碑牌"],
  },
  {
    canonicalEn: "Temple Tablet",
    slug: "Temple_Tablet",
    category: "tablet",
    tw: "神廟碑牌",
    cn: "神庙石板",
    enAliases: ["Temple Precursor Tablet"],
    zhAliases: ["神庙碑牌"],
  },
] as const;

export const RELIC_BASE_ENTRIES: readonly TriRealmBaseEntry[] = [
  {
    canonicalEn: "Urn Relic",
    slug: "Urn_Relic",
    category: "relic",
    tw: "古甕聖物",
    cn: "古瓮圣物",
    enAliases: [],
    zhAliases: ["骨灰坛圣物", "骨灰罈聖物", "瓮圣物", "甕聖物", "壶圣物", "壺聖物"],
    gridSize: [1, 2],
  },
  {
    canonicalEn: "Amphora Relic",
    slug: "Amphora_Relic",
    category: "relic",
    tw: "雙耳瓶聖物",
    cn: "双耳瓶圣物",
    enAliases: [],
    zhAliases: ["安弗拉圣物", "安弗拉聖物", "双耳陶罐圣物"],
    gridSize: [1, 3],
  },
  {
    canonicalEn: "Vase Relic",
    slug: "Vase_Relic",
    category: "relic",
    tw: "花瓶聖物",
    cn: "花瓶圣物",
    enAliases: [],
    zhAliases: ["陶罐圣物", "陶罐聖物", "瓶圣物", "瓶聖物"],
    gridSize: [1, 4],
  },
  {
    canonicalEn: "Seal Relic",
    slug: "Seal_Relic",
    category: "relic",
    tw: "印章聖物",
    cn: "印章圣物",
    enAliases: [],
    zhAliases: ["封印圣物", "封印聖物", "印信圣物", "印信聖物"],
    gridSize: [2, 1],
  },
  {
    canonicalEn: "Coffer Relic",
    slug: "Coffer_Relic",
    category: "relic",
    tw: "寶匣聖物",
    cn: "宝匣圣物",
    enAliases: [],
    zhAliases: ["保险箱圣物", "保險箱聖物", "箱匣圣物"],
    gridSize: [2, 2],
  },
  {
    canonicalEn: "Tapestry Relic",
    slug: "Tapestry_Relic",
    category: "relic",
    tw: "掛毯聖物",
    cn: "挂毯圣物",
    enAliases: [],
    zhAliases: ["织毯圣物", "織毯聖物"],
    gridSize: [3, 1],
  },
  {
    canonicalEn: "Incense Relic",
    slug: "Incense_Relic",
    category: "relic",
    tw: "香爐聖物",
    cn: "香炉圣物",
    enAliases: [],
    zhAliases: ["熏香圣物", "熏香聖物", "焚香圣物"],
    gridSize: [4, 1],
  },
] as const;

export const TRI_REALM_TABLET_AND_RELIC_BASES: readonly TriRealmBaseEntry[] = [
  ...TABLET_BASE_ENTRIES,
  ...RELIC_BASE_ENTRIES,
] as const;

export interface UniqueTabletMeta {
  readonly en: string;
  readonly tw: string;
  readonly cn: string;
  readonly base: string;
  readonly usesMax: 1 | 10;
}

export const UNIQUE_TABLET_REGISTRY: readonly UniqueTabletMeta[] = [
  { en: "Clear Skies", tw: "蒼空", cn: "万里晴空", base: "Delirium Tablet", usesMax: 10 },
  { en: "Cruel Hegemony", tw: "殘暴霸權", cn: "残酷霸权", base: "Overseer Tablet", usesMax: 10 },
  {
    en: "Season of the Hunt",
    tw: "狩獵季節",
    cn: "狩猎时节",
    base: "Overseer Tablet",
    usesMax: 10,
  },
  {
    en: "Forgotten By Time",
    tw: "時間之遺",
    cn: "时光的埋没",
    base: "Expedition Tablet",
    usesMax: 10,
  },
  {
    en: "Freedom of Faith",
    tw: "信仰的自由",
    cn: "信念的自由",
    base: "Ritual Tablet",
    usesMax: 10,
  },
  {
    en: "Wraeclast Besieged",
    tw: "被圍攻的瓦爾克拉斯",
    cn: "围困瓦尔克拉斯",
    base: "Breach Tablet",
    usesMax: 10,
  },
  { en: "Mastered Domain", tw: "主宰領地", cn: "疆域主宰", base: "Irradiated Tablet", usesMax: 1 },
  {
    en: "The Grand Project",
    tw: "偉大計劃",
    cn: "宏伟计划",
    base: "Irradiated Tablet",
    usesMax: 1,
  },
  {
    en: "Visions of Paradise",
    tw: "天堂異象",
    cn: "乐园幻象",
    base: "Irradiated Tablet",
    usesMax: 1,
  },
  {
    en: "Unforeseen Consequences",
    tw: "始料未及的後果",
    cn: "无常因果",
    base: "Abyss Tablet",
    usesMax: 1,
  },
] as const;

export function getLocalizedBaseName(canonicalEn: string, realm: CraftRealm): string | null {
  const low = canonicalEn.trim().toLowerCase();
  for (const entry of TRI_REALM_TABLET_AND_RELIC_BASES) {
    if (entry.canonicalEn.toLowerCase() === low || entry.slug.toLowerCase() === low) {
      if (realm === "intl") {
        return entry.canonicalEn;
      }
      return realm === "tw" ? entry.tw : entry.cn;
    }
  }
  return null;
}

export function classifyItemCategory(slug: string, itemClass?: string): ItemCategory {
  if (slug.includes("Tablet")) {
    return "tablet";
  }
  if (slug.includes("Relic")) {
    return "relic";
  }
  if (slug.startsWith("Waystones")) {
    return "waystone";
  }
  if (slug === "Charms") {
    return "charm";
  }
  if (slug.includes("Flask")) {
    return "flask";
  }
  if (
    slug === "Ruby" ||
    slug === "Emerald" ||
    slug === "Sapphire" ||
    slug === "Diamond" ||
    slug.startsWith("Time-Lost_")
  ) {
    return "jewel";
  }
  const clsLow = (itemClass ?? "").toLowerCase();
  if (clsLow.includes("tablet") || clsLow.includes("碑牌") || clsLow.includes("石板")) {
    return "tablet";
  }
  if (clsLow.includes("relic") || clsLow.includes("圣物") || clsLow.includes("聖物")) {
    return "relic";
  }
  if (clsLow.includes("waystone") || clsLow.includes("引路石") || clsLow.includes("換界石")) {
    return "waystone";
  }
  if (clsLow.includes("charm") || clsLow.includes("咒符") || clsLow.includes("護符")) {
    return "charm";
  }
  if (clsLow.includes("flask") || clsLow.includes("药剂") || clsLow.includes("藥劑")) {
    return "flask";
  }
  if (clsLow.includes("jewel") || clsLow.includes("珠宝") || clsLow.includes("珠寶")) {
    return "jewel";
  }
  return slug.length > 0 ? "equipment" : "unknown";
}

/** #34-B5: Explicit honest boundary disclosure for Tablet and Relic items. */
export function buildBoundaryDisclosure(category: ItemCategory): CraftBoundaryDisclosure | null {
  if (category === "tablet") {
    return {
      code: "TABLET_BOUNDARY",
      itemCategory: "tablet",
      affixPoolSupported: true,
      chargesModeled: false,
      reforgeSynthesisModeled: false,
      undisclosedWeightsR10: true,
      message:
        "[boundary] Map Device Tablet affix pool inspection is supported; charge counts and 3-to-1 synthesis are NOT modeled in the generic craft solver, and DropChance=1 weights are undisclosed (R-10: no fabricated charges or crafting odds). Use dedicated `tablet inspect|plan` for charge/reforge checks.",
    };
  }
  if (category === "relic") {
    return {
      code: "RELIC_BOUNDARY",
      itemCategory: "relic",
      affixPoolSupported: true,
      chargesModeled: false,
      reforgeSynthesisModeled: false,
      undisclosedWeightsR10: true,
      message:
        "[boundary] Sekhema Relic affix pool inspection is supported; altar 2D grid packing, charges, and 3-to-1 synthesis are NOT modeled in the generic craft solver, and DropChance=1 weights are undisclosed (R-10: no fabricated crafting odds).",
    };
  }
  return null;
}

// ============================================================================
// #34-B3: Stale 0.1 Base Prefixes (`Expert ` / `Advanced `)
// ============================================================================

export const EN_ACTIVE_BASE_PREFIXES: readonly string[] = [
  "Superior ",
  "Exceptional ",
  "Runeforged ",
  "Runemastered ",
  "Synthesised ",
] as const;

export const EN_STALE_BASE_PREFIXES: readonly string[] = ["Expert ", "Advanced "] as const;

export const ZH_ACTIVE_BASE_PREFIXES: readonly string[] = [
  "精良的",
  "卓越的",
  "非凡的",
  "符文师匠",
  "符文锻造",
  "符文",
  "高阶",
] as const;

export const ZH_STALE_BASE_PREFIXES: readonly string[] = ["专家", "进阶"] as const;

export function detectStaleBasePrefix(
  rawBase: string,
): { readonly deprecatedPrefix: string; readonly strippedBase: string } | null {
  const s = rawBase.trim();
  if (s.length === 0) {
    return null;
  }
  const low = s.toLowerCase();
  for (const pref of EN_STALE_BASE_PREFIXES) {
    if (low.startsWith(pref.toLowerCase())) {
      return {
        deprecatedPrefix: pref.trim(),
        strippedBase: s.slice(pref.length).trim(),
      };
    }
  }
  const folded = foldHan(s);
  for (const pref of ZH_STALE_BASE_PREFIXES) {
    if (folded.startsWith(pref)) {
      return {
        deprecatedPrefix: pref,
        strippedBase: folded.slice(pref.length).trim(),
      };
    }
  }
  return null;
}

export function makeStaleBaseWarning(
  rawBase: string,
  deprecatedPrefix: string,
  resolvedBase: string,
): StaleBaseWarning {
  return {
    code: "STALE_BASE_PREFIX",
    deprecatedPrefix,
    rawBase,
    resolvedBase,
    patchRemoved: "0.2.0",
    message: `[stale-base] Deprecated PoE2 0.1 base prefix '${deprecatedPrefix}' on '${rawBase}' was removed in 0.2.0+; mapped to current base '${resolvedBase}'. Verify item data is not from an outdated 0.1 fixture.`,
  };
}

export const ZH_BASE_ALIASES: Readonly<Record<string, string>> = {
  法杖: "Wands",
  调谐法杖: "Attuned Wand",
  枯萎法杖: "Withered Wand",
  电弧法杖: "Galvanic Wand",
  项链: "Amulets",
  护身符: "Amulets",
  戒指: "Rings",
  腰带: "Belts",
  胸甲: "Body_Armours_int",
  智胸: "Body_Armours_int",
  能量护盾胸甲: "Body_Armours_int",
  护甲胸甲: "Body_Armours_str",
  闪避胸甲: "Body_Armours_dex",
  箭袋: "Quivers",
  弓: "Bows",
  弩: "Crossbows",
  十字弓: "Crossbows",
  细杖: "Quarterstaves",
  节杖: "Quarterstaves",
  长杖: "Staves",
  权杖: "Sceptres",
  法器: "Foci",
  聚能器: "Foci",
  头盔: "Helmets_int",
  手套: "Gloves_int",
  鞋子: "Boots_int",
  盾牌: "Shields_str",
  圆盾: "Bucklers",
  长矛: "Spears",
  护符: "Charms",
  咒符: "Charms",
  引路石: "Waystones_top_tier",
  换界石: "Waystones_top_tier",
  红宝石: "Ruby",
  翡翠: "Emerald",
  蓝宝石: "Sapphire",
  钻石: "Diamond",
};
