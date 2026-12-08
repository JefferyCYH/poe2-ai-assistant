// SPDX-License-Identifier: GPL-3.0-only
/**
 * Pure isomorphic per-slug ModsView compiler and pattern normalization helpers.
 * Zero `node:*` imports.
 */

import { trimOuterChars } from "@pob4agents/core";
import { isModEntryCraftedPool } from "../rules/state_helpers.js";
import type { AffixSide, ModEntry, WeightConfidence } from "../types.js";
import { ELEMENT_LOCK_MAP } from "./base_catalog.js";
import type { RawClassEntry, RawModEntry, WeightsOverridesData } from "./schemas.js";

const CASTER_WEAPON_SLUGS: ReadonlySet<string> = new Set(["Wands", "Staves"]);
const NORM_KEY_RE = /[^a-z0-9]+/g;
const NUMBER_RE = /[+-]?\d+(?:\.\d+)?/g;
const MULTI_WS_RE = /\s+/g;

/** Override `confidence` labels are free-form data; only these four map onto `WeightConfidence`. */
const OVERRIDE_CONFIDENCE: Readonly<Record<string, WeightConfidence>> = {
  exact_deterministic: "exact_deterministic",
  verified_community: "verified_community",
  empirical_estimate: "empirical_estimate",
  unmeasured: "unmeasured",
};

function overrideConfidence(raw: string | undefined): WeightConfidence {
  if (raw === undefined) return "empirical_estimate";
  return OVERRIDE_CONFIDENCE[raw.trim()] ?? "empirical_estimate";
}

function replaceParenRanges(text: string): string {
  if (!text.includes("(")) {
    return text;
  }
  let out = "";
  let cursor = 0;
  while (cursor < text.length) {
    const open = text.indexOf("(", cursor);
    if (open === -1) {
      out += text.slice(cursor);
      break;
    }
    const close = text.indexOf(")", open + 1);
    if (close === -1) {
      out += text.slice(cursor);
      break;
    }
    const start =
      open > cursor && (text.charAt(open - 1) === "+" || text.charAt(open - 1) === "-")
        ? open - 1
        : open;
    out += text.slice(cursor, start);
    out += "#";
    cursor = close + 1;
  }
  return out;
}

function stripTrailingDigitsAndOptionalUnderscore(text: string): string {
  let end = text.length;
  if (end > 0 && text.charCodeAt(end - 1) === 95) {
    end -= 1;
  }
  const beforeDigits = end;
  while (end > 0) {
    const code = text.charCodeAt(end - 1);
    if (code >= 48 && code <= 57) {
      end -= 1;
    } else {
      break;
    }
  }
  return end < beforeDigits ? text.slice(0, end) : text;
}

export function normKey(text: string): string {
  return trimOuterChars(text.trim().toLowerCase().replace(NORM_KEY_RE, "_"), "_");
}

export function stripNumbersToPattern(text: string): string {
  return replaceParenRanges(text)
    .replace(NUMBER_RE, "#")
    .replace(MULTI_WS_RE, " ")
    .trim()
    .toLowerCase();
}

function genTypeToSide(genTypeId: number | null): AffixSide {
  if (genTypeId === 1) {
    return "prefix";
  }
  if (genTypeId === 2) {
    return "suffix";
  }
  if (genTypeId === 3) {
    return "implicit";
  }
  return "none";
}

export function slotLimitsForSlug(slug: string): readonly [number, number] {
  if (slug.includes("Flask") || slug === "Charms") {
    return [1, 1];
  }
  if (
    slug.includes("Tablet") ||
    slug.includes("Relic") ||
    slug.includes("Ruby") ||
    slug.includes("Emerald") ||
    slug.includes("Sapphire") ||
    slug.includes("Diamond")
  ) {
    return [2, 2];
  }
  return [3, 3];
}

function inferAddsTags(
  slug: string,
  modId: string,
  tags: readonly string[],
  statText: string,
): readonly string[] {
  if (!CASTER_WEAPON_SLUGS.has(slug)) {
    return [];
  }
  if (!tags.includes("caster") && !statText.includes("Spell")) {
    return [];
  }
  const lowId = modId.toLowerCase();
  const lowTxt = statText.toLowerCase();
  if (
    !lowTxt.includes("spell") &&
    !lowId.includes("damageprefixonweapon") &&
    !lowId.includes("damageprefixontwohandweapon") &&
    !lowId.includes("spellgemslevel")
  ) {
    return [];
  }
  const present: string[] = [];
  for (const el of Object.keys(ELEMENT_LOCK_MAP)) {
    if (tags.includes(el)) {
      present.push(el);
    }
  }
  if (present.length === 1 && present[0] !== undefined) {
    return ELEMENT_LOCK_MAP[present[0]] ?? [];
  }
  return [];
}

interface LadderItem {
  readonly idx: number;
  readonly item: RawModEntry;
}

interface LadderBucket {
  readonly effPool: string;
  readonly side: AffixSide;
  readonly fam0: string;
  readonly members: LadderItem[];
}

function collectLadders(
  poolSpecs: ReadonlyArray<readonly [string, readonly RawModEntry[]]>,
): Map<string, LadderBucket> {
  const ladders = new Map<string, LadderBucket>();
  for (const [pname, items] of poolSpecs) {
    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx];
      if (item === undefined) {
        continue;
      }
      const side = genTypeToSide(item.gen_type_id);
      if (side !== "prefix" && side !== "suffix") {
        continue;
      }
      const fams = item.families.length > 0 ? item.families : ["Unknown"];
      const fam0 = fams[0] ?? "Unknown";
      const pat = stripNumbersToPattern(item.stat_text);
      const effPool = pname === "perfect_essence" && item.is_alloy ? "alloy" : pname;
      const key = `${effPool}\0${side}\0${fam0}\0${pat}`;
      let bucket = ladders.get(key);
      if (bucket === undefined) {
        bucket = { effPool, side, fam0, members: [] };
        ladders.set(key, bucket);
      }
      bucket.members.push({ idx, item });
    }
  }
  return ladders;
}

function sortLadderMembers(members: LadderItem[]): void {
  members.sort((a, b) => {
    const la = Math.trunc(a.item.level ?? 1);
    const lb = Math.trunc(b.item.level ?? 1);
    if (la !== lb) {
      return la - lb;
    }
    const ma = a.item.mod_id ?? "";
    const mb = b.item.mod_id ?? "";
    if (ma !== mb) {
      return ma < mb ? -1 : 1;
    }
    return a.idx - b.idx;
  });
}

export function compileSlugMods(
  slug: string,
  info: RawClassEntry,
  overrides: WeightsOverridesData,
): readonly ModEntry[] {
  const hasMeasured = info.has_measured_normal_weights;
  const desecDefaultW = overrides.defaults.desecrated_unomen_weight;
  const unmeasuredDefaultW = overrides.defaults.unmeasured_normal_pool_weight;
  const modOverrides = overrides.mod_weight_overrides;

  const ladders = collectLadders([
    ["normal", info.pools.normal],
    ["desecrated", info.pools.desecrated],
    ["essence", info.pools.essence],
    ["perfect_essence", info.pools.perfect_essence],
    ["liquid", info.pools.liquid],
  ]);

  const entries: ModEntry[] = [];
  for (const { effPool, side, fam0, members } of ladders.values()) {
    sortLadderMembers(members);
    const totalT = members.length;
    for (let rank0 = 0; rank0 < totalT; rank0 += 1) {
      const member = members[rank0];
      if (member === undefined) {
        continue;
      }
      const { idx, item } = member;
      const level = Math.trunc(item.level ?? 1);
      const modId =
        item.mod_id !== null && item.mod_id.length > 0
          ? item.mod_id
          : `${slug}_${effPool}_${fam0}_${side}_L${level}_${idx}`;
      const fams = item.families.length > 0 ? item.families : [fam0];
      const tags = item.tags;
      const statText = item.stat_text;
      const rawW = Math.trunc(item.drop_chance ?? 0);
      const nameField = item.name ?? "";
      const isAlloy = item.is_alloy || effPool === "alloy";
      const removesMod =
        item.removes_mod ||
        effPool === "perfect_essence" ||
        effPool === "alloy" ||
        effPool === "liquid";

      let currencyName: string | null = null;
      let weight: number;
      let confidence: WeightConfidence;

      if (
        effPool === "essence" ||
        effPool === "perfect_essence" ||
        effPool === "alloy" ||
        effPool === "liquid"
      ) {
        currencyName = nameField;
        weight = 0;
        confidence = "exact_deterministic";
      } else if (effPool === "desecrated") {
        weight = rawW > 1 ? rawW : desecDefaultW;
        confidence = "empirical_estimate";
      } else {
        const ov = modOverrides[`${slug}:${modId}`];
        if (ov !== undefined) {
          weight = Math.trunc(ov.weight);
          confidence = overrideConfidence(ov.confidence);
        } else if (hasMeasured) {
          weight = rawW;
          confidence = rawW <= 1 ? "unmeasured" : "verified_community";
        } else {
          weight = rawW > 1 ? rawW : unmeasuredDefaultW;
          confidence = "unmeasured";
        }
      }

      const modType = stripTrailingDigitsAndOptionalUnderscore(modId) || fam0;
      entries.push({
        modId,
        modType,
        familyId: fam0,
        families: fams,
        baseGroupSlug: slug,
        sourcePool: effPool,
        affixSide: side,
        affixName: currencyName !== null ? "" : nameField,
        internalRankAsc: rank0 + 1,
        displayTier: totalT - rank0,
        requiredLevel: level,
        weight,
        weightConfidence: confidence,
        bossTag: item.boss_tag,
        currencyName,
        isAlloy,
        removesMod,
        addsTags: inferAddsTags(slug, modId, tags, statText),
        modTags: tags,
        statText,
        isCraftedPool: isModEntryCraftedPool(modId, statText, effPool, isAlloy),
      });
    }
  }
  return entries;
}

export function collectForcedLevers(
  classes: Readonly<Record<string, RawClassEntry>>,
): Map<string, { readonly category: string; readonly forcedMods: Record<string, string> }> {
  const forcedByLever = new Map<
    string,
    { readonly category: string; readonly forcedMods: Record<string, string> }
  >();
  for (const [slug, info] of Object.entries(classes)) {
    const ladders = collectLadders([
      ["essence", info.pools.essence],
      ["perfect_essence", info.pools.perfect_essence],
      ["liquid", info.pools.liquid],
    ]);
    for (const { effPool, side, fam0, members } of ladders.values()) {
      sortLadderMembers(members);
      for (const { idx, item } of members) {
        const currencyName = item.name ?? "";
        if (currencyName.length === 0) {
          continue;
        }
        const level = Math.trunc(item.level ?? 1);
        const modId =
          item.mod_id !== null && item.mod_id.length > 0
            ? item.mod_id
            : `${slug}_${effPool}_${fam0}_${side}_L${level}_${idx}`;
        const isAlloy = item.is_alloy || effPool === "alloy";
        const cat = isAlloy
          ? "alloy"
          : effPool === "liquid"
            ? "liquid_emotion"
            : effPool === "perfect_essence"
              ? "perfect_or_corrupted_essence"
              : "essence";
        let rec = forcedByLever.get(currencyName);
        if (rec === undefined) {
          rec = { category: cat, forcedMods: {} };
          forcedByLever.set(currencyName, rec);
        }
        if (rec.forcedMods[slug] === undefined) {
          rec.forcedMods[slug] = modId;
        }
      }
    }
  }
  return forcedByLever;
}
