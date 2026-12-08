// SPDX-License-Identifier: GPL-3.0-only
import type { CookbookSubmissionV2 } from "@pob4agents/schema";
import { encodeUtf8 } from "../share_codec.js";
import {
  type CookbookOverlapCandidate,
  type CookbookSubmissionValidationResult,
  validateCookbookSubmissionV2,
} from "./cookbook_submission.js";

export const COOKBOOK_PREFILL_MAX_CHARS = 6_144 as const;

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE64URL_STRICT_RE = /^[A-Za-z0-9_-]+={0,2}$/;
const BASE64URL_DECODE_TABLE = buildBase64UrlDecodeTable();

function buildBase64UrlDecodeTable(): Int16Array {
  const table = new Int16Array(128);
  table.fill(-1);
  for (let i = 0; i < BASE64URL_ALPHABET.length; i += 1) {
    table[BASE64URL_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
}

export type CookbookPrefillEncodeResult =
  | {
      readonly ok: true;
      readonly encoded: string;
      readonly data: CookbookSubmissionV2;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly fieldErrors?: Readonly<Record<string, readonly string[]>> | undefined;
      readonly formErrors?: readonly string[] | undefined;
    };

function encodeBase64UrlNoPad(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] ?? 0;
    const hasB1 = i + 1 < len;
    const hasB2 = i + 2 < len;
    const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64URL_ALPHABET[(triple >>> 18) & 0x3f] ?? "";
    out += BASE64URL_ALPHABET[(triple >>> 12) & 0x3f] ?? "";
    if (hasB1) {
      out += BASE64URL_ALPHABET[(triple >>> 6) & 0x3f] ?? "";
    }
    if (hasB2) {
      out += BASE64URL_ALPHABET[triple & 0x3f] ?? "";
    }
  }
  return out;
}

function decodeBase64UrlStrict(encoded: string): Uint8Array | null {
  if (encoded.length === 0 || !BASE64URL_STRICT_RE.test(encoded)) {
    return null;
  }
  const stripped = encoded.replace(/=+$/, "");
  const padCount = encoded.length - stripped.length;
  if (padCount > 0 && encoded.length % 4 !== 0) {
    return null;
  }
  const rem = stripped.length % 4;
  if (rem === 1) {
    return null;
  }
  const byteLen = Math.floor((stripped.length * 3) / 4);
  const out = new Uint8Array(byteLen);
  let outIdx = 0;

  for (let i = 0; i < stripped.length; i += 4) {
    const c0 = stripped.charCodeAt(i);
    const c1 = stripped.charCodeAt(i + 1);
    const has2 = i + 2 < stripped.length;
    const has3 = i + 3 < stripped.length;
    const c2 = has2 ? stripped.charCodeAt(i + 2) : 0;
    const c3 = has3 ? stripped.charCodeAt(i + 3) : 0;

    const v0 = c0 < 128 ? (BASE64URL_DECODE_TABLE[c0] ?? -1) : -1;
    const v1 = c1 < 128 ? (BASE64URL_DECODE_TABLE[c1] ?? -1) : -1;
    const v2 = has2 ? (c2 < 128 ? (BASE64URL_DECODE_TABLE[c2] ?? -1) : -1) : 0;
    const v3 = has3 ? (c3 < 128 ? (BASE64URL_DECODE_TABLE[c3] ?? -1) : -1) : 0;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      return null;
    }
    if (!has2 && (v1 & 0x0f) !== 0) {
      return null;
    }
    if (has2 && !has3 && (v2 & 0x03) !== 0) {
      return null;
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < byteLen) {
      out[outIdx] = (triple >>> 16) & 0xff;
      outIdx += 1;
    }
    if (outIdx < byteLen) {
      out[outIdx] = (triple >>> 8) & 0xff;
      outIdx += 1;
    }
    if (outIdx < byteLen) {
      out[outIdx] = triple & 0xff;
      outIdx += 1;
    }
  }
  return out;
}

/** Pure ES2023 RFC 3629 fatal UTF-8 decoder (matches `TextDecoder("utf-8", { fatal: true })`). */
function decodeUtf8Strict(bytes: Uint8Array): string | null {
  const chunks: string[] = [];
  let cur = "";
  let i = 0;

  while (i < bytes.length) {
    const b0 = bytes[i] ?? 0;
    if (b0 <= 0x7f) {
      cur += String.fromCharCode(b0);
      i += 1;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (i + 1 >= bytes.length) return null;
      const b1 = bytes[i + 1] ?? 0;
      if ((b1 & 0xc0) !== 0x80) return null;
      cur += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
      i += 2;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      if (i + 2 >= bytes.length) return null;
      const b1 = bytes[i + 1] ?? 0;
      const b2 = bytes[i + 2] ?? 0;
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return null;
      if (b0 === 0xe0 && b1 < 0xa0) return null;
      if (b0 === 0xed && b1 > 0x9f) return null;
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      cur += String.fromCharCode(cp);
      i += 3;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (i + 3 >= bytes.length) return null;
      const b1 = bytes[i + 1] ?? 0;
      const b2 = bytes[i + 2] ?? 0;
      const b3 = bytes[i + 3] ?? 0;
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return null;
      if (b0 === 0xf0 && b1 < 0x90) return null;
      if (b0 === 0xf4 && b1 > 0x8f) return null;
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      cur += String.fromCodePoint(cp);
      i += 4;
    } else {
      return null;
    }

    if (cur.length >= 4_096) {
      chunks.push(cur);
      cur = "";
    }
  }
  if (cur.length > 0) {
    chunks.push(cur);
  }
  return chunks.join("");
}

export function encodeCookbookPrefill(rawInput: unknown): CookbookPrefillEncodeResult {
  const validated = validateCookbookSubmissionV2(rawInput, {
    forcedSubmittedVia: "cli_prefill",
  });
  if (!validated.ok) {
    return {
      ok: false,
      error: "Cookbook submission draft failed v2 validation.",
      fieldErrors: validated.fieldErrors,
      formErrors: validated.formErrors,
    };
  }
  const encoded = encodeBase64UrlNoPad(encodeUtf8(JSON.stringify(validated.data)));
  if (encoded.length > COOKBOOK_PREFILL_MAX_CHARS) {
    return {
      ok: false,
      error: `Encoded prefill payload (${encoded.length} chars) exceeds ${COOKBOOK_PREFILL_MAX_CHARS}-char limit. Shorten repro_steps or optional fields.`,
    };
  }
  return {
    ok: true,
    encoded,
    data: validated.data,
  };
}

export function decodeCookbookPrefill(
  encoded: string,
  options: { readonly existingEntries?: readonly CookbookOverlapCandidate[] | undefined } = {},
): CookbookSubmissionValidationResult {
  const trimmed = encoded.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      fieldErrors: Object.create(null),
      formErrors: ["Prefill parameter is empty."],
    };
  }
  if (trimmed.length > COOKBOOK_PREFILL_MAX_CHARS) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      fieldErrors: Object.create(null),
      formErrors: [`Prefill parameter exceeds ${COOKBOOK_PREFILL_MAX_CHARS} characters.`],
    };
  }
  const bytes = decodeBase64UrlStrict(trimmed);
  if (bytes === null) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      fieldErrors: Object.create(null),
      formErrors: ["Prefill parameter is not valid RFC 4648 base64url."],
    };
  }
  const utf8Text = decodeUtf8Strict(bytes);
  if (utf8Text === null) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      fieldErrors: Object.create(null),
      formErrors: ["Prefill parameter contains malformed UTF-8 bytes."],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Text);
  } catch {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      fieldErrors: Object.create(null),
      formErrors: ["Prefill parameter does not decode to valid JSON."],
    };
  }
  return validateCookbookSubmissionV2(parsed, {
    forcedSubmittedVia: "cli_prefill",
    existingEntries: options.existingEntries,
  });
}
