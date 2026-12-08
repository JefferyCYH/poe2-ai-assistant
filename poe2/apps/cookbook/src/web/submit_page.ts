// SPDX-License-Identifier: GPL-3.0-only
import { escapeHtml, isSafeHttpUrl } from "../cookbook/markdown_html.js";
import { SUBMISSION_FIELD_LIMITS } from "../security/submission_schema.js";
import { renderPageShell } from "./html.js";
import { getUiStrings, type UiLang } from "./i18n.js";

const DEFAULT_PATCH_CHOICES: readonly string[] = ["1.0.0", "0.5.5", "other"] as const;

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
  const patches = buildPatchChoices(defaultPatch);
  const patchOptions = patches
    .map(
      (patch) =>
        `<option value="${escapeHtml(patch)}"${patch === defaultPatch ? " selected" : ""}>${escapeHtml(patch)}</option>`,
    )
    .join("");

  const mainHtml = [
    '<section class="form-card">',
    `<h2>${escapeHtml(s.submitHeading)}</h2>`,
    `<p>${escapeHtml(s.submitIntro)}</p>`,
    `<div class="alert">${escapeHtml(s.submitNoLoginNote)}</div>`,
    '<div id="submit-result" aria-live="polite" hidden></div>',
    `<form id="cookbook-submit-form" method="POST" action="/api/submissions" data-lang="${lang}" data-submitting="${escapeHtml(s.submittingButton)}" data-submit-label="${escapeHtml(s.submitButton)}">`,
    `<input type="hidden" name="_form_token" value="${escapeHtml(formToken)}">`,
    `<input type="hidden" name="lang" value="${lang}">`,
    '<div class="hp-field" aria-hidden="true">',
    '<label for="website_url">Website</label>',
    '<input type="text" id="website_url" name="website_url" value="" tabindex="-1" autocomplete="off">',
    "</div>",
    '<div class="form-group">',
    `<label for="mechanicName">${escapeHtml(s.fieldMechanicName)}</label>`,
    `<input type="text" id="mechanicName" name="mechanicName" required maxlength="${SUBMISSION_FIELD_LIMITS.mechanicName}" placeholder="${escapeHtml(s.fieldMechanicHint)}">`,
    "</div>",
    '<div class="form-group">',
    `<label for="gamePatch">${escapeHtml(s.fieldGamePatch)}</label>`,
    `<select id="gamePatch" name="gamePatch" required>${patchOptions}</select>`,
    "</div>",
    '<div class="form-group">',
    `<label for="suggestedSeverity">${escapeHtml(s.fieldSeverity)}</label>`,
    '<select id="suggestedSeverity" name="suggestedSeverity" required>',
    `<option value="gate">${escapeHtml(s.severityGateOption)}</option>`,
    `<option value="advisory" selected>${escapeHtml(s.severityAdvisoryOption)}</option>`,
    "</select>",
    "</div>",
    '<div class="form-group">',
    `<label for="misconception">${escapeHtml(s.fieldMisconception)}</label>`,
    `<textarea id="misconception" name="misconception" rows="3" required maxlength="${SUBMISSION_FIELD_LIMITS.misconception}" placeholder="${escapeHtml(s.fieldMisconceptionHint)}"></textarea>`,
    "</div>",
    '<div class="form-group">',
    `<label for="conclusion">${escapeHtml(s.fieldConclusion)}</label>`,
    `<textarea id="conclusion" name="conclusion" rows="4" required maxlength="${SUBMISSION_FIELD_LIMITS.conclusion}" placeholder="${escapeHtml(s.fieldConclusionHint)}"></textarea>`,
    "</div>",
    '<div class="form-group">',
    `<label for="reproAndEvidence">${escapeHtml(s.fieldEvidence)}</label>`,
    `<textarea id="reproAndEvidence" name="reproAndEvidence" rows="5" required maxlength="${SUBMISSION_FIELD_LIMITS.reproAndEvidence}" placeholder="${escapeHtml(s.fieldEvidenceHint)}"></textarea>`,
    "</div>",
    '<div class="form-group">',
    `<label for="contributor">${escapeHtml(s.fieldContributor)}</label>`,
    `<input type="text" id="contributor" name="contributor" maxlength="${SUBMISSION_FIELD_LIMITS.contributor}" placeholder="${escapeHtml(s.fieldContributorHint)}">`,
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
}): string {
  const { lang, submissionId, status, issueNumber, issueUrl } = options;
  const s = getUiStrings(lang);
  const browseHref = lang === "en" ? "/?lang=en" : "/";
  const submitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const switchLangHref = lang === "en" ? "/" : "/?lang=en";
  const statusMsg = status === "bridged_github" ? s.receiptStatusBridged : s.receiptStatusQueued;

  const issueLine =
    issueUrl !== undefined && isSafeHttpUrl(issueUrl)
      ? `<p><strong>${escapeHtml(s.receiptIssueLabel)}:</strong> <a href="${escapeHtml(issueUrl)}" target="_blank" rel="noopener noreferrer nofollow">#${escapeHtml(String(issueNumber ?? ""))} (${escapeHtml(issueUrl)})</a></p>`
      : "";

  const mainHtml = [
    '<section class="form-card">',
    `<h2>${escapeHtml(s.receiptTitle)}</h2>`,
    `<div class="alert alert-ok">`,
    `<p><strong>${escapeHtml(s.receiptIdLabel)}:</strong> <code>${escapeHtml(submissionId)}</code></p>`,
    `<p>${escapeHtml(statusMsg)}</p>`,
    issueLine,
    "</div>",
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
}): string {
  const { lang, message } = options;
  const s = getUiStrings(lang);
  const submitHref = lang === "en" ? "/submit?lang=en" : "/submit";
  const switchLangHref = lang === "en" ? "/submit" : "/submit?lang=en";

  const mainHtml = [
    '<section class="form-card">',
    `<h2>${escapeHtml(s.errorTitle)}</h2>`,
    `<div class="alert alert-err"><p>${escapeHtml(message)}</p></div>`,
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
