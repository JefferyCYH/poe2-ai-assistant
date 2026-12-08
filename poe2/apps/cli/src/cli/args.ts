// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, echoArg, POB2_ENV_KEYS } from "@pob4agents/core";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import type { GlobalCliFlags } from "./types.js";

const FORBIDDEN_SECRET_FLAGS: ReadonlySet<string> = new Set([
  "--cookie",
  "--poesessid",
  "--cn-poesessid",
  "--session-cookie",
]);

export interface ParsedGlobalArgs {
  readonly flags: GlobalCliFlags;
  readonly command: string | undefined;
  readonly subArgs: readonly string[];
}

function assertAllowedFlag(token: string): void {
  const eqIdx = token.indexOf("=");
  const flagName = (eqIdx >= 0 ? token.slice(0, eqIdx) : token).toLowerCase();
  if (FORBIDDEN_SECRET_FLAGS.has(flagName)) {
    throw new AppError(
      "POE2-COOKIE-LEAK-BLOCK",
      "SecurityBlock",
      `Passing session cookies via CLI option '${flagName}' is forbidden. Use environment variables (POB2_POESESSID / POB2_CN_POESESSID) instead.`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        hint: "Never pass cookies in argv or shell history; configure POB2_POESESSID or POB2_CN_POESESSID in the environment.",
      },
    );
  }
  if (flagName === "--status") {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Option '--status' is forbidden: PoE2 Trade2 queries hard-lock status.option='securable' (Instant Buyout only).",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        hint: "Remove '--status'; in-person trade modes are permanently disabled.",
      },
    );
  }
}

function readNextValue(argv: readonly string[], index: number, flag: string): string {
  const val = argv[index + 1];
  if (val === undefined) {
    throw new AppError("POE2-INVALID-ARGS", "InvalidArgs", `Option '${flag}' requires a value.`, {
      exitCode: EXIT_CODES.INVALID_ARGS,
    });
  }
  return val;
}

export function parseGlobalArgs(argv: readonly string[]): ParsedGlobalArgs {
  let json = false;
  let compact = false;
  let fields: string | undefined;
  let section: string | undefined;
  let outPath: string | undefined;
  let redTextAck: string | undefined;
  let offline = false;
  let quiet = false;
  let help = false;
  let version = false;

  const rest: string[] = [];
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }
    if (afterDoubleDash) {
      rest.push(token);
      continue;
    }
    if (token === "--") {
      afterDoubleDash = true;
      rest.push(token);
      continue;
    }

    assertAllowedFlag(token);

    if (token === "--json") {
      const next = argv[i + 1];
      if (
        rest[0] === "cookbook" &&
        rest[1] === "draft" &&
        next !== undefined &&
        (next === "-" || next.startsWith("@"))
      ) {
        rest.push("--input", next);
        i += 1;
        continue;
      }
      json = true;
      continue;
    }
    if (rest[0] === "cookbook" && rest[1] === "draft" && token.startsWith("--json=")) {
      rest.push("--input", token.slice("--json=".length));
      continue;
    }
    if (token === "--compact") {
      compact = true;
      continue;
    }
    if (token === "--offline") {
      offline = true;
      continue;
    }
    if (token === "--quiet" || token === "-q") {
      quiet = true;
      continue;
    }
    if (token === "--help" || token === "-h") {
      help = true;
      continue;
    }
    if (token === "--version" || token === "-V" || token === "-v") {
      version = true;
      continue;
    }
    if (token === "--fields" || token.startsWith("--fields=")) {
      fields =
        token === "--fields" ? readNextValue(argv, i, "--fields") : token.slice("--fields=".length);
      if (token === "--fields") {
        i += 1;
      }
      continue;
    }
    if (token === "--section" || token.startsWith("--section=")) {
      section =
        token === "--section"
          ? readNextValue(argv, i, "--section")
          : token.slice("--section=".length);
      if (token === "--section") {
        i += 1;
      }
      continue;
    }
    if (token === "--out" || token === "-o" || token.startsWith("--out=")) {
      outPath = token.startsWith("--out=")
        ? token.slice("--out=".length)
        : readNextValue(argv, i, token);
      if (!token.startsWith("--out=")) {
        i += 1;
      }
      continue;
    }
    if (token === "--red-text-ack" || token.startsWith("--red-text-ack=")) {
      const rawAck =
        token === "--red-text-ack"
          ? readNextValue(argv, i, "--red-text-ack")
          : token.slice("--red-text-ack=".length);
      if (token === "--red-text-ack") {
        i += 1;
      }
      const trimmedAck = rawAck.trim();
      if (trimmedAck.length === 0) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          "Option '--red-text-ack' requires a non-empty gateKey.",
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      redTextAck = trimmedAck;
      continue;
    }
    rest.push(token);
  }

  let command: string | undefined;
  let subArgs: readonly string[] = rest;
  const first = rest[0];
  if (first !== undefined && !first.startsWith("-")) {
    command = first;
    subArgs = rest.slice(1);
  }

  return {
    flags: {
      json,
      compact,
      fields,
      section,
      outPath,
      redTextAck,
      offline,
      quiet,
      help,
      version,
    },
    command,
    subArgs,
  };
}

export interface FlagSchemaSpec {
  readonly booleans?: readonly string[];
  readonly strings?: readonly string[];
  readonly multiples?: readonly string[];
  readonly aliases?: Readonly<Record<string, string>>;
  /**
   * How many positional arguments the command reads (`Infinity` for a free-text query).
   * Extras fail instead of being silently ignored; the default is none.
   */
  readonly positionals?: number;
}

export interface ParsedSubFlags {
  readonly booleans: ReadonlyMap<string, boolean>;
  readonly strings: ReadonlyMap<string, string>;
  readonly multiples: ReadonlyMap<string, readonly string[]>;
  readonly positionals: readonly string[];
}

export function parseSubFlags(
  args: readonly string[],
  spec: FlagSchemaSpec,
  commandLabel: string,
): ParsedSubFlags {
  const boolSet = new Set(spec.booleans ?? []);
  const strSet = new Set(spec.strings ?? []);
  const multiSet = new Set(spec.multiples ?? []);
  const aliases = spec.aliases ?? {};

  const booleans = new Map<string, boolean>();
  const strings = new Map<string, string>();
  const multiples = new Map<string, string[]>();
  const positionals: string[] = [];

  let afterDoubleDash = false;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === undefined) {
      continue;
    }
    if (afterDoubleDash) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }

    assertAllowedFlag(token);

    const eqIdx = token.indexOf("=");
    const rawKey = eqIdx >= 0 ? token.slice(0, eqIdx) : token;
    const inlineVal = eqIdx >= 0 ? token.slice(eqIdx + 1) : undefined;
    const canon = aliases[rawKey] ?? rawKey;

    if (boolSet.has(canon)) {
      if (inlineVal !== undefined) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Flag '${rawKey}' on '${commandLabel}' does not accept a value.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      booleans.set(canon, true);
      continue;
    }

    if (strSet.has(canon) || multiSet.has(canon)) {
      const value = inlineVal !== undefined ? inlineVal : readNextValue(args, i, rawKey);
      if (inlineVal === undefined) {
        i += 1;
      }
      if (multiSet.has(canon)) {
        const list = multiples.get(canon) ?? [];
        list.push(value);
        multiples.set(canon, list);
      } else {
        strings.set(canon, value);
      }
      continue;
    }

    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Unknown option '${echoArg(rawKey)}' for '${commandLabel}'.`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        hint: `Run 'pob2 help ${commandLabel}' to see supported flags.`,
      },
    );
  }

  const maxPositionals = spec.positionals ?? 0;
  if (positionals.length > maxPositionals) {
    const allowed =
      maxPositionals === 0
        ? "takes no positional arguments"
        : `takes at most ${maxPositionals} positional argument${maxPositionals === 1 ? "" : "s"}`;
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `'${commandLabel}' ${allowed}; got: ${positionals.map(echoArg).join(" ")}`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        hint: `Run 'pob2 help ${commandLabel}' to see its usage; values go after their flag.`,
      },
    );
  }

  return { booleans, strings, multiples, positionals };
}

export function parseIntFlag(
  raw: string | undefined,
  flagName: string,
  opts?: { readonly min?: number; readonly max?: number; readonly fallback?: number },
): number | undefined {
  if (raw === undefined) {
    return opts?.fallback;
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Option '${flagName}' requires an integer value (got '${echoArg(raw)}').`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const val = Number.parseInt(trimmed, 10);
  if (opts?.min !== undefined && val < opts.min) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Option '${flagName}' must be >= ${opts.min} (got ${val}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (opts?.max !== undefined && val > opts.max) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Option '${flagName}' must be <= ${opts.max} (got ${val}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return val;
}

export function parseFloatFlag(
  raw: string | undefined,
  flagName: string,
  opts?: { readonly min?: number; readonly fallback?: number },
): number | undefined {
  if (raw === undefined) {
    return opts?.fallback;
  }
  const val = Number(raw.trim());
  if (!Number.isFinite(val)) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Option '${flagName}' requires a finite numeric value (got '${echoArg(raw)}').`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (opts?.min !== undefined && val < opts.min) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Option '${flagName}' must be >= ${opts.min} (got ${val}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return val;
}

/**
 * Resolve daemon target build slot:
 * explicit `--target` / `--slot` flag -> `POB2_SLOT` env var -> default `"main"`.
 */
export function resolveTargetSlot(
  explicitSlot: string | undefined,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
  if (explicitSlot !== undefined && explicitSlot.trim().length > 0) {
    return normalizeSlotName(explicitSlot);
  }
  const envSlot = env[POB2_ENV_KEYS.SLOT];
  if (envSlot !== undefined && envSlot.trim().length > 0) {
    return normalizeSlotName(envSlot);
  }
  return normalizeSlotName(undefined);
}
