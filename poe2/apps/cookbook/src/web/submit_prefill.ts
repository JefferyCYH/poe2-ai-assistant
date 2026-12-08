// SPDX-License-Identifier: GPL-3.0-only
import type { CookbookOverlapWarning } from "@pob4agents/core";
import type { CookbookSubmissionV2 } from "@pob4agents/schema";
import { escapeHtml } from "../cookbook/markdown_html.js";
import { renderPageShell, renderValidationErrorListHtml } from "./html.js";
import { formatCategoryLabel, formatSeverityLabel, getUiStrings, type UiLang } from "./i18n.js";

function renderOverlapWarningsHtml(
  warnings: readonly CookbookOverlapWarning[],
  lang: UiLang,
): string {
  if (warnings.length === 0) {
    return "";
  }
  const heading =
    lang === "en"
      ? "Potential overlap with existing entries (confirm this reports a new-patch change or correction rather than a duplicate):"
      : "检测到与现有目录条目重叠（请确认属于新版本变更或修正，而非重复提交）：";
  const rows = warnings
    .map(
      (w) =>
        `<li><code>${escapeHtml(w.slug)}</code> · ${escapeHtml(lang === "en" ? w.title : w.titleZh)} (v${escapeHtml(w.patchVerified)}): ${escapeHtml(w.reason)}</li>`,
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
  const browseHref = lang === "en" ? "/?lang=en" : "/";
  const switchLangHref =
    lang === "en" ? `/submit?prefill=${encodedParam}` : `/submit?lang=en&prefill=${encodedParam}`;
  const cleanSubmitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const heading = lang === "en" ? "Confirm pre-filled submission" : "确认提交预填实测机制";
  const intro =
    lang === "en"
      ? "Review every field prepared from your CLI draft below. Click Confirm & submit once verified against your in-game test."
      : "以下为按规范整理好的只读预览内容。核对与实测一致后，点击下方「确认提交」即可进入待审队列。";
  const confirmBtn = lang === "en" ? "Confirm & submit" : "确认提交";
  const manualLink =
    lang === "en" ? "→\u00A0Fill blank form instead" : "→\u00A0改为手动填写空白表单";
  const triggersText = JSON.stringify(submission.triggers, null, 2);

  const rows: string[] = [
    renderFieldRow(
      lang === "en" ? "Category" : "对象分类",
      formatCategoryLabel(submission.category, lang),
    ),
    renderFieldRow(lang === "en" ? "Entity kind" : "实体类型", submission.entity_kind),
    renderFieldRow(lang === "en" ? "English name" : "英文名称", submission.entity_name_en ?? "—"),
    renderFieldRow(lang === "en" ? "Chinese name" : "中文名称", submission.entity_name_zh ?? "—"),
    renderFieldRow(lang === "en" ? "Triggers" : "触发条件索引", triggersText, true),
    renderFieldRow(
      lang === "en" ? "Trigger condition" : "触发前提条件",
      submission.trigger_condition,
    ),
    renderFieldRow(lang === "en" ? "Tested patch" : "实测版本", submission.game_patch),
    renderFieldRow(
      lang === "en" ? "Impact level" : "影响级别",
      formatSeverityLabel(submission.severity, lang),
    ),
  ];

  if (submission.gate_question_zh !== undefined) {
    rows.push(
      renderFieldRow(lang === "en" ? "Verify first" : "先确认问题", submission.gate_question_zh),
    );
  }

  rows.push(
    renderFieldRow(
      lang === "en" ? "PoB2 panel behavior" : "PoB2 面板表现",
      submission.pob_behavior,
    ),
    renderFieldRow(
      lang === "en" ? "Actual in-game behavior" : "游戏内实测表现",
      submission.actual_behavior,
    ),
    renderFieldRow(
      lang === "en" ? "One-line summary (ZH)" : "一句话中文结论",
      submission.summary_zh,
    ),
  );

  if (submission.summary_en !== undefined) {
    rows.push(renderFieldRow(lang === "en" ? "Summary (EN)" : "英文摘要", submission.summary_en));
  }

  rows.push(
    renderFieldRow(lang === "en" ? "Evidence type" : "证据类型", submission.evidence_type),
    renderFieldRow(
      lang === "en" ? "Reproduction steps" : "复现步骤与观测数据",
      submission.repro_steps,
      true,
    ),
  );

  if (submission.evidence_url !== undefined) {
    rows.push(renderFieldRow(lang === "en" ? "Evidence URL" : "证据链接", submission.evidence_url));
  }

  if (submission.contributor !== undefined) {
    rows.push(renderFieldRow(lang === "en" ? "Contributor" : "署名昵称", submission.contributor));
  }

  const mainHtml = [
    '<section class="editorial-sheet">',
    `<p class="back-link-row"><a class="jump-link" href="${escapeHtml(browseHref)}">${escapeHtml(s.backToBrowse)}</a></p>`,
    `<h2 class="page-heading">${escapeHtml(heading)}</h2>`,
    `<p class="page-intro">${escapeHtml(intro)}</p>`,
    `<div class="callout callout-note">${escapeHtml(s.submitNoLoginNote)}</div>`,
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
    `<div class="sheet-actions"><button type="submit" id="submit-btn" class="btn btn-primary">${escapeHtml(confirmBtn)}</button><a class="jump-link" href="${escapeHtml(cleanSubmitHref)}">${escapeHtml(manualLink)}</a></div>`,
    "</form>",
    "</section>",
  ]
    .filter((line) => line.length > 0)
    .join("\n");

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
  const s = getUiStrings(lang);
  const browseHref = lang === "en" ? "/?lang=en" : "/";
  const cleanSubmitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const switchLangHref = lang === "en" ? "/submit" : "/submit?lang=en";
  const heading =
    lang === "en" ? "Pre-filled submission link rejected" : "预填投稿链接未通过安全与格式校验";
  const summary =
    lang === "en"
      ? `The prefill parameter failed strict v2 validation (${code}). Fix the fields in your CLI draft and regenerate the link, or open a clean submission form below.`
      : `该预填链接未通过严格校验（${code}）。请按以下提示修正草稿后重新生成链接，或改用空白投稿表单。`;
  const openCleanLabel = lang === "en" ? "Open blank submission form" : "打开空白投稿表单";

  const mainHtml = [
    '<section class="editorial-sheet">',
    `<p class="back-link-row"><a class="jump-link" href="${escapeHtml(browseHref)}">${escapeHtml(s.backToBrowse)}</a></p>`,
    `<h2 class="page-heading">${escapeHtml(heading)}</h2>`,
    '<div class="alert alert-err">',
    `<p>${escapeHtml(summary)}</p>`,
    renderValidationErrorListHtml(fieldErrors, formErrors),
    "</div>",
    `<div class="sheet-actions"><a class="btn btn-primary" href="${escapeHtml(cleanSubmitHref)}">${escapeHtml(openCleanLabel)}</a></div>`,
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
