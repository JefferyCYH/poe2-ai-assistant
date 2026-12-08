// SPDX-License-Identifier: GPL-3.0-only
/**
 * Strict PoE2 omen conflict & lever-compatibility validator.
 * Pure isomorphic module (0 node:* imports).
 */

import { AppError, EXIT_CODES } from "@pob4agents/core";
import type { LeverEntry } from "../types.js";
import { type ParsedOmens, parseOmens } from "./math.js";

type CompatibleLeverFamily =
  | "exalt"
  | "regal"
  | "alchemy"
  | "annul"
  | "chaos"
  | "crystallisation"
  | "bone"
  | "divine"
  | "vaal";

interface OmenRule {
  readonly family: CompatibleLeverFamily;
  readonly expectedLabel: string;
}

const OMEN_COMPATIBILITY: Readonly<Record<string, OmenRule>> = {
  omen_of_sinistral_exaltation: { family: "exalt", expectedLabel: "Exalted Orb" },
  omen_of_dextral_exaltation: { family: "exalt", expectedLabel: "Exalted Orb" },
  omen_of_greater_exaltation: { family: "exalt", expectedLabel: "Exalted Orb" },
  omen_of_catalysing_exaltation: { family: "exalt", expectedLabel: "Exalted Orb" },
  omen_of_sinistral_coronation: { family: "regal", expectedLabel: "Regal Orb" },
  omen_of_dextral_coronation: { family: "regal", expectedLabel: "Regal Orb" },
  omen_of_sinistral_alchemy: { family: "alchemy", expectedLabel: "Orb of Alchemy" },
  omen_of_dextral_alchemy: { family: "alchemy", expectedLabel: "Orb of Alchemy" },
  omen_of_sinistral_annulment: { family: "annul", expectedLabel: "Orb of Annulment" },
  omen_of_dextral_annulment: { family: "annul", expectedLabel: "Orb of Annulment" },
  omen_of_greater_annulment: { family: "annul", expectedLabel: "Orb of Annulment" },
  omen_of_light: { family: "annul", expectedLabel: "Orb of Annulment" },
  omen_of_sinistral_erasure: { family: "chaos", expectedLabel: "Chaos Orb" },
  omen_of_dextral_erasure: { family: "chaos", expectedLabel: "Chaos Orb" },
  omen_of_whittling: { family: "chaos", expectedLabel: "Chaos Orb" },
  omen_of_sinistral_crystallisation: {
    family: "crystallisation",
    expectedLabel: "Perfect/Corrupted Essence, Alloy, or Liquid Emotion",
  },
  omen_of_dextral_crystallisation: {
    family: "crystallisation",
    expectedLabel: "Perfect/Corrupted Essence, Alloy, or Liquid Emotion",
  },
  omen_of_sinistral_necromancy: { family: "bone", expectedLabel: "Desecration Bone" },
  omen_of_dextral_necromancy: { family: "bone", expectedLabel: "Desecration Bone" },
  omen_of_abyssal_echoes: { family: "bone", expectedLabel: "Desecration Bone" },
  omen_of_the_liege: { family: "bone", expectedLabel: "Desecration Bone" },
  omen_of_the_blackblooded: { family: "bone", expectedLabel: "Desecration Bone" },
  omen_of_the_sovereign: { family: "bone", expectedLabel: "Desecration Bone" },
  omen_of_sanctification: { family: "divine", expectedLabel: "Divine Orb" },
  omen_of_corruption: { family: "vaal", expectedLabel: "Vaal Orb" },
};

/**
 * Base slugs whose Desecration attempts accept a boss omen.
 *
 * Omen of the Liege / Blackblooded / Sovereign read "your next **Weapon or Jewellery**
 * Desecration attempt will guarantee a random Amanamu/Kurgal/Ulaman modifier", so armour
 * (Rib: Body Armours / Helmets / Gloves / Boots / Shields / Bucklers / Foci) and jewel /
 * waystone bones are out of scope even though their desecrated pools do carry `boss_tag`
 * modifiers (the guarantee is a property of the omen, not of the pool).
 *
 * Sceptres are deliberately absent: `modsview_weights.json.gz` carries zero `boss_tag`
 * modifiers for them, so a boss omen there can only waste the omen.
 *
 * Quivers stay absent on purpose even though they desecrate with Jawbones and their desecrated
 * pool does carry `boss_tag` mods: the boss omen text says "Rare Weapon or Jewellery", while the
 * Jawbone text spells out "Rare Weapon or Quiver" separately, and both the 0.3.0c patch notes and
 * live play confirm a quiver cannot take a Lich/boss omen. Re-check both before widening this set.
 */
const BOSS_OMEN_BASE_SLUGS: ReadonlySet<string> = new Set([
  "Claws",
  "Daggers",
  "Wands",
  "One_Hand_Swords",
  "One_Hand_Axes",
  "One_Hand_Maces",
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
  "Amulets",
  "Rings",
  "Belts",
]);

/** True when `baseSlug` legalises the Amanamu/Kurgal/Ulaman boss omens. */
export function bossOmenAllowedOnBaseSlug(baseSlug: string): boolean {
  return BOSS_OMEN_BASE_SLUGS.has(baseSlug);
}

function matchesLeverFamily(lever: LeverEntry, family: CompatibleLeverFamily): boolean {
  switch (family) {
    case "exalt":
      return lever.name.includes("Exalted");
    case "regal":
      return lever.name.includes("Regal");
    case "alchemy":
      return lever.name === "Orb of Alchemy";
    case "annul":
      return lever.name === "Orb of Annulment";
    case "chaos":
      return lever.name.includes("Chaos Orb");
    case "crystallisation":
      return (
        lever.category === "perfect_or_corrupted_essence" ||
        lever.category === "alloy" ||
        lever.category === "liquid_emotion"
      );
    case "bone":
      return lever.category === "bone";
    case "divine":
      return lever.name === "Divine Orb";
    case "vaal":
      return lever.name === "Vaal Orb";
  }
}

/**
 * Validates that every omen entry is actually an omen, has no duplicates, has no
 * mutually exclusive side/boss/target conflicts, is compatible with `lever`, and that boss
 * omens are only used on a base whose desecration accepts them (`baseSlug`).
 */
export function validateAndParseOmens(
  lever: LeverEntry,
  omenEntries: readonly LeverEntry[],
  baseSlug: string,
): ParsedOmens {
  const seenIds = new Set<string>();
  let sideOmenName: string | null = null;
  let bossOmenName: string | null = null;
  let lightOmenName: string | null = null;

  for (const om of omenEntries) {
    if (om.category !== "omen") {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `'${om.name}' is not an Omen (category=${om.category}) and cannot be passed via --omen.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (seenIds.has(om.leverId)) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Duplicate omen '${om.name}' cannot be stacked with itself.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    seenIds.add(om.leverId);

    const rule = OMEN_COMPATIBILITY[om.leverId];
    if (rule !== undefined && !matchesLeverFamily(lever, rule.family)) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Incompatible omen '${om.name}' for '${lever.name}' (requires ${rule.expectedLabel}).`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }

    if (om.omenSideConstraint !== null) {
      if (sideOmenName !== null) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Conflicting side omens '${sideOmenName}' and '${om.name}' cannot be combined.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      sideOmenName = om.name;
    }

    if (om.omenBossConstraint !== null) {
      if (!bossOmenAllowedOnBaseSlug(baseSlug)) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `'${om.name}' only applies to Weapon or Jewellery Desecration; it cannot be used while desecrating '${baseSlug}'.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      if (bossOmenName !== null) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Conflicting boss omens '${bossOmenName}' and '${om.name}' cannot be combined.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      bossOmenName = om.name;
    }

    if (om.leverId === "omen_of_light") {
      lightOmenName = om.name;
    }
  }

  if (lightOmenName !== null && sideOmenName !== null) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Conflicting annul omens '${lightOmenName}' and '${sideOmenName}' cannot be combined.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  return parseOmens(omenEntries);
}
