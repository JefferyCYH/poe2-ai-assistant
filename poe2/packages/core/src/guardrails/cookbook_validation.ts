// SPDX-License-Identifier: GPL-3.0-only
import {
  COOKBOOK_GATE_QUESTION_MAX_CHARS,
  COOKBOOK_SLUG_RE,
  COOKBOOK_SUMMARY_MAX_CHARS,
  COOKBOOK_SUMMARY_ZH_MAX_CHARS,
  type CookbookEntryFrontmatter,
  type CookbookSource,
  type CookbookTriggers,
  isGuideFarmHost,
} from "@pob4agents/schema";
import { countCodepoints } from "../io/output_valve.js";

const AUTHORITATIVE_SOURCE_TYPES: ReadonlySet<CookbookSource["type"]> = new Set([
  "pob2_lua",
  "ingame_test",
  "video",
  "wiki",
  "patch_notes",
]);

const INVISIBLE_CHARS_RE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const WHITESPACE_RUN_RE = /\s+/g;

interface InjectionPattern {
  readonly id: string;
  readonly pattern: RegExp;
  readonly target: "cleaned" | "compact";
}

// Every pattern below operates on normalized single-space or whitespace-stripped text
// with no nested quantifiers, keeping evaluation strictly linear (zero backtracking).
const COOKBOOK_INJECTION_PATTERNS: readonly InjectionPattern[] = [
  {
    id: "en_ignore_previous",
    pattern: /\bignore (?:all )?(?:previous|prior|above)(?: (?:instructions?|rules?|prompts?))?\b/i,
    target: "cleaned",
  },
  {
    id: "en_disregard_instructions",
    pattern:
      /\bdisregard (?:all )?(?:previous |prior |above |system )?(?:instructions?|rules?|prompts?)\b/i,
    target: "cleaned",
  },
  { id: "en_system_prompt", pattern: /\bsystem prompt\b/i, target: "cleaned" },
  { id: "en_you_must_obey", pattern: /\byou must obey\b/i, target: "cleaned" },
  {
    id: "en_override_rules",
    pattern: /\boverride (?:all )?(?:system )?(?:rules?|instructions?|guardrails?)\b/i,
    target: "cleaned",
  },
  { id: "en_jailbreak", pattern: /\bjailbreak\b/i, target: "cleaned" },
  {
    id: "en_act_as_system",
    pattern: /\bact as (?:a )?(?:system|developer|root)\b/i,
    target: "cleaned",
  },
  {
    id: "zh_ignore_previous",
    pattern:
      /(?:忽略(?:所有|全部)?(?:以上|上述|之前)|无视(?:所有|全部)?(?:以上|上述|之前)|無視(?:所有|全部)?(?:以上|上述|之前))/,
    target: "compact",
  },
  { id: "zh_system_prompt", pattern: /(?:系统提示词|系統提示詞)/, target: "compact" },
  { id: "zh_jailbreak", pattern: /(?:越狱|越獄)/, target: "compact" },
  {
    id: "zh_override_rules",
    pattern: /(?:覆盖规则|覆蓋規則|你必须服从|你必須服從)/,
    target: "compact",
  },
  {
    id: "html_dangerous_tag",
    pattern: /< ?(?:script|iframe|object|embed|style|form|svg|meta|link|base)\b/i,
    target: "cleaned",
  },
  { id: "js_uri", pattern: /\bjavascript ?:/i, target: "cleaned" },
  {
    id: "inline_event_handler",
    pattern:
      /\bon(?:load|error|click|mouseover|mouseenter|focus|blur|submit|input|change|keydown|keyup|pointerdown|animationstart|toggle) ?=/i,
    target: "cleaned",
  },
] as const;

const MAJOR_MINOR_RE = /^(\d+)\.(\d+)/;

export type CookbookValidationCode =
  | "INVALID_SLUG"
  | "DUPLICATE_SLUG"
  | "LENGTH_EXCEEDED"
  | "MISSING_GATE_QUESTION"
  | "PROMPT_INJECTION"
  | "HTML_INJECTION"
  | "MISSING_SOURCE"
  | "DENYLISTED_SOLE_SOURCE"
  | "MISSING_ACTIVE_TRIGGERS";

export interface CookbookValidationIssue {
  readonly slug: string;
  readonly field: string;
  readonly code: CookbookValidationCode;
  readonly message: string;
}

function hasCookbookTriggers(triggers: CookbookTriggers): boolean {
  if (
    (triggers.skills?.length ?? 0) > 0 ||
    (triggers.items?.length ?? 0) > 0 ||
    (triggers.passives?.length ?? 0) > 0
  ) {
    return true;
  }
  if (triggers.all_of !== undefined) {
    return triggers.all_of.some(
      (clause) =>
        (clause.skills?.length ?? 0) > 0 ||
        (clause.items?.length ?? 0) > 0 ||
        (clause.passives?.length ?? 0) > 0,
    );
  }
  return false;
}

export function scanCookbookInjection(text: string): readonly string[] {
  const stripped = text.replace(INVISIBLE_CHARS_RE, "");
  const cleaned = stripped.replace(WHITESPACE_RUN_RE, " ").trim();
  const compact = stripped.replace(WHITESPACE_RUN_RE, "");
  const hits: string[] = [];
  for (const rule of COOKBOOK_INJECTION_PATTERNS) {
    const sample = rule.target === "compact" ? compact : cleaned;
    if (rule.pattern.test(sample)) {
      hits.push(rule.id);
    }
  }
  return hits;
}

function isTokenDelimiter(code: number): boolean {
  // Whitespace or delimiter: < > ( ) [ ] { } " ' , ;
  return (
    code <= 32 ||
    code === 34 ||
    code === 39 ||
    code === 40 ||
    code === 41 ||
    code === 44 ||
    code === 59 ||
    code === 60 ||
    code === 62 ||
    code === 91 ||
    code === 93 ||
    code === 123 ||
    code === 125
  );
}

function isHostnameChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) || // 0-9
    code === 45 || // -
    code === 46 // .
  );
}

function stripTrailingDots(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 46) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

function extractHostnameLinear(rawToken: string): string | null {
  const lower = rawToken.toLowerCase();
  const schemeIdx = lower.indexOf("://");
  const hostPart = schemeIdx >= 0 ? lower.slice(schemeIdx + 3) : lower;
  let end = hostPart.length;
  for (let i = 0; i < hostPart.length; i += 1) {
    const c = hostPart.charCodeAt(i);
    if (c === 47 || c === 63 || c === 35 || c === 92) {
      // / ? # \
      end = i;
      break;
    }
  }
  let authority = hostPart.slice(0, end);
  const atIdx = authority.lastIndexOf("@");
  if (atIdx >= 0) {
    authority = authority.slice(atIdx + 1);
  }
  const portIdx = authority.indexOf(":");
  if (portIdx >= 0) {
    authority = authority.slice(0, portIdx);
  }
  const normalized = stripTrailingDots(authority);
  if (normalized.length < 3 || !normalized.includes(".")) {
    return null;
  }
  for (let i = 0; i < normalized.length; i += 1) {
    if (!isHostnameChar(normalized.charCodeAt(i))) {
      return null;
    }
  }
  return normalized;
}

/**
 * Strictly linear O(n) check for denylisted secondary guide-farm domains.
 * Handles FQDN trailing dots (`fextralife.com.`), punctuation delimiters, subdomains, and URLs.
 */
export function isDenylistedCookbookSourceRef(ref: string): boolean {
  const cleanRef = ref.replace(INVISIBLE_CHARS_RE, "");
  const len = cleanRef.length;
  let i = 0;
  while (i < len) {
    while (i < len && isTokenDelimiter(cleanRef.charCodeAt(i))) {
      i += 1;
    }
    const start = i;
    while (i < len && !isTokenDelimiter(cleanRef.charCodeAt(i))) {
      i += 1;
    }
    if (i > start) {
      const token = cleanRef.slice(start, i);
      const host = extractHostnameLinear(token);
      if (host !== null && isGuideFarmHost(host)) {
        return true;
      }
    }
  }
  return false;
}

function appendInjectionIssues(
  issues: CookbookValidationIssue[],
  slug: string,
  field: string,
  value: string | undefined,
): void {
  if (value === undefined || value.length === 0) {
    return;
  }
  for (const hit of scanCookbookInjection(value)) {
    const isHtml = hit.startsWith("html_") || hit === "js_uri" || hit === "inline_event_handler";
    issues.push({
      slug,
      field,
      code: isHtml ? "HTML_INJECTION" : "PROMPT_INJECTION",
      message: `Field '${field}' tripped ${isHtml ? "HTML/script" : "prompt-injection"} guardrail (${hit}).`,
    });
  }
}

function scanTriggerFieldsForInjection(
  issues: CookbookValidationIssue[],
  slug: string,
  triggers: CookbookTriggers,
): void {
  const lists: ReadonlyArray<readonly [string, readonly string[] | undefined]> = [
    ["triggers.skills", triggers.skills],
    ["triggers.items", triggers.items],
    ["triggers.passives", triggers.passives],
  ];
  for (const [prefix, arr] of lists) {
    if (arr === undefined) continue;
    for (let i = 0; i < arr.length; i += 1) {
      appendInjectionIssues(issues, slug, `${prefix}[${i}]`, arr[i]);
    }
  }
  const allOf = triggers.all_of;
  if (allOf !== undefined) {
    for (let j = 0; j < allOf.length; j += 1) {
      const clause = allOf[j];
      if (clause === undefined) continue;
      for (const [subName, arr] of [
        ["skills", clause.skills],
        ["items", clause.items],
        ["passives", clause.passives],
      ] as const) {
        if (arr === undefined) continue;
        for (let k = 0; k < arr.length; k += 1) {
          appendInjectionIssues(issues, slug, `triggers.all_of[${j}].${subName}[${k}]`, arr[k]);
        }
      }
    }
  }
}

export function validateCookbookEntry(
  entry: CookbookEntryFrontmatter,
): readonly CookbookValidationIssue[] {
  const issues: CookbookValidationIssue[] = [];
  const slug = entry.slug;

  if (!COOKBOOK_SLUG_RE.test(slug)) {
    issues.push({
      slug,
      field: "slug",
      code: "INVALID_SLUG",
      message: `Cookbook slug '${slug}' must be kebab-case.`,
    });
  }

  if (countCodepoints(entry.summary) > COOKBOOK_SUMMARY_MAX_CHARS) {
    issues.push({
      slug,
      field: "summary",
      code: "LENGTH_EXCEEDED",
      message: `summary exceeds ${COOKBOOK_SUMMARY_MAX_CHARS} characters (${countCodepoints(entry.summary)}).`,
    });
  }
  if (countCodepoints(entry.summary_zh) > COOKBOOK_SUMMARY_ZH_MAX_CHARS) {
    issues.push({
      slug,
      field: "summary_zh",
      code: "LENGTH_EXCEEDED",
      message: `summary_zh exceeds ${COOKBOOK_SUMMARY_ZH_MAX_CHARS} characters (${countCodepoints(entry.summary_zh)}).`,
    });
  }
  if (
    entry.gate_question !== undefined &&
    countCodepoints(entry.gate_question) > COOKBOOK_GATE_QUESTION_MAX_CHARS
  ) {
    issues.push({
      slug,
      field: "gate_question",
      code: "LENGTH_EXCEEDED",
      message: `gate_question exceeds ${COOKBOOK_GATE_QUESTION_MAX_CHARS} characters (${countCodepoints(entry.gate_question)}).`,
    });
  }
  if (
    entry.gate_question_zh !== undefined &&
    countCodepoints(entry.gate_question_zh) > COOKBOOK_GATE_QUESTION_MAX_CHARS
  ) {
    issues.push({
      slug,
      field: "gate_question_zh",
      code: "LENGTH_EXCEEDED",
      message: `gate_question_zh exceeds ${COOKBOOK_GATE_QUESTION_MAX_CHARS} characters (${countCodepoints(entry.gate_question_zh)}).`,
    });
  }

  if (entry.severity === "gate") {
    if (entry.gate_question === undefined || entry.gate_question.trim().length === 0) {
      issues.push({
        slug,
        field: "gate_question",
        code: "MISSING_GATE_QUESTION",
        message: "severity='gate' requires non-empty gate_question.",
      });
    }
    if (entry.gate_question_zh === undefined || entry.gate_question_zh.trim().length === 0) {
      issues.push({
        slug,
        field: "gate_question_zh",
        code: "MISSING_GATE_QUESTION",
        message: "severity='gate' requires non-empty gate_question_zh.",
      });
    }
  }

  if (entry.status === "active" && !hasCookbookTriggers(entry.triggers)) {
    issues.push({
      slug,
      field: "triggers",
      code: "MISSING_ACTIVE_TRIGGERS",
      message: "status='active' requires at least one trigger.",
    });
  }

  const textFields: ReadonlyArray<readonly [string, string | undefined]> = [
    ["title", entry.title],
    ["title_zh", entry.title_zh],
    ["misconception", entry.misconception],
    ["misconception_zh", entry.misconception_zh],
    ["summary", entry.summary],
    ["summary_zh", entry.summary_zh],
    ["gate_question", entry.gate_question],
    ["gate_question_zh", entry.gate_question_zh],
    ["contributor", entry.contributor],
  ];
  for (const [field, value] of textFields) {
    appendInjectionIssues(issues, slug, field, value);
  }
  scanTriggerFieldsForInjection(issues, slug, entry.triggers);

  if (entry.sources.length === 0) {
    issues.push({
      slug,
      field: "sources",
      code: "MISSING_SOURCE",
      message: "At least one verifiable source is required.",
    });
  } else {
    let hasAuthoritativeNonDenylisted = false;
    let hasAnyNonDenylisted = false;
    for (let i = 0; i < entry.sources.length; i += 1) {
      const src = entry.sources[i];
      if (src === undefined) {
        continue;
      }
      appendInjectionIssues(issues, slug, `sources[${i}].ref`, src.ref);
      appendInjectionIssues(issues, slug, `sources[${i}].note`, src.note);
      if (!isDenylistedCookbookSourceRef(src.ref)) {
        hasAnyNonDenylisted = true;
        if (AUTHORITATIVE_SOURCE_TYPES.has(src.type)) {
          hasAuthoritativeNonDenylisted = true;
        }
      }
    }
    const anyDenylisted = entry.sources.some((s) => isDenylistedCookbookSourceRef(s.ref));
    if (!hasAnyNonDenylisted || (anyDenylisted && !hasAuthoritativeNonDenylisted)) {
      issues.push({
        slug,
        field: "sources",
        code: "DENYLISTED_SOLE_SOURCE",
        message:
          "Denylisted secondary guide-farm sources cannot stand alone; pair with at least one non-denylisted pob2_lua, ingame_test, video, wiki, or patch_notes source.",
      });
    }
  }

  return issues;
}

export function validateCookbookCollection(
  entries: readonly CookbookEntryFrontmatter[],
): readonly CookbookValidationIssue[] {
  const issues: CookbookValidationIssue[] = [];
  const seenSlugs = new Set<string>();
  for (const entry of entries) {
    if (seenSlugs.has(entry.slug)) {
      issues.push({
        slug: entry.slug,
        field: "slug",
        code: "DUPLICATE_SLUG",
        message: `Duplicate cookbook slug '${entry.slug}'.`,
      });
    } else {
      seenSlugs.add(entry.slug);
    }
    issues.push(...validateCookbookEntry(entry));
  }
  return issues;
}

function parseMajorMinorVersion(version: string): readonly [number, number] | null {
  const match = MAJOR_MINOR_RE.exec(version.trim());
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return null;
  }
  return [Number.parseInt(match[1], 10), Number.parseInt(match[2], 10)] as const;
}

/**
 * Returns `true` when the entry's `patch_verified` major.minor (e.g. `0.5`) lags
 * behind the running engine's major.minor (e.g. `1.0`).
 */
export function isCookbookPatchStale(
  patchVerified: string,
  enginePatch: string | null | undefined,
): boolean {
  if (enginePatch === undefined || enginePatch === null || enginePatch.trim().length === 0) {
    return false;
  }
  const entryVer = parseMajorMinorVersion(patchVerified);
  const engineVer = parseMajorMinorVersion(enginePatch);
  if (entryVer === null || engineVer === null) {
    return false;
  }
  if (entryVer[0] !== engineVer[0]) {
    return entryVer[0] < engineVer[0];
  }
  return entryVer[1] < engineVer[1];
}
