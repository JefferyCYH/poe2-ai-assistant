// SPDX-License-Identifier: GPL-3.0-only
import {
  countCodepoints,
  echoArg,
  isRecord,
  ownValue,
  scanCookbookInjection,
} from "@pob4agents/core";
import { z } from "zod";

export const SUBMISSION_FIELD_LIMITS = {
  mechanicName: 120,
  gamePatch: 32,
  misconception: 1_000,
  conclusion: 1_500,
  reproAndEvidence: 3_000,
  contributor: 64,
} as const;

const GAME_PATCH_SAFE_RE = /^[A-Za-z0-9._\-\s/]+$/;

const RawSubmissionSchema = z
  .object({
    _form_token: z.string().trim().min(1).max(512).exactOptional(),
    website_url: z.string().max(512).exactOptional(),
    mechanicName: z.string().trim().min(1),
    gamePatch: z.string().trim().min(1),
    suggestedSeverity: z.enum(["gate", "advisory"]),
    misconception: z.string().trim().min(1),
    conclusion: z.string().trim().min(1),
    reproAndEvidence: z.string().trim().min(1),
    contributor: z.string().trim().exactOptional(),
    lang: z.enum(["zh", "en"]).exactOptional(),
  })
  .strict();

export interface ValidatedSubmission {
  readonly mechanicName: string;
  readonly gamePatch: string;
  readonly suggestedSeverity: "gate" | "advisory";
  readonly misconception: string;
  readonly conclusion: string;
  readonly reproAndEvidence: string;
  readonly contributor: string | undefined;
  readonly lang: "zh" | "en";
}

export type SubmissionParseOutcome =
  | {
      readonly ok: true;
      readonly data: ValidatedSubmission;
      readonly formToken: string | undefined;
    }
  | {
      readonly ok: false;
      readonly code: "HONEYPOT" | "INVALID_FIELDS" | "INJECTION_REJECTED";
      readonly messageZh: string;
      readonly messageEn: string;
      readonly fieldErrors?: readonly string[] | undefined;
    };

function hasForbiddenControlChars(text: string, allowNewlines: boolean): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x7f) {
      return true;
    }
    if (code < 0x20) {
      if (allowNewlines && (code === 0x0a || code === 0x0d || code === 0x09)) {
        continue;
      }
      return true;
    }
    if (code === 0x2028 || code === 0x2029) {
      return true;
    }
  }
  return false;
}

function normalizeNewlines(text: string): string {
  return text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

function readOptionalRawField(obj: Record<string, unknown>, key: string): string | undefined {
  const val = ownValue(obj, key);
  return typeof val === "string" ? val : undefined;
}

export function extractSubmissionEnvelope(raw: unknown): {
  readonly formToken: string | undefined;
  readonly honeypotTriggered: boolean;
  readonly lang: "zh" | "en";
} {
  if (!isRecord(raw)) {
    return { formToken: undefined, honeypotTriggered: false, lang: "zh" };
  }
  const formToken = readOptionalRawField(raw, "_form_token");
  const websiteUrl = readOptionalRawField(raw, "website_url");
  const langRaw = readOptionalRawField(raw, "lang");
  return {
    formToken,
    honeypotTriggered: websiteUrl !== undefined && websiteUrl.trim().length > 0,
    lang: langRaw === "en" ? "en" : "zh",
  };
}

export function validateSubmissionInput(raw: unknown): SubmissionParseOutcome {
  if (!isRecord(raw)) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      messageZh: "请求格式错误，请通过投稿表单提交。",
      messageEn: "Invalid submission payload.",
    };
  }

  const envelope = extractSubmissionEnvelope(raw);
  if (envelope.honeypotTriggered) {
    return {
      ok: false,
      code: "HONEYPOT",
      messageZh: "表单校验失败，请刷新页面后重试。",
      messageEn: "Form validation failed.",
    };
  }

  // Copy only allowed keys into a null-prototype object before strict Zod parsing.
  const cleanObj: Record<string, unknown> = Object.create(null);
  const allowedKeys = [
    "_form_token",
    "website_url",
    "mechanicName",
    "gamePatch",
    "suggestedSeverity",
    "misconception",
    "conclusion",
    "reproAndEvidence",
    "contributor",
    "lang",
  ] as const;

  for (const key of Object.keys(raw)) {
    if (!allowedKeys.some((allowed) => allowed === key)) {
      const safeKey = hasForbiddenControlChars(key, false)
        ? `<${countCodepoints(key)}-char argument>`
        : echoArg(key);
      return {
        ok: false,
        code: "INVALID_FIELDS",
        messageZh: `包含未知表单字段：${safeKey}`,
        messageEn: `Unexpected submission field: ${safeKey}`,
      };
    }
    cleanObj[key] = ownValue(raw, key);
  }

  const parsed = RawSubmissionSchema.safeParse(cleanObj);
  if (!parsed.success) {
    const fieldErrors = parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "payload"}: ${issue.message}`,
    );
    return {
      ok: false,
      code: "INVALID_FIELDS",
      messageZh: "请完整填写所有必填字段，并检查选项格式。",
      messageEn: "Please complete all required fields with valid values.",
      fieldErrors,
    };
  }

  const d = parsed.data;
  const fieldErrors: string[] = [];

  const mechanicName = d.mechanicName.trim();
  const gamePatch = d.gamePatch.trim();
  const misconception = normalizeNewlines(d.misconception.trim());
  const conclusion = normalizeNewlines(d.conclusion.trim());
  const reproAndEvidence = normalizeNewlines(d.reproAndEvidence.trim());
  const contributorRaw = d.contributor !== undefined ? d.contributor.trim() : "";
  const contributor = contributorRaw.length > 0 ? contributorRaw : undefined;

  if (countCodepoints(mechanicName) > SUBMISSION_FIELD_LIMITS.mechanicName) {
    fieldErrors.push(`mechanicName exceeds ${SUBMISSION_FIELD_LIMITS.mechanicName} chars`);
  }
  if (
    countCodepoints(gamePatch) > SUBMISSION_FIELD_LIMITS.gamePatch ||
    !GAME_PATCH_SAFE_RE.test(gamePatch)
  ) {
    fieldErrors.push(`gamePatch must be 1..${SUBMISSION_FIELD_LIMITS.gamePatch} safe patch chars`);
  }
  if (countCodepoints(misconception) > SUBMISSION_FIELD_LIMITS.misconception) {
    fieldErrors.push(`misconception exceeds ${SUBMISSION_FIELD_LIMITS.misconception} chars`);
  }
  if (countCodepoints(conclusion) > SUBMISSION_FIELD_LIMITS.conclusion) {
    fieldErrors.push(`conclusion exceeds ${SUBMISSION_FIELD_LIMITS.conclusion} chars`);
  }
  if (countCodepoints(reproAndEvidence) > SUBMISSION_FIELD_LIMITS.reproAndEvidence) {
    fieldErrors.push(`reproAndEvidence exceeds ${SUBMISSION_FIELD_LIMITS.reproAndEvidence} chars`);
  }
  if (
    contributor !== undefined &&
    countCodepoints(contributor) > SUBMISSION_FIELD_LIMITS.contributor
  ) {
    fieldErrors.push(`contributor exceeds ${SUBMISSION_FIELD_LIMITS.contributor} chars`);
  }

  if (
    hasForbiddenControlChars(mechanicName, false) ||
    hasForbiddenControlChars(gamePatch, false) ||
    (contributor !== undefined && hasForbiddenControlChars(contributor, false)) ||
    hasForbiddenControlChars(misconception, true) ||
    hasForbiddenControlChars(conclusion, true) ||
    hasForbiddenControlChars(reproAndEvidence, true)
  ) {
    fieldErrors.push("control characters are not permitted");
  }

  if (fieldErrors.length > 0) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      messageZh: "部分字段超出字数限制或包含非法控制字符，请修改后重试。",
      messageEn: "Some fields exceed length limits or contain invalid control characters.",
      fieldErrors,
    };
  }

  const scanTargets: ReadonlyArray<readonly [string, string]> = [
    ["mechanicName", mechanicName],
    ["gamePatch", gamePatch],
    ["misconception", misconception],
    ["conclusion", conclusion],
    ["reproAndEvidence", reproAndEvidence],
    ...(contributor !== undefined ? ([["contributor", contributor]] as const) : []),
  ];

  for (const [field, value] of scanTargets) {
    const hits = scanCookbookInjection(value);
    if (hits.length > 0) {
      return {
        ok: false,
        code: "INJECTION_REJECTED",
        messageZh: `字段 ${field} 触发安全内容过滤，请勿包含脚本标签、事件处理器或提示词注入文本。`,
        messageEn: `Field '${field}' triggered content safety guardrails (${hits.join(", ")}).`,
      };
    }
  }

  return {
    ok: true,
    formToken: d._form_token,
    data: {
      mechanicName,
      gamePatch,
      suggestedSeverity: d.suggestedSeverity,
      misconception,
      conclusion,
      reproAndEvidence,
      contributor,
      lang: d.lang ?? "zh",
    },
  };
}

function isMentionBoundary(prevChar: string): boolean {
  if (prevChar.length === 0) {
    return true;
  }
  const code = prevChar.charCodeAt(0);
  const isWord =
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95;
  return !isWord && prevChar !== "/" && prevChar !== "@";
}

function isMentionStartChar(ch: string): boolean {
  if (ch.length === 0) {
    return false;
  }
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Linear O(n) Markdown sanitizer for untrusted text embedded inside GitHub Issue bodies:
 * - Breaks triple backticks so user input cannot close/spoof fenced blocks
 * - Escapes HTML angle brackets (`<`, `>`)
 * - Neutralizes GitHub `@mentions` (`@user` -> `@\u200Buser`) so submissions cannot ping users/teams
 * - Neutralizes GitHub `#123` cross-reference autolinks (`#123` -> `#\u200B123`) so submissions cannot spam unrelated timelines
 */
export function sanitizeMarkdownForGithubIssue(raw: string): string {
  const normalized = normalizeNewlines(raw).replaceAll("```", "` ` `");
  const out: string[] = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charAt(i);
    if (ch === "<") {
      out.push("&lt;");
    } else if (ch === ">") {
      out.push("&gt;");
    } else if (ch === "@") {
      const prev = i > 0 ? normalized.charAt(i - 1) : "";
      const next = i + 1 < normalized.length ? normalized.charAt(i + 1) : "";
      if (isMentionBoundary(prev) && isMentionStartChar(next)) {
        out.push("@\u200B");
      } else {
        out.push("@");
      }
    } else if (ch === "#") {
      const nextCode = i + 1 < normalized.length ? normalized.charCodeAt(i + 1) : 0;
      if (nextCode >= 48 && nextCode <= 57) {
        out.push("#\u200B");
      } else {
        out.push("#");
      }
    } else {
      out.push(ch);
    }
  }
  return out.join("");
}
