// SPDX-License-Identifier: GPL-3.0-only
import type { CookbookCategory } from "@pob4agents/schema";
import { escapeHtml, isSafeHttpUrl } from "../cookbook/markdown_html.js";
import type {
  CookbookCatalog,
  CookbookEntryStatus,
  CookbookFilterQuery,
  LoadedCookbookEntry,
} from "../cookbook/store.js";
import { renderPageShell } from "./html.js";
import {
  formatCategoryLabel,
  formatEvidenceTierLabel,
  formatSeverityLabel,
  formatStatusLabel,
  getUiStrings,
  type UiLang,
} from "./i18n.js";

const ALL_STATUSES: readonly CookbookEntryStatus[] = [
  "active",
  "needs_reverify",
  "upstream_fixed",
  "retired",
] as const;

function renderOption(value: string, label: string, selected: boolean): string {
  return `<option value="${escapeHtml(value)}"${selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
}

function renderSourceItem(src: LoadedCookbookEntry["frontmatter"]["sources"][number]): string {
  const refHtml = isSafeHttpUrl(src.ref)
    ? `<a href="${escapeHtml(src.ref)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(src.ref)}</a>`
    : `<code>${escapeHtml(src.ref)}</code>`;
  const noteHtml = src.note !== undefined ? ` — ${escapeHtml(src.note)}` : "";
  return `<li><code>${escapeHtml(src.type)}</code>: ${refHtml}${noteHtml}</li>`;
}

function renderEntryCard(entry: LoadedCookbookEntry, lang: UiLang): string {
  const s = getUiStrings(lang);
  const fm = entry.frontmatter;
  const title = lang === "en" ? fm.title : fm.title_zh;
  const altTitle = lang === "en" ? fm.title_zh : fm.title;
  const misconception = lang === "en" ? fm.misconception : fm.misconception_zh;
  const summary = lang === "en" ? fm.summary : fm.summary_zh;
  const gateQuestion = lang === "en" ? fm.gate_question : fm.gate_question_zh;

  const sourcesHtml = fm.sources.map((src) => renderSourceItem(src)).join("");

  const gateBlock =
    gateQuestion !== undefined
      ? `<div class="fact-box gate-box"><strong>${escapeHtml(s.labelGateQuestion)}</strong>${escapeHtml(gateQuestion)}</div>`
      : "";

  return [
    `<article class="entry-card" data-category="${escapeHtml(fm.category)}" data-severity="${escapeHtml(fm.severity)}" data-patch="${escapeHtml(fm.patch_verified)}" data-status="${escapeHtml(fm.status)}" data-search="${escapeHtml(entry.searchBlob)}">`,
    '<div class="entry-head">',
    `<h2 class="entry-title">${escapeHtml(title)}</h2>`,
    `<span class="badge badge-${escapeHtml(fm.severity)}">${escapeHtml(formatSeverityLabel(fm.severity, lang))}</span>`,
    `<span class="badge badge-${escapeHtml(fm.status)}">${escapeHtml(formatStatusLabel(fm.status, lang))}</span>`,
    `<span class="badge badge-meta">${escapeHtml(formatCategoryLabel(fm.category, lang))}</span>`,
    `<span class="badge badge-meta">v${escapeHtml(fm.patch_verified)}</span>`,
    `<span class="badge badge-meta">${escapeHtml(formatEvidenceTierLabel(fm.evidence_tier, lang))}</span>`,
    "</div>",
    `<div class="fact-box"><strong>${escapeHtml(s.labelMisconception)}</strong>${escapeHtml(misconception)}</div>`,
    `<div class="fact-box"><strong>${escapeHtml(s.labelSummary)}</strong>${escapeHtml(summary)}</div>`,
    gateBlock,
    '<details class="entry-details">',
    `<summary>${escapeHtml(s.labelDetails)}</summary>`,
    `<div class="entry-body">`,
    `<p class="form-hint">${escapeHtml(altTitle)} · <code>${escapeHtml(fm.slug)}</code></p>`,
    entry.bodyHtml,
    `<h4>${escapeHtml(s.labelSources)}</h4>`,
    `<ul class="source-list">${sourcesHtml}</ul>`,
    '<div class="meta-footer">',
    `<span>${escapeHtml(s.labelContributor)}: ${escapeHtml(fm.contributor)}</span>`,
    `<span>${escapeHtml(s.labelVerifiedAt)}: ${escapeHtml(fm.verified_at)}</span>`,
    "</div>",
    "</div>",
    "</details>",
    "</article>",
  ].join("\n");
}

function buildBrowseHref(lang: UiLang, query: CookbookFilterQuery): string {
  const params = new URLSearchParams();
  if (lang === "en") {
    params.set("lang", "en");
  }
  if (query.q !== undefined && query.q.trim().length > 0) {
    params.set("q", query.q.trim());
  }
  if (query.category !== undefined && query.category.trim().length > 0) {
    params.set("category", query.category.trim());
  }
  if (query.severity !== undefined && query.severity.trim().length > 0) {
    params.set("severity", query.severity.trim());
  }
  if (query.patch !== undefined && query.patch.trim().length > 0) {
    params.set("patch", query.patch.trim());
  }
  if (query.status !== undefined && query.status.trim().length > 0) {
    params.set("status", query.status.trim());
  }
  const qs = params.toString();
  return qs.length > 0 ? `/?${qs}` : "/";
}

export function renderBrowsePage(options: {
  readonly lang: UiLang;
  readonly catalog: CookbookCatalog;
  readonly filteredEntries: readonly LoadedCookbookEntry[];
  readonly query: CookbookFilterQuery;
}): string {
  const { lang, catalog, filteredEntries, query } = options;
  const s = getUiStrings(lang);
  const otherLang: UiLang = lang === "en" ? "zh" : "en";
  const switchLangHref = buildBrowseHref(otherLang, query);
  const resetHref = lang === "en" ? "/?lang=en" : "/";

  const categoryOptions = [
    renderOption("", s.filterAllCategories, !query.category),
    ...catalog.categories.map((cat: CookbookCategory) =>
      renderOption(cat, formatCategoryLabel(cat, lang), query.category === cat),
    ),
  ].join("");

  const severityOptions = [
    renderOption("", s.filterAllSeverities, !query.severity),
    renderOption("gate", formatSeverityLabel("gate", lang), query.severity === "gate"),
    renderOption("advisory", formatSeverityLabel("advisory", lang), query.severity === "advisory"),
  ].join("");

  const patchOptions = [
    renderOption("", s.filterAllPatches, !query.patch),
    ...catalog.patches.map((p) => renderOption(p, `v${p}`, query.patch === p)),
  ].join("");

  const statusOptions = [
    renderOption("", s.filterAllStatuses, !query.status),
    ...ALL_STATUSES.map((st) => renderOption(st, formatStatusLabel(st, lang), query.status === st)),
  ].join("");

  const cardsHtml =
    filteredEntries.length > 0
      ? filteredEntries.map((entry) => renderEntryCard(entry, lang)).join("\n")
      : `<div class="alert">${escapeHtml(s.emptyState)}</div>`;

  const mainHtml = [
    `<form id="cookbook-filter-form" class="filter-bar" method="GET" action="/">`,
    lang === "en" ? '<input type="hidden" name="lang" value="en">' : "",
    `<input type="search" id="filter-q" name="q" value="${escapeHtml(query.q ?? "")}" placeholder="${escapeHtml(s.searchPlaceholder)}" autocomplete="off">`,
    `<select id="filter-category" name="category" aria-label="${escapeHtml(s.filterAllCategories)}">${categoryOptions}</select>`,
    `<select id="filter-severity" name="severity" aria-label="${escapeHtml(s.filterAllSeverities)}">${severityOptions}</select>`,
    `<select id="filter-patch" name="patch" aria-label="${escapeHtml(s.filterAllPatches)}">${patchOptions}</select>`,
    `<select id="filter-status" name="status" aria-label="${escapeHtml(s.filterAllStatuses)}">${statusOptions}</select>`,
    `<div style="display:flex;gap:6px;"><button type="submit" class="btn btn-primary">${escapeHtml(s.filterApply)}</button><a class="btn" id="filter-reset" href="${escapeHtml(resetHref)}">${escapeHtml(s.filterReset)}</a></div>`,
    "</form>",
    `<p class="stats-line" id="cookbook-stats" data-total="${catalog.counts.total}" data-active="${catalog.counts.active}" data-lang="${lang}">${escapeHtml(s.statsShowing(filteredEntries.length, catalog.counts.total, catalog.counts.active))}</p>`,
    `<section id="entries-list">${cardsHtml}</section>`,
    `<p id="client-empty-state" class="alert" hidden>${escapeHtml(s.emptyState)}</p>`,
  ].join("\n");

  return renderPageShell({
    lang,
    pageTitle: s.navBrowse,
    activeNav: "browse",
    switchLangHref,
    mainHtml,
  });
}
