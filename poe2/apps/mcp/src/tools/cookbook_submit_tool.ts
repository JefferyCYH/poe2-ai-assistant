// SPDX-License-Identifier: GPL-3.0-only
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import {
  GAME_ID,
  isLoopbackHost,
  isRecord,
  ownValue,
  readOptionalString,
  validateCookbookSubmissionV2,
} from "@pob4agents/core";
import {
  CookbookCategorySchema,
  CookbookEntityKindSchema,
  CookbookEvidenceTypeSchema,
  CookbookSeveritySchema,
} from "@pob4agents/schema";
import { z } from "zod";
import {
  assertNoCookiesOrSecrets,
  formatToolError,
  formatToolSuccess,
  normalizeResponseLimit,
  sanitizeErrorMessage,
  sanitizeToolPayload,
} from "../security.js";
import { wrapGeminiCompatibleInputSchema } from "./schema_compat.js";
import type { McpToolContext } from "./types.js";

export const COOKBOOK_PUBLIC_SUBMIT_URL = "https://cookbook.moulei.win/submit" as const;

const TRIGGER_CLAUSE_SCHEMA = z
  .object({
    skills: z.array(z.string()).optional().describe("Skill/support names required together."),
    items: z.array(z.string()).optional().describe("Unique/base item names required together."),
    passives: z
      .array(z.string())
      .optional()
      .describe("Passive/ascendancy/keystone names required together."),
  })
  .strict();

const SUBMIT_COOKBOOK_SCHEMA = z
  .object({
    user_confirmed: z
      .boolean()
      .describe(
        "MUST be true ONLY after showing the complete structured v2 draft to the player and receiving explicit confirmation to submit.",
      ),
    category: CookbookCategorySchema.describe("Cookbook mechanic category."),
    entity_kind: CookbookEntityKindSchema.describe("Kind of game entity."),
    entity_name_en: z
      .string()
      .optional()
      .describe(
        "Concrete English entity name (2..80 chars). At least one of entity_name_en or entity_name_zh is required; generic placeholders rejected.",
      ),
    entity_name_zh: z.string().optional().describe("Concrete Chinese entity name (1..60 chars)."),
    triggers: z
      .object({
        skills: z.array(z.string()).optional().describe("Concrete skill/support trigger names."),
        items: z.array(z.string()).optional().describe("Concrete unique/base item trigger names."),
        passives: z
          .array(z.string())
          .optional()
          .describe("Concrete passive/ascendancy/keystone trigger names."),
        all_of: z
          .array(TRIGGER_CLAUSE_SCHEMA)
          .optional()
          .describe(
            "Compound AND clauses (required with >=2 entities, or >=2 top-level entities, when category='interaction').",
          ),
      })
      .strict()
      .describe("Structured build triggers referencing at least one concrete game entity."),
    trigger_condition: z
      .string()
      .describe("Exact condition under which the mechanic/discrepancy occurs (10..240 chars)."),
    game_patch: z
      .string()
      .describe(
        "Tested PoE2 game patch in major.minor[.patch] format (e.g. '0.5.5' or '1.0.0'). Ask the player if unknown; never fabricate.",
      ),
    severity: CookbookSeveritySchema.describe(
      "'gate' (seriously misleads DPS/gear decisions) or 'advisory' (short pitfall note).",
    ),
    gate_question_zh: z
      .string()
      .optional()
      .describe(
        "Required (10..160 chars) when severity='gate'; MUST be omitted when severity='advisory'.",
      ),
    pob_behavior: z
      .string()
      .describe("What PoB2 currently calculates, omits, or misleads about (15..300 chars)."),
    actual_behavior: z
      .string()
      .describe("How the mechanic actually behaves in-game (15..300 chars)."),
    summary_zh: z
      .string()
      .describe("Concise one-sentence Chinese conclusion for build audits (15..160 chars)."),
    summary_en: z.string().optional().describe("Optional concise English summary (<=280 chars)."),
    evidence_type: CookbookEvidenceTypeSchema.describe(
      "Evidence category: 'ingame_test', 'video', 'wiki_reddit', or 'pob2_lua'.",
    ),
    repro_steps: z
      .string()
      .describe(
        "Verifiable reproduction steps, test setup, or measurements (20..1200 chars). Never fabricate.",
      ),
    evidence_url: z
      .string()
      .optional()
      .describe(
        "HTTPS evidence URL (<=500 chars); required for video/wiki_reddit; secondary guide-farm domains rejected.",
      ),
    contributor: z.string().optional().describe("Optional contributor display name (<=32 chars)."),
  })
  .strict();

function formatStructuredToolError(
  payload: Readonly<Record<string, unknown>>,
  maxResponseBytes: number,
): CallToolResult {
  const sanitized = sanitizeToolPayload({ ok: false, game: GAME_ID, ...payload });
  const raw = JSON.stringify(sanitized);
  const limit = normalizeResponseLimit(maxResponseBytes);
  const text =
    Buffer.byteLength(raw, "utf8") <= limit
      ? raw
      : JSON.stringify({
          ok: false,
          game: GAME_ID,
          code: typeof payload.code === "string" ? payload.code : "POE2-INVALID-ARGS",
          message:
            typeof payload.message === "string"
              ? payload.message.slice(0, 240)
              : "Submission error.",
        });
  return {
    content: [{ type: "text", text }],
    isError: true,
  };
}

function assertLoopbackInternalTarget(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username.length > 0 ||
      parsed.password.length > 0 ||
      !isLoopbackHost(parsed.hostname)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function scrubBearerFromMessage(raw: string, token: string): string {
  return token.length > 0 ? raw.replaceAll(token, "[REDACTED]") : raw;
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  return err.name === "TimeoutError" || err.name === "AbortError";
}

function buildSubmissionPayloadFromArgs(
  args: z.infer<typeof SUBMIT_COOKBOOK_SCHEMA>,
): Record<string, unknown> {
  const { user_confirmed: _ignored, ...rest } = args;
  const out: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

async function deliverToInternalCookbook(
  targetUrl: string,
  agentToken: string,
  userId: string,
  body: unknown,
  timeoutMs: number,
  maxResponseBytes: number,
): Promise<CallToolResult> {
  let response: Response;
  try {
    response = await fetch(targetUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${agentToken}`,
        "X-Pob2-User-Id": userId,
        "Content-Type": "application/json; charset=utf-8",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      return formatStructuredToolError(
        {
          code: "COOKBOOK_SUBMISSION_TIMEOUT",
          message: `Cookbook submission service did not respond within ${timeoutMs}ms. Delivery outcome is uncertain: the submission may already be queued locally on the server, so avoid immediately resubmitting duplicates; if needed, verify or submit manually later at ${COOKBOOK_PUBLIC_SUBMIT_URL}.`,
          fallbackUrl: COOKBOOK_PUBLIC_SUBMIT_URL,
        },
        maxResponseBytes,
      );
    }
    const safeMsg = sanitizeErrorMessage(
      new Error(
        scrubBearerFromMessage(err instanceof Error ? err.message : String(err), agentToken),
      ),
    );
    return formatStructuredToolError(
      {
        code: "COOKBOOK_SUBMISSION_FAILED",
        message: `Failed to reach internal Cookbook submission service: ${safeMsg}`,
        fallbackUrl: COOKBOOK_PUBLIC_SUBMIT_URL,
      },
      maxResponseBytes,
    );
  }

  const rawBody = await response.text();
  let parsedBody: unknown = null;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    parsedBody = null;
  }

  if (response.status === 201 || response.status === 202) {
    if (!isRecord(parsedBody) || parsedBody.ok !== true) {
      return formatStructuredToolError(
        {
          code: "COOKBOOK_SUBMISSION_FAILED",
          message: "Cookbook submission service returned an unexpected success envelope.",
        },
        maxResponseBytes,
      );
    }
    const submissionId =
      readOptionalString(parsedBody, "id") ?? readOptionalString(parsedBody, "submissionId") ?? "";
    const status = readOptionalString(parsedBody, "status") ?? "queued_local";
    const issueUrl = readOptionalString(parsedBody, "issueUrl");
    const overlapWarnings = ownValue(parsedBody, "overlapWarnings");
    return formatToolSuccess(
      {
        ok: true,
        game: GAME_ID,
        id: submissionId,
        submissionId,
        status,
        submitted_via: "mcp_agent",
        overlapWarnings: Array.isArray(overlapWarnings) ? overlapWarnings : [],
        ...(issueUrl !== undefined ? { issueUrl } : {}),
      },
      maxResponseBytes,
    );
  }

  if (response.status === 400 && isRecord(parsedBody)) {
    return formatStructuredToolError(
      {
        code: readOptionalString(parsedBody, "code") ?? "INVALID_FIELDS",
        message:
          readOptionalString(parsedBody, "error") ??
          "Cookbook server rejected the submission payload.",
        fieldErrors: ownValue(parsedBody, "fieldErrors") ?? {},
        formErrors: ownValue(parsedBody, "formErrors") ?? [],
      },
      maxResponseBytes,
    );
  }

  if (response.status === 429) {
    const retryAfter = response.headers.get("retry-after");
    const upstreamMsg = isRecord(parsedBody) ? readOptionalString(parsedBody, "error") : undefined;
    return formatStructuredToolError(
      {
        code: "COOKBOOK_RATE_LIMITED",
        message:
          upstreamMsg ??
          "Cookbook submission rate limit reached for this user or globally. Please try again later.",
        ...(retryAfter !== null ? { retryAfterSec: Number.parseInt(retryAfter, 10) } : {}),
      },
      maxResponseBytes,
    );
  }

  if (response.status === 503) {
    return formatStructuredToolError(
      {
        code: "COOKBOOK_SUBMISSION_DISABLED",
        message: `Cookbook agent submission endpoint is currently disabled. The player can submit manually at ${COOKBOOK_PUBLIC_SUBMIT_URL}.`,
        fallbackUrl: COOKBOOK_PUBLIC_SUBMIT_URL,
      },
      maxResponseBytes,
    );
  }

  return formatStructuredToolError(
    {
      code: "COOKBOOK_SUBMISSION_FAILED",
      message: `Cookbook submission service returned HTTP ${response.status}.`,
      fallbackUrl: COOKBOOK_PUBLIC_SUBMIT_URL,
    },
    maxResponseBytes,
  );
}

async function handleSubmitCookbookTool(
  args: z.infer<typeof SUBMIT_COOKBOOK_SCHEMA>,
  ctx: McpToolContext,
): Promise<CallToolResult> {
  const { config } = ctx.services;
  try {
    if (args.user_confirmed !== true) {
      return formatStructuredToolError(
        {
          code: "USER_CONFIRMATION_REQUIRED",
          message:
            "Explicit player confirmation is required. Show the complete structured Cookbook v2 draft to the player first, and only call poe2_submit_cookbook with user_confirmed=true after the player confirms.",
        },
        config.maxResponseBytes,
      );
    }

    const userId = ctx.auth.userId.trim();
    if (userId.length === 0) {
      return formatStructuredToolError(
        {
          code: "AUTH_REQUIRED",
          message: "Authenticated OAuth user identity is required to submit Cookbook entries.",
        },
        config.maxResponseBytes,
      );
    }

    const draftPayload = buildSubmissionPayloadFromArgs(args);
    assertNoCookiesOrSecrets(JSON.stringify(draftPayload), "cookbook_submission");

    const validated = validateCookbookSubmissionV2(draftPayload, {
      forcedSubmittedVia: "mcp_agent",
    });
    if (!validated.ok) {
      return formatStructuredToolError(
        {
          code: validated.code,
          message:
            "Cookbook submission draft failed strict v2 validation. Fix invalid fields or ask the player for missing verified facts (never fabricate game_patch or repro_steps).",
          fieldErrors: validated.fieldErrors,
          formErrors: validated.formErrors,
        },
        config.maxResponseBytes,
      );
    }

    const rawInternalUrl = config.cookbookInternalUrl;
    const agentToken = config.cookbookAgentToken;
    if (
      rawInternalUrl === undefined ||
      rawInternalUrl.length === 0 ||
      agentToken === undefined ||
      agentToken.length === 0
    ) {
      return formatStructuredToolError(
        {
          code: "COOKBOOK_SUBMISSION_NOT_CONFIGURED",
          message: `Direct Cookbook agent submission is not enabled on this MCP server. The player can submit manually at ${COOKBOOK_PUBLIC_SUBMIT_URL}.`,
          fallbackUrl: COOKBOOK_PUBLIC_SUBMIT_URL,
        },
        config.maxResponseBytes,
      );
    }

    const targetUrl = assertLoopbackInternalTarget(rawInternalUrl);
    if (targetUrl === null) {
      return formatStructuredToolError(
        {
          code: "COOKBOOK_SUBMISSION_NOT_CONFIGURED",
          message:
            "Cookbook internal endpoint configuration is invalid (must target a loopback host).",
          fallbackUrl: COOKBOOK_PUBLIC_SUBMIT_URL,
        },
        config.maxResponseBytes,
      );
    }

    return await deliverToInternalCookbook(
      targetUrl,
      agentToken,
      userId,
      validated.data,
      config.cookbookTimeoutMs,
      config.maxResponseBytes,
    );
  } catch (err) {
    return formatToolError(err, config.maxResponseBytes);
  }
}

export function registerCookbookSubmitTool(server: McpServer, ctx: McpToolContext): void {
  server.registerTool(
    "poe2_submit_cookbook",
    {
      title: "Submit PoE2 Empirical Mechanic to Cookbook v2",
      description:
        "Submit a player-verified PoE2 mechanic discrepancy to the Cookbook review queue using strict v2 fields. Call ONLY when PoB2 demonstrably miscalculates or omits a verified in-game mechanic AND you have shown the complete structured draft to the player and received explicit approval (user_confirmed=true). Never fabricate game_patch or repro_steps.",
      inputSchema: wrapGeminiCompatibleInputSchema(SUBMIT_COOKBOOK_SCHEMA),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (args) => handleSubmitCookbookTool(args, ctx),
  );
}
