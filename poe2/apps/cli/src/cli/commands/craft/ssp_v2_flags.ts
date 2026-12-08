// SPDX-License-Identifier: GPL-3.0-only
import type { CraftBaseQuoteRarity } from "@pob4agents/analyzer";
import { AppError, EXIT_CODES, echoArg } from "@pob4agents/core";
import {
  DEFAULT_V2_GATE_CONFIG,
  type FinisherSpec,
  type FlexibleGoalGroupInput,
  type HumanGateConfig,
  type JackpotWhitelistDoc,
  type ModPoolEngine,
} from "@pob4agents/craft";
import { loadCraftJackpotWhitelist } from "../../../assets/data_loader.js";
import { parseFloatFlag, parseIntFlag, parseSubFlags } from "../../args.js";
import type { CliCommandContext } from "../../types.js";

export function parsePlanV2SubFlags(args: readonly string[]) {
  return parseSubFlags(
    args,
    {
      booleans: ["--compare-market", "--compare-v1", "--jackpot", "--auto-target"],
      strings: [
        "--base",
        "--ilvl",
        "--slot",
        "--target",
        "--flex-min",
        "--base-cost",
        "--catalyst-refill-cost",
        "--base-rarity",
        "--base-stock",
        "--buy-price",
        "--fractured-buyout",
        "--fractured-target",
        "--magic-seed-buyout",
        "--open-prefix",
        "--open-suffix",
        "--step-gate",
        "--fallback-k",
        "--max-restarts",
        "--max-clicks",
        "--jackpot-file",
        "--divine-prob",
        "--corrupt-prob",
        "--corrupt-cost",
        "--finisher-label",
        "--sims",
        "--seed",
        "--realm",
        "--league",
      ],
      multiples: ["--want", "--flex", "--exclude", "--jackpot-resale"],
    },
    "craft plan-v2",
  );
}

export function parseNextV2SubFlags(args: readonly string[]) {
  return parseSubFlags(
    args,
    {
      positionals: 1,
      booleans: ["--clipboard", "--compare-market", "--compare-v1", "--jackpot"],
      strings: [
        "--text",
        "--file",
        "--base",
        "--ilvl",
        "--flex-min",
        "--base-cost",
        "--catalyst-refill-cost",
        "--base-rarity",
        "--base-stock",
        "--buy-price",
        "--fractured-buyout",
        "--fractured-target",
        "--magic-seed-buyout",
        "--open-prefix",
        "--open-suffix",
        "--step-gate",
        "--fallback-k",
        "--max-restarts",
        "--max-clicks",
        "--jackpot-file",
        "--divine-prob",
        "--corrupt-prob",
        "--corrupt-cost",
        "--finisher-label",
        "--sims",
        "--seed",
        "--realm",
        "--league",
      ],
      multiples: ["--want", "--flex", "--exclude", "--jackpot-resale"],
    },
    "craft next-v2",
  );
}

export function parseFlexibleGroups(
  flexSpecs: readonly string[],
  defaultMinCount: number,
): FlexibleGoalGroupInput[] {
  const groups: FlexibleGoalGroupInput[] = [];
  for (const raw of flexSpecs) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    const eqIdx = trimmed.indexOf(":");
    let minCount = defaultMinCount;
    let body = trimmed;
    if (eqIdx > 0 && /^\d+$/.test(trimmed.slice(0, eqIdx).trim())) {
      minCount = Math.max(1, Number(trimmed.slice(0, eqIdx).trim()));
      body = trimmed.slice(eqIdx + 1).trim();
    }
    const cands = body
      .split("|")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (cands.length === 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Flexible group '${echoArg(trimmed)}' has no candidate mods; use '[K:]<mod1|mod2>'.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (minCount > cands.length) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Flexible group '${echoArg(trimmed)}' requires minCount=${minCount}, exceeding its ${cands.length} candidate(s).`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    groups.push({ candidates: cands, minCount });
  }
  return groups;
}

export function parseBaseRarityFlag(raw: string | undefined): CraftBaseQuoteRarity | undefined {
  if (raw === undefined) return undefined;
  const low = raw.trim().toLowerCase();
  if (low === "normal" || low === "magic" || low === "any") {
    return low;
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    `--base-rarity must be normal, magic, or any (got '${echoArg(raw)}').`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

export function parseStrictFloatFlag(
  raw: string | undefined,
  flag: string,
  opts?: { readonly min?: number; readonly fallback?: number },
): number | undefined {
  if (raw !== undefined && raw.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Option '${flag}' requires a non-empty numeric value.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return parseFloatFlag(raw, flag, opts);
}

export function parseUnitProbFlag(
  raw: string | undefined,
  flag: string,
  minVal = 0,
): number | undefined {
  const val = parseStrictFloatFlag(raw, flag, { min: minVal });
  if (val !== undefined && val > 1) {
    throw new AppError("POE2-INVALID-ARGS", "InvalidArgs", `${flag} must be <= 1 (got ${val}).`, {
      exitCode: EXIT_CODES.INVALID_ARGS,
    });
  }
  return val;
}

export function parseV2GateConfig(strings: ReadonlyMap<string, string>): Partial<HumanGateConfig> {
  const stepGate = parseUnitProbFlag(strings.get("--step-gate"), "--step-gate", 0);
  const fallbackK = parseIntFlag(strings.get("--fallback-k"), "--fallback-k", { min: 1, max: 20 });
  const maxRestarts = parseIntFlag(strings.get("--max-restarts"), "--max-restarts", {
    min: 1,
    max: 10_000,
  });
  const maxClicks = parseIntFlag(strings.get("--max-clicks"), "--max-clicks", {
    min: 1,
    max: 50_000,
  });
  return {
    stepProbGate: stepGate ?? DEFAULT_V2_GATE_CONFIG.stepProbGate,
    minFallbackActionsPerState: fallbackK ?? DEFAULT_V2_GATE_CONFIG.minFallbackActionsPerState,
    maxExpectedRestarts: maxRestarts ?? DEFAULT_V2_GATE_CONFIG.maxExpectedRestarts,
    maxExpectedClicks: maxClicks ?? DEFAULT_V2_GATE_CONFIG.maxExpectedClicks,
  };
}

const FORBIDDEN_RECORD_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export function parseJackpotResaleOverrides(
  rawSpecs: readonly string[],
): Record<string, number> | null {
  if (rawSpecs.length === 0) return null;
  const entries: Array<readonly [string, number]> = [];
  for (const raw of rawSpecs) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0 || eqIdx === trimmed.length - 1) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `--jackpot-resale expects '<entryId>=<ex>' (got '${echoArg(trimmed)}').`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const id = trimmed.slice(0, eqIdx).trim();
    const val = Number(trimmed.slice(eqIdx + 1).trim());
    if (id.length === 0 || FORBIDDEN_RECORD_KEYS.has(id) || !Number.isFinite(val) || val < 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `--jackpot-resale requires a valid entry id and finite non-negative Ex value (got '${echoArg(trimmed)}').`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    entries.push([id, val]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

const MIRRORED_LINE_RE = /^\s*(?:Mirrored|已复制|已複製)\s*$/i;
const UNIDENTIFIED_LINE_RE = /^\s*(?:Unidentified|未鉴定|未鑑定)\s*$/i;

export function assertCraftableClipboardText(rawText: string): void {
  for (const ln of rawText.split(/\r?\n/)) {
    if (MIRRORED_LINE_RE.test(ln)) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "Cannot craft on a Mirrored item (already copied/locked).",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (UNIDENTIFIED_LINE_RE.test(ln)) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "Cannot craft on an Unidentified item; identify the item first.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
  }
}

function collectKnownFamiliesBySlug(engine: ModPoolEngine): Map<string, Set<string>> {
  const bySlug = new Map<string, Set<string>>();
  for (const slug of Object.keys(engine.store.catalog.modsView.classes)) {
    const famSet = new Set<string>();
    for (const m of engine.getModTiers(slug, "normal")) {
      famSet.add(m.familyId);
      for (const f of m.families) famSet.add(f);
    }
    bySlug.set(slug, famSet);
  }
  return bySlug;
}

export function parseFinisherSpec(strings: ReadonlyMap<string, string>): FinisherSpec | null {
  const divineProb = parseUnitProbFlag(strings.get("--divine-prob"), "--divine-prob", 0.001);
  const corruptProb = parseUnitProbFlag(strings.get("--corrupt-prob"), "--corrupt-prob", 0.001);
  const corruptCost = parseStrictFloatFlag(strings.get("--corrupt-cost"), "--corrupt-cost", {
    min: 0,
  });
  if (divineProb === undefined && corruptProb === undefined && corruptCost === undefined) {
    return null;
  }
  return {
    ...(divineProb !== undefined ? { divineRollHitProb: divineProb } : {}),
    ...(corruptProb !== undefined ? { finalCorruptSuccessProb: corruptProb } : {}),
    ...(corruptCost !== undefined ? { finalCorruptCostEx: corruptCost } : {}),
    label: strings.get("--finisher-label")?.trim() || undefined,
  };
}

export function resolveJackpotConfig(
  ctx: CliCommandContext,
  enableFlag: boolean,
  customFile: string | undefined,
  resaleOverrides: Record<string, number> | null,
  engine: ModPoolEngine,
): { readonly enabled: boolean; readonly doc: JackpotWhitelistDoc | null } {
  if (customFile !== undefined && customFile.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Option '--jackpot-file' requires a non-empty file path (omit it and pass '--jackpot' to use the packaged whitelist).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const enabled = enableFlag || customFile !== undefined || resaleOverrides !== null;
  if (!enabled) {
    return { enabled: false, doc: null };
  }
  const knownBaseSlugs = new Set(Object.keys(engine.store.catalog.modsView.classes));
  const knownFamiliesBySlug = collectKnownFamiliesBySlug(engine);
  const doc = loadCraftJackpotWhitelist(customFile, {
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
    expectedPatch: engine.patch,
    knownBaseSlugs,
    knownFamiliesBySlug,
  });
  return { enabled: true, doc };
}
