// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import {
  AppError,
  COOKBOOK_PREFILL_MAX_CHARS,
  type CookbookOverlapWarning,
  EXIT_CODES,
  echoArg,
  encodeCookbookPrefill,
  hasPrototypePollutionKey,
  isLoopbackHost,
  isRecord,
  POB2_ENV_KEYS,
  validateCookbookSubmissionV2,
} from "@pob4agents/core";
import { getGameDataStore } from "@pob4agents/importers";
import type { CookbookSubmissionV2 } from "@pob4agents/schema";
import { resolveEffectiveAssetsDir } from "../../assets/ssot_assets.js";
import { parseSubFlags } from "../args.js";
import { emitCommandOutput } from "../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../types.js";

export const DEFAULT_COOKBOOK_BASE_URL = "https://cookbook.moulei.win" as const;
const MAX_DRAFT_INPUT_BYTES = 64 * 1024;

const NAMED_STRING_FLAGS = [
  "--category",
  "--entity-kind",
  "--entity-name-en",
  "--entity-name-zh",
  "--trigger-condition",
  "--game-patch",
  "--severity",
  "--gate-question-zh",
  "--pob-behavior",
  "--actual-behavior",
  "--summary-zh",
  "--summary-en",
  "--evidence-type",
  "--repro-steps",
  "--evidence-url",
  "--contributor",
] as const;

const NAMED_MULTI_FLAGS = [
  "--trigger-skill",
  "--trigger-item",
  "--trigger-passive",
  "--trigger-all-of",
] as const;

export function resolveCookbookBaseUrl(env: Readonly<NodeJS.ProcessEnv>): string {
  const raw = env[POB2_ENV_KEYS.COOKBOOK_URL]?.trim();
  if (raw === undefined || raw.length === 0) {
    return DEFAULT_COOKBOOK_BASE_URL;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Environment variable ${POB2_ENV_KEYS.COOKBOOK_URL} must be a valid https:// (or loopback http://) URL.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp = parsed.protocol === "http:" && isLoopbackHost(parsed.hostname);
  if (
    (!isHttps && !isLoopbackHttp) ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `${POB2_ENV_KEYS.COOKBOOK_URL} must use https:// (or http:// on loopback) without credentials, query, or hash.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

function readJsonDraftInput(source: string, ctx: CliCommandContext): unknown {
  const trimmed = source.trim();
  let rawText: string;

  if (trimmed === "-") {
    try {
      rawText = ctx.io.readStdin !== undefined ? ctx.io.readStdin() : fs.readFileSync(0, "utf8");
    } catch (err) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Failed to read draft JSON from stdin: ${err instanceof Error ? err.message : String(err)}`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
  } else if (trimmed.startsWith("@")) {
    const filePart = trimmed.slice(1).trim();
    if (filePart.length === 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "Draft file path after '@' must not be empty.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const resolvedPath = path.resolve(ctx.cwd, filePart);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolvedPath);
    } catch {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Draft JSON file not found: ${echoArg(filePart)}`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (!stat.isFile()) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Draft JSON path is not a regular file: ${echoArg(filePart)}`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (stat.size > MAX_DRAFT_INPUT_BYTES) {
      throw new AppError(
        "POE2-INPUT-TOO-LARGE",
        "InputTooLarge",
        `Draft JSON file exceeds ${MAX_DRAFT_INPUT_BYTES} bytes.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    rawText = fs.readFileSync(resolvedPath, "utf8");
  } else {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Pass draft JSON via '--input @<file>' / '--json @<file>' or '-' (stdin).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_DRAFT_INPUT_BYTES) {
    throw new AppError(
      "POE2-INPUT-TOO-LARGE",
      "InputTooLarge",
      `Draft JSON input exceeds ${MAX_DRAFT_INPUT_BYTES} bytes.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const clean = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  try {
    const parsed: unknown = JSON.parse(clean);
    return parsed;
  } catch (err) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Invalid JSON in cookbook draft: ${err instanceof Error ? err.message : String(err)}`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
}

function parseAllOfClauseArg(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "Option '--trigger-all-of' JSON clause is malformed.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (!isRecord(parsed) || hasPrototypePollutionKey(parsed)) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "Option '--trigger-all-of' JSON clause must be a plain object.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    return parsed;
  }

  // Shorthand syntax: `skill:Glacial Bolt+item:Unique Name+passive:Node`
  const skills: string[] = [];
  const items: string[] = [];
  const passives: string[] = [];
  for (const part of trimmed.split("+")) {
    const seg = part.trim();
    const colon = seg.indexOf(":");
    if (colon <= 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Option '--trigger-all-of' expects a JSON object or 'skill:A+item:B' clause (got '${echoArg(raw)}').`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const kind = seg.slice(0, colon).trim().toLowerCase();
    const name = seg.slice(colon + 1).trim();
    if (kind === "skill" || kind === "skills") {
      skills.push(name);
    } else if (kind === "item" || kind === "items") {
      items.push(name);
    } else if (kind === "passive" || kind === "passives") {
      passives.push(name);
    } else {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Unknown '--trigger-all-of' clause prefix '${echoArg(kind)}'; use skill:, item:, or passive:.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
  }
  const clause: Record<string, unknown> = Object.create(null);
  if (skills.length > 0) clause.skills = skills;
  if (items.length > 0) clause.items = items;
  if (passives.length > 0) clause.passives = passives;
  return clause;
}

function buildDraftFromNamedFlags(
  strings: ReadonlyMap<string, string>,
  multiples: ReadonlyMap<string, readonly string[]>,
): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null);
  const assign = (flag: string, key: string): void => {
    const val = strings.get(flag);
    if (val !== undefined) {
      out[key] = val;
    }
  };
  assign("--category", "category");
  assign("--entity-kind", "entity_kind");
  assign("--entity-name-en", "entity_name_en");
  assign("--entity-name-zh", "entity_name_zh");
  assign("--trigger-condition", "trigger_condition");
  assign("--game-patch", "game_patch");
  assign("--severity", "severity");
  assign("--gate-question-zh", "gate_question_zh");
  assign("--pob-behavior", "pob_behavior");
  assign("--actual-behavior", "actual_behavior");
  assign("--summary-zh", "summary_zh");
  assign("--summary-en", "summary_en");
  assign("--evidence-type", "evidence_type");
  assign("--repro-steps", "repro_steps");
  assign("--evidence-url", "evidence_url");
  assign("--contributor", "contributor");

  const triggers: Record<string, unknown> = Object.create(null);
  const skills = multiples.get("--trigger-skill");
  const items = multiples.get("--trigger-item");
  const passives = multiples.get("--trigger-passive");
  const allOfRaw = multiples.get("--trigger-all-of");
  if (skills !== undefined && skills.length > 0) triggers.skills = [...skills];
  if (items !== undefined && items.length > 0) triggers.items = [...items];
  if (passives !== undefined && passives.length > 0) triggers.passives = [...passives];
  if (allOfRaw !== undefined && allOfRaw.length > 0) {
    triggers.all_of = allOfRaw.map(parseAllOfClauseArg);
  }
  out.triggers = triggers;
  return out;
}

function formatValidationFailureMessage(
  code: string,
  fieldErrors: Readonly<Record<string, readonly string[]>>,
  formErrors: readonly string[],
): string {
  const lines: string[] = [`Cookbook v2 draft validation failed (${code}):`];
  for (const err of formErrors) {
    lines.push(`  - ${err}`);
  }
  for (const [field, msgs] of Object.entries(fieldErrors)) {
    lines.push(`  - ${field}: ${msgs.join("; ")}`);
  }
  return lines.join("\n");
}

function formatDraftHumanOutput(
  draft: CookbookSubmissionV2,
  prefillUrl: string,
  prefillChars: number,
  overlapWarnings: readonly CookbookOverlapWarning[],
): string {
  const entityLabel = [draft.entity_name_zh, draft.entity_name_en].filter(Boolean).join(" / ");
  const lines: string[] = [
    "PoE2 Cookbook v2 Draft Validated (ready for human confirmation)",
    `  Entity:    ${entityLabel} (${draft.category} / ${draft.entity_kind})`,
    `  Patch:     ${draft.game_patch} | Severity: ${draft.severity}`,
    `  Condition: ${draft.trigger_condition}`,
    `  Triggers:  ${JSON.stringify(draft.triggers)}`,
    `  PoB2:      ${draft.pob_behavior}`,
    `  Actual:    ${draft.actual_behavior}`,
    `  Summary:   ${draft.summary_zh}`,
    `  Evidence:  ${draft.evidence_type}${draft.evidence_url !== undefined ? ` (${draft.evidence_url})` : ""}`,
  ];
  if (draft.gate_question_zh !== undefined) {
    lines.push(`  Gate Q:    ${draft.gate_question_zh}`);
  }
  if (overlapWarnings.length > 0) {
    lines.push("", "Overlap Warnings (verify this reports a new-patch change/fix):");
    for (const w of overlapWarnings) {
      lines.push(`  - ${w.slug} (verified ${w.patchVerified}): ${w.reason}`);
    }
  }
  lines.push(
    "",
    `Prefill Confirmation URL (${prefillChars}/${COOKBOOK_PREFILL_MAX_CHARS} chars):`,
    prefillUrl,
    "",
    "Open the link in a browser, verify all read-only fields, and click '确认提交' (Confirm & Submit).",
  );
  return lines.join("\n");
}

function handleDraft(ctx: CliCommandContext, rest: readonly string[]): number {
  const parsed = parseSubFlags(
    rest,
    {
      strings: ["--input", ...NAMED_STRING_FLAGS],
      multiples: [...NAMED_MULTI_FLAGS],
      aliases: { "--draft": "--input" },
    },
    "cookbook draft",
  );

  const inputSource = parsed.strings.get("--input");
  const hasNamedFlags =
    NAMED_STRING_FLAGS.some((f) => parsed.strings.has(f)) ||
    NAMED_MULTI_FLAGS.some((f) => parsed.multiples.has(f));

  if (inputSource !== undefined && hasNamedFlags) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Pass either '--draft/--input/--json <@file|->' OR named draft flags, not both.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (inputSource === undefined && !hasNamedFlags) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "cookbook draft requires '--draft @<file>' / '--input @<file>' / '--json @<file>' / '-' (stdin) or named v2 draft flags.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        hint: "Run 'pob2 help cookbook draft' to inspect required v2 fields.",
      },
    );
  }

  const rawDraft: unknown =
    inputSource !== undefined
      ? readJsonDraftInput(inputSource, ctx)
      : buildDraftFromNamedFlags(parsed.strings, parsed.multiples);

  const baseUrl = resolveCookbookBaseUrl(ctx.env);
  const assetsDir = resolveEffectiveAssetsDir({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });
  const cookbookBundle = getGameDataStore({ assetsDir }).getCookbookBundle();

  const validated = validateCookbookSubmissionV2(rawDraft, {
    forcedSubmittedVia: "cli_prefill",
    existingEntries: cookbookBundle.entries,
  });
  if (!validated.ok) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      formatValidationFailureMessage(validated.code, validated.fieldErrors, validated.formErrors),
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        hint: "Fix or ask the player for the missing verified facts (never fabricate game_patch or repro_steps).",
        details: {
          code: validated.code,
          fieldErrors: validated.fieldErrors,
          formErrors: validated.formErrors,
        },
      },
    );
  }

  const encoded = encodeCookbookPrefill(validated.data);
  if (!encoded.ok) {
    throw new AppError("POE2-INVALID-ARGS", "InvalidArgs", encoded.error, {
      exitCode: EXIT_CODES.INVALID_ARGS,
    });
  }

  const prefillUrl = `${baseUrl}/submit?prefill=${encoded.encoded}`;
  const payload = {
    mode: "cookbook-draft",
    valid: true,
    prefillUrl,
    prefillChars: encoded.encoded.length,
    maxPrefillChars: COOKBOOK_PREFILL_MAX_CHARS,
    overlapWarnings: validated.overlapWarnings,
    draft: validated.data,
  };

  return emitCommandOutput(
    ctx,
    payload,
    formatDraftHumanOutput(
      validated.data,
      prefillUrl,
      encoded.encoded.length,
      validated.overlapWarnings,
    ),
  );
}

function handleCookbook(ctx: CliCommandContext): number {
  const sub = ctx.subArgs[0];
  if (sub !== "draft") {
    throw new AppError("POE2-INVALID-ARGS", "InvalidArgs", "cookbook requires subcommand: draft.", {
      exitCode: EXIT_CODES.INVALID_ARGS,
      hint: "Run 'pob2 help cookbook draft' to inspect usage.",
    });
  }
  return handleDraft(ctx, ctx.subArgs.slice(1));
}

export function registerCookbookCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "cookbook",
    summary:
      "Validate a PoE2 empirical mechanics submission (v2) locally and generate a pre-filled confirmation URL.",
    usage:
      "draft (--draft @<file>|- | --input @<file>|- | --json @<file>|- | --category <c> ...) [--json]",
    subcommands: [
      {
        name: "draft",
        usage:
          "(--draft @<file>|- | --input @<file>|- | --json @<file>|- | --category <c> --entity-kind <k> --entity-name-en <en> --entity-name-zh <zh> --trigger-skill <s> --trigger-item <i> --trigger-passive <p> --trigger-all-of <clause> --trigger-condition <c> --game-patch <ver> --severity <gate|advisory> [--gate-question-zh <q>] --pob-behavior <p> --actual-behavior <a> --summary-zh <zh> [--summary-en <en>] --evidence-type <t> --repro-steps <r> [--evidence-url <https>] [--contributor <name>])",
        summary: "Validate a v2 Cookbook draft locally and emit a prefill confirmation link.",
      },
    ],
    handler: handleCookbook,
  });
}
