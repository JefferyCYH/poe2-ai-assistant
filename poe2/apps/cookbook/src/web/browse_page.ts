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

function renderStatusMarker(status: CookbookEntryStatus, lang: UiLang): string {
  if (status === "active") {
    return "";
  }
  const label = formatStatusLabel(status, lang);
  const cls = status === "needs_reverify" ? "entry-status-reverify" : "entry-status-muted";
  return `<span class="${cls}">${escapeHtml(label)}</span>`;
}

function formatEntryIndex(index: number): string {
  return String(index + 1).padStart(2, "0");
}

function renderStatsHtml(shown: number, total: number, gateShown: number, lang: UiLang): string {
  if (lang === "en") {
    if (shown < total) {
      return `Showing <span class="stat-num">${shown}</span> of <span class="stat-num">${total}</span> entries · <span class="stat-num">${gateShown}</span> critical`;
    }
    return `Total <span class="stat-num">${total}</span> entries · <span class="stat-num">${gateShown}</span> critical`;
  }
  if (shown < total) {
    return `当前显示 <span class="stat-num">${shown}</span> / <span class="stat-num">${total}</span> 条 · <span class="stat-num">${gateShown}</span> 条关键避坑`;
  }
  return `共 <span class="stat-num">${total}</span> 条 · <span class="stat-num">${gateShown}</span> 条关键避坑`;
}

function renderEntryRow(entry: LoadedCookbookEntry, index: number, lang: UiLang): string {
  const s = getUiStrings(lang);
  const fm = entry.frontmatter;
  const title = lang === "en" ? fm.title : fm.title_zh;
  const altTitle = lang === "en" ? fm.title_zh : fm.title;
  const misconception = lang === "en" ? fm.misconception : fm.misconception_zh;
  const summary = lang === "en" ? fm.summary : fm.summary_zh;
  const gateQuestion = lang === "en" ? fm.gate_question : fm.gate_question_zh;
  const colon = lang === "en" ? ": " : "：";

  const sourcesHtml = fm.sources.map((src) => renderSourceItem(src)).join("");
  const statusHtml = renderStatusMarker(fm.status, lang);

  const gateBlock =
    gateQuestion !== undefined
      ? `<div class="callout callout-warn"><span class="callout-label">${escapeHtml(s.labelGateQuestion)}${colon}</span>${escapeHtml(gateQuestion)}</div>`
      : "";

  const metaPrimary = `${formatCategoryLabel(fm.category, lang)} · v${fm.patch_verified}`;
  const metaEvidence = formatEvidenceTierLabel(fm.evidence_tier, lang);

  return [
    `<article class="entry-row entry-card" data-category="${escapeHtml(fm.category)}" data-severity="${escapeHtml(fm.severity)}" data-patch="${escapeHtml(fm.patch_verified)}" data-status="${escapeHtml(fm.status)}" data-search="${escapeHtml(entry.searchBlob)}">`,
    '<aside class="entry-rail">',
    '<div class="entry-rail-head">',
    `<span class="entry-index">${formatEntryIndex(index)}</span>`,
    `<span class="entry-sev entry-sev-${escapeHtml(fm.severity)}">${escapeHtml(formatSeverityLabel(fm.severity, lang))}</span>`,
    statusHtml,
    "</div>",
    `<p class="entry-meta-line">${escapeHtml(metaPrimary)}</p>`,
    `<p class="entry-meta-line">${escapeHtml(metaEvidence)}</p>`,
    "</aside>",
    '<div class="entry-main">',
    `<h2 class="entry-title">${escapeHtml(title)}</h2>`,
    `<p class="entry-conclusion"><span class="inline-label inline-label-primary">${escapeHtml(s.labelSummary)}${colon}</span>${escapeHtml(summary)}</p>`,
    `<p class="entry-misconception"><span class="inline-label inline-label-muted">${escapeHtml(s.labelMisconception)}${colon}</span>${escapeHtml(misconception)}</p>`,
    gateBlock,
    '<details class="entry-details">',
    '<summary class="details-toggle">',
    `<span class="toggle-closed">${escapeHtml(s.labelDetailsOpen)}</span>`,
    `<span class="toggle-open">${escapeHtml(s.labelDetailsClose)}</span>`,
    "</summary>",
    '<div class="entry-body">',
    `<p class="entry-alt-meta">${escapeHtml(altTitle)} · <code>${escapeHtml(fm.slug)}</code></p>`,
    entry.bodyHtml,
    `<h3 class="details-subhead">${escapeHtml(s.labelSources)}</h3>`,
    `<ul class="source-list">${sourcesHtml}</ul>`,
    '<div class="meta-footer">',
    `<span>${escapeHtml(s.labelContributor)}${colon}${escapeHtml(fm.contributor)}</span>`,
    `<span>${escapeHtml(s.labelVerifiedAt)}${colon}${escapeHtml(fm.verified_at)}</span>`,
    "</div>",
    "</div>",
    "</details>",
    "</div>",
    "</article>",
  ]
    .filter((line) => line.length > 0)
    .join("\n");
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

  const gateShown = filteredEntries.filter((entry) => entry.frontmatter.severity === "gate").length;
  const rowsHtml = filteredEntries.map((entry, idx) => renderEntryRow(entry, idx, lang)).join("\n");

  const listSectionHtml =
    filteredEntries.length > 0
      ? `<section id="entries-list" class="editorial-list">${rowsHtml}</section>`
      : `<div class="alert">${escapeHtml(s.emptyState)}</div>`;

  const mainHtml = [
    "<search>",
    `<form id="cookbook-filter-form" class="filter-strip" method="GET" action="/">`,
    lang === "en" ? '<input type="hidden" name="lang" value="en">' : "",
    `<input type="search" id="filter-q" name="q" value="${escapeHtml(query.q ?? "")}" placeholder="${escapeHtml(s.searchPlaceholder)}" aria-label="${escapeHtml(s.searchPlaceholder)}" autocomplete="off">`,
    `<select id="filter-category" name="category" aria-label="${escapeHtml(s.filterAllCategories)}">${categoryOptions}</select>`,
    `<select id="filter-severity" name="severity" aria-label="${escapeHtml(s.filterAllSeverities)}">${severityOptions}</select>`,
    `<select id="filter-patch" name="patch" aria-label="${escapeHtml(s.filterAllPatches)}">${patchOptions}</select>`,
    `<select id="filter-status" name="status" aria-label="${escapeHtml(s.filterAllStatuses)}">${statusOptions}</select>`,
    `<div class="filter-actions"><button type="submit" class="btn btn-primary btn-compact">${escapeHtml(s.filterApply)}</button><a class="text-action" id="filter-reset" href="${escapeHtml(resetHref)}">${escapeHtml(s.filterReset)}</a></div>`,
    "</form>",
    "</search>",
    `<p class="stats-line" id="cookbook-stats" data-total="${catalog.counts.total}" data-active="${catalog.counts.active}" data-gate="${gateShown}" data-lang="${lang}">${renderStatsHtml(filteredEntries.length, catalog.counts.total, gateShown, lang)}</p>`,
    listSectionHtml,
    `<p id="client-empty-state" class="alert" hidden>${escapeHtml(s.emptyState)}</p>`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");

  return renderPageShell({
    lang,
    pageTitle: s.navBrowse,
    activeNav: "browse",
    switchLangHref,
    mainHtml,
  });
}
