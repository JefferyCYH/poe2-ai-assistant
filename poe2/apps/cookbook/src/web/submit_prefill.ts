// SPDX-License-Identifier: GPL-3.0-only
import type { CookbookOverlapWarning } from "@pob4agents/core";
import type { CookbookSubmissionV2 } from "@pob4agents/schema";
import { escapeHtml } from "../cookbook/markdown_html.js";
import { renderPageShell } from "./html.js";
import { formatCategoryLabel, formatSeverityLabel, getUiStrings, type UiLang } from "./i18n.js";

function renderErrorListHtml(
  fieldErrors: Readonly<Record<string, readonly string[]>>,
  formErrors: readonly string[],
): string {
  const items: string[] = [];
  for (const err of formErrors) {
    items.push(`<li>${escapeHtml(err)}</li>`);
  }
  for (const [field, msgs] of Object.entries(fieldErrors)) {
    for (const msg of msgs) {
      items.push(`<li><code>${escapeHtml(field)}</code>: ${escapeHtml(msg)}</li>`);
    }
  }
  if (items.length === 0) {
    return "";
  }
  return `<ul class="field-error-list">${items.join("")}</ul>`;
}

function renderOverlapWarningsHtml(
  warnings: readonly CookbookOverlapWarning[],
  lang: UiLang,
): string {
  if (warnings.length === 0) {
    return "";
  }
  const heading =
    lang === "en"
      ? "Potential overlap with existing Cookbook entries (confirm this reports a new-patch change/fix rather than a duplicate):"
      : "检测到与现有机制库条目高度重叠（请确认属于新版本机制变更或修正，而非重复投稿）：";
  const rows = warnings
    .map(
      (w) =>
        `<li><code>${escapeHtml(w.slug)}</code> · ${escapeHtml(lang === "en" ? w.title : w.titleZh)} (patch <code>${escapeHtml(w.patchVerified)}</code>): ${escapeHtml(w.reason)}</li>`,
    )
    .join("");
  return `<div class="alert alert-warn"><strong>${escapeHtml(heading)}</strong><ul class="field-error-list">${rows}</ul></div>`;
}

function renderFieldRow(label: string, value: string, preformatted = false): string {
  const rendered = preformatted
    ? `<pre class="readonly-pre">${escapeHtml(value)}</pre>`
    : `<div class="prefill-val">${escapeHtml(value)}</div>`;
  return `<div class="prefill-row"><div class="prefill-key">${escapeHtml(label)}</div>${rendered}</div>`;
}

export function renderPrefillConfirmationPage(options: {
  readonly lang: UiLang;
  readonly formToken: string;
  readonly submission: CookbookSubmissionV2;
  readonly overlapWarnings: readonly CookbookOverlapWarning[];
  readonly rawPrefillParam: string;
}): string {
  const { lang, formToken, submission, overlapWarnings, rawPrefillParam } = options;
  const s = getUiStrings(lang);
  const encodedParam = encodeURIComponent(rawPrefillParam);
  const switchLangHref =
    lang === "en" ? `/submit?prefill=${encodedParam}` : `/submit?lang=en&prefill=${encodedParam}`;
  const cleanSubmitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const heading =
    lang === "en"
      ? "Confirm Pre-Filled PoE2 Cookbook v2 Submission"
      : "确认提交 PoE2 Cookbook 实测机制（只读预览卡片）";
  const intro =
    lang === "en"
      ? "Review all fixed v2 fields prepared by your CLI/Agent below. If everything matches your in-game test, click Confirm & Submit."
      : "以下为 CLI / Agent 按 v2 严格规范整理好的固定字段卡片。核对无误后，点击下方「确认提交」即可入库待审。";
  const confirmBtn = lang === "en" ? "Confirm & Submit" : "确认提交";
  const manualLink = lang === "en" ? "Fill Manually Instead" : "改为手动填写空白表单";
  const triggersText = JSON.stringify(submission.triggers, null, 2);

  const rows: string[] = [
    renderFieldRow(
      lang === "en" ? "Category" : "对象分类 (category)",
      `${formatCategoryLabel(submission.category, lang)} (${submission.category})`,
    ),
    renderFieldRow(
      lang === "en" ? "Entity Kind" : "实体类型 (entity_kind)",
      submission.entity_kind,
    ),
    renderFieldRow(
      lang === "en" ? "Entity Name (EN)" : "英文实体名 (entity_name_en)",
      submission.entity_name_en ?? "—",
    ),
    renderFieldRow(
      lang === "en" ? "Entity Name (ZH)" : "中文实体名 (entity_name_zh)",
      submission.entity_name_zh ?? "—",
    ),
    renderFieldRow(lang === "en" ? "Triggers" : "结构化触发器 (triggers)", triggersText, true),
    renderFieldRow(
      lang === "en" ? "Trigger Condition" : "触发前提条件 (trigger_condition)",
      submission.trigger_condition,
    ),
    renderFieldRow(lang === "en" ? "Game Patch" : "实测版本 (game_patch)", submission.game_patch),
    renderFieldRow(
      lang === "en" ? "Severity" : "建议分级 (severity)",
      `${formatSeverityLabel(submission.severity, lang)} (${submission.severity})`,
    ),
  ];

  if (submission.gate_question_zh !== undefined) {
    rows.push(
      renderFieldRow(
        lang === "en" ? "Gate Question (ZH)" : "停闸确认问题 (gate_question_zh)",
        submission.gate_question_zh,
      ),
    );
  }

  rows.push(
    renderFieldRow(
      lang === "en" ? "PoB2 Behavior" : "PoB2 当前表现 (pob_behavior)",
      submission.pob_behavior,
    ),
    renderFieldRow(
      lang === "en" ? "Actual In-Game Behavior" : "游戏内实测表现 (actual_behavior)",
      submission.actual_behavior,
    ),
    renderFieldRow(
      lang === "en" ? "One-Line Summary (ZH)" : "一句话中文结论 (summary_zh)",
      submission.summary_zh,
    ),
  );

  if (submission.summary_en !== undefined) {
    rows.push(
      renderFieldRow(
        lang === "en" ? "Summary (EN)" : "英文摘要 (summary_en)",
        submission.summary_en,
      ),
    );
  }

  rows.push(
    renderFieldRow(
      lang === "en" ? "Evidence Type" : "证据类型 (evidence_type)",
      submission.evidence_type,
    ),
    renderFieldRow(
      lang === "en" ? "Reproduction Steps" : "复现步骤与实测数据 (repro_steps)",
      submission.repro_steps,
      true,
    ),
  );

  if (submission.evidence_url !== undefined) {
    rows.push(
      renderFieldRow(
        lang === "en" ? "Evidence URL" : "证据链接 (evidence_url)",
        submission.evidence_url,
      ),
    );
  }

  if (submission.contributor !== undefined) {
    rows.push(
      renderFieldRow(
        lang === "en" ? "Contributor" : "署名昵称 (contributor)",
        submission.contributor,
      ),
    );
  }

  const mainHtml = [
    '<section class="form-card">',
    `<h2>${escapeHtml(heading)}</h2>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<div class="alert">${escapeHtml(s.submitNoLoginNote)}</div>`,
    renderOverlapWarningsHtml(overlapWarnings, lang),
    `<div class="prefill-grid">${rows.join("\n")}</div>`,
    '<div id="submit-result" aria-live="polite" hidden></div>',
    `<form id="cookbook-submit-form" data-form-mode="prefill" method="POST" action="/api/submissions" data-lang="${lang}" data-submitting="${escapeHtml(s.submittingButton)}" data-submit-label="${escapeHtml(confirmBtn)}">`,
    `<input type="hidden" name="_form_token" value="${escapeHtml(formToken)}">`,
    `<input type="hidden" name="lang" value="${lang}">`,
    `<input type="hidden" id="prefill-payload-input" name="_prefill_payload" value="${escapeHtml(JSON.stringify(submission))}">`,
    '<div class="hp-field" aria-hidden="true">',
    '<label for="website_url">Website</label>',
    '<input type="text" id="website_url" name="website_url" value="" tabindex="-1" autocomplete="off">',
    "</div>",
    `<p><button type="submit" id="submit-btn" class="btn btn-primary">${escapeHtml(confirmBtn)}</button> <a class="btn" href="${escapeHtml(cleanSubmitHref)}">${escapeHtml(manualLink)}</a></p>`,
    "</form>",
    "</section>",
  ].join("\n");

  return renderPageShell({
    lang,
    pageTitle: heading,
    activeNav: "submit",
    switchLangHref,
    mainHtml,
  });
}

export function renderPrefillErrorPage(options: {
  readonly lang: UiLang;
  readonly code: string;
  readonly fieldErrors: Readonly<Record<string, readonly string[]>>;
  readonly formErrors: readonly string[];
}): string {
  const { lang, code, fieldErrors, formErrors } = options;
  const cleanSubmitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const switchLangHref = lang === "en" ? "/submit" : "/submit?lang=en";
  const heading =
    lang === "en" ? "Pre-Filled Submission Link Rejected" : "预填投稿链接未通过安全与格式校验";
  const summary =
    lang === "en"
      ? `The prefill parameter failed strict v2 validation (${code}). Fix the fields in your CLI draft and regenerate the link, or open a clean submission form below.`
      : `该预填链接未通过 v2 严格校验（${code}）。请根据以下错误提示修正草稿并重新生成链接，或改用空白投稿表单。`;
  const openCleanLabel = lang === "en" ? "Open Clean Submission Form" : "打开空白投稿表单";

  const mainHtml = [
    '<section class="form-card">',
    `<h2>${escapeHtml(heading)}</h2>`,
    '<div class="alert alert-err">',
    `<p>${escapeHtml(summary)}</p>`,
    renderErrorListHtml(fieldErrors, formErrors),
    "</div>",
    `<p><a class="btn btn-primary" href="${escapeHtml(cleanSubmitHref)}">${escapeHtml(openCleanLabel)}</a></p>`,
    "</section>",
  ].join("\n");

  return renderPageShell({
    lang,
    pageTitle: heading,
    activeNav: "submit",
    switchLangHref,
    mainHtml,
  });
}
