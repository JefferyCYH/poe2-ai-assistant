// SPDX-License-Identifier: GPL-3.0-only
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  hasForbiddenSubmissionControlChars,
  hasPrototypePollutionKey,
  isRecord,
  validateCookbookSubmissionV2,
} from "@pob4agents/core";
import { isLoopbackAddress } from "../security/client_ip.js";
import { checkUnknownPayloadKeysBounded } from "../security/submission_schema.js";
import { sendJson } from "./headers.js";
import { MAX_SUBMISSION_BODY_BYTES, readBoundedRequestBody } from "./request_body.js";
import {
  persistAndBridgeSubmissionRecord,
  rateLimitMessages,
  type SubmissionHandlerDeps,
} from "./submission_handler.js";

const BEARER_HEADER_RE = /^Bearer\s+(\S+)$/i;
const MAX_USER_ID_LEN = 128;
const INTERNAL_AGENT_GITHUB_TIMEOUT_CAP_MS = 2_500 as const;
const PROXY_FORWARDING_HEADERS = [
  "cf-connecting-ip",
  "cf-ray",
  "x-forwarded-for",
  "forwarded",
  "x-real-ip",
] as const;

function hasReverseProxyForwardingHeader(headers: IncomingMessage["headers"]): boolean {
  for (const name of PROXY_FORWARDING_HEADERS) {
    if (headers[name] !== undefined) {
      return true;
    }
  }
  return false;
}

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function verifyBearerToken(authHeader: string | undefined, expectedToken: string): boolean {
  if (authHeader === undefined) {
    return false;
  }
  const match = BEARER_HEADER_RE.exec(authHeader.trim());
  const provided = match?.[1];
  if (provided === undefined || provided.length === 0) {
    return false;
  }
  return timingSafeEqual(sha256Digest(provided), sha256Digest(expectedToken));
}

function parseUserIdHeader(rawHeader: string | readonly string[] | undefined): string | null {
  if (typeof rawHeader !== "string") {
    return null;
  }
  const trimmed = rawHeader.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_USER_ID_LEN) {
    return null;
  }
  if (hasForbiddenSubmissionControlChars(trimmed, false)) {
    return null;
  }
  return trimmed;
}

type InternalAuthCheck = { readonly ok: true; readonly userId: string } | { readonly ok: false };

function authenticateInternalAgentRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SubmissionHandlerDeps,
): InternalAuthCheck {
  // 1. Peer check FIRST — never expose whether agent token is configured to non-loopback peers.
  if (!isLoopbackAddress(req.socket.remoteAddress)) {
    sendJson(
      res,
      403,
      {
        ok: false,
        code: "FORBIDDEN_NON_LOOPBACK",
        error: "Internal agent submissions are restricted to loopback peers.",
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  // 1b. Defense-in-depth: reject reverse-proxy forwarded traffic (Cloudflare Tunnel / Anubis)
  // even when forwarded over loopback; direct local pob2-mcp calls never attach proxy headers.
  if (hasReverseProxyForwardingHeader(req.headers)) {
    sendJson(
      res,
      403,
      {
        ok: false,
        code: "INTERNAL_PROXY_HEADER_REJECTED",
        error: "Internal agent submissions reject reverse-proxy forwarded requests.",
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "POST") {
    sendJson(
      res,
      405,
      { ok: false, code: "METHOD_NOT_ALLOWED", error: "Method Not Allowed" },
      { Allow: "POST", "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  // 2. Token config check.
  const expectedToken = deps.config.agentToken;
  if (expectedToken === undefined || expectedToken.length === 0) {
    sendJson(
      res,
      503,
      {
        ok: false,
        code: "AGENT_SUBMISSIONS_DISABLED",
        error: "Internal agent submissions are disabled (POB2_COOKBOOK_AGENT_TOKEN is unset).",
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  // 3. Bearer auth (constant-time SHA-256 digest comparison).
  const authHeader =
    typeof req.headers.authorization === "string" ? req.headers.authorization : undefined;
  if (!verifyBearerToken(authHeader, expectedToken)) {
    sendJson(
      res,
      401,
      {
        ok: false,
        code: "UNAUTHORIZED",
        error: "Missing or invalid Bearer token.",
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  // 4. Authenticated user identity header.
  const userId = parseUserIdHeader(req.headers["x-pob2-user-id"]);
  if (userId === null) {
    sendJson(
      res,
      400,
      {
        ok: false,
        code: "MISSING_USER_ID",
        error: "Missing or invalid X-Pob2-User-Id header (must be 1..128 non-control characters).",
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  return { ok: true, userId };
}

async function readAndParseInternalAgentBody(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<
  { readonly ok: true; readonly payload: Record<string, unknown> } | { readonly ok: false }
> {
  const bodyRead = await readBoundedRequestBody(req, MAX_SUBMISSION_BODY_BYTES);
  if (!bodyRead.ok) {
    if (bodyRead.reason === "too_large") {
      sendJson(
        res,
        413,
        {
          ok: false,
          code: "PAYLOAD_TOO_LARGE",
          error: "Submission exceeds the 16 KB size limit.",
        },
        { "Cache-Control": "no-store", Connection: "close" },
      );
      return { ok: false };
    }
    sendJson(
      res,
      400,
      {
        ok: false,
        code: "INVALID_BODY",
        error: "Failed to read request body.",
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  const mediaType = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType !== "application/json" && mediaType !== "") {
    sendJson(
      res,
      415,
      {
        ok: false,
        code: "UNSUPPORTED_MEDIA_TYPE",
        error: "Content-Type must be application/json.",
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(bodyRead.text);
  } catch {
    sendJson(
      res,
      400,
      {
        ok: false,
        code: "MALFORMED_BODY",
        error: "Malformed JSON request body.",
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  if (!isRecord(rawPayload) || hasPrototypePollutionKey(rawPayload)) {
    sendJson(
      res,
      400,
      {
        ok: false,
        code: "INVALID_FIELDS",
        error: "Invalid JSON submission payload.",
        fieldErrors: Object.create(null),
        formErrors: ["Payload must be a JSON object without prototype-pollution keys."],
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  const badKey = checkUnknownPayloadKeysBounded(rawPayload);
  if (badKey !== null) {
    sendJson(
      res,
      400,
      {
        ok: false,
        code: "INVALID_FIELDS",
        error: `Unexpected submission field: ${badKey}`,
        fieldErrors: Object.create(null),
        formErrors: [`Unexpected submission field: ${badKey}`],
      },
      { "Cache-Control": "no-store" },
    );
    return { ok: false };
  }

  return { ok: true, payload: rawPayload };
}

export async function handleInternalAgentSubmissionPost(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SubmissionHandlerDeps,
): Promise<void> {
  const auth = authenticateInternalAgentRequest(req, res, deps);
  if (!auth.ok) {
    return;
  }
  const { userId } = auth;

  // 5. Coarse pre-validation throttle (isolated from public POST flood bucket).
  const postLimitCheck = deps.rateLimiter.tryConsumeInternalPostAttempt(userId);
  if (!postLimitCheck.allowed) {
    const msgs = rateLimitMessages(postLimitCheck.scope);
    sendJson(
      res,
      429,
      {
        ok: false,
        code: `RATE_LIMIT_${postLimitCheck.scope.toUpperCase()}`,
        error: msgs.messageEn,
        messageZh: msgs.messageZh,
        messageEn: msgs.messageEn,
      },
      {
        "Cache-Control": "no-store",
        "Retry-After": String(postLimitCheck.retryAfterSec),
        Connection: "close",
      },
    );
    return;
  }

  // 6. 16 KB UTF-8 body cap & JSON parse.
  const parsedBody = await readAndParseInternalAgentBody(req, res);
  if (!parsedBody.ok) {
    return;
  }

  // 7. Strict v2 validation forcing submitted_via = "mcp_agent" server-side.
  const validated = validateCookbookSubmissionV2(parsedBody.payload, {
    forcedSubmittedVia: "mcp_agent",
    existingEntries: deps.existingEntries,
  });
  if (!validated.ok) {
    sendJson(
      res,
      400,
      {
        ok: false,
        code: validated.code,
        error:
          validated.code === "INJECTION_REJECTED"
            ? "Submission triggered content safety guardrails."
            : validated.code === "DENYLISTED_URL"
              ? "Evidence URL domain is on the secondary guide-farm denylist."
              : "Submission failed strict v2 validation.",
        fieldErrors: validated.fieldErrors,
        formErrors: validated.formErrors,
      },
      { "Cache-Control": "no-store" },
    );
    return;
  }

  // 8. Per-user sliding window (default <=2/h, <=3/day) + shared global hourly circuit breaker (default <=30/h).
  const limitCheck = deps.rateLimiter.tryConsumeAgentSubmission(userId);
  if (!limitCheck.allowed) {
    const msgs = rateLimitMessages(limitCheck.scope);
    sendJson(
      res,
      429,
      {
        ok: false,
        code: `RATE_LIMIT_${limitCheck.scope.toUpperCase()}`,
        error: msgs.messageEn,
        messageZh: msgs.messageZh,
        messageEn: msgs.messageEn,
        retryAfterSec: limitCheck.retryAfterSec,
      },
      {
        "Cache-Control": "no-store",
        "Retry-After": String(limitCheck.retryAfterSec),
      },
    );
    return;
  }

  // 9. Persist with non-PII user_id_hash + optional GitHub Issue bridge (capped to 2500ms so slow
  // GitHub responses degrade cleanly to queued_local well inside MCP's 5000ms delivery timeout).
  const githubTimeoutCapMs =
    deps.config.githubTimeoutMs !== undefined
      ? Math.min(deps.config.githubTimeoutMs, INTERNAL_AGENT_GITHUB_TIMEOUT_CAP_MS)
      : INTERNAL_AGENT_GITHUB_TIMEOUT_CAP_MS;
  const persisted = await persistAndBridgeSubmissionRecord(deps, {
    submission: validated.data,
    overlapWarnings: validated.overlapWarnings,
    agentUserId: userId,
    githubTimeoutCapMs,
  });

  const statusCode = persisted.status === "bridged_github" ? 201 : 202;

  sendJson(
    res,
    statusCode,
    {
      ok: true,
      id: persisted.submissionId,
      submissionId: persisted.submissionId,
      status: persisted.status,
      bridgeState: persisted.bridgeState,
      submitted_via: validated.data.submitted_via,
      overlapWarnings: validated.overlapWarnings,
      ...(persisted.issueNumber !== undefined ? { issueNumber: persisted.issueNumber } : {}),
      ...(persisted.publicIssueUrl !== undefined ? { issueUrl: persisted.publicIssueUrl } : {}),
    },
    { "Cache-Control": "no-store" },
  );
}
