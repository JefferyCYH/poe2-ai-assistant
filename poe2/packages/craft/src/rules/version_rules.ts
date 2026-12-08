// SPDX-License-Identifier: GPL-3.0-only
/**
 * Centralized versioned crafting rules table for PoE2 (Owner Ruling 3-4).
 * Consolidates currency minimum mod-level floors (`35/50/55/70`), bone ilvl floors/caps,
 * single-item `Crafted` / `Desecrated` mod caps, and disabled legacy currencies into one
 * Pure Isomorphic config module (`0 node:*`, `0 any`) for fast `1.0` updates.
 */

export interface TieredOrbFloors {
  readonly base: number;
  readonly greater: number;
  readonly perfect: number;
}

export interface BoneLevelFloors {
  readonly gnawed: number;
  readonly preserved: number;
  readonly ancient: number;
}

export interface SingleItemModCaps {
  readonly maxCrafted: number;
  readonly maxDesecrated: number;
  readonly fractureMinMods: number;
}

export interface DisabledCraftingCurrencyRule {
  readonly leverId: string;
  readonly name: string;
  readonly category: string;
  readonly removedInPatch: string;
  readonly reason: string;
  readonly alternative: string;
}

export interface CraftVersionRules {
  readonly patch: string;
  readonly currencyMinModLevelFloors: {
    readonly transmutation: TieredOrbFloors;
    readonly augmentation: TieredOrbFloors;
    readonly regal: TieredOrbFloors;
    readonly exalted: TieredOrbFloors;
    readonly chaos: TieredOrbFloors;
    readonly alchemy: { readonly base: number };
    readonly bone: BoneLevelFloors;
  };
  readonly boneMaxItemLevels: {
    readonly gnawed: number;
  };
  readonly singleItemModCaps: SingleItemModCaps;
  readonly disabledLegacyCurrencies: Readonly<Record<string, DisabledCraftingCurrencyRule>>;
}

export const CRAFT_VERSION_RULES: CraftVersionRules = {
  patch: "0.5.5",
  currencyMinModLevelFloors: {
    transmutation: { base: 1, greater: 55, perfect: 70 },
    augmentation: { base: 1, greater: 55, perfect: 70 },
    regal: { base: 1, greater: 35, perfect: 50 },
    exalted: { base: 1, greater: 35, perfect: 50 },
    chaos: { base: 1, greater: 35, perfect: 50 },
    alchemy: { base: 1 },
    bone: { gnawed: 1, preserved: 1, ancient: 40 },
  },
  boneMaxItemLevels: {
    gnawed: 64,
  },
  singleItemModCaps: {
    maxCrafted: 1,
    maxDesecrated: 1,
    fractureMinMods: 4,
  },
  disabledLegacyCurrencies: {
    orb_of_scouring: {
      leverId: "orb_of_scouring",
      name: "Orb of Scouring",
      category: "removed",
      removedInPatch: "0.1",
      reason: "PoE2 中不存在重铸石（Orb of Scouring）。",
      alternative:
        "使用三阶基础通货/剥离石/混沌石（配合削切预兆 Omen of Whittling）或更换白底重开。",
    },
    orb_of_alteration: {
      leverId: "orb_of_alteration",
      name: "Orb of Alteration",
      category: "removed",
      removedInPatch: "0.1",
      reason: "PoE2 中不存在改造石（Orb of Alteration）。",
      alternative:
        "使用高阶/完美蜕变石（floor 55/70）+ 增幅石批量洗魔法底，或在 4 词缀稀有装上用破裂石锁定核心词缀。",
    },
    omen_of_homogenising_exaltation: {
      leverId: "omen_of_homogenising_exaltation",
      name: "Omen of Homogenising Exaltation",
      category: "omen",
      removedInPatch: "removed_0.4",
      reason: "同质化崇高预兆（Omen of Homogenising Exaltation）已于 PoE2 0.4.0 从掉落池移除。",
      alternative:
        "改用高阶/完美崇高石 + 左/右崇高预兆（Sinistral/Dextral Exaltation）、完美精华/合金（单件限 1 Crafted）或深渊亵渎骨头 + Boss 预兆。",
    },
    omen_of_homogenising_coronation: {
      leverId: "omen_of_homogenising_coronation",
      name: "Omen of Homogenising Coronation",
      category: "omen",
      removedInPatch: "removed_0.4",
      reason: "同质化富豪预兆（Omen of Homogenising Coronation）已于 PoE2 0.4.0 从掉落池移除。",
      alternative:
        "改用高阶/完美富豪石 + 左/右富豪预兆（Sinistral/Dextral Coronation）或高阶精华升级魔法装。",
    },
    omen_of_recombination: {
      leverId: "omen_of_recombination",
      name: "Omen of Recombination",
      category: "omen",
      removedInPatch: "removed_0.5",
      reason: "重组预兆（Omen of Recombination）与重组器已于 PoE2 0.5.0 退场停用。",
      alternative:
        "改用 4 词缀破裂石检查点 + 完美精华/维里西姆合金（单件限 1 Crafted）+ 深渊亵渎（单件限 1 Desecrated）。",
    },
    recombinator: {
      leverId: "recombinator",
      name: "Recombinator",
      category: "removed",
      removedInPatch: "removed_0.5",
      reason: "重组器（Recombinator）已于 PoE2 0.5.0（Return of the Ancients）退场停用。",
      alternative:
        "改用 4 词缀破裂石锁定最稀缺词缀 + 完美精华/维里西姆合金（单件限 1 Crafted）+ 削切预兆/深渊亵渎。",
    },
  },
};

export const TRANSMUTE_ORB_FLOORS: ReadonlyArray<readonly [string, number]> = [
  ["Orb of Transmutation", CRAFT_VERSION_RULES.currencyMinModLevelFloors.transmutation.base],
  [
    "Greater Orb of Transmutation",
    CRAFT_VERSION_RULES.currencyMinModLevelFloors.transmutation.greater,
  ],
  [
    "Perfect Orb of Transmutation",
    CRAFT_VERSION_RULES.currencyMinModLevelFloors.transmutation.perfect,
  ],
];

export const AUGMENT_ORB_FLOORS: ReadonlyArray<readonly [string, number]> = [
  ["Orb of Augmentation", CRAFT_VERSION_RULES.currencyMinModLevelFloors.augmentation.base],
  [
    "Greater Orb of Augmentation",
    CRAFT_VERSION_RULES.currencyMinModLevelFloors.augmentation.greater,
  ],
  [
    "Perfect Orb of Augmentation",
    CRAFT_VERSION_RULES.currencyMinModLevelFloors.augmentation.perfect,
  ],
];

export const REGAL_ORB_FLOORS: ReadonlyArray<readonly [string, number]> = [
  ["Regal Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.regal.base],
  ["Greater Regal Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.regal.greater],
  ["Perfect Regal Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.regal.perfect],
];

export const EXALT_ORB_FLOORS: ReadonlyArray<readonly [string, number]> = [
  ["Exalted Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.exalted.base],
  ["Greater Exalted Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.exalted.greater],
  ["Perfect Exalted Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.exalted.perfect],
];

export const CHAOS_ORB_FLOORS: ReadonlyArray<readonly [string, number]> = [
  ["Chaos Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.chaos.base],
  ["Greater Chaos Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.chaos.greater],
  ["Perfect Chaos Orb", CRAFT_VERSION_RULES.currencyMinModLevelFloors.chaos.perfect],
];

export function selectBoneTierForIlvl(
  ilvl: number,
  boneFamily: string,
  rules: CraftVersionRules = CRAFT_VERSION_RULES,
): { readonly name: string; readonly minModLevelFloor: number } {
  if (boneFamily === "Cranium" || boneFamily === "Vertebrae") {
    return {
      name: `Preserved ${boneFamily}`,
      minModLevelFloor: rules.currencyMinModLevelFloors.bone.preserved,
    };
  }
  const ancientFloor = rules.currencyMinModLevelFloors.bone.ancient;
  if (ilvl >= ancientFloor) {
    return { name: `Ancient ${boneFamily}`, minModLevelFloor: ancientFloor };
  }
  return {
    name: `Preserved ${boneFamily}`,
    minModLevelFloor: rules.currencyMinModLevelFloors.bone.preserved,
  };
}

export function buildRemovedLeverMessages(
  rules: CraftVersionRules = CRAFT_VERSION_RULES,
): Readonly<Record<string, readonly [string, string]>> {
  const out: Record<string, readonly [string, string]> = {};
  for (const [key, entry] of Object.entries(rules.disabledLegacyCurrencies)) {
    out[key] = [entry.reason, entry.alternative];
  }
  return out;
}
