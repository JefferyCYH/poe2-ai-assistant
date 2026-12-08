// SPDX-License-Identifier: GPL-3.0-only
/**
 * Omen parsing, GGG/CoE2 family lower-tier exemption, exact 3-choice unveil math,
 * and target suggestion ranking. Pure isomorphic module (0 node:* imports).
 */

import { stripNumbersToPattern } from "../catalog/slug_compiler.js";
import type { AffixSide, LeverEntry, ModEntry } from "../types.js";

export const CRAFTED_LEVER_CATEGORIES: ReadonlySet<string> = new Set([
  "essence",
  "perfect_or_corrupted_essence",
  "alloy",
  "liquid_emotion",
]);

export interface ParsedOmens {
  readonly sideConstraint: AffixSide | null;
  readonly bossConstraint: string | null;
  readonly hasWhittling: boolean;
  readonly hasLight: boolean;
  readonly hasEchoes: boolean;
  readonly hasCatalyst: boolean;
  readonly extraMods: boolean;
}

export function parseOmens(omenEntries: readonly LeverEntry[]): ParsedOmens {
  let sideConstraint: AffixSide | null = null;
  let bossConstraint: string | null = null;
  let hasWhittling = false;
  let hasLight = false;
  let hasEchoes = false;
  let hasCatalyst = false;
  let extraMods = false;
  for (const om of omenEntries) {
    if (om.omenSideConstraint !== null) {
      sideConstraint = om.omenSideConstraint;
    }
    if (om.omenBossConstraint !== null) {
      bossConstraint = om.omenBossConstraint;
    }
    if (om.leverId === "omen_of_whittling") {
      hasWhittling = true;
    } else if (om.leverId === "omen_of_light") {
      hasLight = true;
    } else if (om.leverId === "omen_of_abyssal_echoes") {
      hasEchoes = true;
    } else if (om.leverId === "omen_of_catalysing_exaltation") {
      hasCatalyst = true;
    } else if (om.leverId === "omen_of_greater_exaltation") {
      extraMods = true;
    }
  }
  return {
    sideConstraint,
    bossConstraint,
    hasWhittling,
    hasLight,
    hasEchoes,
    hasCatalyst,
    extraMods,
  };
}

/**
 * Official GGG / Craft of Exile 2 `Greater`/`Perfect` mod-family floor exemption:
 * - Filter `mod.requiredLevel <= ilvl` first.
 * - If a family/ladder's highest ilvl-eligible tier has `maxReq >= minModLevel`,
 *   prune lower tiers with `requiredLevel < minModLevel`.
 * - If `maxReq < minModLevel`, the family is EXEMPTED and retains `requiredLevel === maxReq`.
 */
export function filterPoolWithFamilyExemption(
  candidates: readonly ModEntry[],
  ilvl: number,
  minModLevel: number,
): ModEntry[] {
  const ilvlOk = candidates.filter((m) => m.requiredLevel <= ilvl);
  if (minModLevel <= 1 || ilvlOk.length === 0) {
    return ilvlOk;
  }
  const maxReqByLadder = new Map<string, number>();
  for (const m of ilvlOk) {
    const key = `${m.sourcePool}\0${m.affixSide}\0${m.familyId}\0${stripNumbersToPattern(m.statText)}`;
    const prev = maxReqByLadder.get(key);
    if (prev === undefined || m.requiredLevel > prev) {
      maxReqByLadder.set(key, m.requiredLevel);
    }
  }
  const out: ModEntry[] = [];
  for (const m of ilvlOk) {
    const key = `${m.sourcePool}\0${m.affixSide}\0${m.familyId}\0${stripNumbersToPattern(m.statText)}`;
    const maxReq = maxReqByLadder.get(key) ?? -1;
    if (maxReq >= minModLevel) {
      if (m.requiredLevel >= minModLevel) {
        out.push(m);
      }
    } else if (m.requiredLevel === maxReq) {
      out.push(m);
    }
  }
  return out;
}

/** Exact probability that >=1 of 3 without-replacement weighted draws hits `targetModIds`. */
export function exactThreeChoiceUnveilProb(
  eligible: ReadonlyArray<readonly [ModEntry, number]>,
  targetModIds: ReadonlySet<string>,
): number {
  let totalW = 0;
  let hitW = 0;
  let missCount = 0;
  const missCounts = new Map<number, number>();
  for (const [m, w] of eligible) {
    if (w <= 0) {
      continue;
    }
    totalW += w;
    if (targetModIds.has(m.modId)) {
      hitW += w;
    } else {
      missCount += 1;
      missCounts.set(w, (missCounts.get(w) ?? 0) + 1);
    }
  }
  if (totalW <= 0 || hitW <= 0) {
    return 0.0;
  }
  if (missCount < 3) {
    return 1.0;
  }
  const missSum = totalW - hitW;
  const grouped = [...missCounts.entries()].sort((a, b) => a[0] - b[0]);

  let pAllMiss = 0.0;
  for (const [wi, ci] of grouped) {
    const rem1 = totalW - wi;
    if (rem1 <= 0) {
      continue;
    }
    const p1 = wi / totalW;
    let inner = 0.0;
    for (const [wj, cj] of grouped) {
      const cntJ = wj === wi ? cj - 1 : cj;
      if (cntJ <= 0) {
        continue;
      }
      const rem2 = rem1 - wj;
      if (rem2 <= 0) {
        continue;
      }
      const remMw = missSum - wi - wj;
      if (remMw > 0) {
        inner += cntJ * (wj / rem1) * (remMw / rem2);
      }
    }
    pAllMiss += ci * p1 * inner;
  }
  return Math.max(0.0, Math.min(1.0, 1.0 - pAllMiss));
}

/** Exact probability that >=1 of 2 without-replacement draws from `eligible` hits `targetModIds`. */
function exactTwoChoiceUnveilProb(
  eligible: ReadonlyArray<readonly [ModEntry, number]>,
  targetModIds: ReadonlySet<string>,
): number {
  let totalW = 0;
  let hitW = 0;
  let missCount = 0;
  const misses: number[] = [];
  for (const [m, w] of eligible) {
    if (w <= 0) continue;
    totalW += w;
    if (targetModIds.has(m.modId)) {
      hitW += w;
    } else {
      missCount += 1;
      misses.push(w);
    }
  }
  if (totalW <= 0 || hitW <= 0) return 0.0;
  if (missCount < 2) return 1.0;
  const missSum = totalW - hitW;
  let pAllMiss = 0.0;
  for (const wi of misses) {
    const rem1 = totalW - wi;
    const remMiss = missSum - wi;
    if (rem1 > 0 && remMiss > 0) {
      pAllMiss += (wi / totalW) * (remMiss / rem1);
    }
  }
  return Math.max(0.0, Math.min(1.0, 1.0 - pAllMiss));
}

/**
 * Exact PoE2 Boss Omen 3-choice unveil probability:
 * - Slot 1 draws 1 guaranteed mod from `bossPool` (the Boss's exclusive desecrated pool).
 * - Slots 2 & 3 draw 2 mods without replacement from `combinedPool \ {slot1}`.
 */
export function exactBossOmenUnveilProb(
  bossPool: ReadonlyArray<readonly [ModEntry, number]>,
  combinedPool: ReadonlyArray<readonly [ModEntry, number]>,
  targetModIds: ReadonlySet<string>,
): number {
  let bossTotW = 0;
  for (const [, w] of bossPool) {
    if (w > 0) bossTotW += w;
  }
  if (bossTotW <= 0) {
    return exactThreeChoiceUnveilProb(combinedPool, targetModIds);
  }
  let pHit = 0.0;
  for (const [m1, w1] of bossPool) {
    if (w1 <= 0) continue;
    const p1 = w1 / bossTotW;
    if (targetModIds.has(m1.modId)) {
      pHit += p1;
      continue;
    }
    const remPool = combinedPool.filter(([m]) => m.modId !== m1.modId);
    const p2 = exactTwoChoiceUnveilProb(remPool, targetModIds);
    pHit += p1 * p2;
  }
  return Math.max(0.0, Math.min(1.0, pHit));
}

/**
 * Exact 2-draw Exalted Orb probability (Omen of Greater Exaltation) accounting for:
 * - remaining open prefix/suffix slot caps (if totalOpen <= 1, only 1 draw occurs),
 * - family-blocking after draw 1 (drawing any tier of a family blocks the whole family on draw 2),
 * - side saturation after draw 1 (if openP === 1 and draw 1 hits prefix, draw 2 is suffix-only).
 */
export function exactTwoDrawAddProb(
  eligible: ReadonlyArray<readonly [ModEntry, number]>,
  targetModIds: ReadonlySet<string>,
  openPrefixes: number,
  openSuffixes: number,
): number {
  let totW = 0;
  let hitW = 0;
  let prefW = 0;
  let suffW = 0;
  let hitPrefW = 0;
  let hitSuffW = 0;
  const famStats = new Map<string, { side: AffixSide; tot: number; hit: number }>();

  for (const [m, w] of eligible) {
    if (w <= 0) continue;
    totW += w;
    const isHit = targetModIds.has(m.modId);
    if (isHit) hitW += w;
    if (m.affixSide === "prefix") {
      prefW += w;
      if (isHit) hitPrefW += w;
    } else if (m.affixSide === "suffix") {
      suffW += w;
      if (isHit) hitSuffW += w;
    }
    const prev = famStats.get(m.familyId);
    if (prev !== undefined) {
      prev.tot += w;
      if (isHit) prev.hit += w;
    } else {
      famStats.set(m.familyId, {
        side: m.affixSide,
        tot: w,
        hit: isHit ? w : 0,
      });
    }
  }
  if (totW <= 0 || hitW <= 0) return 0.0;
  const p1 = hitW / totW;
  const effOpenP = Math.max(0, openPrefixes);
  const effOpenS = Math.max(0, openSuffixes);
  if (effOpenP + effOpenS <= 1) {
    return p1;
  }

  let pHitOn2 = 0.0;
  for (const { side, tot, hit } of famStats.values()) {
    const missW = tot - hit;
    if (missW <= 0) continue;
    let remTot: number;
    let remHit: number;
    if (side === "prefix" && effOpenP === 1) {
      remTot = suffW;
      remHit = hitSuffW;
    } else if (side === "suffix" && effOpenS === 1) {
      remTot = prefW;
      remHit = hitPrefW;
    } else {
      remTot = totW - tot;
      remHit = hitW - hit;
    }
    if (remTot > 0 && remHit > 0) {
      pHitOn2 += (missW / totW) * (remHit / remTot);
    }
  }
  return Math.max(0.0, Math.min(1.0, p1 + pHitOn2));
}

const FILLER_TOKENS: ReadonlySet<string> = new Set([
  "to",
  "of",
  "the",
  "on",
  "in",
  "with",
  "and",
  "per",
  "all",
  "for",
  "your",
]);
const SECONDARY_QUALIFIERS: ReadonlySet<string> = new Set([
  "regeneration",
  "leech",
  "leeched",
  "flask",
  "minion",
  "minions",
  "kill",
  "recoup",
  "recouped",
  "totem",
  "trap",
]);
const CLEAN_LEADING_NUM_RE = /^[+-]?\d+(?:\.\d+)?%?\s*(?:to\s+)?/;
const MULTI_SPACE_RE = /\s+/g;
const LINE_BREAK_RE = /[\r\n\u2028\u2029]/;

function stripParenQualifiers(text: string): string {
  if (!text.includes("(")) {
    return text;
  }
  let out = "";
  let cursor = 0;
  const len = text.length;
  while (cursor < len) {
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
    let j = close + 1;
    while (j < len && /\s/.test(text.charAt(j))) {
      j += 1;
    }
    if (j < len && text.charCodeAt(j) === 37) {
      j += 1;
      while (j < len && /\s/.test(text.charAt(j))) {
        j += 1;
      }
    }
    if (text.startsWith("to", j) && j + 2 < len && /\s/.test(text.charAt(j + 2))) {
      j += 2;
      while (j < len && /\s/.test(text.charAt(j))) {
        j += 1;
      }
    }
    cursor = j;
  }
  return out;
}

function isWordCharCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function parseTierPrefix(rawQ: string): { readonly tier: number; readonly rest: string } | null {
  if (rawQ.length < 2) {
    return null;
  }
  const first = rawQ.charCodeAt(0);
  if (first !== 116 && first !== 84) {
    return null;
  }
  let dEnd = 1;
  while (dEnd < rawQ.length) {
    const code = rawQ.charCodeAt(dEnd);
    if (code >= 48 && code <= 57) {
      dEnd += 1;
    } else {
      break;
    }
  }
  if (dEnd === 1) {
    return null;
  }
  if (dEnd < rawQ.length && isWordCharCode(rawQ.charCodeAt(dEnd))) {
    return null;
  }
  const rest = rawQ.slice(dEnd).trimStart();
  if (LINE_BREAK_RE.test(rest)) {
    return null;
  }
  return { tier: Number(rawQ.slice(1, dEnd)), rest };
}

export function cleanModPhrase(statText: string, fallback: string): string {
  const firstLn = (statText.split(/\r?\n/)[0] ?? fallback).trim();
  const clean = stripParenQualifiers(firstLn)
    .trim()
    .replace(CLEAN_LEADING_NUM_RE, "")
    .trim()
    .replace(MULTI_SPACE_RE, " ");
  return clean.length > 0 ? clean : fallback;
}

function stemToken(tok: string): string {
  if (tok.length >= 6 && tok.endsWith("ing")) {
    return tok.slice(0, -3);
  }
  if (tok.length >= 5 && (tok.endsWith("ed") || tok.endsWith("es"))) {
    return tok.slice(0, -2);
  }
  if (tok.length >= 4 && tok.endsWith("s")) {
    return tok.slice(0, -1);
  }
  return tok;
}

function diceSimilarity(a: string, b: string): number {
  if (a === b) {
    return 1.0;
  }
  if (a.length < 2 || b.length < 2) {
    return 0.0;
  }
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const c = counts.get(bg) ?? 0;
    if (c > 0) {
      shared += 1;
      counts.set(bg, c - 1);
    }
  }
  return (2 * shared) / (a.length - 1 + (b.length - 1));
}

export function rankTargetSuggestions(
  cands: readonly ModEntry[],
  translatedQuery: string,
  limit = 6,
): string[] {
  const rawQ = translatedQuery.trim();
  const mTier = parseTierPrefix(rawQ);
  const reqTier = mTier !== null ? mTier.tier : null;
  const coreQ = (mTier !== null ? mTier.rest : rawQ).trim().toLowerCase() || rawQ.toLowerCase();

  const allQToks = coreQ.split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !/^\d+$/.test(t));
  const contentQToks = allQToks.filter((t) => !FILLER_TOKENS.has(t));
  const effQToks = contentQToks.length > 0 ? contentQToks : allQToks;
  const qStems = effQToks.map(stemToken);

  const reps = new Map<string, { scoreW: number; maxT: number; clean: string }>();
  for (const m of cands) {
    const clean = cleanModPhrase(m.statText, m.modType);
    const keyLow = clean.toLowerCase();
    const poolPrio = m.sourcePool === "normal" ? 2 : m.sourcePool === "desecrated" ? 1 : 0;
    const scoreW = poolPrio * 100_000 + m.weight;
    const prev = reps.get(keyLow);
    if (prev === undefined) {
      reps.set(keyLow, { scoreW, maxT: m.displayTier, clean });
    } else {
      reps.set(keyLow, {
        scoreW: Math.max(prev.scoreW, scoreW),
        maxT: Math.max(prev.maxT, m.displayTier),
        clean: prev.scoreW >= scoreW ? prev.clean : clean,
      });
    }
  }

  const ranked: Array<readonly [number, number, string]> = [];
  for (const [cleanLow, { scoreW, maxT, clean }] of reps.entries()) {
    const effT = reqTier !== null ? Math.min(reqTier, Math.max(1, maxT)) : 1;
    const label = `T${effT} ${clean}`;
    const cToks = cleanLow.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    const cContentRaw = cToks.filter((t) => !FILLER_TOKENS.has(t));
    const cContent = cContentRaw.length > 0 ? cContentRaw : cToks;
    const cStems = new Set(cContent.map(stemToken));
    const cWordSet = new Set(cContent);

    let exactFrac = 0.0;
    let stemFrac = 0.0;
    let bestTokSim = 0.0;
    if (effQToks.length > 0) {
      let exactHits = 0;
      let stemHits = 0;
      let simSum = 0.0;
      for (let i = 0; i < effQToks.length; i += 1) {
        const qt = effQToks[i] ?? "";
        const st = qStems[i] ?? "";
        if (cWordSet.has(qt)) exactHits += 1;
        if (
          cStems.has(st) ||
          [...cStems].some((ct) => ct.length >= 3 && (ct.startsWith(st) || st.startsWith(ct)))
        ) {
          stemHits += 1;
        }
        let maxSim = 0.0;
        for (const ct of cContent) {
          const s = diceSimilarity(qt, ct);
          if (s > maxSim) maxSim = s;
        }
        simSum += maxSim;
      }
      exactFrac = exactHits / effQToks.length;
      stemFrac = stemHits / effQToks.length;
      bestTokSim = simSum / effQToks.length;
    }

    const subBonus = coreQ.length > 0 && cleanLow.includes(coreQ) ? 3.0 : 0.0;
    const seqSim = coreQ.length > 0 ? diceSimilarity(coreQ, cleanLow) : 0.0;
    let score = exactFrac * 6.0 + stemFrac * 3.5 + subBonus + seqSim * 4.0 + bestTokSim * 2.5;
    if (exactFrac > 0 || stemFrac > 0 || bestTokSim >= 0.72) {
      const extraWords = Math.max(0, cContent.length - effQToks.length);
      score -= 0.45 * extraWords;
      const unreqSec = cContent.filter(
        (w) => SECONDARY_QUALIFIERS.has(w) && !effQToks.includes(w),
      ).length;
      score -= 0.8 * unreqSec;
    }
    ranked.push([score, scoreW, label]);
  }
  ranked.sort((a, b) => b[0] - a[0] || b[1] - a[1] || a[2].localeCompare(b[2]));
  return ranked.slice(0, limit).map((x) => x[2]);
}
