// SPDX-License-Identifier: GPL-3.0-only
import { z } from "zod";
import {
  COOKBOOK_GATE_QUESTION_MAX_CHARS,
  COOKBOOK_PATCH_RE,
  COOKBOOK_SUMMARY_MAX_CHARS,
  COOKBOOK_SUMMARY_ZH_MAX_CHARS,
  CookbookCategorySchema,
  CookbookSeveritySchema,
  type CookbookTriggers,
  CookbookTriggersSchema,
} from "./cookbook.js";
import { COOKBOOK_EVIDENCE_URL_MAX_CHARS, validateCookbookEvidenceUrl } from "./cookbook_url.js";

export const COOKBOOK_SUBMISSION_LIMITS = {
  entityNameEnMin: 2,
  entityNameEnMax: 80,
  entityNameZhMin: 1,
  entityNameZhMax: 60,
  triggerConditionMin: 10,
  triggerConditionMax: 240,
  gateQuestionZhMin: 10,
  gateQuestionZhMax: COOKBOOK_GATE_QUESTION_MAX_CHARS,
  pobBehaviorMin: 15,
  pobBehaviorMax: 300,
  actualBehaviorMin: 15,
  actualBehaviorMax: 300,
  summaryZhMin: 15,
  summaryZhMax: COOKBOOK_SUMMARY_ZH_MAX_CHARS,
  summaryEnMax: COOKBOOK_SUMMARY_MAX_CHARS,
  reproStepsMin: 20,
  reproStepsMax: 1_200,
  evidenceUrlMax: COOKBOOK_EVIDENCE_URL_MAX_CHARS,
  contributorMax: 32,
  maxTriggersPerBucket: 16,
  maxAllOfClauses: 8,
  triggerTermMax: 80,
} as const;

export const CookbookEntityKindSchema = z.enum([
  "active_skill",
  "support_gem",
  "unique_item",
  "base_item",
  "ascendancy_node",
  "keystone",
  "notable",
  "mechanic",
]);
export type CookbookEntityKind = z.infer<typeof CookbookEntityKindSchema>;

export const CookbookEvidenceTypeSchema = z.enum([
  "ingame_test",
  "video",
  "wiki_reddit",
  "pob2_lua",
]);
export type CookbookEvidenceType = z.infer<typeof CookbookEvidenceTypeSchema>;

export const CookbookSubmittedViaSchema = z.enum(["mcp_agent", "cli_prefill", "web_form"]);
export type CookbookSubmittedVia = z.infer<typeof CookbookSubmittedViaSchema>;

const GENERIC_ENTITY_PLACEHOLDERS: ReadonlySet<string> = new Set([
  "某个技能",
  "这个技能",
  "该技能",
  "某技能",
  "任意技能",
  "某个辅助",
  "这个辅助",
  "该辅助",
  "某个天赋",
  "这个天赋",
  "该天赋",
  "某天赋",
  "某个暗金",
  "这个暗金",
  "该暗金",
  "某个装备",
  "这个装备",
  "任意装备",
  "当前构筑",
  "这个构筑",
  "该构筑",
  "当前bd",
  "这个bd",
  "某个机制",
  "这个机制",
  "未知",
  "待定",
  "待补充",
  "暂无",
  "无",
  "测试",
  "some skill",
  "this skill",
  "a skill",
  "the skill",
  "any skill",
  "some support",
  "this support",
  "some item",
  "this item",
  "some unique",
  "this unique",
  "this passive",
  "some passive",
  "this keystone",
  "some keystone",
  "some mechanic",
  "this mechanic",
  "current build",
  "this build",
  "my build",
  "unknown",
  "tbd",
  "todo",
  "n/a",
  "na",
  "none",
  "test",
  "placeholder",
]);

function codepointLength(value: string): number {
  let count = 0;
  for (const _ch of value) {
    count += 1;
  }
  return count;
}

function normalizeGenericCheck(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isGenericCookbookEntityName(value: string): boolean {
  const normalized = normalizeGenericCheck(value);
  return normalized.length === 0 || GENERIC_ENTITY_PLACEHOLDERS.has(normalized);
}

function checkRange(
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  value: string,
  min: number,
  max: number,
  label: string,
): void {
  const len = codepointLength(value);
  if (len < min || len > max) {
    ctx.addIssue({
      code: "custom",
      path: [...path],
      message: `${label} must be ${min}..${max} characters (got ${len}).`,
    });
  }
}

function validateTriggerBucket(
  ctx: z.RefinementCtx,
  pathPrefix: readonly (string | number)[],
  list: readonly string[] | undefined,
  sink: Set<string>,
): void {
  if (list === undefined) {
    return;
  }
  if (list.length > COOKBOOK_SUBMISSION_LIMITS.maxTriggersPerBucket) {
    ctx.addIssue({
      code: "custom",
      path: [...pathPrefix],
      message: `At most ${COOKBOOK_SUBMISSION_LIMITS.maxTriggersPerBucket} trigger names are allowed.`,
    });
  }
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (raw === undefined) {
      continue;
    }
    const len = codepointLength(raw);
    if (len > COOKBOOK_SUBMISSION_LIMITS.triggerTermMax) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix, i],
        message: `Trigger name exceeds ${COOKBOOK_SUBMISSION_LIMITS.triggerTermMax} characters.`,
      });
    }
    if (isGenericCookbookEntityName(raw)) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix, i],
        message: "Trigger name must be a concrete game entity, not a generic placeholder.",
      });
      continue;
    }
    sink.add(normalizeGenericCheck(raw));
  }
}

function validateTriggersStructure(
  ctx: z.RefinementCtx,
  category: string,
  triggers: CookbookTriggers,
): void {
  const topLevelEntities = new Set<string>();
  validateTriggerBucket(ctx, ["triggers", "skills"], triggers.skills, topLevelEntities);
  validateTriggerBucket(ctx, ["triggers", "items"], triggers.items, topLevelEntities);
  validateTriggerBucket(ctx, ["triggers", "passives"], triggers.passives, topLevelEntities);

  const allOfEntities = new Set<string>();
  if (triggers.all_of !== undefined) {
    if (triggers.all_of.length > COOKBOOK_SUBMISSION_LIMITS.maxAllOfClauses) {
      ctx.addIssue({
        code: "custom",
        path: ["triggers", "all_of"],
        message: `At most ${COOKBOOK_SUBMISSION_LIMITS.maxAllOfClauses} all_of clauses are allowed.`,
      });
    }
    for (let i = 0; i < triggers.all_of.length; i += 1) {
      const clause = triggers.all_of[i];
      if (clause === undefined) {
        continue;
      }
      validateTriggerBucket(ctx, ["triggers", "all_of", i, "skills"], clause.skills, allOfEntities);
      validateTriggerBucket(ctx, ["triggers", "all_of", i, "items"], clause.items, allOfEntities);
      validateTriggerBucket(
        ctx,
        ["triggers", "all_of", i, "passives"],
        clause.passives,
        allOfEntities,
      );
    }
  }

  const totalConcrete = new Set<string>([...topLevelEntities, ...allOfEntities]);
  if (totalConcrete.size === 0) {
    ctx.addIssue({
      code: "custom",
      path: ["triggers"],
      message: "triggers must contain at least one concrete non-generic game entity name.",
    });
    return;
  }

  if (category === "interaction") {
    const hasCompoundAllOf = (triggers.all_of?.length ?? 0) > 0 && allOfEntities.size >= 2;
    const hasTwoTopLevel = topLevelEntities.size >= 2;
    if (!hasCompoundAllOf && !hasTwoTopLevel) {
      ctx.addIssue({
        code: "custom",
        path: ["triggers"],
        message:
          "category='interaction' requires non-empty triggers.all_of referencing at least 2 distinct entities, or at least 2 distinct entities across triggers.skills/items/passives.",
      });
    }
  }
}

const CookbookSubmissionV2BaseSchema = z
  .object({
    category: CookbookCategorySchema,
    entity_kind: CookbookEntityKindSchema,
    entity_name_en: z.string().trim().exactOptional(),
    entity_name_zh: z.string().trim().exactOptional(),
    triggers: CookbookTriggersSchema,
    trigger_condition: z.string().trim().min(1),
    game_patch: z
      .string()
      .trim()
      .regex(COOKBOOK_PATCH_RE, "game_patch must match major.minor[.patch] (e.g. 0.5.5 or 1.0.0)."),
    severity: CookbookSeveritySchema,
    gate_question_zh: z.string().trim().exactOptional(),
    pob_behavior: z.string().trim().min(1),
    actual_behavior: z.string().trim().min(1),
    summary_zh: z.string().trim().min(1),
    summary_en: z.string().trim().exactOptional(),
    evidence_type: CookbookEvidenceTypeSchema,
    repro_steps: z.string().trim().min(1),
    evidence_url: z.string().trim().exactOptional(),
    submitted_via: CookbookSubmittedViaSchema,
    contributor: z.string().trim().exactOptional(),
  })
  .strict();

/**
 * Strict PoE2 Cookbook v2 submission contract.
 *
 * Enforces field structure, `.strict()` unknown-key rejection, concrete entity/trigger rules,
 * `game_patch` format, `severity` / `gate_question_zh` coupling, and strict RFC 3986 `https://`
 * + secondary guide-farm hostname denylist validation on `evidence_url`.
 *
 * For full runtime intake security (recursive prototype-pollution key checks, control-character
 * checks, EN/ZH prompt-injection / HTML scanning via `scanCookbookInjection`, and `mechanics_cookbook`
 * overlap warnings), call `validateCookbookSubmissionV2` in `@pob4agents/core`.
 */
export const CookbookSubmissionV2Schema = CookbookSubmissionV2BaseSchema.superRefine(
  (entry, ctx) => {
    const enVal = entry.entity_name_en;
    const zhVal = entry.entity_name_zh;
    const hasEn = enVal !== undefined && enVal.length > 0;
    const hasZh = zhVal !== undefined && zhVal.length > 0;

    if (!hasEn && !hasZh) {
      ctx.addIssue({
        code: "custom",
        path: ["entity_name_en"],
        message: "At least one of entity_name_en or entity_name_zh is required.",
      });
    }
    if (enVal !== undefined) {
      checkRange(
        ctx,
        ["entity_name_en"],
        enVal,
        COOKBOOK_SUBMISSION_LIMITS.entityNameEnMin,
        COOKBOOK_SUBMISSION_LIMITS.entityNameEnMax,
        "entity_name_en",
      );
      if (enVal.length > 0 && isGenericCookbookEntityName(enVal)) {
        ctx.addIssue({
          code: "custom",
          path: ["entity_name_en"],
          message: "entity_name_en must be a concrete game entity, not a generic placeholder.",
        });
      }
    }
    if (zhVal !== undefined) {
      checkRange(
        ctx,
        ["entity_name_zh"],
        zhVal,
        COOKBOOK_SUBMISSION_LIMITS.entityNameZhMin,
        COOKBOOK_SUBMISSION_LIMITS.entityNameZhMax,
        "entity_name_zh",
      );
      if (zhVal.length > 0 && isGenericCookbookEntityName(zhVal)) {
        ctx.addIssue({
          code: "custom",
          path: ["entity_name_zh"],
          message: "entity_name_zh must be a concrete game entity, not a generic placeholder.",
        });
      }
    }

    validateTriggersStructure(ctx, entry.category, entry.triggers);

    checkRange(
      ctx,
      ["trigger_condition"],
      entry.trigger_condition,
      COOKBOOK_SUBMISSION_LIMITS.triggerConditionMin,
      COOKBOOK_SUBMISSION_LIMITS.triggerConditionMax,
      "trigger_condition",
    );

    if (entry.severity === "gate") {
      if (entry.gate_question_zh === undefined || entry.gate_question_zh.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["gate_question_zh"],
          message: "gate_question_zh is required when severity is 'gate'.",
        });
      } else {
        checkRange(
          ctx,
          ["gate_question_zh"],
          entry.gate_question_zh,
          COOKBOOK_SUBMISSION_LIMITS.gateQuestionZhMin,
          COOKBOOK_SUBMISSION_LIMITS.gateQuestionZhMax,
          "gate_question_zh",
        );
      }
    } else if (entry.gate_question_zh !== undefined && entry.gate_question_zh.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["gate_question_zh"],
        message: "gate_question_zh must be omitted or empty when severity is 'advisory'.",
      });
    }

    checkRange(
      ctx,
      ["pob_behavior"],
      entry.pob_behavior,
      COOKBOOK_SUBMISSION_LIMITS.pobBehaviorMin,
      COOKBOOK_SUBMISSION_LIMITS.pobBehaviorMax,
      "pob_behavior",
    );
    checkRange(
      ctx,
      ["actual_behavior"],
      entry.actual_behavior,
      COOKBOOK_SUBMISSION_LIMITS.actualBehaviorMin,
      COOKBOOK_SUBMISSION_LIMITS.actualBehaviorMax,
      "actual_behavior",
    );
    checkRange(
      ctx,
      ["summary_zh"],
      entry.summary_zh,
      COOKBOOK_SUBMISSION_LIMITS.summaryZhMin,
      COOKBOOK_SUBMISSION_LIMITS.summaryZhMax,
      "summary_zh",
    );

    if (
      entry.summary_en !== undefined &&
      codepointLength(entry.summary_en) > COOKBOOK_SUBMISSION_LIMITS.summaryEnMax
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["summary_en"],
        message: `summary_en must be <= ${COOKBOOK_SUBMISSION_LIMITS.summaryEnMax} characters.`,
      });
    }

    checkRange(
      ctx,
      ["repro_steps"],
      entry.repro_steps,
      COOKBOOK_SUBMISSION_LIMITS.reproStepsMin,
      COOKBOOK_SUBMISSION_LIMITS.reproStepsMax,
      "repro_steps",
    );

    const requiresUrl = entry.evidence_type === "video" || entry.evidence_type === "wiki_reddit";
    const urlVal = entry.evidence_url;
    if (requiresUrl && (urlVal === undefined || urlVal.length === 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["evidence_url"],
        message: `evidence_url is required when evidence_type is '${entry.evidence_type}'.`,
      });
    } else if (urlVal !== undefined && urlVal.length > 0) {
      const urlCheck = validateCookbookEvidenceUrl(urlVal);
      if (!urlCheck.ok) {
        ctx.addIssue({
          code: "custom",
          path: ["evidence_url"],
          message: urlCheck.reason,
        });
      }
    }

    if (
      entry.contributor !== undefined &&
      codepointLength(entry.contributor) > COOKBOOK_SUBMISSION_LIMITS.contributorMax
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["contributor"],
        message: `contributor must be <= ${COOKBOOK_SUBMISSION_LIMITS.contributorMax} characters.`,
      });
    }
  },
);

export type CookbookSubmissionV2 = z.infer<typeof CookbookSubmissionV2Schema>;
