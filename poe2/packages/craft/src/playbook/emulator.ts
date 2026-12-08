// SPDX-License-Identifier: GPL-3.0-only
/**
 * Stateful Offline Crafting Workbench Emulator (`pob2 craft emulate`).
 * Supports `start`, `hover` (non-mutating exact removal/whittling preview), `apply`
 * (deterministic PRNG transition + spend ledger), and JSON serialization.
 * Pure isomorphic module (0 node:*).
 */

import { AppError, EXIT_CODES, isRecord } from "@pob4agents/core";
import type { ModPoolEngine } from "../pool/engine.js";
import { validateAndParseOmens } from "../pool/outcomes.js";
import { PriceBook } from "../price_book.js";
import { roundDecimals, Xorshift64Star } from "../prng.js";
import { createCraftingState } from "../rules/state_helpers.js";
import type {
  AffixSide,
  CraftingMod,
  CraftingState,
  ItemRarity,
  LeverEntry,
  WhittlingReport,
} from "../types.js";

export interface CraftEmulateHistoryEntry {
  readonly step: number;
  readonly lever: string;
  readonly omens: readonly string[];
  readonly costEx: number;
  readonly rarityBefore: ItemRarity;
  readonly rarityAfter: ItemRarity;
  readonly addedMods: readonly string[];
  readonly removedMods: readonly string[];
}

export interface CraftEmulateSession {
  readonly version: 1;
  readonly baseName: string;
  readonly baseSlug: string;
  readonly ilvl: number;
  readonly seed: number;
  readonly stepCount: number;
  readonly totalSpentEx: number;
  readonly state: CraftingState;
  readonly history: readonly CraftEmulateHistoryEntry[];
}

export interface EmulateHoverRemovableMod {
  readonly modId: string;
  readonly statText: string;
  readonly affixSide: AffixSide;
  readonly displayTier: number;
  readonly requiredLevel: number;
  readonly removeProbability: number;
}

export interface CraftEmulateHoverReport {
  readonly ok: true;
  readonly lever: string;
  readonly omens: readonly string[];
  readonly isLegal: boolean;
  readonly stepCostEx: number;
  readonly hitProbability: number | null;
  readonly removableMods: readonly EmulateHoverRemovableMod[];
  readonly whittlingReport: WhittlingReport | null;
  readonly warnings: readonly string[];
}

export interface CraftEmulateActionInput {
  readonly lever: string;
  readonly omens?: readonly string[] | undefined;
  readonly quality?: number | undefined;
  readonly catalyst?: string | undefined;
  readonly targetMods?: readonly string[] | undefined;
  readonly priceBook?: PriceBook | undefined;
}

export function emulateStart(
  engine: ModPoolEngine,
  opts: {
    readonly base: string;
    readonly ilvl: number;
    readonly seed?: number | undefined;
    readonly rarity?: ItemRarity | undefined;
  },
): CraftEmulateSession {
  const bEntry = engine.resolveBase(opts.base);
  const state = createCraftingState(bEntry, opts.ilvl, { rarity: opts.rarity ?? "NORMAL" });
  return {
    version: 1,
    baseName: bEntry.name,
    baseSlug: bEntry.poe2dbSlug,
    ilvl: opts.ilvl,
    seed: opts.seed ?? 42,
    stepCount: 0,
    totalSpentEx: 0,
    state,
    history: [],
  };
}

function applyHoverCatalyst(state: CraftingState, input: CraftEmulateActionInput): CraftingState {
  if (input.quality === undefined && input.catalyst === undefined) return state;
  return {
    ...state,
    quality: input.quality ?? state.quality,
    catalystTag: input.catalyst ?? state.catalystTag,
  };
}

function resolveDesiredModIds(
  engine: ModPoolEngine,
  baseSlug: string,
  ilvl: number,
  targetMods?: readonly string[],
): Set<string> {
  const ids = new Set<string>();
  for (const tm of targetMods ?? []) {
    const spec = engine.resolveTarget(baseSlug, tm, ilvl);
    for (const id of spec.matchingModIds) ids.add(id);
  }
  return ids;
}

function isRemovalCategory(lever: LeverEntry): boolean {
  const low = lever.name.toLowerCase();
  return (
    low.includes("annulment") ||
    low.includes("chaos") ||
    (lever.category === "essence" && low.includes("perfect essence"))
  );
}

export function emulateHover(
  engine: ModPoolEngine,
  session: CraftEmulateSession,
  input: CraftEmulateActionInput,
): CraftEmulateHoverReport {
  const pb = input.priceBook ?? PriceBook.build();
  const omens = input.omens ?? [];
  const lever = engine.resolveLever(input.lever);
  const evalState = applyHoverCatalyst(session.state, input);
  const warnings: string[] = [];
  const omenEntries: LeverEntry[] = [];
  let isLegal = true;
  for (const o of omens) {
    try {
      omenEntries.push(engine.resolveLever(o));
    } catch (err) {
      isLegal = false;
      warnings.push(err instanceof Error ? err.message : String(err));
    }
  }
  let parsedOmens: ReturnType<typeof validateAndParseOmens> | null = null;
  if (isLegal) {
    try {
      parsedOmens = validateAndParseOmens(lever, omenEntries, session.baseSlug);
    } catch (err) {
      isLegal = false;
      warnings.push(err instanceof Error ? err.message : String(err));
    }
  }

  const desiredModIds = resolveDesiredModIds(
    engine,
    session.baseSlug,
    session.ilvl,
    input.targetMods,
  );
  let hitProbability: number | null = null;
  let evalWhittling: WhittlingReport | null = null;
  if (isLegal) {
    try {
      const evalRes = engine.evaluateAction(evalState, desiredModIds, lever.name, omens);
      if (evalRes.notes.length > 0) warnings.push(evalRes.notes);
      hitProbability = desiredModIds.size > 0 ? roundDecimals(evalRes.hitProbability, 6) : null;
      evalWhittling = evalRes.whittling;
    } catch (err) {
      isLegal = false;
      warnings.push(err instanceof Error ? err.message : String(err));
    }
  }

  const isRemovalLever = isRemovalCategory(lever) || (parsedOmens?.hasLight ?? false);
  const removableMods: EmulateHoverRemovableMod[] = [];
  let whittlingReport: WhittlingReport | null = evalWhittling;
  if (isRemovalLever && evalState.mods.length > 0) {
    const remIdxs = engine.removableIndices(evalState, {
      sideConstraint: parsedOmens?.sideConstraint ?? null,
      onlyDesecrated: parsedOmens?.hasLight ?? false,
      whittling: parsedOmens?.hasWhittling ?? false,
    });
    const pEach = remIdxs.length > 0 ? 1 / remIdxs.length : 0;
    for (const idx of remIdxs) {
      const m = evalState.mods[idx];
      if (m === undefined) continue;
      removableMods.push({
        modId: m.modId,
        statText: m.statText.split(/\r?\n/)[0] ?? m.statText,
        affixSide: m.affixSide,
        displayTier: m.displayTier,
        requiredLevel: m.requiredLevel,
        removeProbability: roundDecimals(pEach, 4),
      });
    }
    if (whittlingReport === null && (parsedOmens?.hasWhittling ?? false)) {
      whittlingReport = engine.analyzeWhittling(
        evalState,
        desiredModIds,
        parsedOmens?.sideConstraint ?? null,
      );
    }
  }

  return {
    ok: true,
    lever: lever.name,
    omens,
    isLegal,
    stepCostEx: roundDecimals(pb.actionCost(lever, omenEntries), 2),
    hitProbability,
    removableMods,
    whittlingReport,
    warnings: [...new Set(warnings)],
  };
}

function summarizeMod(m: CraftingMod): string {
  const first = m.statText.split(/\r?\n/)[0] ?? m.statText;
  return `${first} [${m.affixSide === "prefix" ? "P" : "S"} T${m.displayTier}]`;
}

export function emulateApply(
  engine: ModPoolEngine,
  session: CraftEmulateSession,
  input: CraftEmulateActionInput,
): { readonly session: CraftEmulateSession; readonly entry: CraftEmulateHistoryEntry } {
  const pb = input.priceBook ?? PriceBook.build();
  const omens = input.omens ?? [];
  const lever = engine.resolveLever(input.lever);
  const evalState = applyHoverCatalyst(session.state, input);
  const desiredModIds = resolveDesiredModIds(
    engine,
    session.baseSlug,
    session.ilvl,
    input.targetMods,
  );
  try {
    engine.evaluateAction(evalState, desiredModIds, lever.name, omens);
  } catch (err) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Action '${lever.name}' is not legal on current ${evalState.rarity} item: ${err instanceof Error ? err.message : String(err)}`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const stepNum = session.stepCount + 1;
  const stepSeed = Math.abs(Math.trunc(session.seed * 131 + stepNum * 7919)) || 1;
  const rng = Xorshift64Star.fromSeed(stepSeed);
  const nextState = engine.sampleTransition(evalState, lever.name, omens, desiredModIds, rng);
  const omenEntries = omens.map((o) => engine.resolveLever(o));
  const costEx = roundDecimals(pb.actionCost(lever, omenEntries), 2);

  const prevIds = new Set(evalState.mods.map((m) => m.modId));
  const nextIds = new Set(nextState.mods.map((m) => m.modId));
  const addedMods = nextState.mods.filter((m) => !prevIds.has(m.modId)).map(summarizeMod);
  const removedMods = evalState.mods.filter((m) => !nextIds.has(m.modId)).map(summarizeMod);

  const entry: CraftEmulateHistoryEntry = {
    step: stepNum,
    lever: lever.name,
    omens,
    costEx,
    rarityBefore: evalState.rarity,
    rarityAfter: nextState.rarity,
    addedMods,
    removedMods,
  };
  return {
    session: {
      ...session,
      stepCount: stepNum,
      totalSpentEx: roundDecimals(session.totalSpentEx + costEx, 2),
      state: nextState,
      history: [...session.history, entry],
    },
    entry,
  };
}

export function emulateSerialize(session: CraftEmulateSession): string {
  const compact = {
    version: session.version,
    baseName: session.baseName,
    baseSlug: session.baseSlug,
    ilvl: session.ilvl,
    seed: session.seed,
    stepCount: session.stepCount,
    totalSpentEx: session.totalSpentEx,
    rarity: session.state.rarity,
    corrupted: session.state.corrupted,
    quality: session.state.quality,
    catalystTag: session.state.catalystTag,
    mods: session.state.mods,
    history: session.history,
  };
  return JSON.stringify(compact, null, 2);
}

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x === "string") out.push(x);
  }
  return out;
}

function parseCraftingModArray(raw: unknown): CraftingMod[] {
  if (!Array.isArray(raw)) return [];
  const out: CraftingMod[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const modId = typeof item.modId === "string" ? item.modId : "";
    const familyId = typeof item.familyId === "string" ? item.familyId : "";
    const sideRaw = item.affixSide;
    const affixSide: AffixSide =
      sideRaw === "suffix" ? "suffix" : sideRaw === "enchant" ? "enchant" : "prefix";
    if (modId.length === 0 || familyId.length === 0) continue;
    out.push({
      modId,
      modType: typeof item.modType === "string" ? item.modType : familyId,
      familyId,
      families: parseStringArray(item.families),
      affixSide,
      displayTier: typeof item.displayTier === "number" ? item.displayTier : 1,
      requiredLevel: typeof item.requiredLevel === "number" ? item.requiredLevel : 1,
      statText: typeof item.statText === "string" ? item.statText : "",
      sourcePool: typeof item.sourcePool === "string" ? item.sourcePool : "normal",
      modTags: parseStringArray(item.modTags),
      addsTags: parseStringArray(item.addsTags),
      fractured: item.fractured === true,
      isDesecrated: item.isDesecrated === true,
      isCrafted: item.isCrafted === true,
      isAbyssMark: item.isAbyssMark === true,
    });
  }
  return out;
}

function parseHistoryArray(raw: unknown): CraftEmulateHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: CraftEmulateHistoryEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (typeof item.step !== "number" || typeof item.lever !== "string") continue;
    const rarBefore: ItemRarity =
      item.rarityBefore === "MAGIC" ||
      item.rarityBefore === "RARE" ||
      item.rarityBefore === "UNIQUE"
        ? item.rarityBefore
        : "NORMAL";
    const rarAfter: ItemRarity =
      item.rarityAfter === "MAGIC" || item.rarityAfter === "RARE" || item.rarityAfter === "UNIQUE"
        ? item.rarityAfter
        : "NORMAL";
    out.push({
      step: item.step,
      lever: item.lever,
      omens: parseStringArray(item.omens),
      costEx: typeof item.costEx === "number" ? item.costEx : 0,
      rarityBefore: rarBefore,
      rarityAfter: rarAfter,
      addedMods: parseStringArray(item.addedMods),
      removedMods: parseStringArray(item.removedMods),
    });
  }
  return out;
}

export function emulateDeserialize(engine: ModPoolEngine, rawJson: string): CraftEmulateSession {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Failed to parse emulate session JSON: ${err instanceof Error ? err.message : String(err)}`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (!isRecord(parsed) || typeof parsed.baseSlug !== "string" || typeof parsed.ilvl !== "number") {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Invalid emulate session payload: missing baseSlug or ilvl.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const bEntry = engine.resolveBase(parsed.baseSlug);
  const rarityRaw = parsed.rarity;
  const rarity: ItemRarity =
    rarityRaw === "MAGIC" || rarityRaw === "RARE" || rarityRaw === "UNIQUE" ? rarityRaw : "NORMAL";
  const mods = parseCraftingModArray(parsed.mods);
  const state = createCraftingState(bEntry, parsed.ilvl, {
    rarity,
    mods,
    corrupted: parsed.corrupted === true,
    quality: typeof parsed.quality === "number" ? parsed.quality : 0,
    catalystTag: typeof parsed.catalystTag === "string" ? parsed.catalystTag : null,
  });
  const history = parseHistoryArray(parsed.history);
  return {
    version: 1,
    baseName: bEntry.name,
    baseSlug: bEntry.poe2dbSlug,
    ilvl: parsed.ilvl,
    seed: typeof parsed.seed === "number" ? parsed.seed : 42,
    stepCount: typeof parsed.stepCount === "number" ? parsed.stepCount : history.length,
    totalSpentEx: typeof parsed.totalSpentEx === "number" ? parsed.totalSpentEx : 0,
    state,
    history,
  };
}
