// SPDX-License-Identifier: GPL-3.0-only
/**
 * `craft plan --auto-target`: derive crafting targets from the trade weights of
 * the slot the build is trying to fill.
 *
 * The trade query is read from a running daemon (`trade_generate_query`), and
 * each weighted filter text is mapped back to the craft pool with the engine's
 * own `suggestTargets`. Nothing is guessed: with no daemon, or no filter that
 * maps to a pool mod, the command refuses rather than planning against invented
 * targets.
 */
import { AppError, EXIT_CODES, isRecord, readStringOr } from "@pob4agents/core";
import type { FlexibleGoalGroupInput, ModPoolEngine } from "@pob4agents/craft";
import { callDaemon, readDaemonState } from "../../../daemon/index.js";
import { resolveTargetSlot } from "../../args.js";
import type { CliCommandContext } from "../../types.js";

/** At most one prefix and one suffix target, plus one spare: plans stay readable. */
export const AUTO_TARGET_LIMIT = 3;
/** V2 can bundle interchangeable resistance stats into a flexible group, so read up to 5 filters. */
export const AUTO_TARGET_V2_LIMIT = 5;

const FLEX_RESISTANCE_RE = /\b(fire|cold|lightning|chaos)\s+resistance\b/i;

export interface AutoTargetRequest {
  readonly baseName: string;
  readonly ilvl: number;
  readonly slot: string;
  readonly league?: string | undefined;
  readonly target?: string | undefined;
  readonly limit?: number | undefined;
}

export interface AutoTargetResult {
  readonly targets: readonly string[];
  readonly unmatched: readonly string[];
  readonly warnings: readonly string[];
}

interface WeightedFilter {
  readonly text: string;
  readonly weight: number;
}

/** Words that carry no identity of their own, so they cannot prove a match. */
const STOPWORDS: ReadonlySet<string> = new Set([
  "to",
  "of",
  "the",
  "and",
  "or",
  "in",
  "on",
  "at",
  "by",
  "for",
  "per",
  "all",
  "you",
  "your",
  "with",
  "from",
  "this",
  "that",
  "item",
  "items",
  "gain",
  "gains",
  "add",
  "adds",
  "added",
]);

function contentWords(text: string): readonly string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/^\+/, ""))
    .filter((word) => word.length >= 3 && !/^\d+%?$/.test(word) && !STOPWORDS.has(word));
}

/**
 * Whether a trade filter and a suggested craft target talk about the same stat.
 * One shared content word is enough ("movement speed" ↔ "Movement Speed");
 * unrelated suggestions share none.
 */
export function sharesContentWord(filterText: string, targetText: string): boolean {
  const targetWords = new Set(contentWords(targetText));
  return contentWords(filterText).some((word) => targetWords.has(word));
}

function readFilters(payload: unknown): readonly WeightedFilter[] {
  if (!isRecord(payload)) {
    return [];
  }
  const raw = payload.filters;
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: WeightedFilter[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const text = readStringOr(entry, "text") || readStringOr(entry, "id");
    if (text.trim().length === 0) {
      continue;
    }
    const weight =
      typeof entry.weight === "number" && Number.isFinite(entry.weight) ? entry.weight : 0;
    // A non-positive weight is a stat the trade scorer does not want; a
    // detrimental filter must never become a crafting target.
    if (weight <= 0) {
      continue;
    }
    out.push({ text: text.trim(), weight });
  }
  return out.sort((a, b) => b.weight - a.weight);
}

/**
 * Flag-level wrapper used by `craft plan`: validates `--slot`, resolves the
 * targets, and returns the warnings to merge into the plan report.
 */
export async function autoTargetForPlan(
  ctx: CliCommandContext,
  engine: ModPoolEngine,
  input: {
    readonly enabled: boolean;
    readonly slot: string | undefined;
    readonly baseName: string;
    readonly ilvl: number;
    readonly league?: string | undefined;
    readonly target?: string | undefined;
  },
): Promise<{ readonly wants: readonly string[]; readonly warnings: readonly string[] }> {
  if (!input.enabled) {
    return { wants: [], warnings: [] };
  }
  const slot = (input.slot ?? "").trim();
  if (slot.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft plan --auto-target requires --slot <S>: the equipment slot whose trade weights pick the targets.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const resolved = await resolveAutoTargets(ctx, engine, {
    baseName: input.baseName,
    ilvl: input.ilvl,
    slot,
    ...(input.league === undefined ? {} : { league: input.league }),
    ...(input.target === undefined ? {} : { target: input.target }),
  });
  return { wants: resolved.targets, warnings: resolved.warnings };
}

/**
 * Smart Flex wrapper for `craft plan-v2 --auto-target`:
 * Keeps core non-resistance stats in `mustHave` (up to 2) and automatically bundles
 * interchangeable single-element/chaos resistance filters (>= 2) into a `flexibleGroups`
 * bucket so the v2 solver exploits multi-resistance hit probability instead of over-paying
 * for one arbitrary resistance color.
 */
export async function autoTargetForPlanV2(
  ctx: CliCommandContext,
  engine: ModPoolEngine,
  input: {
    readonly enabled: boolean;
    readonly slot: string | undefined;
    readonly baseName: string;
    readonly ilvl: number;
    readonly league?: string | undefined;
    readonly target?: string | undefined;
  },
): Promise<{
  readonly wants: readonly string[];
  readonly flexGroups: readonly FlexibleGoalGroupInput[];
  readonly warnings: readonly string[];
}> {
  if (!input.enabled) {
    return { wants: [], flexGroups: [], warnings: [] };
  }
  const slot = (input.slot ?? "").trim();
  if (slot.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft plan-v2 --auto-target requires --slot <S>: the equipment slot whose trade weights pick the targets.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const resolved = await resolveAutoTargets(ctx, engine, {
    baseName: input.baseName,
    ilvl: input.ilvl,
    slot,
    limit: AUTO_TARGET_V2_LIMIT,
    ...(input.league === undefined ? {} : { league: input.league }),
    ...(input.target === undefined ? {} : { target: input.target }),
  });
  const resTargets: string[] = [];
  const coreTargets: string[] = [];
  for (const t of resolved.targets) {
    if (FLEX_RESISTANCE_RE.test(t)) {
      resTargets.push(t);
    } else {
      coreTargets.push(t);
    }
  }
  if (resTargets.length >= 2) {
    const mustHave = coreTargets.slice(0, 2);
    const minCount = Math.min(2, resTargets.length - 1);
    return {
      wants: mustHave,
      flexGroups: [{ candidates: resTargets, minCount }],
      warnings: resolved.warnings,
    };
  }
  return {
    wants: resolved.targets.slice(0, AUTO_TARGET_LIMIT),
    flexGroups: [],
    warnings: resolved.warnings,
  };
}

export async function resolveAutoTargets(
  ctx: CliCommandContext,
  engine: ModPoolEngine,
  request: AutoTargetRequest,
): Promise<AutoTargetResult> {
  if (readDaemonState(ctx.runtimeDir) === null) {
    throw new AppError(
      "POE2-DAEMON-ERROR",
      "DaemonError",
      "craft plan --auto-target needs a running daemon with the build loaded, so it can read that slot's trade weights.",
      {
        exitCode: 5,
        hint: "Run 'pob2 load <build>' first, or pass explicit --want <mod> targets.",
      },
    );
  }
  const target = resolveTargetSlot(request.target, ctx.env);
  const generated = await callDaemon(
    "rpc",
    {
      target,
      method: "trade_generate_query",
      params: {
        slotName: request.slot,
        ...(request.league === undefined ? {} : { league: request.league }),
      },
    },
    {
      runtimeDir: ctx.runtimeDir,
      env: ctx.env,
      platform: ctx.options.platform,
      autoStart: false,
      timeoutMs: 120_000,
    },
  );

  const filters = readFilters(isRecord(generated.result) ? generated.result : generated);
  if (filters.length === 0) {
    throw new AppError(
      "POE2-DAEMON-ERROR",
      "DaemonError",
      `The engine returned no weighted trade filters for slot '${request.slot}'.`,
      { exitCode: 5, hint: "Check that the slot has an equipped item the trade pane can score." },
    );
  }

  const baseSlug = engine.resolveBase(request.baseName).poe2dbSlug;
  const targets: string[] = [];
  const unmatched: string[] = [];
  const targetLimit = request.limit ?? AUTO_TARGET_LIMIT;
  for (const filter of filters) {
    if (targets.length >= targetLimit) {
      break;
    }
    const candidates = engine.suggestTargets(baseSlug, filter.text, request.ilvl, 1);
    const match = candidates[0];
    // `suggestTargets` always ranks something from a non-empty pool, so a
    // non-empty result is not a match on its own: require a shared content word
    // between the trade filter and the suggested mod text.
    if (match === undefined || !sharesContentWord(filter.text, match)) {
      unmatched.push(filter.text);
      continue;
    }
    if (!targets.includes(match)) {
      targets.push(match);
    }
  }
  if (targets.length === 0) {
    throw new AppError(
      "POE2-UNKNOWN-BASE",
      "UnknownBase",
      `None of the ${filters.length} weighted trade filter(s) for '${request.slot}' maps to a craftable mod on ${request.baseName}.`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        hint: "Pass explicit --want <mod> targets, or check the base name.",
        details: { unmatched: unmatched.slice(0, 8) },
      },
    );
  }
  return {
    targets,
    unmatched,
    warnings:
      unmatched.length === 0
        ? []
        : [
            `${unmatched.length} trade filter(s) had no craftable counterpart and were ignored: ${unmatched
              .slice(0, 3)
              .join("; ")}`,
          ],
  };
}
