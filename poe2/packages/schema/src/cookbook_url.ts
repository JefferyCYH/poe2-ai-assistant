// SPDX-License-Identifier: GPL-3.0-only

/** Low-quality secondary guide-farm domains that cannot stand alone as cookbook provenance. */
export const COOKBOOK_GUIDE_FARM_DOMAINS: readonly string[] = [
  "fextralife.com",
  "mobalytics.gg",
  "icy-veins.com",
  "game8.co",
  "gamerant.com",
  "thegamer.com",
  "dexerto.com",
  "sportskeeda.com",
  "dualshockers.com",
  "ign.com",
  "pcgamer.com",
  "rockpapershotgun.com",
] as const;

export const COOKBOOK_EVIDENCE_URL_MAX_CHARS = 500 as const;

const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALPHA_RE = /[a-z]/;
const DIGITS_RE = /^\d+$/;

export type EvidenceUrlValidationResult =
  | {
      readonly ok: true;
      readonly normalizedUrl: string;
      readonly hostname: string;
    }
  | {
      readonly ok: false;
      readonly denylisted: boolean;
      readonly reason: string;
    };

function codepointLength(value: string): number {
  let count = 0;
  for (const _ch of value) {
    count += 1;
  }
  return count;
}

function stripTrailingDots(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 46) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

function hasControlOrWhitespace(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      code <= 0x20 ||
      code === 0x7f ||
      (code >= 0x80 && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029
    ) {
      return true;
    }
  }
  return /\s/.test(text);
}

/**
 * Returns `true` when a normalized lowercased hostname matches or is a subdomain of a
 * denylisted secondary guide-farm domain (exact or subdomain suffix match, never substring).
 */
export function isGuideFarmHost(hostname: string): boolean {
  const normalized = stripTrailingDots(hostname.trim().toLowerCase());
  if (normalized.length === 0) {
    return false;
  }
  for (const blocked of COOKBOOK_GUIDE_FARM_DOMAINS) {
    if (normalized === blocked || normalized.endsWith(`.${blocked}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Pure ES2023 RFC 3986 strict `https://` URL validator with parsed hostname denylist check.
 * Rejects non-HTTPS schemes, embedded credentials (`user:pass@`), whitespace, backslashes,
 * bare IP literals, malformed hostnames/ports, and denylisted secondary guide-farm domains.
 */
export function validateCookbookEvidenceUrl(rawUrl: string): EvidenceUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return { ok: false, denylisted: false, reason: "evidence_url must not be empty." };
  }
  if (codepointLength(trimmed) > COOKBOOK_EVIDENCE_URL_MAX_CHARS) {
    return {
      ok: false,
      denylisted: false,
      reason: `evidence_url exceeds ${COOKBOOK_EVIDENCE_URL_MAX_CHARS} characters.`,
    };
  }
  if (hasControlOrWhitespace(trimmed)) {
    return {
      ok: false,
      denylisted: false,
      reason: "evidence_url must not contain whitespace or control characters.",
    };
  }
  if (trimmed.includes("\\")) {
    return {
      ok: false,
      denylisted: false,
      reason: "evidence_url must not contain backslashes.",
    };
  }
  if (!trimmed.toLowerCase().startsWith("https://")) {
    return {
      ok: false,
      denylisted: false,
      reason: "evidence_url must use the https:// scheme.",
    };
  }

  const afterScheme = trimmed.slice("https://".length);
  let authorityEnd = afterScheme.length;
  for (let i = 0; i < afterScheme.length; i += 1) {
    const ch = afterScheme.charCodeAt(i);
    if (ch === 47 || ch === 63 || ch === 35) {
      authorityEnd = i;
      break;
    }
  }
  const authority = afterScheme.slice(0, authorityEnd);
  if (authority.length === 0) {
    return { ok: false, denylisted: false, reason: "evidence_url is missing a hostname." };
  }
  if (authority.includes("@")) {
    return {
      ok: false,
      denylisted: false,
      reason: "evidence_url must not contain embedded userinfo credentials.",
    };
  }

  const colonIdx = authority.indexOf(":");
  if (colonIdx >= 0 && authority.indexOf(":", colonIdx + 1) >= 0) {
    return { ok: false, denylisted: false, reason: "evidence_url has an invalid authority." };
  }
  const rawHost = colonIdx >= 0 ? authority.slice(0, colonIdx) : authority;
  if (colonIdx >= 0) {
    const portStr = authority.slice(colonIdx + 1);
    if (!DIGITS_RE.test(portStr)) {
      return { ok: false, denylisted: false, reason: "evidence_url has an invalid port." };
    }
    const portNum = Number.parseInt(portStr, 10);
    if (!Number.isSafeInteger(portNum) || portNum < 1 || portNum > 65_535) {
      return { ok: false, denylisted: false, reason: "evidence_url port must be 1..65535." };
    }
  }

  const hostname = stripTrailingDots(rawHost.toLowerCase());
  if (hostname.length === 0 || hostname.length > 253 || !hostname.includes(".")) {
    return { ok: false, denylisted: false, reason: "evidence_url must specify a valid domain." };
  }
  const labels = hostname.split(".");
  for (const label of labels) {
    if (!HOST_LABEL_RE.test(label)) {
      return { ok: false, denylisted: false, reason: "evidence_url contains an invalid hostname." };
    }
  }
  const tld = labels[labels.length - 1] ?? "";
  if (!ALPHA_RE.test(tld)) {
    return {
      ok: false,
      denylisted: false,
      reason: "evidence_url must use a public domain name, not a bare IP literal.",
    };
  }

  if (isGuideFarmHost(hostname)) {
    return {
      ok: false,
      denylisted: true,
      reason: `Domain '${hostname}' is on the secondary guide-farm denylist. Provide primary in-game test, video, PoE2 Wiki, Reddit, or PoB2 Lua evidence instead.`,
    };
  }

  return {
    ok: true,
    normalizedUrl: `https://${afterScheme}`,
    hostname,
  };
}
