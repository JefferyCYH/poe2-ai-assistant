// SPDX-License-Identifier: GPL-3.0-only
import type { CookbookOverlapWarning } from "@pob4agents/core";
import { COOKBOOK_SUBMISSION_LIMITS } from "@pob4agents/schema";
import { escapeHtml, isSafeHttpUrl } from "../cookbook/markdown_html.js";
import { renderPageShell, renderValidationErrorListHtml } from "./html.js";
import { formatCategoryLabel, getUiStrings, type UiLang, type UiStrings } from "./i18n.js";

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
  ["active_skill", "主动技能", "Active skill"],
  ["support_gem", "辅助宝石", "Support gem"],
  ["unique_item", "暗金装备", "Unique item"],
  ["base_item", "装备基底", "Base item"],
  ["ascendancy_node", "升华大点", "Ascendancy node"],
  ["keystone", "核心基石", "Keystone"],
  ["notable", "天赋大点", "Notable"],
  ["mechanic", "通用机制", "Mechanic"],
] as const;

const EVIDENCE_TYPE_OPTIONS: ReadonlyArray<readonly [string, string, string]> = [
  ["ingame_test", "游戏实机自测", "In-game test"],
  ["video", "实测视频（需附链接）", "Empirical video (URL required)"],
  ["wiki_reddit", "Wiki / Reddit 交叉核验（需附链接）", "Wiki / Reddit cross-check (URL required)"],
  ["pob2_lua", "PoB2 引擎源码核对", "PoB2 Lua source"],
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

interface FormRowSpec {
  readonly id: string;
  readonly groupId?: string | undefined;
  readonly label: string;
  readonly required: boolean;
  readonly hint: string;
  readonly controlHtml: string;
  readonly lang: UiLang;
}

function renderFormRow(spec: FormRowSpec): string {
  const badgeHtml = spec.required
    ? `<span class="req-mark">${spec.lang === "en" ? "Required" : "必填"}</span>`
    : `<span class="opt-mark">${spec.lang === "en" ? "Optional" : "选填"}</span>`;
  const groupAttr = spec.groupId !== undefined ? ` id="${escapeHtml(spec.groupId)}"` : "";
  return [
    `<div class="form-row"${groupAttr}>`,
    '<div class="form-rail">',
    `<label for="${escapeHtml(spec.id)}">${escapeHtml(spec.label)}${badgeHtml}</label>`,
    `<p class="form-hint">${escapeHtml(spec.hint)}</p>`,
    "</div>",
    `<div class="form-control">${spec.controlHtml}</div>`,
    "</div>",
  ].join("\n");
}

function renderSectionTitle(title: string): string {
  return `<h3 class="form-section-title">${escapeHtml(title)}</h3>`;
}

function renderTargetTriggerSection(lang: UiLang): string {
  const isEn = lang === "en";
  const categoryOpts = CATEGORY_OPTIONS.map(
    (cat) => `<option value="${cat}">${escapeHtml(formatCategoryLabel(cat, lang))}</option>`,
  ).join("");
  const kindOpts = ENTITY_KIND_OPTIONS.map(
    ([val, zh, en]) => `<option value="${val}">${escapeHtml(isEn ? en : zh)}</option>`,
  ).join("");

  return [
    renderSectionTitle(isEn ? "1. Target & triggers" : "一、涉及对象与触发条件"),
    renderFormRow({
      id: "category",
      label: isEn ? "Category" : "对象分类",
      required: true,
      hint: isEn ? "Choose the primary mechanics group." : "选择该机制所属的主要类别。",
      controlHtml: `<select id="category" name="category" required>${categoryOpts}</select>`,
      lang,
    }),
    renderFormRow({
      id: "entity_kind",
      label: isEn ? "Entity kind" : "实体类型",
      required: true,
      hint: isEn
        ? "Skill, support, unique, keystone, or general rule."
        : "选择技能、辅助、暗金、天赋或通用机制。",
      controlHtml: `<select id="entity_kind" name="entity_kind" required>${kindOpts}</select>`,
      lang,
    }),
    renderFormRow({
      id: "entity_name_en",
      label: isEn ? "English name" : "英文名称",
      required: false,
      hint: isEn ? "2–80 chars; fill EN or ZH name." : "2–80 字；中英文名称至少填一项。",
      controlHtml: `<input type="text" id="entity_name_en" name="entity_name_en" maxlength="${COOKBOOK_SUBMISSION_LIMITS.entityNameEnMax}" placeholder="Glacial Bolt">`,
      lang,
    }),
    renderFormRow({
      id: "entity_name_zh",
      label: isEn ? "Chinese name" : "中文名称",
      required: false,
      hint: isEn ? "1–60 chars; fill EN or ZH name." : "1–60 字；中英文名称至少填一项。",
      controlHtml: `<input type="text" id="entity_name_zh" name="entity_name_zh" maxlength="${COOKBOOK_SUBMISSION_LIMITS.entityNameZhMax}" placeholder="冰川弩箭">`,
      lang,
    }),
    renderFormRow({
      id: "triggers_skills",
      label: isEn ? "Trigger skills" : "触发技能 / 辅助",
      required: false,
      hint: isEn
        ? "Comma-separated exact skill or support names."
        : "逗号分隔具体技能或辅助宝石名。",
      controlHtml:
        '<input type="text" id="triggers_skills" name="triggers_skills" placeholder="Glacial Bolt, Verglas">',
      lang,
    }),
    renderFormRow({
      id: "triggers_items",
      label: isEn ? "Trigger items" : "触发装备",
      required: false,
      hint: isEn ? "Comma-separated unique or base item names." : "逗号分隔具体暗金或基底装备名。",
      controlHtml:
        '<input type="text" id="triggers_items" name="triggers_items" placeholder="Headhunter">',
      lang,
    }),
    renderFormRow({
      id: "triggers_passives",
      label: isEn ? "Trigger passives" : "触发天赋 / 升华",
      required: false,
      hint: isEn
        ? "Comma-separated notable, keystone, or ascendancy names."
        : "逗号分隔具体天赋大点、基石或升华节点。",
      controlHtml:
        '<input type="text" id="triggers_passives" name="triggers_passives" placeholder="Chaos Inoculation">',
      lang,
    }),
    renderFormRow({
      id: "triggers_all_of",
      label: isEn ? "Compound trigger JSON" : "多条件联动 JSON",
      required: false,
      hint: isEn
        ? "Optional; recommended for multi-skill interactions."
        : "仅当多个技能/装备同时生效时填写。",
      controlHtml: `<input type="text" id="triggers_all_of" name="triggers_all_of" placeholder='[{"skills":["Glacial Bolt","Verglas"]}]'>`,
      lang,
    }),
    renderFormRow({
      id: "trigger_condition",
      label: isEn ? "Trigger condition" : "触发前提条件",
      required: true,
      hint: isEn
        ? "10–240 chars describing exact combat conditions."
        : "10–240 字，写明实战中何时触发该差异。",
      controlHtml: `<input type="text" id="trigger_condition" name="trigger_condition" required minlength="${COOKBOOK_SUBMISSION_LIMITS.triggerConditionMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.triggerConditionMax}" placeholder="${escapeHtml(isEn ? "Only when non-self minions shatter ice crystals within 500ms" : "例如：仅当召唤物在 500ms 内击碎冰晶时")}">`,
      lang,
    }),
  ].join("\n");
}

function renderPatchSeveritySection(lang: UiLang, s: UiStrings, defaultPatch: string): string {
  const isEn = lang === "en";
  const patchHints = buildPatchChoices(defaultPatch).join(" / ");
  return [
    renderSectionTitle(isEn ? "2. Patch & impact level" : "二、实测版本与影响级别"),
    renderFormRow({
      id: "game_patch",
      label: isEn ? "Tested patch" : "实测游戏版本",
      required: true,
      hint: isEn
        ? `Format major.minor[.patch], e.g. ${patchHints}.`
        : `填写版本号，例如 ${patchHints}。`,
      controlHtml: `<input type="text" id="game_patch" name="game_patch" required value="${escapeHtml(defaultPatch)}" pattern="^\\d+\\.\\d+(?:\\.\\d+)?$" maxlength="16">`,
      lang,
    }),
    renderFormRow({
      id: "severity",
      label: s.fieldSeverity,
      required: true,
      hint: isEn
        ? "Critical entries require a verification question below."
        : "选「关键避坑」时需填写下方先确认问题。",
      controlHtml: [
        '<select id="severity" name="severity" required>',
        `<option value="advisory" selected>${escapeHtml(s.severityAdvisoryOption)}</option>`,
        `<option value="gate">${escapeHtml(s.severityGateOption)}</option>`,
        "</select>",
      ].join(""),
      lang,
    }),
    renderFormRow({
      id: "gate_question_zh",
      groupId: "gate-question-group",
      label: isEn ? "Verify-first question (ZH)" : "先确认问题",
      required: false,
      hint: isEn
        ? "Required (10–160 chars) for Critical; leave empty for Note."
        : "仅选「关键避坑」时必填（10–160 字），「补充提示」留空。",
      controlHtml: `<input type="text" id="gate_question_zh" name="gate_question_zh" maxlength="${COOKBOOK_SUBMISSION_LIMITS.gateQuestionZhMax}" placeholder="${escapeHtml(isEn ? "Only fill when impact level is Critical" : "例如：实战中冰晶由自身还是召唤物击碎？")}">`,
      lang,
    }),
  ].join("\n");
}

function renderBehaviorSection(lang: UiLang): string {
  const isEn = lang === "en";
  return [
    renderSectionTitle(isEn ? "3. Panel gap & verified behavior" : "三、面板误判与实测结论"),
    renderFormRow({
      id: "pob_behavior",
      label: isEn ? "PoB2 panel behavior" : "PoB2 面板表现 / 误判",
      required: true,
      hint: isEn
        ? "15–300 chars describing what PoB2 omits or miscalculates."
        : "15–300 字，说明 PoB2 算错或未模拟的地方。",
      controlHtml: `<textarea id="pob_behavior" name="pob_behavior" rows="3" required minlength="${COOKBOOK_SUBMISSION_LIMITS.pobBehaviorMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.pobBehaviorMax}"></textarea>`,
      lang,
    }),
    renderFormRow({
      id: "actual_behavior",
      label: isEn ? "Actual in-game behavior" : "游戏内实测表现",
      required: true,
      hint: isEn
        ? "15–300 chars describing real combat behavior."
        : "15–300 字，描述游戏内实际结算结果。",
      controlHtml: `<textarea id="actual_behavior" name="actual_behavior" rows="3" required minlength="${COOKBOOK_SUBMISSION_LIMITS.actualBehaviorMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.actualBehaviorMax}"></textarea>`,
      lang,
    }),
    renderFormRow({
      id: "summary_zh",
      label: isEn ? "One-line summary (ZH)" : "一句话中文结论",
      required: true,
      hint: isEn
        ? "15–160 chars; shown prominently in the directory."
        : "15–160 字，将直接展示在目录主行。",
      controlHtml: `<textarea id="summary_zh" name="summary_zh" rows="2" required minlength="${COOKBOOK_SUBMISSION_LIMITS.summaryZhMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.summaryZhMax}"></textarea>`,
      lang,
    }),
    renderFormRow({
      id: "summary_en",
      label: isEn ? "English summary" : "英文摘要",
      required: false,
      hint: isEn ? "Up to 280 chars for the English directory." : "最多 280 字，供英文版目录展示。",
      controlHtml: `<textarea id="summary_en" name="summary_en" rows="2" maxlength="${COOKBOOK_SUBMISSION_LIMITS.summaryEnMax}"></textarea>`,
      lang,
    }),
  ].join("\n");
}

function renderEvidenceSection(lang: UiLang, s: UiStrings): string {
  const isEn = lang === "en";
  const evidenceOpts = EVIDENCE_TYPE_OPTIONS.map(
    ([val, zh, en]) => `<option value="${val}">${escapeHtml(isEn ? en : zh)}</option>`,
  ).join("");
  return [
    renderSectionTitle(isEn ? "4. Evidence & credit" : "四、复现证据与署名"),
    renderFormRow({
      id: "evidence_type",
      label: isEn ? "Evidence type" : "证据类型",
      required: true,
      hint: isEn
        ? "Video and Wiki/Reddit sources require an HTTPS URL."
        : "选择视频或 Wiki/Reddit 时需填写链接。",
      controlHtml: `<select id="evidence_type" name="evidence_type" required>${evidenceOpts}</select>`,
      lang,
    }),
    renderFormRow({
      id: "repro_steps",
      label: isEn ? "Reproduction & data" : "复现步骤与观测数据",
      required: true,
      hint: isEn
        ? "20–1200 chars with concrete test steps or Lua refs."
        : "20–1200 字，写明测试步骤、样本或源码位置。",
      controlHtml: `<textarea id="repro_steps" name="repro_steps" rows="5" required minlength="${COOKBOOK_SUBMISSION_LIMITS.reproStepsMin}" maxlength="${COOKBOOK_SUBMISSION_LIMITS.reproStepsMax}"></textarea>`,
      lang,
    }),
    renderFormRow({
      id: "evidence_url",
      label: isEn ? "Evidence URL" : "证据链接",
      required: false,
      hint: isEn
        ? "HTTPS URL to primary proof; guide farms are rejected."
        : "填 B 站 / YouTube / Wiki 等一手链接，拒收二手攻略站。",
      controlHtml: `<input type="url" id="evidence_url" name="evidence_url" maxlength="${COOKBOOK_SUBMISSION_LIMITS.evidenceUrlMax}" placeholder="poe2wiki.net / bilibili / youtube">`,
      lang,
    }),
    renderFormRow({
      id: "contributor",
      label: isEn ? "Contributor handle" : "署名昵称",
      required: false,
      hint: isEn ? "Up to 32 chars; shown after merge." : "最多 32 字，留空记为匿名贡献者。",
      controlHtml: `<input type="text" id="contributor" name="contributor" maxlength="${COOKBOOK_SUBMISSION_LIMITS.contributorMax}" placeholder="${escapeHtml(s.fieldContributorHint)}">`,
      lang,
    }),
  ].join("\n");
}

export function renderSubmitPage(options: {
  readonly lang: UiLang;
  readonly formToken: string;
  readonly defaultPatch: string;
}): string {
  const { lang, formToken, defaultPatch } = options;
  const s = getUiStrings(lang);
  const switchLangHref = lang === "en" ? "/submit" : "/submit?lang=en";
  const browseHref = lang === "en" ? "/?lang=en" : "/";

  const mainHtml = [
    '<section class="editorial-sheet">',
    `<p class="back-link-row"><a class="jump-link" href="${escapeHtml(browseHref)}">${escapeHtml(s.backToBrowse)}</a></p>`,
    `<h2 class="page-heading">${escapeHtml(s.submitHeading)}</h2>`,
    `<p class="page-intro">${escapeHtml(s.submitIntro)}</p>`,
    `<div class="callout callout-note">${escapeHtml(s.submitNoLoginNote)}</div>`,
    '<div id="submit-result" aria-live="polite" hidden></div>',
    `<form id="cookbook-submit-form" class="editorial-form" data-form-mode="manual" method="POST" action="/api/submissions" data-lang="${lang}" data-submitting="${escapeHtml(s.submittingButton)}" data-submit-label="${escapeHtml(s.submitButton)}">`,
    `<input type="hidden" name="_form_token" value="${escapeHtml(formToken)}">`,
    `<input type="hidden" name="lang" value="${lang}">`,
    '<div class="hp-field" aria-hidden="true">',
    '<label for="website_url">Website</label>',
    '<input type="text" id="website_url" name="website_url" value="" tabindex="-1" autocomplete="off">',
    "</div>",
    renderTargetTriggerSection(lang),
    renderPatchSeveritySection(lang, s, defaultPatch),
    renderBehaviorSection(lang),
    renderEvidenceSection(lang, s),
    '<div class="form-submit-row">',
    '<div class="form-submit-spacer" aria-hidden="true"></div>',
    `<div class="form-submit-actions"><button type="submit" id="submit-btn" class="btn btn-primary">${escapeHtml(s.submitButton)}</button></div>`,
    "</div>",
    "</form>",
    "</section>",
  ].join("\n");

  return renderPageShell({
    lang,
    pageTitle: s.submitPageTitle,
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
  const colon = lang === "en" ? ": " : "：";

  const issueLine =
    issueUrl !== undefined && isSafeHttpUrl(issueUrl)
      ? `<p><strong>${escapeHtml(s.receiptIssueLabel)}${colon}</strong><a href="${escapeHtml(issueUrl)}" target="_blank" rel="noopener noreferrer nofollow">#${escapeHtml(String(issueNumber ?? ""))} (${escapeHtml(issueUrl)})</a></p>`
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
    '<section class="editorial-sheet">',
    `<p class="back-link-row"><a class="jump-link" href="${escapeHtml(browseHref)}">${escapeHtml(s.backToBrowse)}</a></p>`,
    `<h2 class="page-heading">${escapeHtml(s.receiptTitle)}</h2>`,
    '<div class="alert alert-ok">',
    `<p><strong>${escapeHtml(s.receiptIdLabel)}${colon}</strong><code>${escapeHtml(submissionId)}</code></p>`,
    `<p>${escapeHtml(statusMsg)}</p>`,
    issueLine,
    "</div>",
    overlapHtml,
    `<div class="sheet-actions"><a class="btn btn-primary" href="${escapeHtml(browseHref)}">${escapeHtml(s.backToBrowse)}</a><a class="jump-link" href="${escapeHtml(submitHref)}">${escapeHtml(s.navSubmit)}</a></div>`,
    "</section>",
  ]
    .filter((line) => line.length > 0)
    .join("\n");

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
  const browseHref = lang === "en" ? "/?lang=en" : "/";
  const submitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const switchLangHref = lang === "en" ? "/submit" : "/submit?lang=en";

  const detailsHtml = renderValidationErrorListHtml(fieldErrors, formErrors);

  const mainHtml = [
    '<section class="editorial-sheet">',
    `<p class="back-link-row"><a class="jump-link" href="${escapeHtml(browseHref)}">${escapeHtml(s.backToBrowse)}</a></p>`,
    `<h2 class="page-heading">${escapeHtml(s.errorTitle)}</h2>`,
    `<div class="alert alert-err"><p>${escapeHtml(message)}</p>${detailsHtml}</div>`,
    `<div class="sheet-actions"><a class="btn btn-primary" href="${escapeHtml(submitHref)}">${escapeHtml(s.submitPageTitle)}</a></div>`,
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
