// SPDX-License-Identifier: GPL-3.0-only
import type { IncomingHttpHeaders } from "node:http";
import { isIP } from "node:net";

const MAX_IP_HEADER_LEN = 64;
const IPV4_MAPPED_PREFIX = "::ffff:";

function normalizeIp(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower.startsWith(IPV4_MAPPED_PREFIX)) {
    const candidate = lower.slice(IPV4_MAPPED_PREFIX.length);
    if (isIP(candidate) === 4) {
      return candidate;
    }
  }
  return lower;
}

export function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (remoteAddress === undefined) {
    return false;
  }
  const normalized = normalizeIp(remoteAddress);
  return normalized === "127.0.0.1" || normalized === "::1";
}

/**
 * Validates and normalizes a raw IP literal (IPv4 or IPv6).
 * Rejects control characters, whitespace padding abuse, ports, comma lists, and malformed values.
 */
export function parseValidIpLiteral(raw: string | undefined): string | null {
  if (raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_IP_HEADER_LEN) {
    return null;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return null;
    }
  }
  const normalized = normalizeIp(trimmed);
  if (isIP(normalized) === 0) {
    return null;
  }
  return normalized;
}

export interface ClientIpResolutionInput {
  readonly remoteAddress: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly trustCfProxy: boolean;
}

export interface ClientIpResolution {
  readonly ip: string;
  /** True when `trustCfProxy` is enabled on a loopback peer but no valid `CF-Connecting-IP` was present. */
  readonly loopbackFallback: boolean;
}

/**
 * Resolves the effective client IP for rate limiting along with proxy fallback telemetry.
 *
 * Security invariant: `CF-Connecting-IP` is honored ONLY when `trustCfProxy` is true AND
 * the underlying TCP peer (`remoteAddress`) is a loopback address (`127.0.0.1`, `::1`,
 * or `::ffff:127.0.0.1`). Direct non-loopback peers can NEVER spoof `CF-Connecting-IP`.
 */
export function resolveClientIpDetailed(input: ClientIpResolutionInput): ClientIpResolution {
  if (input.trustCfProxy && isLoopbackAddress(input.remoteAddress)) {
    const rawHeader = input.headers["cf-connecting-ip"];
    if (typeof rawHeader === "string") {
      const parsed = parseValidIpLiteral(rawHeader);
      if (parsed !== null) {
        return { ip: parsed, loopbackFallback: false };
      }
    }
    const fallback = parseValidIpLiteral(input.remoteAddress);
    return { ip: fallback ?? "unknown", loopbackFallback: true };
  }
  const fallback = parseValidIpLiteral(input.remoteAddress);
  return { ip: fallback ?? "unknown", loopbackFallback: false };
}

/**
 * Resolves the effective client IP for rate limiting.
 */
export function resolveClientIp(input: ClientIpResolutionInput): string {
  return resolveClientIpDetailed(input).ip;
}
