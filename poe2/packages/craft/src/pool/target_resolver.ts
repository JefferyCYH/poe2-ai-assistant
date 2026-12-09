// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, echoText, ownValue, trimTrailingChars } from "@pob4agents/core";
/**
 * Lever alias resolution (with PoE1 & 0.4/0.5 removed lever guards),
 * roll-bound extraction, and fuzzy crafting target query matching.
 * Pure isomorphic module (0 node:* imports).
 */

import { REMOVED_LEVER_MESSAGES } from "../catalog/base_catalog.js";
import type { CraftDataStore } from "../catalog/data_store.js";
import { normKey } from "../catalog/slug_compiler.js";
import { translateExactZhTarget, ZH_TARGET_ALIASES } from "../catalog/target_aliases.js";
import { RemovedLeverError, UnknownTargetError } from "../rules/errors.js";
import type { LeverEntry, ModEntry, TargetSpec } from "../types.js";
import { rankTargetSuggestions } from "./math.js";

export const LEVER_ALIASES: Readonly<Record<string, string>> = {
  scour: "orb_of_scouring",
  scouring: "orb_of_scouring",
  重铸石: "orb_of_scouring",
  重鑄石: "orb_of_scouring",
  alt: "orb_of_alteration",
  alteration: "orb_of_alteration",
  改造石: "orb_of_alteration",
  重组器: "recombinator",
  重組器: "recombinator",
  重组预兆: "omen_of_recombination",
  同质化预兆: "omen_of_homogenising_exaltation",
  同质化崇高预兆: "omen_of_homogenising_exaltation",
  同质化富豪预兆: "omen_of_homogenising_coronation",
  transmute: "orb_of_transmutation",
  transmutation: "orb_of_transmutation",
  greater_transmute: "greater_orb_of_transmutation",
  perfect_transmute: "perfect_orb_of_transmutation",
  augment: "orb_of_augmentation",
  augmentation: "orb_of_augmentation",
  greater_augment: "greater_orb_of_augmentation",
  perfect_augment: "perfect_orb_of_augmentation",
  regal: "regal_orb",
  greater_regal: "greater_regal_orb",
  perfect_regal: "perfect_regal_orb",
  exalt: "exalted_orb",
  exalted: "exalted_orb",
  greater_exalt: "greater_exalted_orb",
  greater_exalted: "greater_exalted_orb",
  perfect_exalt: "perfect_exalted_orb",
  perfect_exalted: "perfect_exalted_orb",
  chaos: "chaos_orb",
  greater_chaos: "greater_chaos_orb",
  perfect_chaos: "perfect_chaos_orb",
  annul: "orb_of_annulment",
  annulment: "orb_of_annulment",
  alchemy: "orb_of_alchemy",
  fracture: "fracturing_orb",
  fracturing: "fracturing_orb",
  whittling: "omen_of_whittling",
  削切预兆: "omen_of_whittling",
};

const SORTED_ZH_TARGET_ALIASES: readonly (readonly [string, string])[] = Object.entries(
  ZH_TARGET_ALIASES,
).sort((a, b) => b[0].length - a[0].length);

export function extractPrimaryRollBounds(statText: string): readonly [number, number] | null {
  const first = statText.split(/\r?\n/)[0] ?? "";
  const rm = /\(([+-]?\d+(?:\.\d+)?)\s*-\s*([+-]?\d+(?:\.\d+)?)\)/.exec(first);
  if (rm !== null) {
    const a = Math.abs(Number(rm[1]));
    const b = Math.abs(Number(rm[2]));
    return [Math.min(a, b), Math.max(a, b)];
  }
  const nm = /[+-]?(\d+(?:\.\d+)?)/.exec(first);
  if (nm !== null) {
    const v = Math.abs(Number(nm[1]));
    return [v, v];
  }
  return null;
}

export function translateZhTarget(query: string): string {
  const exact = translateExactZhTarget(query);
  if (exact !== undefined) return exact;
  const tier = parseTargetTierQuery(query);
  if (tier !== null) {
    const translated = translateExactZhTarget(tier.rest);
    if (translated !== undefined) return `T${tier.tier} ${translated}`;
  }
  let out = query;
  for (const [zh, en] of SORTED_ZH_TARGET_ALIASES) {
    if (out.includes(zh)) {
      out = out.replaceAll(zh, ` ${en} `);
    }
  }
  return out.trim().split(/\s+/).join(" ");
}

export function resolveLeverEntry(
  store: CraftDataStore,
  nameOrId: string,
  allowLegacy = false,
): LeverEntry {
  const raw = nameOrId.trim();
  const nk = normKey(raw);
  let key = ownValue(LEVER_ALIASES, raw) ?? ownValue(LEVER_ALIASES, nk) ?? nk;
  if (key.includes("homogenizing")) {
    key = key.replace("homogenizing", "homogenising");
  }

  if (!allowLegacy) {
    const removed = ownValue(REMOVED_LEVER_MESSAGES, key);
    if (removed !== undefined) {
      throw new RemovedLeverError(raw, removed[0], removed[1]);
    }
    if (key.includes("recombinat") || raw.includes("重组") || raw.includes("重組")) {
      const msg = REMOVED_LEVER_MESSAGES.recombinator;
      throw new RemovedLeverError(raw, msg?.[0] ?? "Removed in 0.5.0", msg?.[1] ?? "");
    }
    if (key.includes("homogenis") || raw.includes("同质化") || raw.includes("同質化")) {
      const msg = REMOVED_LEVER_MESSAGES.omen_of_homogenising_exaltation;
      throw new RemovedLeverError(raw, msg?.[0] ?? "Removed in 0.4.0", msg?.[1] ?? "");
    }
    if (store.dormantPoe1Orbs.has(key)) {
      throw new RemovedLeverError(
        raw,
        `${JSON.stringify(raw)} 属于 PoE1 遗留通货，在 PoE2 0.5.5 中不存在。`,
        "改用 PoE2 0.5.5 合法通货（三阶基础通货、精华/合金、深渊骨头、预兆、破裂石）。",
      );
    }
  }

  let entry = store.leversByKey.get(key);
  if (entry === undefined && key.length > 0) {
    for (const [candK, cand] of store.leversByKey.entries()) {
      if (candK.includes(key)) {
        entry = cand;
        break;
      }
    }
  }
  if (entry === undefined) {
    // A user typo, not a fault: invalid arguments (exit 1), like an unknown base or target.
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Unknown PoE2 0.5.5 crafting lever: ${JSON.stringify(echoText(nameOrId))}`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (!entry.isActiveDropInPatch && !allowLegacy) {
    const msg = ownValue(REMOVED_LEVER_MESSAGES, entry.leverId) ?? [
      `${JSON.stringify(entry.name)} 已在 PoE2 0.4/0.5 移除。`,
      "请改用 0.5.5 合法通货/预兆组合。",
    ];
    throw new RemovedLeverError(entry.name, msg[0], msg[1]);
  }
  return entry;
}

export function suggestTargetQueries(
  modTiers: readonly ModEntry[],
  query: string,
  ilvl = 82,
  limit = 6,
): string[] {
  let cands = modTiers.filter(
    (m) => (m.affixSide === "prefix" || m.affixSide === "suffix") && m.requiredLevel <= ilvl,
  );
  if (cands.length === 0) {
    cands = modTiers.filter((m) => m.affixSide === "prefix" || m.affixSide === "suffix");
  }
  return rankTargetSuggestions(cands, translateZhTarget(query), limit);
}

export interface TargetQueryObject {
  readonly query?: string;
  readonly mod?: string;
  readonly modId?: string;
  readonly maxDisplayTier?: number | null;
  readonly tier?: number | null;
  readonly sourcePool?: string;
}

export type TargetQueryInput = string | TargetQueryObject | TargetSpec;

function isTargetSpec(val: TargetQueryInput): val is TargetSpec {
  return typeof val === "object" && val !== null && "matchingModIds" in val;
}

function fuzzyMatchLadder(
  candidates: readonly ModEntry[],
  modTiers: readonly ModEntry[],
  qLow: string,
  requestedVal: number | null,
  baseSlug: string,
  rawQuery: string,
): ModEntry[] {
  const rawTokens = qLow
    .replace(/[^a-z0-9+%]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^\+/, ""))
    .filter((t) => t.length > 0);
  const wordTokens = rawTokens.filter((t) => !/^\d+%?$/.test(t));

  const grouped = new Map<string, { spool: string; mtype: string; list: ModEntry[] }>();
  for (const m of candidates) {
    const key = `${m.sourcePool}\0${m.modType}`;
    let g = grouped.get(key);
    if (g === undefined) {
      g = { spool: m.sourcePool, mtype: m.modType, list: [] };
      grouped.set(key, g);
    }
    g.list.push(m);
  }

  const scored: Array<readonly [number, string, string]> = [];
  for (const { spool, mtype, list } of grouped.values()) {
    const sample = list
      .map((x) => `${x.statText} ${x.affixName} ${x.modType} ${x.bossTag ?? ""}`)
      .join(" ")
      .toLowerCase();
    const tokOk = rawTokens.length > 0 && rawTokens.every((t) => sample.includes(t));
    const wordOk =
      !tokOk &&
      requestedVal !== null &&
      wordTokens.length >= 2 &&
      wordTokens.every((t) => sample.includes(t)) &&
      list.some((x) => {
        const b = extractPrimaryRollBounds(x.statText);
        return b !== null && b[0] <= requestedVal && requestedVal <= b[1];
      });
    if (sample.includes(qLow) || tokOk || wordOk) {
      const poolBonus = spool === "normal" ? 100 : spool === "desecrated" ? 60 : 40;
      const exactSub = list.some((x) => x.statText.toLowerCase().includes(qLow)) ? 50 : 0;
      let minLen = Infinity;
      for (const x of list) {
        if (x.statText.length < minLen) minLen = x.statText.length;
      }
      scored.push([poolBonus + exactSub - minLen, spool, mtype]);
    }
  }
  if (scored.length === 0) {
    const sugs = suggestTargetQueries(modTiers, rawQuery, 82, 6);
    throw new UnknownTargetError(rawQuery, baseSlug, sugs);
  }
  scored.sort((a, b) => b[0] - a[0] || b[1].localeCompare(a[1]) || b[2].localeCompare(a[2]));
  const best = scored[0];
  if (best === undefined) {
    throw new UnknownTargetError(
      rawQuery,
      baseSlug,
      suggestTargetQueries(modTiers, rawQuery, 82, 6),
    );
  }
  return candidates.filter((m) => m.sourcePool === best[1] && m.modType === best[2]);
}

function includeSpecialPoolEquivalents(
  chosen: ModEntry[],
  candidates: readonly ModEntry[],
  ilvl: number,
  requestedVal: number | null,
): void {
  const top = chosen[0];
  if (top === undefined) {
    return;
  }
  const bounds: number[] = [];
  for (const m of chosen) {
    const b = extractPrimaryRollBounds(m.statText);
    if (b !== null) {
      bounds.push(b[0]);
    }
  }
  const floorVal = requestedVal ?? (bounds.length > 0 ? Math.min(...bounds) : null);
  const chosenIds = new Set(chosen.map((m) => m.modId));
  for (const cand of candidates) {
    if (chosenIds.has(cand.modId) || cand.requiredLevel > ilvl) {
      continue;
    }
    if (cand.affixSide !== top.affixSide || cand.familyId !== top.familyId) {
      continue;
    }
    if (
      cand.sourcePool !== "essence" &&
      cand.sourcePool !== "perfect_essence" &&
      cand.sourcePool !== "alloy" &&
      cand.sourcePool !== "desecrated"
    ) {
      continue;
    }
    const cb = extractPrimaryRollBounds(cand.statText);
    if (floorVal !== null && cb !== null && cb[1] >= floorVal) {
      chosen.push(cand);
      chosenIds.add(cand.modId);
    }
  }
}

const LINE_BREAK_RE = /[\r\n\u2028\u2029]/;

function parseTargetTierQuery(
  query: string,
): { readonly tier: number; readonly rest: string } | null {
  if (query.length < 3) {
    return null;
  }
  const first = query.charCodeAt(0);
  if (first !== 84 && first !== 116) {
    return null;
  }
  let i = 1;
  if (query.startsWith("ier", i)) {
    i += 3;
    while (i < query.length && /\s/.test(query.charAt(i))) {
      i += 1;
    }
  }
  const dStart = i;
  while (i < query.length) {
    const code = query.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      i += 1;
    } else {
      break;
    }
  }
  if (i === dStart) {
    return null;
  }
  const tier = Number(query.slice(dStart, i));
  if (i < query.length && query.charCodeAt(i) === 43) {
    i += 1;
  }
  const after = query.slice(i);
  const rest = after.trimStart();
  if (rest.length === after.length || rest.length === 0 || LINE_BREAK_RE.test(rest)) {
    return null;
  }
  return { tier, rest: rest.trim() };
}

export function resolveTargetSpec(
  modTiers: readonly ModEntry[],
  baseSlug: string,
  target: TargetQueryInput,
  ilvl = 82,
): TargetSpec {
  if (isTargetSpec(target)) {
    return target;
  }

  let maxTier: number | null = 1;
  let explicitTier = false;
  let poolFilter: string | null = null;
  let rawQuery: string;
  let query: string;

  if (typeof target === "string") {
    rawQuery = target.trim();
    query = translateZhTarget(rawQuery);
    const tm = parseTargetTierQuery(query);
    if (tm !== null) {
      explicitTier = true;
      maxTier = tm.tier;
      query = tm.rest;
    }
  } else {
    rawQuery = (target.query ?? target.mod ?? target.modId ?? "").trim();
    query = translateZhTarget(rawQuery);
    explicitTier = target.maxDisplayTier !== undefined || target.tier !== undefined;
    maxTier = target.maxDisplayTier !== undefined ? target.maxDisplayTier : (target.tier ?? 1);
    poolFilter = target.sourcePool ?? null;
    if (explicitTier && maxTier !== null && !/^[Tt](?:ier\s*)?\d+/.test(rawQuery)) {
      rawQuery = `T${maxTier} ${rawQuery}`.trim();
    }
  }

  let requestedVal: number | null = null;
  if (!explicitTier) {
    const vm = /(?<![a-zA-Z])[+-]?(\d+(?:\.\d+)?)/.exec(query);
    if (vm !== null) {
      requestedVal = Number(vm[1]);
    }
  }

  const candidates = modTiers.filter(
    (m) =>
      (m.affixSide === "prefix" || m.affixSide === "suffix") &&
      (poolFilter === null || m.sourcePool === poolFilter),
  );
  if (candidates.length === 0) {
    throw new UnknownTargetError(
      query,
      baseSlug,
      [],
      `No prefix/suffix modifiers found for baseSlug=${JSON.stringify(baseSlug)}.`,
    );
  }

  const qLow = query.toLowerCase();
  const qStrip = trimTrailingChars(qLow, "_");
  const exactId = candidates.filter(
    (m) =>
      m.modId.toLowerCase() === qLow || trimTrailingChars(m.modId, "_").toLowerCase() === qStrip,
  );
  if (exactId.length > 0 && exactId[0] !== undefined) {
    const hit = exactId[0];
    const sameRaw = candidates.filter(
      (m) =>
        m.sourcePool === hit.sourcePool &&
        m.modType === hit.modType &&
        m.displayTier <= hit.displayTier &&
        m.requiredLevel <= ilvl,
    );
    const same = sameRaw.length > 0 ? sameRaw : [hit];
    return {
      label: `${hit.statText} (T${hit.displayTier}+)`,
      affixSide: hit.affixSide,
      modType: hit.modType,
      familyId: hit.familyId,
      matchingModIds: new Set(same.map((m) => m.modId)),
      matchingEntries: same,
      maxDisplayTier: hit.displayTier,
    };
  }

  let byType = candidates.filter(
    (m) => m.modType.toLowerCase() === qLow || m.familyId.toLowerCase() === qLow,
  );
  if (byType.length > 0) {
    const normalOnly = byType.filter((m) => m.sourcePool === "normal");
    if (normalOnly.length > 0 && normalOnly[0] !== undefined) {
      const firstT = normalOnly[0].modType;
      byType = normalOnly.filter((m) => m.modType === firstT);
    }
  } else {
    byType = fuzzyMatchLadder(candidates, modTiers, qLow, requestedVal, baseSlug, rawQuery);
  }

  const ilvlOk = byType.filter((m) => m.requiredLevel <= ilvl);
  if (ilvlOk.length === 0) {
    const sugs = suggestTargetQueries(modTiers, rawQuery, ilvl, 6);
    const minReq = Math.min(...byType.map((m) => m.requiredLevel));
    throw new UnknownTargetError(
      rawQuery,
      baseSlug,
      sugs,
      `Target ${JSON.stringify(echoText(rawQuery))} on \`${baseSlug}\` requires ilvl >= ${minReq} (got ilvl=${ilvl}).`,
    );
  }

  ilvlOk.sort((a, b) => a.displayTier - b.displayTier);
  const firstTier = ilvlOk[0]?.displayTier ?? 1;
  const lastTier = ilvlOk[ilvlOk.length - 1]?.displayTier ?? firstTier;
  let effMaxT = maxTier !== null ? Math.max(firstTier, maxTier) : lastTier;
  let chosen = ilvlOk.filter((m) => m.displayTier <= effMaxT);

  if (requestedVal !== null && !explicitTier) {
    const valHits = ilvlOk.filter((m) => {
      const b = extractPrimaryRollBounds(m.statText);
      return b !== null && b[1] >= requestedVal;
    });
    if (valHits.length > 0) {
      chosen = valHits;
      effMaxT = Math.max(...chosen.map((m) => m.displayTier));
    }
  }

  const top = chosen[0];
  if (top === undefined) {
    throw new UnknownTargetError(
      rawQuery,
      baseSlug,
      suggestTargetQueries(modTiers, rawQuery, ilvl, 6),
    );
  }
  if (poolFilter === null) {
    includeSpecialPoolEquivalents(chosen, candidates, ilvl, requestedVal);
  }

  return {
    label: `${top.statText} (<=T${effMaxT})`,
    affixSide: top.affixSide,
    modType: top.modType,
    familyId: top.familyId,
    matchingModIds: new Set(chosen.map((m) => m.modId)),
    matchingEntries: chosen,
    maxDisplayTier: effMaxT,
  };
}
