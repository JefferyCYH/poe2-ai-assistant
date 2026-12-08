// SPDX-License-Identifier: GPL-3.0-only
/**
 * The Omen catalogue behind `pob2 craft omens`.
 *
 * Omens are read from the loaded craft data (category `omen`), so the catalogue
 * cannot drift from what `craft odds`/`craft plan` actually accept. Each entry
 * says whether the solver models it, and an unmodelled omen always carries a
 * reason instead of disappearing from the list.
 */
import type { PriceBook } from "../price_book.js";
import type { AffixSide, LeverEntry } from "../types.js";

/** Omens whose effect the solver models through a dedicated flag. */
const MODELLED_BIT_OMENS: ReadonlySet<string> = new Set([
  "omen_of_whittling",
  "omen_of_light",
  "omen_of_abyssal_echoes",
  "omen_of_catalysing_exaltation",
  "omen_of_greater_exaltation",
]);

/**
 * Why an omen the solver cannot price is still listed. Keys are `leverId`
 * values; an unlisted unmodelled omen reports `not-modelled` rather than being
 * hidden.
 */
export const OMEN_UNMODELLED_REASONS: Readonly<Record<string, string>> = {
  omen_of_chance: "requires-orb-of-chance",
  omen_of_the_ancients: "requires-orb-of-chance",
  omen_of_sanctification: "requires-divine",
  omen_of_the_blessed: "requires-divine",
  omen_of_chaotic_rarity: "waystone-only",
  omen_of_chaotic_monsters: "waystone-only",
  omen_of_chaotic_quantity: "waystone-only",
  omen_of_putrefaction: "requires-desecration",
};

export interface OmenCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly modelled: boolean;
  readonly reason: string | null;
  /** What the omen does, from the craft data description. */
  readonly effect: string;
  readonly sideConstraint: AffixSide | null;
  readonly bossConstraint: string | null;
  readonly priceEx: number | null;
  readonly activeDrop: boolean;
}

function modelledReason(lever: LeverEntry): string | null {
  if (MODELLED_BIT_OMENS.has(lever.leverId)) {
    return null;
  }
  if (lever.omenSideConstraint !== null || lever.omenBossConstraint !== null) {
    return null;
  }
  return OMEN_UNMODELLED_REASONS[lever.leverId] ?? "not-modelled";
}

function priceOf(lever: LeverEntry, priceBook: PriceBook | undefined): number | null {
  if (priceBook === undefined) {
    return null;
  }
  // `priceOf` understands both `leverId` and normalised display-name keys; a
  // display-name-only lookup would miss a book keyed by id.
  const price = priceBook.priceOf(lever, false);
  return typeof price === "number" && Number.isFinite(price) ? price : null;
}

/** Every omen the craft data knows, sorted by name. */
export function buildOmenCatalog(
  levers: readonly LeverEntry[],
  priceBook?: PriceBook | undefined,
): readonly OmenCatalogEntry[] {
  const omens = levers.filter((lever) => lever.category === "omen");
  return omens
    .map((lever) => {
      const reason = modelledReason(lever);
      return {
        id: lever.leverId,
        name: lever.name,
        modelled: reason === null,
        reason,
        effect: lever.description,
        sideConstraint: lever.omenSideConstraint,
        bossConstraint: lever.omenBossConstraint,
        priceEx: priceOf(lever, priceBook),
        activeDrop: lever.isActiveDropInPatch,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface OmenCatalogSummary {
  readonly total: number;
  readonly modelled: number;
  readonly unmodelled: number;
  readonly byReason: Readonly<Record<string, number>>;
}

export function summarizeOmenCatalog(entries: readonly OmenCatalogEntry[]): OmenCatalogSummary {
  const byReason: Record<string, number> = {};
  let modelled = 0;
  for (const entry of entries) {
    if (entry.modelled) {
      modelled += 1;
      continue;
    }
    const reason = entry.reason ?? "not-modelled";
    byReason[reason] = (byReason[reason] ?? 0) + 1;
  }
  return {
    total: entries.length,
    modelled,
    unmodelled: entries.length - modelled,
    byReason,
  };
}
