// SPDX-License-Identifier: GPL-3.0-only
import { escapeHtml } from "../cookbook/markdown_html.js";
import { getUiStrings, type UiLang } from "./i18n.js";
import { EDITORIAL_BASE_CSS } from "./styles_base.js";
import { EDITORIAL_VIEWS_CSS } from "./styles_views.js";

const EDITORIAL_CSS = `${EDITORIAL_BASE_CSS}\n${EDITORIAL_VIEWS_CSS}`;

export interface PageShellOptions {
  readonly lang: UiLang;
  readonly pageTitle: string;
  readonly activeNav: "browse" | "submit";
  readonly switchLangHref: string;
  readonly mainHtml: string;
}

export function renderValidationErrorListHtml(
  fieldErrors?: Readonly<Record<string, readonly string[]>> | undefined,
  formErrors?: readonly string[] | undefined,
): string {
  const items: string[] = [];
  for (const err of formErrors ?? []) {
    items.push(`<li>${escapeHtml(err)}</li>`);
  }
  for (const [field, msgs] of Object.entries(fieldErrors ?? {})) {
    for (const msg of msgs) {
      items.push(`<li><code>${escapeHtml(field)}</code>: ${escapeHtml(msg)}</li>`);
    }
  }
  if (items.length === 0) {
    return "";
  }
  return `<ul class="field-error-list">${items.join("")}</ul>`;
}

export function renderPageShell(options: PageShellOptions): string {
  const s = getUiStrings(options.lang);
  const langAttr = options.lang === "en" ? "en" : "zh-CN";
  const browseHref = options.lang === "en" ? "/?lang=en" : "/";
  const submitHref = options.lang === "en" ? "/submit?lang=en" : "/submit";
  const browseClass = options.activeNav === "browse" ? "nav-link is-active" : "nav-link";
  const submitClass =
    options.activeNav === "submit"
      ? "nav-link nav-link-accent is-active"
      : "nav-link nav-link-accent";
  const browseCurrent = options.activeNav === "browse" ? ' aria-current="page"' : "";
  const submitCurrent = options.activeNav === "submit" ? ' aria-current="page"' : "";

  return [
    "<!DOCTYPE html>",
    `<html lang="${langAttr}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(options.pageTitle)} · ${escapeHtml(s.siteTitle)}</title>`,
    `<style>${EDITORIAL_CSS}</style>`,
    '<script src="/assets/app.js" defer></script>',
    "</head>",
    "<body>",
    '<header class="site-header"><div class="wrap"><div class="masthead-inner">',
    '<div class="brand">',
    `<p class="brand-kicker">${escapeHtml(s.siteKicker)}</p>`,
    `<h1><a href="${escapeHtml(browseHref)}">${escapeHtml(s.siteTitle)}</a></h1>`,
    `<p class="brand-subtitle">${escapeHtml(s.siteSubtitle)}</p>`,
    "</div>",
    `<nav class="top-nav" aria-label="${escapeHtml(s.navLabel)}">`,
    `<a class="${browseClass}" href="${escapeHtml(browseHref)}"${browseCurrent}>${escapeHtml(s.navBrowse)}</a>`,
    `<a class="${submitClass}" href="${escapeHtml(submitHref)}"${submitCurrent}>${escapeHtml(s.navSubmit)}</a>`,
    '<span class="nav-sep" aria-hidden="true">·</span>',
    `<a class="nav-link nav-lang" href="${escapeHtml(options.switchLangHref)}">${escapeHtml(s.switchLangLabel)}</a>`,
    "</nav>",
    "</div></div></header>",
    `<main class="wrap">${options.mainHtml}</main>`,
    `<footer class="site-footer"><div class="wrap"><div class="footer-inner">${escapeHtml(s.footerNote)}</div></div></footer>`,
    "</body>",
    "</html>",
  ].join("\n");
}
