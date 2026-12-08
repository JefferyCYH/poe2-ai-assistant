// SPDX-License-Identifier: GPL-3.0-only
import type { CookbookOverlapWarning } from "@pob4agents/core";
import { COOKBOOK_SUBMISSION_LIMITS } from "@pob4agents/schema";
import { escapeHtml, isSafeHttpUrl } from "../cookbook/markdown_html.js";
import { renderPageShell } from "./html.js";
import { formatCategoryLabel, getUiStrings, type UiLang } from "./i18n.js";

const DEFAULT_PATCH_CHOICES: readonly string[] = ["1.0.0", "0.5.5"] as const;

const CATEGORY_OPTIONS = [
  "skill",
  "support",
  "unique",
  "ascendancy",
  "keystone",
  "interaction",
  "defence",
  "combat",
] as const;

const ENTITY_KIND_OPTIONS: ReadonlyArray<readonly [string, string, string]> = [
  ["active_skill", "主动技能 (active_skill)", "Active Skill (active_skill)"],
  ["support_gem", "辅助宝石 (support_gem)", "Support Gem (support_gem)"],
  ["unique_item", "暗金装备 (unique_item)", "Unique Item (unique_item)"],
  ["base_item", "装备基底 (base_item)", "Base Item (base_item)"],
  ["ascendancy_node", "升华大点 (ascendancy_node)", "Ascendancy Node (ascendancy_node)"],
  ["keystone", "核心基石 (keystone)", "Keystone (keystone)"],
  ["notable", "天赋大点 (notable)", "Notable (notable)"],
  ["mechanic", "通用机制 (mechanic)", "Mechanic (mechanic)"],
] as const;

const EVIDENCE_TYPE_OPTIONS: ReadonlyArray<readonly [string, string, string]> = [
  ["ingame_test", "实机自测 (ingame_test)", "In-Game Test (ingame_test)"],
  ["video", "实测视频 (video，需填 https 链接)", "Empirical Video (video, requires https URL)"],
  [
    "wiki_reddit",
    "Wiki/Reddit 交叉 (wiki_reddit，需填 https 链接)",
    "Wiki/Reddit Cross-Check (wiki_reddit, requires https URL)",
  ],
  ["pob2_lua", "PoB2 引擎源码 (pob2_lua)", "PoB2 Lua Source (pob2_lua)"],
] as const;

function buildPatchChoices(defaultPatch: string): readonly string[] {
  const ordered: string[] = [defaultPatch];
  for (const patch of DEFAULT_PATCH_CHOICES) {
    if (!ordered.includes(patch)) {
      ordered.push(patch);
    }
  }
  return ordered;
}

export function renderSubmitPage(options: {
  readonly lang: UiLang;
  readonly formToken: string;
  readonly defaultPatch: string;
}): string {
  const { lang, formToken, defaultPatch } = options;
  const s = getUiStrings(lang);
  const switchLangHref = lang === "en" ? "/submit" : "/submit?lang=en";
  const isEn = lang === "en";

  const categoryOpts = CATEGORY_OPTIONS.map(
    (cat) =>
      `<option value="${cat}">${escapeHtml(formatCategoryLabel(cat, lang))} (${cat})</option>`,
  ).join("");
  const kindOpts = ENTITY_KIND_OPTIONS.map(
    ([val, zh, en]) => `<option value="${val}">${escapeHtml(isEn ? en : zh)}</option>`,
  ).join("");
  const evidenceOpts = EVIDENCE_TYPE_OPTIONS.map(
    ([val, zh, en]) => `<option value="${val}">${escapeHtml(isEn ? en : zh)}</option>`,
  ).join("");
  const patchHints = buildPatchChoices(defaultPatch).join(" / ");

  const mainHtml = [
    '<section class="form-card">',
    `<h2>${escapeHtml(s.submitHeading)}</h2>`,
    `<p>${escapeHtml(s.submitIntro)}</p>`,
    `<div class="alert">${escapeHtml(s.submitNoLoginNote)}</div>`,
    '<div id="submit-result" aria-live="polite" hidden></div>',
    `<form id="cookbook-submit-form" data-form-mode="manual" method="POST" action="/api/submissions" data-lang="${lang}" data-submitting="${escapeHtml(s.submittingButton)}" data-submit-label="${escapeHtml(s.submitButton)}">`,
    `<input type="hidden" name="_form_token" value="${escapeHtml(formToken)}">`,
    `<input type="hidden" name="lang" value="${lang}">`,
    '<div class="hp-field" aria-hidden="true">',
    '<label for="website_url">Website</label>',
    '<input type="text" id="website_url" name="website_url" value="" tabindex="-1" autocomplete="off">',
    "</div>",
    '<div class="form-group">',
    `<label for="category">${escapeHtml(isEn ? "Category (required)" : "对象分类 category（必填）")}</label>`,
    `<select id="category" name="category" required>${categoryOpts}</select>`,
    "</div>",
    '<div class="form-group">',
    `<label for="entity_kind">${escapeHtml(isEn ? "Entity Kind (required)" : "实体类型 entity_kind（必填）")}</label>`,
    `<select id="entity_kind" name="entity_kind" required>${kindOpts}</select>`,
    "</div>",
    '<div class="form-group">',
    `<label for="entity_name_en">${escapeHtml(isEn ? "Entity Name EN (2..80 chars; EN or ZH required)" : "英文实体名 entity_name_en（2–80 字，中英文至少填一项）")}</label>`,
    `<input type="text" id="entity_name_en" name="entity_name_en" maxlength="${COOKBOOK_SUBMISSION_LIMITS.entityNameEnMax}" placeholder="Glacial Bolt">`,
    "</div>",
    '<div class="form-group">',
    `<label for="entity_name_zh">${escapeHtml(isEn ? "Entity Name ZH (1..60 chars; EN or ZH required)" : "中文实体名 entity_name_zh（1–60 字，中英文至少填一项）")}</label>`,
    `<input type="text" id="entity_name_zh" name="entity_name_zh" maxlength="${COOKBOOK_SUBMISSION_LIMITS.entityNameZhMax}" placeholder="冰川弩箭">`,
    "</div>",
    '<div class="form-group">',
    `<label for="triggers_skills">${escapeHtml(isEn ? "Trigger Skills (comma-separated concrete names)" : "触发技能 triggers.skills（逗号分隔具体技能/辅助名）")}</label>`,
    '<input type="text" id="triggers_skills" name="triggers_skills" placeholder="Glacial Bolt, Verglas">',
    "</div>",
    '<div class="form-group">',
    `<label for="triggers_items">${escapeHtml(isEn ? "Trigger Items (comma-separated concrete names)" : "触发装备 triggers.items（逗号分隔具体暗金/基底名）")}</label>`,
    '<input type="text" id="triggers_items" name="triggers_items" placeholder="Headhunter">',
    "</div>",
    '<div class="form-group">',
    `<label for="triggers_passives">${escapeHtml(isEn ? "Trigger Passives (comma-separated concrete names)" : "触发天赋/升华 triggers.passives（逗号分隔具体节点名）")}</label>`,
    '<input type="text" id="triggers_passives" name="triggers_passives" placeholder="Chaos Inoculation">',
    "</div>",
    '<div class="form-group">',
    `<label for="triggers_all_of">${escapeHtml(isEn ? "Compound all_of Triggers JSON (optional; recommended for category=interaction)" : "联动组合 triggers.all_of JSON（选填；interaction 联动推荐）")}</label>`,
    '<input type="text" id="triggers_all_of" name="triggers_all_of" placeholder=\'[{"skills":["Glacial Bolt","Verglas"]}]\'>',
    "</div>",
    '<div class="form-group">',
    `<label for="trigger_condition">${escapeHtml(isEn ? "Trigger Condition (required, 10..240 chars)" : "触发前提条件 trigger_condition（必填，10–240 字）")}</label>`,
    `<input type="text" id="trigger_condition" name="trigger_condition" required minlength="${COOKBOOK_SUBMISSION_LIMITS.triggerConditionMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.triggerConditionMax}" placeholder="${escapeHtml(isEn ? "Only when non-self minions shatter ice crystals within 500ms" : "例如：仅当非自身召唤物击碎冰晶或同时装备特定暗金时")}">`,
    "</div>",
    '<div class="form-group">',
    `<label for="game_patch">${escapeHtml(isEn ? `Tested Game Patch (required, major.minor[.patch], e.g. ${patchHints})` : `实测游戏版本 game_patch（必填，格式如 ${patchHints}）`)}</label>`,
    `<input type="text" id="game_patch" name="game_patch" required value="${escapeHtml(defaultPatch)}" pattern="^\\d+\\.\\d+(?:\\.\\d+)?$" maxlength="16">`,
    "</div>",
    '<div class="form-group">',
    `<label for="severity">${escapeHtml(s.fieldSeverity)}</label>`,
    '<select id="severity" name="severity" required>',
    `<option value="advisory" selected>${escapeHtml(s.severityAdvisoryOption)}</option>`,
    `<option value="gate">${escapeHtml(s.severityGateOption)}</option>`,
    "</select>",
    "</div>",
    '<div class="form-group" id="gate-question-group">',
    `<label for="gate_question_zh">${escapeHtml(isEn ? "Gate Confirmation Question ZH (required 10..160 chars if severity=gate; leave empty for advisory)" : "停闸确认问题 gate_question_zh（severity=gate 时必填 10–160 字；advisory 请留空）")}</label>`,
    `<input type="text" id="gate_question_zh" name="gate_question_zh" maxlength="${COOKBOOK_SUBMISSION_LIMITS.gateQuestionZhMax}" placeholder="${escapeHtml(isEn ? "Only fill when severity=gate" : "仅 gate 级别填写：停闸时需要向玩家核实的具体问题")}">`,
    "</div>",
    '<div class="form-group">',
    `<label for="pob_behavior">${escapeHtml(isEn ? "PoB2 Current Behavior / Discrepancy (required, 15..300 chars)" : "PoB2 当前面板表现或误算 pob_behavior（必填，15–300 字）")}</label>`,
    `<textarea id="pob_behavior" name="pob_behavior" rows="3" required minlength="${COOKBOOK_SUBMISSION_LIMITS.pobBehaviorMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.pobBehaviorMax}"></textarea>`,
    "</div>",
    '<div class="form-group">',
    `<label for="actual_behavior">${escapeHtml(isEn ? "Actual In-Game Behavior (required, 15..300 chars)" : "游戏内实测真实表现 actual_behavior（必填，15–300 字）")}</label>`,
    `<textarea id="actual_behavior" name="actual_behavior" rows="3" required minlength="${COOKBOOK_SUBMISSION_LIMITS.actualBehaviorMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.actualBehaviorMax}"></textarea>`,
    "</div>",
    '<div class="form-group">',
    `<label for="summary_zh">${escapeHtml(isEn ? "One-Sentence Chinese Summary (required, 15..160 chars)" : "一句话中文结论 summary_zh（必填，15–160 字）")}</label>`,
    `<textarea id="summary_zh" name="summary_zh" rows="2" required minlength="${COOKBOOK_SUBMISSION_LIMITS.summaryZhMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.summaryZhMax}"></textarea>`,
    "</div>",
    '<div class="form-group">',
    `<label for="summary_en">${escapeHtml(isEn ? "English Summary (optional, <=280 chars)" : "英文摘要 summary_en（选填，最多 280 字）")}</label>`,
    `<textarea id="summary_en" name="summary_en" rows="2" maxlength="${COOKBOOK_SUBMISSION_LIMITS.summaryEnMax}"></textarea>`,
    "</div>",
    '<div class="form-group">',
    `<label for="evidence_type">${escapeHtml(isEn ? "Evidence Type (required)" : "证据类型 evidence_type（必填）")}</label>`,
    `<select id="evidence_type" name="evidence_type" required>${evidenceOpts}</select>`,
    "</div>",
    '<div class="form-group">',
    `<label for="repro_steps">${escapeHtml(isEn ? "Reproduction Steps & Measurements (required, 20..1200 chars)" : "可复现测试步骤与观测数据 repro_steps（必填，20–1200 字）")}</label>`,
    `<textarea id="repro_steps" name="repro_steps" rows="5" required minlength="${COOKBOOK_SUBMISSION_LIMITS.reproStepsMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.reproStepsMax}"></textarea>`,
    "</div>",
    '<div class="form-group">',
    `<label for="evidence_url">${escapeHtml(isEn ? "Evidence HTTPS URL (required for video/wiki_reddit; secondary guide farms blocked)" : "证据 HTTPS 链接 evidence_url（video/wiki_reddit 必填；拒收二手攻略站）")}</label>`,
    `<input type="url" id="evidence_url" name="evidence_url" maxlength="${COOKBOOK_SUBMISSION_LIMITS.evidenceUrlMax}" placeholder="poe2wiki.net / bilibili / youtube">`,
    "</div>",
    '<div class="form-group">',
    `<label for="contributor">${escapeHtml(isEn ? "Contributor Handle (optional, <=32 chars)" : "署名昵称 contributor（选填，最多 32 字）")}</label>`,
    `<input type="text" id="contributor" name="contributor" maxlength="${COOKBOOK_SUBMISSION_LIMITS.contributorMax}" placeholder="${escapeHtml(s.fieldContributorHint)}">`,
    "</div>",
    `<button type="submit" id="submit-btn" class="btn btn-primary">${escapeHtml(s.submitButton)}</button>`,
    "</form>",
    "</section>",
  ].join("\n");

  return renderPageShell({
    lang,
    pageTitle: s.navSubmit,
    activeNav: "submit",
    switchLangHref,
    mainHtml,
  });
}

export function renderSubmissionReceiptHtml(options: {
  readonly lang: UiLang;
  readonly submissionId: string;
  readonly status: "bridged_github" | "queued_local";
  readonly issueNumber?: number | undefined;
  readonly issueUrl?: string | undefined;
  readonly overlapWarnings?: readonly CookbookOverlapWarning[] | undefined;
}): string {
  const { lang, submissionId, status, issueNumber, issueUrl, overlapWarnings } = options;
  const s = getUiStrings(lang);
  const browseHref = lang === "en" ? "/?lang=en" : "/";
  const submitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const switchLangHref = lang === "en" ? "/" : "/?lang=en";
  const statusMsg = status === "bridged_github" ? s.receiptStatusBridged : s.receiptStatusQueued;

  const issueLine =
    issueUrl !== undefined && isSafeHttpUrl(issueUrl)
      ? `<p><strong>${escapeHtml(s.receiptIssueLabel)}:</strong> <a href="${escapeHtml(issueUrl)}" target="_blank" rel="noopener noreferrer nofollow">#${escapeHtml(String(issueNumber ?? ""))} (${escapeHtml(issueUrl)})</a></p>`
      : "";

  const overlapHtml =
    overlapWarnings !== undefined && overlapWarnings.length > 0
      ? `<div class="alert alert-warn"><ul class="field-error-list">${overlapWarnings
          .map(
            (w) =>
              `<li><code>${escapeHtml(w.slug)}</code> (${escapeHtml(w.patchVerified)}): ${escapeHtml(w.reason)}</li>`,
          )
          .join("")}</ul></div>`
      : "";

  const mainHtml = [
    '<section class="form-card">',
    `<h2>${escapeHtml(s.receiptTitle)}</h2>`,
    `<div class="alert alert-ok">`,
    `<p><strong>${escapeHtml(s.receiptIdLabel)}:</strong> <code>${escapeHtml(submissionId)}</code></p>`,
    `<p>${escapeHtml(statusMsg)}</p>`,
    issueLine,
    "</div>",
    overlapHtml,
    `<p><a class="btn btn-primary" href="${escapeHtml(browseHref)}">${escapeHtml(s.backToBrowse)}</a> <a class="btn" href="${escapeHtml(submitHref)}">${escapeHtml(s.navSubmit)}</a></p>`,
    "</section>",
  ].join("\n");

  return renderPageShell({
    lang,
    pageTitle: s.receiptTitle,
    activeNav: "submit",
    switchLangHref,
    mainHtml,
  });
}

export function renderSubmissionErrorHtml(options: {
  readonly lang: UiLang;
  readonly message: string;
  readonly fieldErrors?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly formErrors?: readonly string[] | undefined;
}): string {
  const { lang, message, fieldErrors, formErrors } = options;
  const s = getUiStrings(lang);
  const submitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const switchLangHref = lang === "en" ? "/submit" : "/submit?lang=en";

  const detailItems: string[] = [];
  for (const err of formErrors ?? []) {
    detailItems.push(`<li>${escapeHtml(err)}</li>`);
  }
  for (const [field, msgs] of Object.entries(fieldErrors ?? {})) {
    for (const msg of msgs) {
      detailItems.push(`<li><code>${escapeHtml(field)}</code>: ${escapeHtml(msg)}</li>`);
    }
  }
  const detailsHtml =
    detailItems.length > 0 ? `<ul class="field-error-list">${detailItems.join("")}</ul>` : "";

  const mainHtml = [
    '<section class="form-card">',
    `<h2>${escapeHtml(s.errorTitle)}</h2>`,
    `<div class="alert alert-err"><p>${escapeHtml(message)}</p>${detailsHtml}</div>`,
    `<p><a class="btn btn-primary" href="${escapeHtml(submitHref)}">${escapeHtml(s.navSubmit)}</a></p>`,
    "</section>",
  ].join("\n");

  return renderPageShell({
    lang,
    pageTitle: s.errorTitle,
    activeNav: "submit",
    switchLangHref,
    mainHtml,
  });
}
