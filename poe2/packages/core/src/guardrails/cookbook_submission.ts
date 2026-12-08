// SPDX-License-Identifier: GPL-3.0-only
import {
  type CookbookSubmissionV2,
  CookbookSubmissionV2Schema,
  type CookbookSubmittedVia,
  type CookbookTriggers,
  validateCookbookEvidenceUrl,
} from "@pob4agents/schema";
import { isRecord, ownValue } from "../guards.js";
import { foldHan } from "../i18n/han_fold.js";
import { normalizeLookupKey } from "../text.js";
import { scanCookbookInjection } from "./cookbook_validation.js";

const FORBIDDEN_PROTO_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const OPTIONAL_BLANK_STRIP_KEYS: ReadonlySet<string> = new Set([
  "entity_name_en",
  "entity_name_zh",
  "gate_question_zh",
  "summary_en",
  "evidence_url",
  "contributor",
]);

export interface CookbookOverlapCandidate {
  readonly slug: string;
  readonly title: string;
  readonly title_zh: string;
  readonly triggers: CookbookTriggers;
  readonly patch_verified: string;
  readonly status: "active" | "needs_reverify" | "upstream_fixed" | "retired";
}

export interface CookbookOverlapWarning {
  readonly slug: string;
  readonly title: string;
  readonly titleZh: string;
  readonly patchVerified: string;
  readonly reason: string;
}

export interface ValidateCookbookSubmissionOptions {
  readonly forcedSubmittedVia?: CookbookSubmittedVia | undefined;
  readonly existingEntries?: readonly CookbookOverlapCandidate[] | undefined;
}

export type CookbookSubmissionErrorCode =
  | "INVALID_FIELDS"
  | "INJECTION_REJECTED"
  | "DENYLISTED_URL";

export type CookbookSubmissionValidationResult =
  | {
      readonly ok: true;
      readonly data: CookbookSubmissionV2;
      readonly overlapWarnings: readonly CookbookOverlapWarning[];
    }
  | {
      readonly ok: false;
      readonly code: CookbookSubmissionErrorCode;
      readonly fieldErrors: Readonly<Record<string, readonly string[]>>;
      readonly formErrors: readonly string[];
    };

export function hasPrototypePollutionKey(value: unknown, depth = 0): boolean {
  if (depth > 24) {
    return true;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasPrototypePollutionKey(item, depth + 1)) {
        return true;
      }
    }
    return false;
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      return true;
    }
    if (isRecord(value)) {
      const child = ownValue(value, key);
      if (hasPrototypePollutionKey(child, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

export function hasForbiddenSubmissionControlChars(text: string, allowNewlines: boolean): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x7f || (code >= 0x80 && code <= 0x9f) || code === 0x2028 || code === 0x2029) {
      return true;
    }
    if (code < 0x20) {
      if (allowNewlines && code === 0x0a) {
        continue;
      }
      return true;
    }
  }
  return false;
}

function normalizeMatchTerm(raw: string): string {
  return normalizeLookupKey(foldHan(raw));
}

function collectNormalizedTriggerTerms(triggers: CookbookTriggers): Set<string> {
  const out = new Set<string>();
  const addList = (list: readonly string[] | undefined): void => {
    if (list === undefined) {
      return;
    }
    for (const item of list) {
      const norm = normalizeMatchTerm(item);
      if (norm.length > 0) {
        out.add(norm);
      }
    }
  };
  addList(triggers.skills);
  addList(triggers.items);
  addList(triggers.passives);
  if (triggers.all_of !== undefined) {
    for (const clause of triggers.all_of) {
      addList(clause.skills);
      addList(clause.items);
      addList(clause.passives);
    }
  }
  return out;
}

function entityMatchesExisting(
  submissionNames: readonly string[],
  entry: CookbookOverlapCandidate,
  entryTriggers: ReadonlySet<string>,
): boolean {
  const entryTitleEn = normalizeMatchTerm(entry.title);
  const entryTitleZh = normalizeMatchTerm(entry.title_zh);
  const entrySlug = entry.slug.toLowerCase();

  for (const name of submissionNames) {
    if (name.length === 0) {
      continue;
    }
    if (name === entrySlug || name === entryTitleEn || name === entryTitleZh) {
      return true;
    }
    if (entryTriggers.has(name)) {
      return true;
    }
    if (name.length >= 2 && (entryTitleEn.includes(name) || entryTitleZh.includes(name))) {
      return true;
    }
    for (const trig of entryTriggers) {
      if (name.length >= 3 && trig.length >= 3 && (trig.includes(name) || name.includes(trig))) {
        return true;
      }
    }
  }
  return false;
}

export function findCookbookSubmissionOverlaps(
  submission: CookbookSubmissionV2,
  existingEntries: readonly CookbookOverlapCandidate[],
): readonly CookbookOverlapWarning[] {
  if (existingEntries.length === 0) {
    return [];
  }
  const submissionNames: string[] = [];
  if (submission.entity_name_en !== undefined) {
    const n = normalizeMatchTerm(submission.entity_name_en);
    if (n.length > 0) submissionNames.push(n);
  }
  if (submission.entity_name_zh !== undefined) {
    const n = normalizeMatchTerm(submission.entity_name_zh);
    if (n.length > 0) submissionNames.push(n);
  }
  const subTriggers = collectNormalizedTriggerTerms(submission.triggers);
  const warnings: CookbookOverlapWarning[] = [];

  for (const entry of existingEntries) {
    if (entry.status !== "active" && entry.status !== "needs_reverify") {
      continue;
    }
    const entryTriggers = collectNormalizedTriggerTerms(entry.triggers);
    if (!entityMatchesExisting(submissionNames, entry, entryTriggers)) {
      continue;
    }
    let sharedCount = 0;
    for (const term of subTriggers) {
      if (entryTriggers.has(term)) {
        sharedCount += 1;
      }
    }
    const denom = Math.min(subTriggers.size, entryTriggers.size);
    if (denom > 0 && sharedCount > 0 && sharedCount / denom >= 0.5) {
      warnings.push({
        slug: entry.slug,
        title: entry.title,
        titleZh: entry.title_zh,
        patchVerified: entry.patch_verified,
        reason: `与已有条目 '${entry.slug}'（${entry.title_zh}，验证版本 ${entry.patch_verified}）实体及触发器高度重叠，请确认是否属于新版本机制变更或修复而非重复投稿。`,
      });
    }
  }
  return warnings;
}

function addFieldError(fieldErrors: Map<string, string[]>, field: string, message: string): void {
  const existing = fieldErrors.get(field) ?? [];
  if (!existing.includes(message)) {
    existing.push(message);
  }
  fieldErrors.set(field, existing);
}

function mapToRecord(
  map: ReadonlyMap<string, readonly string[]>,
): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = Object.create(null);
  for (const [key, value] of map.entries()) {
    out[key] = value;
  }
  return out;
}

function buildNormalizedInputObject(
  rawInput: Record<string, unknown>,
  forcedSubmittedVia: CookbookSubmittedVia | undefined,
): Record<string, unknown> {
  const clean: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(rawInput)) {
    const rawVal = ownValue(rawInput, key);
    if (typeof rawVal === "string") {
      const normalizedStr =
        key === "repro_steps" ? rawVal.replaceAll("\r\n", "\n").replaceAll("\r", "\n") : rawVal;
      if (OPTIONAL_BLANK_STRIP_KEYS.has(key) && normalizedStr.trim().length === 0) {
        continue;
      }
      clean[key] = normalizedStr;
    } else {
      clean[key] = rawVal;
    }
  }
  if (forcedSubmittedVia !== undefined) {
    clean.submitted_via = forcedSubmittedVia;
  }
  return clean;
}

function collectSubmissionTextTargets(
  data: CookbookSubmissionV2,
): ReadonlyArray<readonly [string, string, boolean]> {
  const targets: Array<readonly [string, string, boolean]> = [
    ["trigger_condition", data.trigger_condition, false],
    ["game_patch", data.game_patch, false],
    ["pob_behavior", data.pob_behavior, false],
    ["actual_behavior", data.actual_behavior, false],
    ["summary_zh", data.summary_zh, false],
    ["repro_steps", data.repro_steps, true],
  ];
  if (data.entity_name_en !== undefined)
    targets.push(["entity_name_en", data.entity_name_en, false]);
  if (data.entity_name_zh !== undefined)
    targets.push(["entity_name_zh", data.entity_name_zh, false]);
  if (data.gate_question_zh !== undefined) {
    targets.push(["gate_question_zh", data.gate_question_zh, false]);
  }
  if (data.summary_en !== undefined) targets.push(["summary_en", data.summary_en, false]);
  if (data.evidence_url !== undefined) targets.push(["evidence_url", data.evidence_url, false]);
  if (data.contributor !== undefined) targets.push(["contributor", data.contributor, false]);

  const pushTriggerList = (prefix: string, list: readonly string[] | undefined): void => {
    if (list === undefined) return;
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (item !== undefined) {
        targets.push([`${prefix}[${i}]`, item, false]);
      }
    }
  };
  pushTriggerList("triggers.skills", data.triggers.skills);
  pushTriggerList("triggers.items", data.triggers.items);
  pushTriggerList("triggers.passives", data.triggers.passives);
  if (data.triggers.all_of !== undefined) {
    for (let j = 0; j < data.triggers.all_of.length; j += 1) {
      const clause = data.triggers.all_of[j];
      if (clause === undefined) continue;
      pushTriggerList(`triggers.all_of[${j}].skills`, clause.skills);
      pushTriggerList(`triggers.all_of[${j}].items`, clause.items);
      pushTriggerList(`triggers.all_of[${j}].passives`, clause.passives);
    }
  }
  return targets;
}

export function validateCookbookSubmissionV2(
  rawInput: unknown,
  options: ValidateCookbookSubmissionOptions = {},
): CookbookSubmissionValidationResult {
  if (!isRecord(rawInput)) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      fieldErrors: Object.create(null),
      formErrors: ["Submission payload must be a JSON object."],
    };
  }
  if (hasPrototypePollutionKey(rawInput)) {
    return {
      ok: false,
      code: "INVALID_FIELDS",
      fieldErrors: Object.create(null),
      formErrors: ["Forbidden prototype-pollution key (__proto__, constructor, prototype)."],
    };
  }

  const clean = buildNormalizedInputObject(rawInput, options.forcedSubmittedVia);
  const parsed = CookbookSubmissionV2Schema.safeParse(clean);
  if (!parsed.success) {
    const fieldErrors = new Map<string, string[]>();
    const formErrors: string[] = [];
    for (const issue of parsed.error.issues) {
      if (issue.path.length === 0) {
        formErrors.push(issue.message);
      } else {
        addFieldError(fieldErrors, issue.path.join("."), issue.message);
      }
    }
    const rawUrl = ownValue(clean, "evidence_url");
    let hasDenylistedUrl = false;
    if (typeof rawUrl === "string" && rawUrl.trim().length > 0) {
      const urlCheck = validateCookbookEvidenceUrl(rawUrl);
      if (!urlCheck.ok && urlCheck.denylisted) {
        hasDenylistedUrl = true;
      }
    }
    return {
      ok: false,
      code: hasDenylistedUrl ? "DENYLISTED_URL" : "INVALID_FIELDS",
      fieldErrors: mapToRecord(fieldErrors),
      formErrors,
    };
  }

  const data = parsed.data;
  const fieldErrors = new Map<string, string[]>();
  const formErrors: string[] = [];
  let hasInjection = false;

  for (const [field, value, allowNewlines] of collectSubmissionTextTargets(data)) {
    if (hasForbiddenSubmissionControlChars(value, allowNewlines)) {
      addFieldError(
        fieldErrors,
        field,
        allowNewlines
          ? "Contains forbidden control characters (only newline '\\n' is permitted in repro_steps)."
          : "Contains forbidden control characters or line breaks.",
      );
    }
    const hits = scanCookbookInjection(value);
    if (hits.length > 0) {
      hasInjection = true;
      addFieldError(fieldErrors, field, `Tripped content safety guardrail (${hits.join(", ")}).`);
    }
  }

  if (fieldErrors.size > 0 || formErrors.length > 0) {
    return {
      ok: false,
      code: hasInjection ? "INJECTION_REJECTED" : "INVALID_FIELDS",
      fieldErrors: mapToRecord(fieldErrors),
      formErrors,
    };
  }

  const overlapWarnings =
    options.existingEntries !== undefined
      ? findCookbookSubmissionOverlaps(data, options.existingEntries)
      : [];

  return {
    ok: true,
    data,
    overlapWarnings,
  };
}
