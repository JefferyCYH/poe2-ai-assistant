// SPDX-License-Identifier: GPL-3.0-only
import type { IncomingMessage } from "node:http";

export const MAX_SUBMISSION_BODY_BYTES = 16_384 as const;
const MAX_REJECTED_DRAIN_BYTES = 1_048_576;
const MAX_REJECTED_DRAIN_MS = 2_000;
const BODY_READ_TIMEOUT_MS = 10_000;

export type BodyReadResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: "too_large" | "timeout" | "stream_error" };

function drainBoundedRemainder(req: IncomingMessage): Promise<void> {
  if (req.readableEnded || req.destroyed) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let drained = 0;
    let settled = false;
    const done = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      req.off("data", onData);
      req.off("end", done);
      req.off("close", done);
      req.off("error", done);
      clearTimeout(timer);
      resolve();
    };
    const onData = (chunk: Buffer | string): void => {
      drained += typeof chunk === "string" ? Buffer.byteLength(chunk, "utf8") : chunk.byteLength;
      if (drained > MAX_REJECTED_DRAIN_BYTES) {
        req.destroy();
        done();
      }
    };
    const timer = setTimeout(() => {
      req.destroy();
      done();
    }, MAX_REJECTED_DRAIN_MS);
    timer.unref();
    req.on("data", onData);
    req.once("end", done);
    req.once("close", done);
    req.once("error", done);
    req.resume();
  });
}

function parseDeclaredContentLength(req: IncomingMessage): number | null {
  const raw = req.headers["content-length"];
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const n = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Streams a request body while strictly enforcing `maxBytes` (default 16,384 bytes).
 * Never buffers more than `maxBytes`; on overflow, drops accumulated chunks immediately
 * and drains a bounded remainder so peers reliably receive `413 Payload Too Large`
 * rather than an abrupt TCP RST.
 */
export async function readBoundedRequestBody(
  req: IncomingMessage,
  maxBytes: number = MAX_SUBMISSION_BODY_BYTES,
): Promise<BodyReadResult> {
  const declared = parseDeclaredContentLength(req);
  if (declared !== null && declared > maxBytes) {
    await drainBoundedRemainder(req);
    return { ok: false, reason: "too_large" };
  }

  return new Promise<BodyReadResult>((resolve) => {
    let chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (result: BodyReadResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onAbort);
      clearTimeout(readTimer);
      resolve(result);
    };

    const onData = (rawChunk: Buffer | string): void => {
      const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk, "utf8");
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        chunks = [];
        req.off("data", onData);
        req.off("end", onEnd);
        req.off("error", onError);
        req.off("aborted", onAbort);
        clearTimeout(readTimer);
        void drainBoundedRemainder(req).finally(() => {
          finish({ ok: false, reason: "too_large" });
        });
        return;
      }
      chunks.push(buf);
    };

    const onEnd = (): void => {
      const text = Buffer.concat(chunks, totalBytes).toString("utf8");
      chunks = [];
      finish({ ok: true, text });
    };

    const onError = (): void => {
      chunks = [];
      finish({ ok: false, reason: "stream_error" });
    };

    const onAbort = (): void => {
      chunks = [];
      finish({ ok: false, reason: "stream_error" });
    };

    const readTimer = setTimeout(() => {
      chunks = [];
      req.destroy();
      finish({ ok: false, reason: "timeout" });
    }, BODY_READ_TIMEOUT_MS);
    readTimer.unref();

    req.on("data", onData);
    req.once("end", onEnd);
    req.once("error", onError);
    req.once("aborted", onAbort);
  });
}
