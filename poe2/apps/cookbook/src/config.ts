// SPDX-License-Identifier: GPL-3.0-only
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, EXIT_CODES, isTruthyEnv } from "@pob4agents/core";
import { isValidGithubRepoSlug } from "./submissions/github_bridge.js";

export const COOKBOOK_SERVICE_NAME = "pob2-cookbook" as const;
export const DEFAULT_COOKBOOK_HOST = "127.0.0.1" as const;
export const DEFAULT_COOKBOOK_PORT = 38421 as const;
export const DEFAULT_MIN_FILL_MS = 3_000 as const;
export const DEFAULT_TOKEN_TTL_MS = 7_200_000 as const;
export const DEFAULT_IP_HOURLY_LIMIT = 5 as const;
export const DEFAULT_IP_DAILY_LIMIT = 15 as const;
export const DEFAULT_AGENT_HOURLY_LIMIT = 2 as const;
export const DEFAULT_AGENT_DAILY_LIMIT = 3 as const;
export const DEFAULT_GLOBAL_HOURLY_LIMIT = 30 as const;
export const DEFAULT_POST_IP_HOURLY_LIMIT = 30 as const;
export const DEFAULT_POST_GLOBAL_HOURLY_LIMIT = 120 as const;
export const DEFAULT_MAX_CONNECTIONS = 64 as const;
export const DEFAULT_GITHUB_REPO = "exilemoulei/pob4agents" as const;
export const DEFAULT_COOKBOOK_PATCH = "1.0.0" as const;

export interface CookbookServerConfig {
  readonly host: string;
  readonly port: number;
  readonly entriesDir: string;
  readonly dataDir: string;
  readonly trustCfProxy: boolean;
  readonly formSecret: Buffer;
  readonly minFillMs: number;
  readonly tokenTtlMs: number;
  readonly ipHourlyLimit: number;
  readonly ipDailyLimit: number;
  readonly agentHourlyLimit: number;
  readonly agentDailyLimit: number;
  readonly globalHourlyLimit: number;
  readonly postIpHourlyLimit: number;
  readonly postGlobalHourlyLimit: number;
  readonly maxConnections: number;
  readonly agentToken: string | undefined;
  readonly githubToken: string | undefined;
  readonly githubRepo: string;
  readonly githubApiBaseUrl: string | undefined;
  readonly githubTimeoutMs: number | undefined;
  readonly exposeIssueUrl: boolean;
  readonly defaultPatch: string;
}

export interface CookbookServerConfigOverrides {
  readonly host?: string | undefined;
  readonly port?: number | undefined;
  readonly entriesDir?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly trustCfProxy?: boolean | undefined;
  readonly formSecret?: Buffer | string | undefined;
  readonly minFillMs?: number | undefined;
  readonly tokenTtlMs?: number | undefined;
  readonly ipHourlyLimit?: number | undefined;
  readonly ipDailyLimit?: number | undefined;
  readonly agentHourlyLimit?: number | undefined;
  readonly agentDailyLimit?: number | undefined;
  readonly globalHourlyLimit?: number | undefined;
  readonly postIpHourlyLimit?: number | undefined;
  readonly postGlobalHourlyLimit?: number | undefined;
  readonly maxConnections?: number | undefined;
  readonly agentToken?: string | undefined;
  readonly githubToken?: string | undefined;
  readonly githubRepo?: string | undefined;
  readonly githubApiBaseUrl?: string | undefined;
  readonly githubTimeoutMs?: number | undefined;
  readonly exposeIssueUrl?: boolean | undefined;
  readonly defaultPatch?: string | undefined;
}

function invalidConfig(message: string): AppError {
  return new AppError("POE2-INVALID-ARGS", "InvalidArgs", message, {
    exitCode: EXIT_CODES.INVALID_ARGS,
  });
}

function parseEnvInt(
  raw: string | undefined,
  name: string,
  fallback: number,
  bounds: { readonly min: number; readonly max: number },
): number {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw invalidConfig(`Environment variable ${name} must be an integer.`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < bounds.min || parsed > bounds.max) {
    throw invalidConfig(
      `Environment variable ${name} must be between ${bounds.min} and ${bounds.max}.`,
    );
  }
  return parsed;
}

function parseBoolWithDefaultTrue(raw: string | undefined): boolean {
  if (raw === undefined || raw.trim().length === 0) {
    return true;
  }
  const lower = raw.trim().toLowerCase();
  if (lower === "0" || lower === "false" || lower === "no" || lower === "off") {
    return false;
  }
  return isTruthyEnv(raw);
}

function resolveDefaultEntriesDir(cwd: string): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(moduleDir, "..", "..", "..", "..", "cookbook", "entries"),
    path.resolve(moduleDir, "..", "..", "..", "cookbook", "entries"),
    path.resolve(cwd, "cookbook", "entries"),
    path.resolve(cwd, "poe2", "cookbook", "entries"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  throw invalidConfig(
    "Unable to locate PoE2 cookbook entries directory. Set POB2_COOKBOOK_ENTRIES_DIR explicitly.",
  );
}

function resolveDefaultDataDir(env: NodeJS.ProcessEnv): string {
  const xdgState = env.XDG_STATE_HOME?.trim();
  if (xdgState !== undefined && xdgState.length > 0) {
    return path.join(xdgState, "pob4agents2-cookbook");
  }
  const localAppData = env.LOCALAPPDATA?.trim();
  if (localAppData !== undefined && localAppData.length > 0) {
    return path.join(localAppData, "pob4agents2-cookbook");
  }
  return path.join(os.tmpdir(), "pob4agents2-cookbook");
}

function parseFormSecret(raw: Buffer | string | undefined): Buffer {
  if (raw === undefined) {
    return randomBytes(32);
  }
  if (Buffer.isBuffer(raw)) {
    if (raw.byteLength < 16) {
      throw invalidConfig("POB2_COOKBOOK_FORM_SECRET must be at least 16 bytes.");
    }
    return Buffer.from(raw);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return randomBytes(32);
  }
  const buf = Buffer.from(trimmed, "utf8");
  if (buf.byteLength < 16) {
    throw invalidConfig("POB2_COOKBOOK_FORM_SECRET must be at least 16 bytes.");
  }
  return buf;
}

export function loadCookbookServerConfig(
  overrides: CookbookServerConfigOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): CookbookServerConfig {
  const host = (overrides.host ?? env.POB2_COOKBOOK_HOST ?? DEFAULT_COOKBOOK_HOST).trim();
  if (host.length === 0) {
    throw invalidConfig("POB2_COOKBOOK_HOST must be non-empty.");
  }

  const port =
    overrides.port ??
    parseEnvInt(env.POB2_COOKBOOK_PORT, "POB2_COOKBOOK_PORT", DEFAULT_COOKBOOK_PORT, {
      min: 0,
      max: 65_535,
    });

  const envEntries = env.POB2_COOKBOOK_ENTRIES_DIR?.trim();
  const entriesDir =
    overrides.entriesDir !== undefined
      ? path.resolve(overrides.entriesDir)
      : envEntries !== undefined && envEntries.length > 0
        ? path.resolve(envEntries)
        : resolveDefaultEntriesDir(cwd);

  if (!fs.existsSync(entriesDir) || !fs.statSync(entriesDir).isDirectory()) {
    throw invalidConfig(
      `POB2_COOKBOOK_ENTRIES_DIR does not exist or is not a directory: ${entriesDir}`,
    );
  }

  const envDataDir = env.POB2_COOKBOOK_DATA_DIR?.trim();
  const dataDir =
    overrides.dataDir !== undefined
      ? path.resolve(overrides.dataDir)
      : envDataDir !== undefined && envDataDir.length > 0
        ? path.resolve(envDataDir)
        : resolveDefaultDataDir(env);

  const trustCfProxy = overrides.trustCfProxy ?? isTruthyEnv(env.POB2_COOKBOOK_TRUST_CF_PROXY);

  const formSecret = parseFormSecret(overrides.formSecret ?? env.POB2_COOKBOOK_FORM_SECRET);

  const minFillMs =
    overrides.minFillMs ??
    parseEnvInt(env.POB2_COOKBOOK_MIN_FILL_MS, "POB2_COOKBOOK_MIN_FILL_MS", DEFAULT_MIN_FILL_MS, {
      min: 0,
      max: 600_000,
    });

  const tokenTtlMs =
    overrides.tokenTtlMs ??
    parseEnvInt(
      env.POB2_COOKBOOK_TOKEN_TTL_MS,
      "POB2_COOKBOOK_TOKEN_TTL_MS",
      DEFAULT_TOKEN_TTL_MS,
      {
        min: 1_000,
        max: 86_400_000,
      },
    );

  const ipHourlyLimit =
    overrides.ipHourlyLimit ??
    parseEnvInt(
      env.POB2_COOKBOOK_IP_HOURLY_LIMIT,
      "POB2_COOKBOOK_IP_HOURLY_LIMIT",
      DEFAULT_IP_HOURLY_LIMIT,
      { min: 1, max: 10_000 },
    );

  const ipDailyLimit =
    overrides.ipDailyLimit ??
    parseEnvInt(
      env.POB2_COOKBOOK_IP_DAILY_LIMIT,
      "POB2_COOKBOOK_IP_DAILY_LIMIT",
      DEFAULT_IP_DAILY_LIMIT,
      { min: 1, max: 100_000 },
    );

  const agentHourlyLimit =
    overrides.agentHourlyLimit ??
    parseEnvInt(
      env.POB2_COOKBOOK_AGENT_HOURLY_LIMIT,
      "POB2_COOKBOOK_AGENT_HOURLY_LIMIT",
      DEFAULT_AGENT_HOURLY_LIMIT,
      { min: 1, max: 10_000 },
    );

  const agentDailyLimit =
    overrides.agentDailyLimit ??
    parseEnvInt(
      env.POB2_COOKBOOK_AGENT_DAILY_LIMIT,
      "POB2_COOKBOOK_AGENT_DAILY_LIMIT",
      DEFAULT_AGENT_DAILY_LIMIT,
      { min: 1, max: 100_000 },
    );

  const globalHourlyLimit =
    overrides.globalHourlyLimit ??
    parseEnvInt(
      env.POB2_COOKBOOK_GLOBAL_HOURLY_LIMIT,
      "POB2_COOKBOOK_GLOBAL_HOURLY_LIMIT",
      DEFAULT_GLOBAL_HOURLY_LIMIT,
      { min: 1, max: 100_000 },
    );

  const postIpHourlyLimit =
    overrides.postIpHourlyLimit ??
    parseEnvInt(
      env.POB2_COOKBOOK_POST_IP_HOURLY_LIMIT,
      "POB2_COOKBOOK_POST_IP_HOURLY_LIMIT",
      DEFAULT_POST_IP_HOURLY_LIMIT,
      { min: 1, max: 100_000 },
    );

  const postGlobalHourlyLimit =
    overrides.postGlobalHourlyLimit ??
    parseEnvInt(
      env.POB2_COOKBOOK_POST_GLOBAL_HOURLY_LIMIT,
      "POB2_COOKBOOK_POST_GLOBAL_HOURLY_LIMIT",
      DEFAULT_POST_GLOBAL_HOURLY_LIMIT,
      { min: 1, max: 1_000_000 },
    );

  const maxConnections =
    overrides.maxConnections ??
    parseEnvInt(
      env.POB2_COOKBOOK_MAX_CONNECTIONS,
      "POB2_COOKBOOK_MAX_CONNECTIONS",
      DEFAULT_MAX_CONNECTIONS,
      { min: 1, max: 10_000 },
    );

  const rawAgentToken = overrides.agentToken ?? env.POB2_COOKBOOK_AGENT_TOKEN;
  const agentToken =
    rawAgentToken !== undefined && rawAgentToken.trim().length > 0
      ? rawAgentToken.trim()
      : undefined;

  const rawToken = overrides.githubToken ?? env.POB2_COOKBOOK_GITHUB_TOKEN;
  const githubToken =
    rawToken !== undefined && rawToken.trim().length > 0 ? rawToken.trim() : undefined;

  const githubRepo = (
    overrides.githubRepo ??
    env.POB2_COOKBOOK_GITHUB_REPO ??
    DEFAULT_GITHUB_REPO
  ).trim();
  if (!isValidGithubRepoSlug(githubRepo)) {
    throw invalidConfig("POB2_COOKBOOK_GITHUB_REPO must be in 'owner/repo' format.");
  }

  const exposeIssueUrl =
    overrides.exposeIssueUrl ?? parseBoolWithDefaultTrue(env.POB2_COOKBOOK_EXPOSE_ISSUE_URL);

  const defaultPatch = (
    overrides.defaultPatch ??
    env.POB2_COOKBOOK_DEFAULT_PATCH ??
    DEFAULT_COOKBOOK_PATCH
  ).trim();
  if (defaultPatch.length === 0 || defaultPatch.length > 32) {
    throw invalidConfig("POB2_COOKBOOK_DEFAULT_PATCH must be 1..32 characters.");
  }

  return {
    host,
    port,
    entriesDir,
    dataDir,
    trustCfProxy,
    formSecret,
    minFillMs,
    tokenTtlMs,
    ipHourlyLimit,
    ipDailyLimit,
    agentHourlyLimit,
    agentDailyLimit,
    globalHourlyLimit,
    postIpHourlyLimit,
    postGlobalHourlyLimit,
    maxConnections,
    agentToken,
    githubToken,
    githubRepo,
    githubApiBaseUrl: overrides.githubApiBaseUrl,
    githubTimeoutMs: overrides.githubTimeoutMs,
    exposeIssueUrl,
    defaultPatch,
  };
}
