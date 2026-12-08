// SPDX-License-Identifier: GPL-3.0-only
import { escapeHtml } from "../cookbook/markdown_html.js";
import { getUiStrings, type UiLang } from "./i18n.js";

const BASE_CSS = `
:root {
  color-scheme: dark;
  --bg: #0f1115;
  --panel: #171a21;
  --panel-alt: #1d222b;
  --border: #2c3340;
  --text: #e6e8ec;
  --muted: #9aa3b2;
  --gold: #d4a756;
  --gold-soft: rgba(212, 167, 86, 0.14);
  --gate: #e06c75;
  --gate-bg: rgba(224, 108, 117, 0.14);
  --adv: #61afef;
  --adv-bg: rgba(97, 175, 239, 0.14);
  --ok: #7ec699;
  --ok-bg: rgba(126, 198, 153, 0.14);
  --warn: #e5c07b;
  --warn-bg: rgba(229, 192, 123, 0.14);
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 15px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
}
a { color: var(--gold); text-decoration: none; }
a:hover { text-decoration: underline; }
.wrap { max-width: 980px; margin: 0 auto; padding: 0 16px; }
header.site-header {
  border-bottom: 1px solid var(--border);
  background: var(--panel);
  padding: 14px 0;
}
.header-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}
.brand h1 { margin: 0; font-size: 20px; color: var(--gold); letter-spacing: 0.2px; }
.brand p { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
nav.top-nav { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.btn {
  display: inline-block;
  padding: 7px 14px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--panel-alt);
  color: var(--text);
  font-size: 14px;
  cursor: pointer;
}
.btn:hover { border-color: var(--gold); text-decoration: none; }
.btn-primary {
  background: var(--gold);
  color: #14120c;
  border-color: var(--gold);
  font-weight: 600;
}
.btn-primary:hover { filter: brightness(1.06); }
main { padding: 20px 0 40px; }
.filter-bar {
  display: grid;
  grid-template-columns: 2fr repeat(4, minmax(110px, 1fr)) auto;
  gap: 8px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px;
  margin-bottom: 14px;
}
@media (max-width: 820px) {
  .filter-bar { grid-template-columns: 1fr 1fr; }
  .filter-bar input[type="search"] { grid-column: 1 / -1; }
}
input, select, textarea {
  width: 100%;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px 10px;
  font: inherit;
}
input:focus, select:focus, textarea:focus {
  outline: none;
  border-color: var(--gold);
}
.stats-line { font-size: 13px; color: var(--muted); margin: 0 0 14px; }
.entry-card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
  margin-bottom: 12px;
}
.entry-card[hidden] { display: none; }
.entry-head { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 8px; }
.entry-title { margin: 0; font-size: 17px; color: var(--text); flex: 1 1 260px; }
.badge {
  display: inline-block;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-weight: 600;
}
.badge-gate { color: var(--gate); background: var(--gate-bg); border-color: rgba(224,108,117,0.35); }
.badge-advisory { color: var(--adv); background: var(--adv-bg); border-color: rgba(97,175,239,0.35); }
.badge-active { color: var(--ok); background: var(--ok-bg); }
.badge-needs_reverify { color: var(--warn); background: var(--warn-bg); }
.badge-upstream_fixed, .badge-retired { color: var(--muted); background: var(--panel-alt); }
.badge-meta { color: var(--muted); background: var(--panel-alt); border-color: var(--border); font-weight: 400; }
.fact-box { margin: 8px 0; padding: 8px 10px; border-radius: 6px; background: var(--panel-alt); }
.fact-box strong { display: block; font-size: 12px; color: var(--muted); margin-bottom: 2px; }
.gate-box { border-left: 3px solid var(--gate); }
details.entry-details { margin-top: 10px; border-top: 1px solid var(--border); padding-top: 8px; }
details.entry-details summary { cursor: pointer; color: var(--gold); font-size: 14px; font-weight: 500; }
.entry-body { margin-top: 10px; font-size: 14px; }
.entry-body code { background: var(--bg); padding: 1px 5px; border-radius: 4px; font-size: 13px; }
.md-code { background: var(--bg); padding: 10px; border-radius: 6px; overflow-x: auto; border: 1px solid var(--border); }
.md-list { margin: 6px 0 8px 20px; padding: 0; }
.meta-footer { margin-top: 10px; font-size: 12px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 12px; }
.source-list { margin: 6px 0 0 18px; padding: 0; font-size: 13px; }
.form-card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 20px;
}
.form-group { margin-bottom: 14px; }
.form-group label { display: block; font-weight: 600; margin-bottom: 5px; font-size: 14px; }
.form-hint { font-size: 12px; color: var(--muted); margin-top: 4px; }
.hp-field {
  position: absolute;
  left: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.alert {
  border-radius: 6px;
  padding: 12px 14px;
  margin: 14px 0;
  border: 1px solid var(--border);
  background: var(--panel-alt);
}
.alert-ok { border-color: rgba(126,198,153,0.45); background: var(--ok-bg); }
.alert-err { border-color: rgba(224,108,117,0.45); background: var(--gate-bg); }
.alert-warn { border-color: rgba(229,192,123,0.45); background: var(--warn-bg); }
.field-error-list { margin: 8px 0 0 18px; padding: 0; font-size: 13px; }
.prefill-grid { display: grid; gap: 10px; margin: 14px 0 18px; }
.prefill-row { background: var(--panel-alt); border: 1px solid var(--border); border-radius: 6px; padding: 10px 12px; }
.prefill-key { font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 4px; }
.prefill-val { font-size: 14px; color: var(--text); word-break: break-word; }
.readonly-pre { margin: 0; padding: 8px; background: var(--bg); border-radius: 4px; border: 1px solid var(--border); font-size: 13px; white-space: pre-wrap; word-break: break-word; }
footer.site-footer {
  border-top: 1px solid var(--border);
  padding: 16px 0;
  font-size: 12px;
  color: var(--muted);
  text-align: center;
}
`.trim();

export interface PageShellOptions {
  readonly lang: UiLang;
  readonly pageTitle: string;
  readonly activeNav: "browse" | "submit";
  readonly switchLangHref: string;
  readonly mainHtml: string;
}

export function renderPageShell(options: PageShellOptions): string {
  const s = getUiStrings(options.lang);
  const langAttr = options.lang === "en" ? "en" : "zh-CN";
  const browseHref = options.lang === "en" ? "/?lang=en" : "/";
  const submitHref = options.lang === "en" ? "/submit?lang=en" : "/submit";

  return [
    "<!DOCTYPE html>",
    `<html lang="${langAttr}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(options.pageTitle)} · ${escapeHtml(s.siteTitle)}</title>`,
    `<style>${BASE_CSS}</style>`,
    '<script src="/assets/app.js" defer></script>',
    "</head>",
    "<body>",
    '<header class="site-header"><div class="wrap header-row">',
    `<div class="brand"><h1><a href="${escapeHtml(browseHref)}">${escapeHtml(s.siteTitle)}</a></h1><p>${escapeHtml(s.siteSubtitle)}</p></div>`,
    '<nav class="top-nav">',
    `<a class="btn${options.activeNav === "browse" ? " btn-primary" : ""}" href="${escapeHtml(browseHref)}">${escapeHtml(s.navBrowse)}</a>`,
    `<a class="btn${options.activeNav === "submit" ? " btn-primary" : ""}" href="${escapeHtml(submitHref)}">${escapeHtml(s.navSubmit)}</a>`,
    `<a class="btn" href="${escapeHtml(options.switchLangHref)}">${escapeHtml(s.switchLangLabel)}</a>`,
    "</nav>",
    "</div></header>",
    `<main class="wrap">${options.mainHtml}</main>`,
    `<footer class="site-footer"><div class="wrap">${escapeHtml(s.footerNote)}</div></footer>`,
    "</body>",
    "</html>",
  ].join("\n");
}
