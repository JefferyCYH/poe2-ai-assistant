// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, isLoopbackHost } from "@pob4agents/core";
import {
  DEFAULT_MCP_MAX_DCR_CLIENTS,
  DEFAULT_MCP_RATE_LIMIT_DCR_PER_HOUR,
  DEFAULT_MCP_RATE_LIMIT_OAUTH_PER_MIN,
  nonEmptyEnv,
  normalizeMcpServerTitle,
  resolveBoundedInt,
  resolveMcpServerIdentity,
} from "../config.js";

export interface UpstreamProviderCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface OAuthServerConfig {
  readonly publicUrl: string;
  readonly issuer: string;
  readonly resource: string;
  readonly resourceName: string;
  readonly resourceMetadataUrl: string;
  readonly github: UpstreamProviderCredentials | undefined;
  readonly google: UpstreamProviderCredentials | undefined;
  readonly allowedUsers: readonly string[];
  readonly maxDcrClients: number;
  readonly rateLimitDcrPerHour: number;
  readonly rateLimitOAuthPerMin: number;
  readonly allowHttpLoopback: boolean;
}

export interface OAuthServerConfigOverrides {
  readonly publicUrl?: string | undefined;
  readonly resourceName?: string | undefined;
  readonly github?: UpstreamProviderCredentials | undefined;
  readonly google?: UpstreamProviderCredentials | undefined;
  readonly allowedUsers?: readonly string[] | undefined;
  readonly maxDcrClients?: number | undefined;
  readonly rateLimitDcrPerHour?: number | undefined;
  readonly rateLimitOAuthPerMin?: number | undefined;
  readonly allowHttpLoopback?: boolean | undefined;
}

/**
 * Validate and normalize canonical `POB2_MCP_PUBLIC_URL` for OAuth 2.1 `issuer` and
 * RFC 9728 `resource`. Production strictly requires `https://`; `http://` is permitted
 * only for explicit loopback testing.
 */
export function validateOAuthPublicUrl(rawUrl: string, allowHttpLoopback: boolean): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "POB2_MCP_PUBLIC_URL must be a valid URL.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "POB2_MCP_PUBLIC_URL must not contain userinfo credentials.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "POB2_MCP_PUBLIC_URL must not contain query parameters or fragments.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "POB2_MCP_PUBLIC_URL must be a root origin without a subpath (e.g. https://mcp.example.com).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (parsed.protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }
  if (parsed.protocol === "http:" && allowHttpLoopback && isLoopbackHost(parsed.hostname)) {
    return parsed.toString().replace(/\/+$/, "");
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    "POB2_MCP_PUBLIC_URL must use https:// in production (http:// is allowed only for explicit loopback tests).",
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

function parseProviderCredentials(
  name: string,
  override: UpstreamProviderCredentials | undefined,
  envId: string | undefined,
  envSecret: string | undefined,
): UpstreamProviderCredentials | undefined {
  if (override !== undefined) {
    const clientId = override.clientId.trim();
    const clientSecret = override.clientSecret.trim();
    if (clientId.length === 0 || clientSecret.length === 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `${name} OAuth requires both clientId and clientSecret.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    return { clientId, clientSecret };
  }
  const clientId = nonEmptyEnv(envId);
  const clientSecret = nonEmptyEnv(envSecret);
  if (clientId === undefined && clientSecret === undefined) {
    return undefined;
  }
  if (clientId === undefined || clientSecret === undefined) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `${name} OAuth configuration is incomplete: both CLIENT_ID and CLIENT_SECRET are required.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return { clientId, clientSecret };
}

function parseAllowedUsers(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim().length === 0) {
    return [];
  }
  const entries = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "POB2_MCP_ALLOWED_USERS was provided but contains no valid user entries (refusing to fall open).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return entries;
}

function parseAllowedUsersOverride(entries: readonly string[]): readonly string[] {
  const normalized = entries
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  if (entries.length > 0 && normalized.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "allowedUsers override was provided but contains no valid user entries (refusing to fall open).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return normalized;
}

/**
 * Load optional OAuth 2.1 configuration.
 * Returns `null` when neither GitHub nor Google upstream OAuth is configured.
 * Throws `POE2-INVALID-ARGS` if an upstream provider is configured without a valid `publicUrl`.
 */
export function loadOAuthServerConfig(
  overrides: OAuthServerConfigOverrides = {},
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): OAuthServerConfig | null {
  const github = parseProviderCredentials(
    "GitHub",
    overrides.github,
    env.POB2_MCP_GITHUB_CLIENT_ID,
    env.POB2_MCP_GITHUB_CLIENT_SECRET,
  );
  const google = parseProviderCredentials(
    "Google",
    overrides.google,
    env.POB2_MCP_GOOGLE_CLIENT_ID,
    env.POB2_MCP_GOOGLE_CLIENT_SECRET,
  );

  if (github === undefined && google === undefined) {
    return null;
  }

  const rawPublicUrl = nonEmptyEnv(overrides.publicUrl) ?? nonEmptyEnv(env.POB2_MCP_PUBLIC_URL);
  if (rawPublicUrl === undefined) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "POB2_MCP_PUBLIC_URL is required when GitHub or Google OAuth is enabled.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const allowHttpLoopback = overrides.allowHttpLoopback === true;
  const publicUrl = validateOAuthPublicUrl(rawPublicUrl, allowHttpLoopback);
  const allowedUsers =
    overrides.allowedUsers !== undefined
      ? parseAllowedUsersOverride(overrides.allowedUsers)
      : parseAllowedUsers(env.POB2_MCP_ALLOWED_USERS);
  const resourceName =
    overrides.resourceName !== undefined
      ? normalizeMcpServerTitle(overrides.resourceName, "", "resourceName", {
          allowBlankFallback: false,
        })
      : resolveMcpServerIdentity({}, env).serverTitle;

  return {
    publicUrl,
    issuer: publicUrl,
    resource: `${publicUrl}/mcp`,
    resourceName,
    resourceMetadataUrl: `${publicUrl}/.well-known/oauth-protected-resource/mcp`,
    github,
    google,
    allowedUsers,
    maxDcrClients: resolveBoundedInt(
      overrides.maxDcrClients,
      env.POB2_MCP_MAX_DCR_CLIENTS,
      "POB2_MCP_MAX_DCR_CLIENTS",
      DEFAULT_MCP_MAX_DCR_CLIENTS,
      { min: 1, max: 50_000 },
    ),
    rateLimitDcrPerHour: resolveBoundedInt(
      overrides.rateLimitDcrPerHour,
      env.POB2_MCP_RATE_LIMIT_DCR_PER_HOUR,
      "POB2_MCP_RATE_LIMIT_DCR_PER_HOUR",
      DEFAULT_MCP_RATE_LIMIT_DCR_PER_HOUR,
      { min: 1, max: 1_000 },
    ),
    rateLimitOAuthPerMin: resolveBoundedInt(
      overrides.rateLimitOAuthPerMin,
      env.POB2_MCP_RATE_LIMIT_OAUTH_PER_MIN,
      "POB2_MCP_RATE_LIMIT_OAUTH_PER_MIN",
      DEFAULT_MCP_RATE_LIMIT_OAUTH_PER_MIN,
      { min: 1, max: 10_000 },
    ),
    allowHttpLoopback,
  };
}
