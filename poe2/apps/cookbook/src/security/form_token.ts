// SPDX-License-Identifier: GPL-3.0-only
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const MAX_TOKEN_LENGTH = 512;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const NONCE_HEX_RE = /^[0-9a-f]{24}$/;
const MAX_FUTURE_SKEW_MS = 5_000;
const DEFAULT_MAX_TRACKED_NONCES = 10_000;

export type FormTokenMode = "web_form" | "cli_prefill";

const FormTokenPayloadSchema = z
  .object({
    iat: z.number().int().nonnegative(),
    nonce: z.string().regex(NONCE_HEX_RE),
    mode: z.enum(["web_form", "cli_prefill"]).optional(),
  })
  .strict();

export type FormTokenRejectReason = "missing" | "malformed" | "expired" | "too_fast" | "replayed";

export type FormTokenVerifyResult =
  | {
      readonly ok: true;
      readonly nonce: string;
      readonly iat: number;
      readonly expiresAt: number;
      readonly mode: FormTokenMode;
    }
  | {
      readonly ok: false;
      readonly reason: FormTokenRejectReason;
      readonly retryAfterSec?: number | undefined;
    };

export interface FormTokenManagerOptions {
  readonly secret: Buffer;
  readonly minFillMs: number;
  readonly tokenTtlMs: number;
  readonly maxTrackedNonces?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export class FormTokenManager {
  private readonly secret: Buffer;
  private readonly minFillMs: number;
  private readonly tokenTtlMs: number;
  private readonly maxTrackedNonces: number;
  private readonly now: () => number;
  /** nonce -> expiry timestamp (ms). Insertion order tracks oldest first for bounded eviction. */
  private readonly consumedNonces = new Map<string, number>();

  constructor(options: FormTokenManagerOptions) {
    if (options.secret.byteLength < 16) {
      throw new Error("Form token secret must be at least 16 bytes.");
    }
    this.secret = Buffer.from(options.secret);
    this.minFillMs = Math.max(0, options.minFillMs);
    this.tokenTtlMs = Math.max(1_000, options.tokenTtlMs);
    this.maxTrackedNonces = Math.max(64, options.maxTrackedNonces ?? DEFAULT_MAX_TRACKED_NONCES);
    this.now = options.now ?? (() => Date.now());
  }

  private sign(payloadB64: string): Buffer {
    return createHmac("sha256", this.secret).update(payloadB64, "ascii").digest();
  }

  private prune(currentNow: number): void {
    for (const [nonce, expiresAt] of this.consumedNonces) {
      if (expiresAt <= currentNow) {
        this.consumedNonces.delete(nonce);
      }
    }
    while (this.consumedNonces.size > this.maxTrackedNonces) {
      const oldestKey = this.consumedNonces.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.consumedNonces.delete(oldestKey);
    }
  }

  issue(mode: FormTokenMode = "web_form"): string {
    const payload = {
      iat: Math.floor(this.now()),
      nonce: randomBytes(12).toString("hex"),
      mode,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const sigB64 = this.sign(payloadB64).toString("base64url");
    return `${payloadB64}.${sigB64}`;
  }

  verify(rawToken: string | undefined): FormTokenVerifyResult {
    if (rawToken === undefined || rawToken.trim().length === 0) {
      return { ok: false, reason: "missing" };
    }
    const token = rawToken.trim();
    if (token.length > MAX_TOKEN_LENGTH) {
      return { ok: false, reason: "malformed" };
    }
    const dotIdx = token.indexOf(".");
    if (dotIdx <= 0 || dotIdx === token.length - 1 || token.indexOf(".", dotIdx + 1) !== -1) {
      return { ok: false, reason: "malformed" };
    }
    const payloadB64 = token.slice(0, dotIdx);
    const sigB64 = token.slice(dotIdx + 1);
    if (!BASE64URL_RE.test(payloadB64) || !BASE64URL_RE.test(sigB64)) {
      return { ok: false, reason: "malformed" };
    }

    const expectedSig = this.sign(payloadB64);
    const actualSig = Buffer.from(sigB64, "base64url");
    if (
      actualSig.byteLength !== expectedSig.byteLength ||
      !timingSafeEqual(actualSig, expectedSig)
    ) {
      return { ok: false, reason: "malformed" };
    }

    let parsedJson: unknown;
    try {
      const decoded = Buffer.from(payloadB64, "base64url").toString("utf8");
      parsedJson = JSON.parse(decoded);
    } catch {
      return { ok: false, reason: "malformed" };
    }

    const parsed = FormTokenPayloadSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return { ok: false, reason: "malformed" };
    }

    const currentNow = this.now();
    this.prune(currentNow);

    const { iat, nonce, mode } = parsed.data;
    if (this.consumedNonces.has(nonce)) {
      return { ok: false, reason: "replayed" };
    }

    if (iat > currentNow + MAX_FUTURE_SKEW_MS) {
      return { ok: false, reason: "malformed" };
    }

    const elapsed = currentNow - iat;
    if (elapsed > this.tokenTtlMs) {
      return { ok: false, reason: "expired" };
    }

    if (elapsed < this.minFillMs) {
      const remainingMs = Math.max(1_000, this.minFillMs - elapsed);
      return {
        ok: false,
        reason: "too_fast",
        retryAfterSec: Math.ceil(remainingMs / 1_000),
      };
    }

    return {
      ok: true,
      nonce,
      iat,
      expiresAt: iat + this.tokenTtlMs,
      mode: mode ?? "web_form",
    };
  }

  consume(nonce: string, expiresAt: number): boolean {
    const currentNow = this.now();
    this.prune(currentNow);
    if (this.consumedNonces.has(nonce)) {
      return false;
    }
    this.consumedNonces.set(nonce, expiresAt);
    this.prune(currentNow);
    return true;
  }

  get trackedNonceCount(): number {
    return this.consumedNonces.size;
  }
}
