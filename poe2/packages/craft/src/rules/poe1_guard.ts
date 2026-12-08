// SPDX-License-Identifier: GPL-3.0-only
import { findPoe1OnlyBase } from "@pob4agents/core";

/**
 * PoE1-only base hallucination guard, removed 0.4/0.5 lever messages, and static 0.5.5 levers.
 * Pure isomorphic module (0 node:* imports).
 */

import type { AffixSide, LeverEntry } from "../types.js";
import { CrossGameBaseError } from "./errors.js";
import { buildRemovedLeverMessages, CRAFT_VERSION_RULES } from "./version_rules.js";

export const FALLBACK_BASE_SUGGESTIONS: readonly string[] = [
  "Vile Robe",
  "Attuned Wand",
  "Solar Amulet",
  "Breach Ring",
  "Grounding Charm",
] as const;

export function checkPoe1BaseHallucination(rawBase: string): void {
  const hit = findPoe1OnlyBase(rawBase);
  if (hit !== null) {
    const { trigger: s, detail } = hit;
    throw new CrossGameBaseError(
      s,
      detail,
      "Use a valid PoE2 0.5.5 base item (e.g. `Vile Robe`, `Attuned Wand`, `Emerald`, `Breach Ring`, `Solar Amulet`).",
    );
  }
}

export const REMOVED_LEVER_MESSAGES: Readonly<Record<string, readonly [string, string]>> =
  buildRemovedLeverMessages(CRAFT_VERSION_RULES);

function makeLever(
  leverId: string,
  name: string,
  category: string,
  isActiveDropInPatch: boolean,
  appliesToRarities: string,
  opts?: {
    readonly maxItemLevel?: number | null;
    readonly minModLevelFloor?: number | null;
    readonly omenSideConstraint?: AffixSide | null;
    readonly omenBossConstraint?: string | null;
    readonly description?: string;
  },
): LeverEntry {
  return {
    leverId,
    name,
    category,
    isActiveDropInPatch,
    appliesToRarities,
    targetClasses: [],
    maxItemLevel: opts?.maxItemLevel ?? null,
    minModLevelFloor: opts?.minModLevelFloor ?? null,
    omenSideConstraint: opts?.omenSideConstraint ?? null,
    omenBossConstraint: opts?.omenBossConstraint ?? null,
    forcedMods: {},
    description: opts?.description ?? "",
  };
}

function buildCoreOrbLevers(): LeverEntry[] {
  const floors = CRAFT_VERSION_RULES.currencyMinModLevelFloors;
  return [
    makeLever("orb_of_transmutation", "Orb of Transmutation", "basic_orb", true, "normal->magic", {
      minModLevelFloor: floors.transmutation.base,
    }),
    makeLever(
      "greater_orb_of_transmutation",
      "Greater Orb of Transmutation",
      "basic_orb",
      true,
      "normal->magic",
      { minModLevelFloor: floors.transmutation.greater },
    ),
    makeLever(
      "perfect_orb_of_transmutation",
      "Perfect Orb of Transmutation",
      "basic_orb",
      true,
      "normal->magic",
      { minModLevelFloor: floors.transmutation.perfect },
    ),
    makeLever("orb_of_augmentation", "Orb of Augmentation", "basic_orb", true, "magic->magic", {
      minModLevelFloor: floors.augmentation.base,
    }),
    makeLever(
      "greater_orb_of_augmentation",
      "Greater Orb of Augmentation",
      "basic_orb",
      true,
      "magic->magic",
      { minModLevelFloor: floors.augmentation.greater },
    ),
    makeLever(
      "perfect_orb_of_augmentation",
      "Perfect Orb of Augmentation",
      "basic_orb",
      true,
      "magic->magic",
      { minModLevelFloor: floors.augmentation.perfect },
    ),
    makeLever("regal_orb", "Regal Orb", "basic_orb", true, "magic->rare", {
      minModLevelFloor: floors.regal.base,
    }),
    makeLever("greater_regal_orb", "Greater Regal Orb", "basic_orb", true, "magic->rare", {
      minModLevelFloor: floors.regal.greater,
    }),
    makeLever("perfect_regal_orb", "Perfect Regal Orb", "basic_orb", true, "magic->rare", {
      minModLevelFloor: floors.regal.perfect,
    }),
    makeLever("exalted_orb", "Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.exalted.base,
    }),
    makeLever("greater_exalted_orb", "Greater Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.exalted.greater,
    }),
    makeLever("perfect_exalted_orb", "Perfect Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.exalted.perfect,
    }),
    makeLever("chaos_orb", "Chaos Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.chaos.base,
    }),
    makeLever("greater_chaos_orb", "Greater Chaos Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.chaos.greater,
    }),
    makeLever("perfect_chaos_orb", "Perfect Chaos Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.chaos.perfect,
    }),
    makeLever("orb_of_alchemy", "Orb of Alchemy", "basic_orb", true, "normal->rare", {
      minModLevelFloor: floors.alchemy.base,
    }),
    makeLever("orb_of_annulment", "Orb of Annulment", "basic_orb", true, "magic|rare->remove_1"),
    makeLever("fracturing_orb", "Fracturing Orb", "basic_orb", true, "rare_4plus->fracture_1"),
    makeLever("divine_orb", "Divine Orb", "basic_orb", true, "reroll_values"),
    makeLever("vaal_orb", "Vaal Orb", "basic_orb", true, "corrupt"),
  ];
}

function buildOmenAndBoneLevers(): LeverEntry[] {
  return [
    makeLever(
      "omen_of_sinistral_exaltation",
      "Omen of Sinistral Exaltation",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "prefix" },
    ),
    makeLever("omen_of_dextral_exaltation", "Omen of Dextral Exaltation", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_greater_exaltation", "Omen of Greater Exaltation", "omen", true, "omen"),
    makeLever(
      "omen_of_catalysing_exaltation",
      "Omen of Catalysing Exaltation",
      "omen",
      true,
      "omen",
    ),
    makeLever(
      "omen_of_sinistral_coronation",
      "Omen of Sinistral Coronation",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "prefix" },
    ),
    makeLever("omen_of_dextral_coronation", "Omen of Dextral Coronation", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_sinistral_alchemy", "Omen of Sinistral Alchemy", "omen", true, "omen", {
      omenSideConstraint: "prefix",
    }),
    makeLever("omen_of_dextral_alchemy", "Omen of Dextral Alchemy", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_sinistral_annulment", "Omen of Sinistral Annulment", "omen", true, "omen", {
      omenSideConstraint: "prefix",
    }),
    makeLever("omen_of_dextral_annulment", "Omen of Dextral Annulment", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_greater_annulment", "Omen of Greater Annulment", "omen", true, "omen"),
    makeLever("omen_of_sinistral_erasure", "Omen of Sinistral Erasure", "omen", true, "omen", {
      omenSideConstraint: "prefix",
    }),
    makeLever("omen_of_dextral_erasure", "Omen of Dextral Erasure", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_whittling", "Omen of Whittling", "omen", true, "omen"),
    makeLever(
      "omen_of_sinistral_crystallisation",
      "Omen of Sinistral Crystallisation",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "prefix" },
    ),
    makeLever(
      "omen_of_dextral_crystallisation",
      "Omen of Dextral Crystallisation",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "suffix" },
    ),
    makeLever(
      "omen_of_sinistral_necromancy",
      "Omen of Sinistral Necromancy",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "prefix" },
    ),
    makeLever("omen_of_dextral_necromancy", "Omen of Dextral Necromancy", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_light", "Omen of Light", "omen", true, "omen"),
    makeLever("omen_of_abyssal_echoes", "Omen of Abyssal Echoes", "omen", true, "omen"),
    makeLever("omen_of_the_liege", "Omen of the Liege", "omen", true, "omen", {
      omenBossConstraint: "amanamu",
    }),
    makeLever("omen_of_the_blackblooded", "Omen of the Blackblooded", "omen", true, "omen", {
      omenBossConstraint: "kurgal",
    }),
    makeLever("omen_of_the_sovereign", "Omen of the Sovereign", "omen", true, "omen", {
      omenBossConstraint: "ulaman",
    }),
    makeLever("omen_of_sanctification", "Omen of Sanctification", "omen", true, "omen"),
    makeLever("omen_of_corruption", "Omen of Corruption", "omen", true, "omen"),
    makeLever("gnawed_jawbone", "Gnawed Jawbone", "bone", true, "rare->desecrated", {
      maxItemLevel: CRAFT_VERSION_RULES.boneMaxItemLevels.gnawed,
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.gnawed,
    }),
    makeLever("preserved_jawbone", "Preserved Jawbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
    }),
    makeLever("ancient_jawbone", "Ancient Jawbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
    }),
    makeLever("gnawed_rib", "Gnawed Rib", "bone", true, "rare->desecrated", {
      maxItemLevel: CRAFT_VERSION_RULES.boneMaxItemLevels.gnawed,
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.gnawed,
    }),
    makeLever("preserved_rib", "Preserved Rib", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
    }),
    makeLever("ancient_rib", "Ancient Rib", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
    }),
    makeLever("gnawed_collarbone", "Gnawed Collarbone", "bone", true, "rare->desecrated", {
      maxItemLevel: CRAFT_VERSION_RULES.boneMaxItemLevels.gnawed,
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.gnawed,
    }),
    makeLever("preserved_collarbone", "Preserved Collarbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
    }),
    makeLever("ancient_collarbone", "Ancient Collarbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
    }),
    makeLever("preserved_cranium", "Preserved Cranium", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
    }),
    makeLever("preserved_vertebrae", "Preserved Vertebrae", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
    }),
    makeLever("altered_collarbone", "Altered Collarbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
      description: "0.5.5 Vaal-altered jewellery desecration bone.",
    }),
    makeLever("architects_orb", "Architect's Orb", "temple", true, "corrupted->double_corrupt", {
      description:
        "0.5.4+ Vaal Temple currency: double-corrupts an item with Vaal Temple outcomes.",
    }),
    makeLever("kamasa_orb_of_sacrifice", "Kamasa's Orb of Sacrifice", "temple", true, "corrupted", {
      description: "0.5.5 Vaal Temple sacrifice orb: removes a random mod to upgrade corruption.",
    }),
    makeLever("yaomac_orb_of_sacrifice", "Yaomac's Orb of Sacrifice", "temple", true, "corrupted", {
      description: "0.5.5 Vaal Temple sacrifice orb: removes a random mod to upgrade corruption.",
    }),
    makeLever("kopec_orb_of_sacrifice", "Kopec's Orb of Sacrifice", "temple", true, "corrupted", {
      description: "0.5.5 Vaal Temple sacrifice orb: removes a random mod to upgrade corruption.",
    }),
    makeLever("yugul_orb_of_sacrifice", "Yugul's Orb of Sacrifice", "temple", true, "corrupted", {
      description: "0.5.5 Vaal Temple sacrifice orb: removes a random mod to upgrade corruption.",
    }),
    makeLever("vaal_catalysing_infuser", "Vaal Catalysing Infuser", "temple", true, "rare", {
      description: "0.5.5 Vaal Temple catalyst infuser for jewellery quality crafting.",
    }),
    makeLever("blazing_flux", "Blazing Flux", "flux", true, "rare", {
      description: "0.5.5.5 Fire-aligned crafting flux.",
    }),
    makeLever("chilling_flux", "Chilling Flux", "flux", true, "rare", {
      description: "0.5.5.5 Cold-aligned crafting flux.",
    }),
    makeLever("crackling_flux", "Crackling Flux", "flux", true, "rare", {
      description: "0.5.5.5 Lightning-aligned crafting flux.",
    }),
    makeLever("void_flux", "Void Flux", "flux", true, "rare", {
      description: "0.5.5.5 Chaos/Void-aligned crafting flux.",
    }),
    ...Object.values(CRAFT_VERSION_RULES.disabledLegacyCurrencies)
      .filter((entry) => entry.removedInPatch.startsWith("removed_"))
      .map((entry) =>
        makeLever(entry.leverId, entry.name, entry.category, false, entry.removedInPatch),
      ),
  ];
}

export function buildStaticLevers(): LeverEntry[] {
  return [...buildCoreOrbLevers(), ...buildOmenAndBoneLevers()];
}
