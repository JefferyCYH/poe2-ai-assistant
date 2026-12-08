// SPDX-License-Identifier: GPL-3.0-only
/**
 * Single source of truth for the `Omen of Catalysing Exaltation` weight scalar and for the
 * catalyst refill cost assumption. Pure isomorphic module (0 node:* imports, 0 any).
 *
 * GGG has never published this formula, so the numbers below are read from Craft of Exile's live
 * PoE 2 emulator (0.5.5.5, `https://beta.craftofexile.com/packages/files/package_poe2.js`):
 * - `exaltedParams` (~byte 507825) branches on `gameConstants.maximumDefaultQuality` (20):
 *   `1 + 0.2 * q` while `q <= 20`, and `1 + 0.2 * 20 + 0.12 * (q - 20)` once quality exceeds the
 *   base cap (Essence of the Breach raises the cap to 40%), so the curve bends after 20%.
 * - `getModulationForTags` (~byte 96494) receives that scalar as `_positives[tagId]` and
 *   multiplies the weight of matching-tag mods by it.
 * CoE's live run matches: T1 Cast Speed on an ilvl 82 Amethyst Ring at 0 / 20 / 40% quality gives
 * 0.6188% / 2.7533% / 3.8223% hit chance, i.e. x1.0 / x5.0 / x7.4.
 *
 * Because the formula is a community calibration rather than a GGG-published rule, every
 * probability that depends on it must be reported as `empirical_estimate` and never as
 * `verified_community` / `exact_deterministic`.
 */

/** Weight multiplier added per 1% of matching Catalyst Quality up to the 20% base cap. */
export const CATALYSING_EXALT_WEIGHT_PER_QUALITY = 0.2;

/**
 * Weight multiplier added per 1% of matching Catalyst Quality *above* the base cap: quality past
 * 20% (up to 40% with Essence of the Breach) is worth 0.12x per point, not 0.2x.
 */
export const CATALYSING_EXALT_WEIGHT_PER_QUALITY_ABOVE_CAP = 0.12;

/** Base Catalyst Quality cap where the scalar switches to the slower per-point rate. */
export const CATALYSING_QUALITY_BASE_CAP = 20;

/** Quality loaded by one 20-Catalyst refill on a Ring/Amulet (the 20% base quality cap). */
export const CATALYST_REFILL_QUALITY = CATALYSING_QUALITY_BASE_CAP;

/**
 * Matching-tag weight scale for `quality` consumed Catalyst Quality (1.0 = no boost).
 * `q <= 20`: `1 + 0.2q` (5.0x at 20%); `q > 20`: `5 + 0.12(q - 20)` (7.4x at 40%, 8.6x at 50%).
 */
export function catalysingWeightScalar(quality: number): number {
  if (!Number.isFinite(quality) || quality <= 0) return 1.0;
  const capped = Math.min(quality, CATALYSING_QUALITY_BASE_CAP);
  const overflow = Math.max(0, quality - CATALYSING_QUALITY_BASE_CAP);
  return (
    1.0 +
    capped * CATALYSING_EXALT_WEIGHT_PER_QUALITY +
    overflow * CATALYSING_EXALT_WEIGHT_PER_QUALITY_ABOVE_CAP
  );
}

/** Rounded mod weight under consumed matching Catalyst Quality (applied in one place only). */
export function catalysingModWeight(weight: number, quality: number): number {
  return Math.round(weight * catalysingWeightScalar(quality));
}

/**
 * Default Ex cost of buying 20 Catalysts to restore `CATALYST_REFILL_QUALITY` after a
 * Catalysing Exalt consumes the item's quality. Catalysts have no `PriceBook` entry (they are
 * trade-only consumables with no currency-exchange id), so this is a documented offline
 * baseline, overridable through `--catalyst-refill-cost` / the solver options.
 */
export const DEFAULT_CATALYST_REFILL_COST_EX = 8.0;
