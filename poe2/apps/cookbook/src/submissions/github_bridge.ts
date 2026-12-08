// SPDX-License-Identifier: GPL-3.0-only
import { type CookbookOverlapWarning, echoText, redactSecrets } from "@pob4agents/core";
import type { CookbookSubmissionV2 } from "@pob4agents/schema";
import { z } from "zod";
import { sanitizeMarkdownForGithubIssue } from "../security/submission_schema.js";

const GITHUB_REPO_RE = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const DEFAULT_GITHUB_API_BASE = "https://api.github.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const SUBMISSION_LABEL = "cookbook-submission";

const GithubIssueResponseSchema = z.object({
  number: z.number().int().positive(),
  html_url: z
    .string()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
      message: "Issue URL must be http(s)",
    }),
});

export interface GithubBridgeOptions {
  readonly token: string;
  readonly repo: string;
  readonly apiBaseUrl?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export type GithubBridgeResult =
  | {
      readonly ok: true;
      readonly issueNumber: number;
      readonly issueUrl: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export function isValidGithubRepoSlug(repo: string): boolean {
  return GITHUB_REPO_RE.test(repo.trim());
}

function displayEntityName(submission: CookbookSubmissionV2): string {
  const parts: string[] = [];
  if (submission.entity_name_zh !== undefined) {
    parts.push(submission.entity_name_zh);
  }
  if (submission.entity_name_en !== undefined) {
    parts.push(submission.entity_name_en);
  }
  return parts.join(" / ");
}

export function buildGithubIssueTitle(submission: CookbookSubmissionV2): string {
  const cleanName = sanitizeMarkdownForGithubIssue(displayEntityName(submission))
    .replaceAll("\n", " ")
    .trim();
  const cleanPatch = sanitizeMarkdownForGithubIssue(submission.game_patch)
    .replaceAll("\n", " ")
    .trim();
  const rawTitle = `[Cookbook v2] [${submission.category}] ${cleanName} (${cleanPatch})`;
  return rawTitle.length > 200 ? `${rawTitle.slice(0, 197)}...` : rawTitle;
}

function sanitizeInlineCodeSpan(raw: string): string {
  return sanitizeMarkdownForGithubIssue(raw)
    .replaceAll("`", "'")
    .replaceAll("\n", " ")
    .replaceAll("[", "(")
    .replaceAll("]", ")");
}

function formatTriggersForIssue(triggers: CookbookSubmissionV2["triggers"]): readonly string[] {
  const rows: string[] = [];
  if (triggers.skills !== undefined && triggers.skills.length > 0) {
    rows.push(
      `- **Skills**: ${triggers.skills.map((s) => `\`${sanitizeInlineCodeSpan(s)}\``).join(", ")}`,
    );
  }
  if (triggers.items !== undefined && triggers.items.length > 0) {
    rows.push(
      `- **Items**: ${triggers.items.map((s) => `\`${sanitizeInlineCodeSpan(s)}\``).join(", ")}`,
    );
  }
  if (triggers.passives !== undefined && triggers.passives.length > 0) {
    rows.push(
      `- **Passives**: ${triggers.passives.map((s) => `\`${sanitizeInlineCodeSpan(s)}\``).join(", ")}`,
    );
  }
  if (triggers.all_of !== undefined && triggers.all_of.length > 0) {
    for (let i = 0; i < triggers.all_of.length; i += 1) {
      const clause = triggers.all_of[i];
      if (clause === undefined) continue;
      rows.push(`- **all_of[${i}]**: \`${sanitizeInlineCodeSpan(JSON.stringify(clause))}\``);
    }
  }
  return rows;
}

export function buildGithubIssueBody(
  submissionId: string,
  receivedAt: string,
  submission: CookbookSubmissionV2,
  overlapWarnings: readonly CookbookOverlapWarning[] = [],
): string {
  const safeEntityEn =
    submission.entity_name_en !== undefined
      ? sanitizeMarkdownForGithubIssue(submission.entity_name_en)
      : "*(omitted)*";
  const safeEntityZh =
    submission.entity_name_zh !== undefined
      ? sanitizeMarkdownForGithubIssue(submission.entity_name_zh)
      : "*(omitted)*";
  const safeTriggerCond = sanitizeMarkdownForGithubIssue(submission.trigger_condition);
  const safePatch = sanitizeMarkdownForGithubIssue(submission.game_patch);
  const safeGateQ =
    submission.gate_question_zh !== undefined
      ? sanitizeMarkdownForGithubIssue(submission.gate_question_zh)
      : "*(none)*";
  const safePob = sanitizeMarkdownForGithubIssue(submission.pob_behavior);
  const safeActual = sanitizeMarkdownForGithubIssue(submission.actual_behavior);
  const safeSummaryZh = sanitizeMarkdownForGithubIssue(submission.summary_zh);
  const safeSummaryEn =
    submission.summary_en !== undefined
      ? sanitizeMarkdownForGithubIssue(submission.summary_en)
      : "*(omitted)*";
  const safeRepro = sanitizeMarkdownForGithubIssue(submission.repro_steps);
  const safeUrl =
    submission.evidence_url !== undefined
      ? sanitizeMarkdownForGithubIssue(submission.evidence_url)
      : "*(none)*";
  const safeContributor =
    submission.contributor !== undefined
      ? sanitizeMarkdownForGithubIssue(submission.contributor)
      : "Anonymous / 匿名";

  const lines: string[] = [
    "> Structured Cookbook v2 submission (`CookbookSubmissionV2Schema`). Untrusted user/agent input — verify against PoB2 Lua / empirical evidence before merging into `poe2/cookbook/entries/`.",
    "",
    `- **Submission ID**: \`${submissionId}\``,
    `- **Received At (UTC)**: \`${receivedAt}\``,
    `- **Submitted Via**: \`${submission.submitted_via}\``,
    `- **Category**: \`${submission.category}\``,
    `- **Entity Kind**: \`${submission.entity_kind}\``,
    `- **Entity Name (EN)**: ${safeEntityEn}`,
    `- **Entity Name (ZH)**: ${safeEntityZh}`,
    `- **Game Patch**: \`${safePatch}\``,
    `- **Severity**: \`${submission.severity}\``,
    `- **Gate Question (ZH)**: ${safeGateQ}`,
    `- **Evidence Type**: \`${submission.evidence_type}\``,
    `- **Evidence URL**: ${safeUrl}`,
    `- **Contributor**: ${safeContributor}`,
    "",
    "## Triggers",
    "",
    ...formatTriggersForIssue(submission.triggers),
    "",
    "## Trigger Condition",
    "",
    safeTriggerCond,
    "",
    "## PoB2 Behavior (Misconception / Gap)",
    "",
    safePob,
    "",
    "## Actual In-Game Behavior",
    "",
    safeActual,
    "",
    "## Summary (ZH)",
    "",
    safeSummaryZh,
    "",
    "## Summary (EN)",
    "",
    safeSummaryEn,
    "",
    "## Reproduction Steps & Measurements",
    "",
    safeRepro,
  ];

  if (overlapWarnings.length > 0) {
    lines.push("", "## Potential Overlap Warnings", "");
    for (const w of overlapWarnings) {
      lines.push(
        `- \`${sanitizeMarkdownForGithubIssue(w.slug)}\` (verified \`${sanitizeMarkdownForGithubIssue(w.patchVerified)}\`): ${sanitizeMarkdownForGithubIssue(w.reason)}`,
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

function scrubTokenAndBound(raw: string, token: string): string {
  const withoutToken = token.length > 0 ? raw.replaceAll(token, "[REDACTED]") : raw;
  return echoText(redactSecrets(withoutToken));
}

export class GithubIssueBridge {
  private readonly token: string;
  private readonly repo: string;
  private readonly apiBaseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GithubBridgeOptions) {
    if (!isValidGithubRepoSlug(options.repo)) {
      throw new Error(`Invalid GitHub repository format: '${echoText(options.repo)}'.`);
    }
    if (options.token.trim().length === 0) {
      throw new Error("GitHub bridge token must be non-empty.");
    }
    this.token = options.token.trim();
    this.repo = options.repo.trim();
    const base = (options.apiBaseUrl ?? DEFAULT_GITHUB_API_BASE).trim();
    this.apiBaseUrl = base.endsWith("/") ? base.slice(0, -1) : base;
    this.timeoutMs = Math.max(100, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async createSubmissionIssue(input: {
    readonly submissionId: string;
    readonly receivedAt: string;
    readonly submission: CookbookSubmissionV2;
    readonly overlapWarnings?: readonly CookbookOverlapWarning[] | undefined;
    readonly timeoutMs?: number | undefined;
  }): Promise<GithubBridgeResult> {
    const endpoint = `${this.apiBaseUrl}/repos/${this.repo}/issues`;
    const effectiveTimeoutMs =
      input.timeoutMs !== undefined
        ? Math.max(100, Math.min(this.timeoutMs, Math.trunc(input.timeoutMs)))
        : this.timeoutMs;
    const payload = {
      title: buildGithubIssueTitle(input.submission),
      body: buildGithubIssueBody(
        input.submissionId,
        input.receivedAt,
        input.submission,
        input.overlapWarnings,
      ),
      labels: [SUBMISSION_LABEL],
    };

    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json; charset=utf-8",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "pob2-cookbook",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(effectiveTimeoutMs),
      });

      const responseText = await response.text();
      if (!response.ok) {
        return {
          ok: false,
          error: `GitHub API returned HTTP ${response.status}: ${scrubTokenAndBound(responseText.slice(0, 160), this.token)}`,
        };
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(responseText);
      } catch {
        return {
          ok: false,
          error: "GitHub API returned invalid JSON.",
        };
      }

      const validated = GithubIssueResponseSchema.safeParse(parsedJson);
      if (!validated.success) {
        return {
          ok: false,
          error: "GitHub API response missing expected issue number or html_url.",
        };
      }

      return {
        ok: true,
        issueNumber: validated.data.number,
        issueUrl: validated.data.html_url,
      };
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return {
        ok: false,
        error: `GitHub bridge request failed: ${scrubTokenAndBound(msg, this.token)}`,
      };
    }
  }
}
