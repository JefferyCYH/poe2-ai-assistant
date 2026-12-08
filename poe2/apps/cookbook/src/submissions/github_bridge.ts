// SPDX-License-Identifier: GPL-3.0-only
import { echoText, redactSecrets } from "@pob4agents/core";
import { z } from "zod";
import {
  sanitizeMarkdownForGithubIssue,
  type ValidatedSubmission,
} from "../security/submission_schema.js";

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

export function buildGithubIssueTitle(submission: ValidatedSubmission): string {
  const cleanName = sanitizeMarkdownForGithubIssue(submission.mechanicName)
    .replaceAll("\n", " ")
    .trim();
  const cleanPatch = sanitizeMarkdownForGithubIssue(submission.gamePatch)
    .replaceAll("\n", " ")
    .trim();
  const rawTitle = `[Cookbook 投稿] ${cleanName} (${cleanPatch})`;
  return rawTitle.length > 200 ? `${rawTitle.slice(0, 197)}...` : rawTitle;
}

export function buildGithubIssueBody(
  submissionId: string,
  receivedAt: string,
  submission: ValidatedSubmission,
): string {
  const safeMechanic = sanitizeMarkdownForGithubIssue(submission.mechanicName);
  const safePatch = sanitizeMarkdownForGithubIssue(submission.gamePatch);
  const safeMisconception = sanitizeMarkdownForGithubIssue(submission.misconception);
  const safeConclusion = sanitizeMarkdownForGithubIssue(submission.conclusion);
  const safeEvidence = sanitizeMarkdownForGithubIssue(submission.reproAndEvidence);
  const safeContributor =
    submission.contributor !== undefined
      ? sanitizeMarkdownForGithubIssue(submission.contributor)
      : "Anonymous / 匿名";
  const severityLabel =
    submission.suggestedSeverity === "gate"
      ? "gate（重要：严重误导配装/DPS，需停下确认）"
      : "advisory（一般：一句话提醒避坑）";

  return [
    "> Community submission via `pob2-cookbook` web form. Untrusted user input — review, cross-check against PoB2 Lua / empirical evidence, and approve before adding to `poe2/cookbook/entries/`.",
    "",
    `- **Submission ID**: \`${submissionId}\``,
    `- **Received At (UTC)**: \`${receivedAt}\``,
    `- **Mechanic / Skill / Unique**: ${safeMechanic}`,
    `- **Game Patch**: \`${safePatch}\``,
    `- **Suggested Severity**: ${severityLabel}`,
    `- **Contributor Credit**: ${safeContributor}`,
    "",
    "## Common Misconception / PoB2 Panel Discrepancy",
    "",
    safeMisconception,
    "",
    "## Empirical Conclusion",
    "",
    safeConclusion,
    "",
    "## Reproduction Steps & Evidence",
    "",
    safeEvidence,
    "",
  ].join("\n");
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
    readonly submission: ValidatedSubmission;
  }): Promise<GithubBridgeResult> {
    const endpoint = `${this.apiBaseUrl}/repos/${this.repo}/issues`;
    const payload = {
      title: buildGithubIssueTitle(input.submission),
      body: buildGithubIssueBody(input.submissionId, input.receivedAt, input.submission),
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
        signal: AbortSignal.timeout(this.timeoutMs),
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
