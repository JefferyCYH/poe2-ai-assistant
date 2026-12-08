// SPDX-License-Identifier: GPL-3.0-only
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CookbookServerConfig } from "../config.js";
import type { FormTokenManager, FormTokenRejectReason } from "../security/form_token.js";
import type { RateLimitScope, SubmissionRateLimiter } from "../security/rate_limiter.js";
import {
  extractSubmissionEnvelope,
  validateSubmissionInput,
} from "../security/submission_schema.js";
import type { GithubIssueBridge } from "../submissions/github_bridge.js";
import {
  generateSubmissionId,
  type LocalSubmissionStore,
  type SubmissionBridgeState,
} from "../submissions/local_store.js";
import type { UiLang } from "../web/i18n.js";
import { renderSubmissionErrorHtml, renderSubmissionReceiptHtml } from "../web/submit_page.js";
import { sendHtml, sendJson } from "./headers.js";
import { MAX_SUBMISSION_BODY_BYTES, readBoundedRequestBody } from "./request_body.js";

const FORBIDDEN_FORM_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export interface SubmissionHandlerDeps {
  readonly config: CookbookServerConfig;
  readonly now: () => number;
  readonly formTokens: FormTokenManager;
  readonly rateLimiter: SubmissionRateLimiter;
  readonly localStore: LocalSubmissionStore;
  readonly githubBridge: GithubIssueBridge | null;
}

function prefersHtmlResponse(req: IncomingMessage): boolean {
  const accept = req.headers.accept ?? "";
  return accept.includes("text/html") && !accept.includes("application/json");
}

function parseRequestPayload(contentTypeHeader: string | undefined, bodyText: string): unknown {
  const mediaType = (contentTypeHeader ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType === "application/x-www-form-urlencoded") {
    const params = new URLSearchParams(bodyText);
    const out: Record<string, unknown> = Object.create(null);
    for (const [key, value] of params.entries()) {
      if (!FORBIDDEN_FORM_KEYS.has(key)) {
        out[key] = value;
      }
    }
    return out;
  }
  if (mediaType === "application/json" || mediaType === "") {
    const parsed: unknown = JSON.parse(bodyText);
    return parsed;
  }
  return null;
}

function tokenRejectMessages(reason: FormTokenRejectReason): {
  readonly statusCode: number;
  readonly messageZh: string;
  readonly messageEn: string;
} {
  switch (reason) {
    case "too_fast":
      return {
        statusCode: 429,
        messageZh: "提交过快，请完整填写后再提交。",
        messageEn: "Submitted too quickly. Please review your entry and submit again.",
      };
    case "expired":
      return {
        statusCode: 400,
        messageZh: "表单令牌已过期，请刷新投稿页面后重新提交。",
        messageEn: "Form token expired. Please reload the submission page and try again.",
      };
    case "replayed":
      return {
        statusCode: 400,
        messageZh: "该表单已提交过，请勿重复提交；如需继续投稿请刷新页面。",
        messageEn: "This form token was already used. Reload the page to submit another entry.",
      };
    case "missing":
    case "malformed":
      return {
        statusCode: 400,
        messageZh: "缺少有效的表单校验令牌，请从投稿页面正常提交。",
        messageEn: "Missing or invalid form token. Please submit from the form page.",
      };
  }
}

function rateLimitMessages(scope: RateLimitScope): {
  readonly messageZh: string;
  readonly messageEn: string;
} {
  switch (scope) {
    case "ip_hourly":
      return {
        messageZh: "当前 IP 每小时投稿次数已达上限，请稍后再试。",
        messageEn: "Hourly submission limit reached for your IP. Please try again later.",
      };
    case "ip_daily":
      return {
        messageZh: "当前 IP 今日投稿次数已达上限，请明天再试。",
        messageEn: "Daily submission limit reached for your IP. Please try again tomorrow.",
      };
    case "global_hourly":
      return {
        messageZh: "当前全站投稿队列繁忙，已触发每小时总量保护，请稍后再试。",
        messageEn: "Global hourly submission circuit breaker reached. Please try again later.",
      };
    case "post_ip_hourly":
      return {
        messageZh: "当前 IP 提交请求过于频繁，请稍后再试。",
        messageEn: "Too many submission requests from your IP. Please try again later.",
      };
    case "post_global_hourly":
      return {
        messageZh: "当前全站提交请求过于频繁，已触发流量保护，请稍后再试。",
        messageEn: "Global submission request rate limit reached. Please try again later.",
      };
  }
}

function sendSubmissionError(
  req: IncomingMessage,
  res: ServerResponse,
  statusCode: number,
  lang: UiLang,
  payload: {
    readonly code: string;
    readonly messageZh: string;
    readonly messageEn: string;
    readonly fieldErrors?: readonly string[] | undefined;
  },
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  const headers: Record<string, string> = { "Cache-Control": "no-store", ...extraHeaders };
  if (prefersHtmlResponse(req)) {
    const msg = lang === "en" ? payload.messageEn : payload.messageZh;
    sendHtml(res, statusCode, renderSubmissionErrorHtml({ lang, message: msg }), headers);
    return;
  }
  sendJson(res, statusCode, { ok: false, ...payload }, headers);
}

async function persistAndBridgeSubmission(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SubmissionHandlerDeps,
  clientIp: string,
  submission: Extract<ReturnType<typeof validateSubmissionInput>, { readonly ok: true }>["data"],
): Promise<void> {
  const { config, now, localStore, githubBridge } = deps;
  const currentNow = now();
  const receivedAt = new Date(currentNow).toISOString();
  const submissionId = generateSubmissionId(currentNow);
  const bridgeDisabled = githubBridge === null;

  await localStore.appendSubmission({
    submissionId,
    receivedAt,
    status: "queued_local",
    bridgeState: bridgeDisabled ? "disabled" : undefined,
    clientIp,
    submission,
  });

  let finalStatus: "bridged_github" | "queued_local" = "queued_local";
  let bridgeState: SubmissionBridgeState = bridgeDisabled ? "disabled" : "fallback";
  let issueNumber: number | undefined;
  let issueUrl: string | undefined;

  if (githubBridge !== null) {
    const bridgeResult = await githubBridge.createSubmissionIssue({
      submissionId,
      receivedAt,
      submission,
    });
    const updatedAt = new Date(now()).toISOString();
    if (bridgeResult.ok) {
      finalStatus = "bridged_github";
      bridgeState = "bridged";
      issueNumber = bridgeResult.issueNumber;
      issueUrl = bridgeResult.issueUrl;
      await localStore.appendBridgeUpdate({
        submissionId,
        updatedAt,
        status: "bridged_github",
        bridgeState: "bridged",
        issueNumber,
        issueUrl,
      });
    } else {
      bridgeState = "fallback";
      await localStore.appendBridgeUpdate({
        submissionId,
        updatedAt,
        status: "queued_local",
        bridgeState: "fallback",
        bridgeError: bridgeResult.error,
      });
    }
  }

  const publicIssueUrl =
    finalStatus === "bridged_github" && config.exposeIssueUrl ? issueUrl : undefined;
  const statusCode = finalStatus === "bridged_github" ? 201 : 202;
  const messageZh =
    finalStatus === "bridged_github"
      ? "投稿已收录至待审队列并创建审核工单，感谢贡献！"
      : "投稿已安全写入本地待审队列，维护者复核后将合入机制库，感谢贡献！";
  const messageEn =
    finalStatus === "bridged_github"
      ? "Submission saved and bridged to the review queue. Thank you!"
      : "Submission safely saved to the local review queue. Thank you!";

  if (prefersHtmlResponse(req)) {
    sendHtml(
      res,
      statusCode,
      renderSubmissionReceiptHtml({
        lang: submission.lang,
        submissionId,
        status: finalStatus,
        issueNumber,
        issueUrl: publicIssueUrl,
      }),
      { "Cache-Control": "no-store" },
    );
    return;
  }

  sendJson(
    res,
    statusCode,
    {
      ok: true,
      submissionId,
      status: finalStatus,
      bridgeState,
      ...(issueNumber !== undefined ? { issueNumber } : {}),
      ...(publicIssueUrl !== undefined ? { issueUrl: publicIssueUrl } : {}),
      messageZh,
      messageEn,
    },
    { "Cache-Control": "no-store" },
  );
}

export async function handleSubmissionPost(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SubmissionHandlerDeps,
  clientIp: string,
): Promise<void> {
  const { formTokens, rateLimiter } = deps;

  const postLimitCheck = rateLimiter.tryConsumePostAttempt(clientIp);
  if (!postLimitCheck.allowed) {
    const msgs = rateLimitMessages(postLimitCheck.scope);
    sendSubmissionError(
      req,
      res,
      429,
      "zh",
      {
        code: `RATE_LIMIT_${postLimitCheck.scope.toUpperCase()}`,
        messageZh: msgs.messageZh,
        messageEn: msgs.messageEn,
      },
      { "Retry-After": String(postLimitCheck.retryAfterSec), Connection: "close" },
    );
    return;
  }

  const bodyRead = await readBoundedRequestBody(req, MAX_SUBMISSION_BODY_BYTES);
  if (!bodyRead.ok) {
    if (bodyRead.reason === "too_large") {
      sendSubmissionError(
        req,
        res,
        413,
        "zh",
        {
          code: "PAYLOAD_TOO_LARGE",
          messageZh: "提交内容超过 16 KB 上限，请精简后重试。",
          messageEn: "Submission exceeds the 16 KB size limit.",
        },
        { Connection: "close" },
      );
      return;
    }
    sendSubmissionError(req, res, 400, "zh", {
      code: "INVALID_BODY",
      messageZh: "读取请求体失败或超时，请重试。",
      messageEn: "Failed to read request body.",
    });
    return;
  }

  let rawPayload: unknown;
  try {
    rawPayload = parseRequestPayload(req.headers["content-type"], bodyRead.text);
  } catch {
    sendSubmissionError(req, res, 400, "zh", {
      code: "MALFORMED_BODY",
      messageZh: "请求体 JSON 格式无效。",
      messageEn: "Malformed JSON request body.",
    });
    return;
  }

  if (rawPayload === null) {
    sendSubmissionError(req, res, 415, "zh", {
      code: "UNSUPPORTED_MEDIA_TYPE",
      messageZh: "仅支持 JSON 或表单格式提交。",
      messageEn: "Unsupported Content-Type; use application/json or form-urlencoded.",
    });
    return;
  }

  const envelope = extractSubmissionEnvelope(rawPayload);
  const lang = envelope.lang;

  if (envelope.honeypotTriggered) {
    sendSubmissionError(req, res, 400, lang, {
      code: "HONEYPOT",
      messageZh: "表单校验失败，请刷新页面后重试。",
      messageEn: "Form validation failed.",
    });
    return;
  }

  const tokenCheck = formTokens.verify(envelope.formToken);
  if (!tokenCheck.ok) {
    const info = tokenRejectMessages(tokenCheck.reason);
    const retryHeaders =
      tokenCheck.retryAfterSec !== undefined
        ? { "Retry-After": String(tokenCheck.retryAfterSec) }
        : undefined;
    sendSubmissionError(
      req,
      res,
      info.statusCode,
      lang,
      {
        code: `TOKEN_${tokenCheck.reason.toUpperCase()}`,
        messageZh: info.messageZh,
        messageEn: info.messageEn,
      },
      retryHeaders,
    );
    return;
  }

  const validated = validateSubmissionInput(rawPayload);
  if (!validated.ok) {
    sendSubmissionError(req, res, 400, lang, {
      code: validated.code,
      messageZh: validated.messageZh,
      messageEn: validated.messageEn,
      fieldErrors: validated.fieldErrors,
    });
    return;
  }

  const limitCheck = rateLimiter.tryConsume(clientIp);
  if (!limitCheck.allowed) {
    const msgs = rateLimitMessages(limitCheck.scope);
    sendSubmissionError(
      req,
      res,
      429,
      validated.data.lang,
      {
        code: `RATE_LIMIT_${limitCheck.scope.toUpperCase()}`,
        messageZh: msgs.messageZh,
        messageEn: msgs.messageEn,
      },
      { "Retry-After": String(limitCheck.retryAfterSec) },
    );
    return;
  }

  if (!formTokens.consume(tokenCheck.nonce, tokenCheck.expiresAt)) {
    const info = tokenRejectMessages("replayed");
    sendSubmissionError(req, res, info.statusCode, validated.data.lang, {
      code: "TOKEN_REPLAYED",
      messageZh: info.messageZh,
      messageEn: info.messageEn,
    });
    return;
  }

  await persistAndBridgeSubmission(req, res, deps, clientIp, validated.data);
}
