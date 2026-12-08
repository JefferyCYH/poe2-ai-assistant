// SPDX-License-Identifier: GPL-3.0-only
import {
  type CookbookOverlapCandidate,
  type CookbookOverlapWarning,
  type CookbookSubmissionErrorCode,
  countCodepoints,
  echoArg,
  hasForbiddenSubmissionControlChars,
  hasPrototypePollutionKey,
  isRecord,
  ownValue,
  validateCookbookSubmissionV2,
} from "@pob4agents/core";
import type { CookbookSubmissionV2 } from "@pob4agents/schema";

const PUBLIC_ENVELOPE_KEYS: ReadonlySet<string> = new Set(["_form_token", "website_url", "lang"]);

const V2_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
  "category",
  "entity_kind",
  "entity_name_en",
  "entity_name_zh",
  "triggers",
  "trigger_condition",
  "game_patch",
  "severity",
  "gate_question_zh",
  "pob_behavior",
  "actual_behavior",
  "summary_zh",
  "summary_en",
  "evidence_type",
  "repro_steps",
  "evidence_url",
  "submitted_via",
  "contributor",
]);

const FLAT_FORM_TRIGGER_KEYS: ReadonlySet<string> = new Set([
  "triggers_skills",
  "triggers_items",
  "triggers_passives",
  "triggers_all_of",
]);

export type PublicSubmissionParseOutcome =
  | {
      readonly ok: true;
      readonly data: CookbookSubmissionV2;
      readonly overlapWarnings: readonly CookbookOverlapWarning[];
      readonly lang: "zh" | "en";
    }
  | {
      readonly ok: false;
      readonly code: "HONEYPOT" | CookbookSubmissionErrorCode;
      readonly error: string;
      readonly messageZh: string;
      readonly messageEn: string;
      readonly fieldErrors: Readonly<Record<string, readonly string[]>>;
      readonly formErrors: readonly string[];
    };

function readOptionalRawField(obj: Record<string, unknown>, key: string): string | undefined {
  const val = ownValue(obj, key);
  return typeof val === "string" ? val : undefined;
}

function formatBoundedUnknownKey(key: string): string {
  return hasForbiddenSubmissionControlChars(key, false)
    ? `<${countCodepoints(key)}-char argument>`
    : echoArg(key);
}

function splitTriggerCsv(raw: string | undefined): string[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const items = raw
    .split(/[\r\n,，]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return items.length > 0 ? items : undefined;
}

function buildErrorMessages(code: CookbookSubmissionErrorCode): {
  readonly error: string;
  readonly messageZh: string;
  readonly messageEn: string;
} {
  if (code === "INJECTION_REJECTED") {
    return {
      error: "Submission tripped content safety guardrails.",
      messageZh: "提交内容触发安全过滤，请勿包含脚本标签、事件处理器或提示词注入文本。",
      messageEn:
        "Submission triggered content safety guardrails (HTML/script or prompt injection).",
    };
  }
  if (code === "DENYLISTED_URL") {
    return {
      error: "Evidence URL domain is on the secondary guide-farm denylist.",
      messageZh:
        "证据链接属于低质二手攻略站黑名单，请改用游戏实测视频、PoE2 Wiki、Reddit 或 PoB2 Lua 源码。",
      messageEn:
        "Evidence URL belongs to a denylisted secondary guide farm. Use primary in-game tests, video, PoE2 Wiki, Reddit, or PoB2 Lua instead.",
    };
  }
  return {
    error: "Submission failed strict v2 contract validation.",
    messageZh: "提交未通过 v2 严格规范校验，请根据下方缺项提示补齐或修正后再提交。",
    messageEn: "Submission failed strict v2 validation. Please fix the highlighted fields.",
  };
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

function convertFlatFormToV2Object(raw: Record<string, unknown>):
  | { readonly ok: true; readonly payload: unknown }
  | {
      readonly ok: false;
      readonly msgEn: string;
      readonly msgZh: string;
      readonly field?: string;
    } {
  const prefillJsonRaw = readOptionalRawField(raw, "_prefill_payload");
  if (prefillJsonRaw !== undefined) {
    for (const key of Object.keys(raw)) {
      if (!PUBLIC_ENVELOPE_KEYS.has(key) && key !== "_prefill_payload") {
        const safeKey = formatBoundedUnknownKey(key);
        return {
          ok: false,
          msgZh: `包含未知表单字段：${safeKey}`,
          msgEn: `Unexpected submission field: ${safeKey}`,
        };
      }
    }
    try {
      const parsed: unknown = JSON.parse(prefillJsonRaw);
      return { ok: true, payload: parsed };
    } catch {
      return {
        ok: false,
        msgZh: "预填载荷格式无效，请重新打开预填链接。",
        msgEn: "Malformed prefill payload.",
      };
    }
  }

  const out: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(raw)) {
    if (PUBLIC_ENVELOPE_KEYS.has(key) || FLAT_FORM_TRIGGER_KEYS.has(key)) {
      continue;
    }
    if (!V2_PAYLOAD_KEYS.has(key)) {
      const safeKey = formatBoundedUnknownKey(key);
      return {
        ok: false,
        msgZh: `包含未知表单字段：${safeKey}`,
        msgEn: `Unexpected submission field: ${safeKey}`,
      };
    }
    out[key] = ownValue(raw, key);
  }

  const triggers: Record<string, unknown> = Object.create(null);
  const skills = splitTriggerCsv(readOptionalRawField(raw, "triggers_skills"));
  const items = splitTriggerCsv(readOptionalRawField(raw, "triggers_items"));
  const passives = splitTriggerCsv(readOptionalRawField(raw, "triggers_passives"));
  if (skills !== undefined) triggers.skills = skills;
  if (items !== undefined) triggers.items = items;
  if (passives !== undefined) triggers.passives = passives;

  const allOfRaw = readOptionalRawField(raw, "triggers_all_of")?.trim();
  if (allOfRaw !== undefined && allOfRaw.length > 0) {
    try {
      const parsedAllOf: unknown = JSON.parse(allOfRaw);
      triggers.all_of = parsedAllOf;
    } catch {
      return {
        ok: false,
        field: "triggers.all_of",
        msgZh: "联动触发器 all_of 必须是合法 JSON 数组。",
        msgEn: "triggers_all_of must be valid JSON array.",
      };
    }
  }
  out.triggers = triggers;
  return { ok: true, payload: out };
}

export function validatePublicSubmissionInput(
  raw: unknown,
  options: {
    readonly forcedSubmittedVia: "web_form" | "cli_prefill";
    readonly existingEntries: readonly CookbookOverlapCandidate[];
    readonly isFormUrlEncoded: boolean;
  },
): PublicSubmissionParseOutcome {
  if (!isRecord(raw)) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      error: "Invalid submission payload.",
      messageZh: "请求格式错误，请通过投稿表单提交。",
      messageEn: "Invalid submission payload.",
      fieldErrors: Object.create(null),
      formErrors: ["Submission payload must be a JSON object."],
    };
  }

  if (hasPrototypePollutionKey(raw)) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      error: "Forbidden prototype-pollution key.",
      messageZh: "请求包含非法保留字段名。",
      messageEn: "Forbidden prototype-pollution key.",
      fieldErrors: Object.create(null),
      formErrors: ["Forbidden prototype-pollution key (__proto__, constructor, prototype)."],
    };
  }

  const envelope = extractSubmissionEnvelope(raw);
  if (envelope.honeypotTriggered) {
    return {
      ok: false,
      code: "HONEYPOT",
      error: "Form validation failed.",
      messageZh: "表单校验失败，请刷新页面后重试。",
      messageEn: "Form validation failed.",
      fieldErrors: Object.create(null),
      formErrors: ["Form validation failed."],
    };
  }

  let submissionPayload: unknown;
  if (options.isFormUrlEncoded) {
    const converted = convertFlatFormToV2Object(raw);
    if (!converted.ok) {
      const fieldErrors: Record<string, readonly string[]> = Object.create(null);
      if (converted.field !== undefined) {
        fieldErrors[converted.field] = [converted.msgEn];
      }
      return {
        ok: false,
        code: "INVALID_FIELDS",
        error: converted.msgEn,
        messageZh: converted.msgZh,
        messageEn: converted.msgEn,
        fieldErrors,
        formErrors: converted.field === undefined ? [converted.msgEn] : [],
      };
    }
    submissionPayload = converted.payload;
  } else {
    const cleanObj: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(raw)) {
      if (PUBLIC_ENVELOPE_KEYS.has(key)) {
        continue;
      }
      if (!V2_PAYLOAD_KEYS.has(key)) {
        const safeKey = formatBoundedUnknownKey(key);
        return {
          ok: false,
          code: "INVALID_FIELDS",
          error: `Unexpected submission field: ${safeKey}`,
          messageZh: `包含未知表单字段：${safeKey}`,
          messageEn: `Unexpected submission field: ${safeKey}`,
          fieldErrors: Object.create(null),
          formErrors: [`Unexpected submission field: ${safeKey}`],
        };
      }
      cleanObj[key] = ownValue(raw, key);
    }
    submissionPayload = cleanObj;
  }

  const validated = validateCookbookSubmissionV2(submissionPayload, {
    forcedSubmittedVia: options.forcedSubmittedVia,
    existingEntries: options.existingEntries,
  });
  if (!validated.ok) {
    const msgs = buildErrorMessages(validated.code);
    return {
      ok: false,
      code: validated.code,
      error: msgs.error,
      messageZh: msgs.messageZh,
      messageEn: msgs.messageEn,
      fieldErrors: validated.fieldErrors,
      formErrors: validated.formErrors,
    };
  }

  return {
    ok: true,
    data: validated.data,
    overlapWarnings: validated.overlapWarnings,
    lang: envelope.lang,
  };
}

export function checkUnknownPayloadKeysBounded(raw: Record<string, unknown>): string | null {
  for (const key of Object.keys(raw)) {
    if (!V2_PAYLOAD_KEYS.has(key)) {
      return formatBoundedUnknownKey(key);
    }
  }
  return null;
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
 * - Neutralizes GitHub `#123` cross-reference autolinks (`#123` -> `#\u200B123`)
 */
export function sanitizeMarkdownForGithubIssue(raw: string): string {
  const normalized = raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n").replaceAll("```", "` ` `");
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
