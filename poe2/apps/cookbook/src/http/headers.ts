// SPDX-License-Identifier: GPL-3.0-only
import type { ServerResponse } from "node:http";

/**
 * Strict zero-external-origin Content Security Policy applied to every response.
 * Zero Cloudflare Turnstile, zero CDN fonts/scripts, zero inline script execution.
 */
export const COOKBOOK_CSP_HEADER =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; connect-src 'self'" as const;

export const COOKBOOK_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": COOKBOOK_CSP_HEADER,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
} as const;

export function applySecurityHeaders(res: ServerResponse): void {
  for (const [key, value] of Object.entries(COOKBOOK_SECURITY_HEADERS)) {
    res.setHeader(key, value);
  }
}

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  applySecurityHeaders(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (extraHeaders !== undefined) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  const body = JSON.stringify(payload);
  res.writeHead(statusCode);
  res.end(body);
}

export function sendHtml(
  res: ServerResponse,
  statusCode: number,
  html: string,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  applySecurityHeaders(res);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (extraHeaders !== undefined) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.writeHead(statusCode);
  res.end(html);
}
