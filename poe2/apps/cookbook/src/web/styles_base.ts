// SPDX-License-Identifier: GPL-3.0-only

/**
 * Core editorial tokens, white-paper masthead, controls, left-bar callouts, and footer.
 * Strictly zero external fonts, zero box-shadows, zero decorative pills.
 */
export const EDITORIAL_BASE_CSS = `
:root {
  color-scheme: light;
  --paper: #FFFFFF;
  --surf-soft: #F6F6F7;
  --surf-note: #F7F7F8;
  --surf-warn: #FDF3F2;
  --ink-strong: #18181B;
  --ink-body: #333338;
  --ink-muted: #71717A;
  --ink-link-subtle: #27272A;
  --rule-dark: #18181B;
  --rule-mid: #D4D4D8;
  --rule-faint: #ECECEE;
  --accent: #1E40AF;
  --accent-hover: #1E3A8A;
  --warn: #B91C1C;
  --note-bar: #52525B;
  --reverify: #9A3412;
  --font-sans: "Noto Sans SC", "Source Han Sans CN", "Source Han Sans SC", "思源黑体", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  --font-mono: ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace;
  --text-heading: 1.125rem;
  --text-body: 0.9375rem;
  --text-sm: 0.8125rem;
}

*, *::before, *::after { box-sizing: border-box; }
html { background: var(--paper); -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink-body);
  font-family: var(--font-sans);
  font-size: var(--text-body);
  font-weight: 400;
  line-height: 1.65;
  overflow-x: clip;
}

a {
  color: var(--ink-link-subtle);
  text-decoration: underline;
  text-decoration-color: var(--rule-mid);
  text-underline-offset: 3px;
  text-decoration-thickness: 1px;
  transition: color 160ms cubic-bezier(0.22, 1, 0.36, 1),
    text-decoration-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
a:hover { color: var(--accent); text-decoration-color: var(--accent); }
a:focus-visible, button:focus-visible, summary:focus-visible,
input:focus-visible, select:focus-visible, textarea:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.wrap { max-width: 980px; margin: 0 auto; padding: 0 24px; }

/* White-paper masthead */
header.site-header { background: var(--paper); padding: 28px 0 0; }
.masthead-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px 28px;
  padding-bottom: 18px;
  border-bottom: 2px solid var(--rule-dark);
}
.brand { min-width: 0; flex: 1 1 360px; }
.brand-kicker {
  margin: 0 0 6px;
  font-size: var(--text-sm);
  color: var(--ink-muted);
  letter-spacing: 0.06em;
  line-height: 1.3;
}
.brand h1 {
  margin: 0;
  font-size: 1.75rem;
  font-weight: 700;
  line-height: 1.22;
  letter-spacing: -0.02em;
  color: var(--ink-strong);
}
.brand h1 a { color: var(--ink-strong); text-decoration: none; }
.brand h1 a:hover { color: var(--accent); }
.brand-subtitle {
  margin: 6px 0 0;
  font-size: var(--text-body);
  color: var(--ink-muted);
  line-height: 1.5;
}

nav.top-nav {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 20px;
  padding-bottom: 2px;
}
.nav-link {
  font-size: var(--text-body);
  color: var(--ink-muted);
  text-decoration: none;
  padding: 4px 0;
  border-bottom: 2px solid transparent;
  white-space: nowrap;
  transition: color 160ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
.nav-link:hover { color: var(--ink-strong); text-decoration: none; }
.nav-link.is-active {
  color: var(--ink-strong);
  font-weight: 700;
  border-bottom-color: var(--rule-dark);
}
.nav-link-accent { color: var(--accent); font-weight: 600; }
.nav-link-accent:hover { color: var(--accent-hover); border-bottom-color: var(--accent); }
.nav-link-accent.is-active { color: var(--accent); border-bottom-color: var(--accent); }
.nav-sep { color: var(--rule-mid); user-select: none; font-size: var(--text-sm); }
.nav-lang { font-size: var(--text-sm); color: var(--ink-muted); }

main { padding: 24px 0 56px; }

/* Inputs & editorial controls */
input, select, textarea {
  width: 100%;
  min-width: 0;
  background: var(--paper);
  color: var(--ink-strong);
  border: 1px solid var(--rule-mid);
  border-radius: 2px;
  padding: 7px 10px;
  font-family: inherit;
  font-size: var(--text-body);
  line-height: 1.45;
  transition: border-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
input::placeholder, textarea::placeholder { color: var(--ink-muted); }
input:focus, select:focus, textarea:focus {
  border-color: var(--accent);
  outline: 2px solid rgba(30, 64, 175, 0.16);
  outline-offset: 0;
}
textarea { resize: vertical; }

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 7px 14px;
  border-radius: 2px;
  border: 1px solid var(--rule-mid);
  background: var(--paper);
  color: var(--ink-strong);
  font-family: inherit;
  font-size: var(--text-body);
  font-weight: 500;
  line-height: 1.3;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
  transition: color 160ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 160ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
.btn:hover { border-color: var(--ink-strong); color: var(--ink-strong); text-decoration: none; }
.btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--paper);
  font-weight: 600;
}
.btn-primary:hover {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
  color: var(--paper);
}
.btn-primary:disabled { opacity: 0.6; cursor: wait; }
.btn-compact { padding: 0 12px; height: 34px; font-size: var(--text-sm); }

.text-action {
  font-size: var(--text-sm);
  color: var(--note-bar);
  text-decoration: none;
  padding: 4px 2px;
}
.text-action:hover { color: var(--accent); text-decoration: underline; }
.jump-link {
  display: inline-block;
  color: var(--accent);
  font-weight: 600;
  font-size: var(--text-body);
  text-decoration: none;
}
.jump-link:hover {
  color: var(--accent-hover);
  text-decoration: underline;
  text-decoration-color: var(--accent-hover);
}

/* Borderless left-bar callouts & alerts */
.callout {
  margin: 12px 0 0;
  padding: 10px 14px;
  font-size: var(--text-body);
  line-height: 1.6;
  color: var(--ink-body);
  max-width: 68ch;
}
.callout p { margin: 0; }
.callout p + p { margin-top: 6px; }
.callout-warn {
  border-left: 3px solid var(--warn);
  background: var(--surf-warn);
  color: var(--ink-strong);
}
.callout-warn .callout-label { color: var(--warn); font-weight: 700; }
.callout-note {
  border-left: 3px solid var(--note-bar);
  background: var(--surf-note);
  color: var(--ink-body);
  max-width: none;
  margin: 0 0 20px;
  font-size: var(--text-sm);
}

.alert {
  padding: 12px 16px;
  margin: 16px 0;
  border-left: 3px solid var(--note-bar);
  background: var(--surf-note);
  color: var(--ink-body);
  font-size: var(--text-body);
  line-height: 1.6;
}
.alert[hidden] { display: none; }
.alert p { margin: 0; }
.alert p + p { margin-top: 6px; }
.alert-ok { border-left-color: var(--accent); background: var(--surf-note); color: var(--ink-strong); }
.alert-err { border-left-color: var(--warn); background: var(--surf-warn); color: var(--ink-strong); }
.alert-warn { border-left-color: var(--reverify); background: var(--surf-note); color: var(--ink-strong); }
.field-error-list { margin: 8px 0 0 18px; padding: 0; font-size: var(--text-sm); color: var(--ink-body); }
.field-error-list li + li { margin-top: 4px; }

footer.site-footer { padding: 0 0 36px; }
.footer-inner {
  border-top: 1px solid var(--rule-mid);
  padding-top: 14px;
  font-size: var(--text-sm);
  color: var(--ink-muted);
}
`.trim();
