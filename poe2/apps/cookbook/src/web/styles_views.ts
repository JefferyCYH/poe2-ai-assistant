// SPDX-License-Identifier: GPL-3.0-only

/**
 * View-specific editorial CSS: filter strip, Swiss left-rail catalog rows,
 * progressive disclosure details, tabular submission form, prefill summary, and mobile rules.
 */
export const EDITORIAL_VIEWS_CSS = `
/* Quiet single-row filter strip */
.filter-strip {
  display: grid;
  grid-template-columns: minmax(190px, 1.9fr) minmax(128px, 1fr) minmax(108px, 1fr) minmax(112px, 1fr) minmax(116px, 1fr) auto;
  gap: 8px;
  align-items: center;
  background: var(--surf-soft);
  border-top: 1px solid var(--rule-faint);
  border-bottom: 1px solid var(--rule-faint);
  padding: 10px 12px;
  margin-bottom: 14px;
}
.filter-strip > * { min-width: 0; }
.filter-strip input, .filter-strip select { padding: 6px 9px; font-size: var(--text-sm); height: 34px; }
.filter-actions { display: flex; align-items: center; gap: 10px; white-space: nowrap; }

.stats-line {
  margin: 0 0 16px;
  font-size: var(--text-sm);
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}
.stat-num { color: var(--accent); font-weight: 700; }

/* Swiss left-rail editorial catalog */
.editorial-list {
  border-top: 1px solid var(--rule-dark);
  border-bottom: 1px solid var(--rule-dark);
}
.editorial-list[hidden] { display: none; }

.entry-row {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 8px 28px;
  padding: 24px 0;
  align-items: start;
}
.entry-row + .entry-row { border-top: 1px solid var(--rule-faint); }
.entry-row[hidden] { display: none; }

.entry-rail { display: flex; flex-direction: column; gap: 5px; padding-top: 2px; }
.entry-rail-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.entry-index {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}
.entry-sev { font-size: var(--text-sm); font-weight: 700; line-height: 1.35; }
.entry-sev-gate { color: var(--warn); }
.entry-sev-advisory { color: var(--ink-strong); }
.entry-status-reverify { font-size: var(--text-sm); font-weight: 600; color: var(--reverify); }
.entry-status-muted { font-size: var(--text-sm); color: var(--ink-muted); }
.entry-meta-line {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--ink-muted);
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}

.entry-main { min-width: 0; }
.entry-title {
  margin: 0 0 10px;
  font-size: var(--text-heading);
  font-weight: 700;
  line-height: 1.38;
  color: var(--ink-strong);
  letter-spacing: -0.01em;
}
.entry-conclusion {
  margin: 0 0 8px;
  font-size: var(--text-body);
  line-height: 1.65;
  color: var(--ink-body);
  max-width: 68ch;
}
.entry-misconception {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.58;
  color: var(--ink-muted);
  max-width: 68ch;
}
.inline-label { font-weight: 700; margin-right: 2px; }
.inline-label-primary { color: var(--ink-strong); }
.inline-label-muted { color: var(--ink-muted); font-weight: 600; }

/* Progressive disclosure */
details.entry-details { margin-top: 12px; }
details.entry-details > summary.details-toggle {
  list-style: none;
  display: inline-block;
  cursor: pointer;
  color: var(--accent);
  font-size: var(--text-sm);
  font-weight: 600;
  padding: 2px 0;
  user-select: none;
  transition: color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
details.entry-details > summary.details-toggle::-webkit-details-marker { display: none; }
details.entry-details > summary.details-toggle:hover { color: var(--accent-hover); text-decoration: underline; }
details.entry-details .toggle-open { display: none; }
details.entry-details[open] .toggle-closed { display: none; }
details.entry-details[open] .toggle-open { display: inline; }

.entry-body {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--rule-faint);
  font-size: var(--text-body);
  line-height: 1.65;
  color: var(--ink-body);
  max-width: 68ch;
}
.entry-alt-meta {
  margin: 0 0 10px;
  font-size: var(--text-sm);
  color: var(--ink-muted);
  overflow-wrap: anywhere;
}
.entry-body p { margin: 0 0 10px; }
.entry-body .md-heading {
  margin: 14px 0 6px;
  font-size: var(--text-body);
  font-weight: 700;
  color: var(--ink-strong);
}
.entry-body code, .source-list code, .alert code, .prefill-val code {
  font-family: var(--font-mono);
  font-size: 0.875em;
  background: var(--surf-soft);
  color: var(--ink-strong);
  padding: 1px 5px;
  border-radius: 2px;
  overflow-wrap: anywhere;
}
.md-code {
  margin: 10px 0;
  padding: 12px 14px;
  background: var(--surf-soft);
  border-left: 2px solid var(--rule-mid);
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  line-height: 1.55;
  color: var(--ink-strong);
}
.md-code code { background: transparent; padding: 0; }
.md-list { margin: 6px 0 10px 20px; padding: 0; }
.md-list li + li { margin-top: 4px; }
.details-subhead { margin: 14px 0 6px; font-size: var(--text-sm); font-weight: 700; color: var(--ink-strong); }
.source-list {
  margin: 0 0 12px 18px;
  padding: 0;
  font-size: var(--text-sm);
  color: var(--ink-body);
  overflow-wrap: anywhere;
}
.source-list li + li { margin-top: 4px; }
.meta-footer {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--rule-faint);
  font-size: var(--text-sm);
  color: var(--ink-muted);
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  font-variant-numeric: tabular-nums;
}

/* Submit sheet & Swiss tabular form */
.editorial-sheet { padding-top: 2px; }
.back-link-row { margin: 0 0 16px; }
.page-heading {
  margin: 0 0 8px;
  font-size: 1.375rem;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.015em;
  color: var(--ink-strong);
}
.page-intro { margin: 0 0 18px; font-size: var(--text-body); color: var(--ink-body); }
.editorial-form { border-top: 1px solid var(--rule-dark); }
.form-section-title {
  margin: 0;
  padding: 18px 0 8px;
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--ink-strong);
  border-bottom: 1px solid var(--rule-mid);
}
.form-row {
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  gap: 8px 28px;
  padding: 14px 0;
  border-bottom: 1px solid var(--rule-faint);
  align-items: start;
}
.form-row.is-optional-dim .form-rail label,
.form-row.is-optional-dim .form-hint { color: var(--ink-muted); }
.form-rail { min-width: 0; padding-top: 4px; }
.form-rail label {
  display: block;
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--ink-strong);
  line-height: 1.45;
}
.req-mark { color: var(--warn); font-weight: 600; margin-left: 4px; }
.opt-mark { color: var(--ink-muted); font-weight: 400; margin-left: 4px; }
.form-hint { margin: 4px 0 0; font-size: var(--text-sm); color: var(--ink-muted); line-height: 1.45; }
.form-control { min-width: 0; }
.form-submit-row {
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  gap: 8px 28px;
  padding: 22px 0 8px;
  border-top: 1px solid var(--rule-dark);
  margin-top: -1px;
  align-items: center;
}
.form-submit-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 18px; }
.hp-field {
  position: absolute;
  left: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

/* Prefill confirmation Swiss table */
.prefill-grid {
  border-top: 1px solid var(--rule-dark);
  border-bottom: 1px solid var(--rule-dark);
  margin: 16px 0 22px;
}
.prefill-row {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 6px 24px;
  padding: 12px 0;
  align-items: start;
}
.prefill-row + .prefill-row { border-top: 1px solid var(--rule-faint); }
.prefill-key { font-size: var(--text-sm); font-weight: 700; color: var(--ink-strong); line-height: 1.5; }
.prefill-val { font-size: var(--text-body); color: var(--ink-body); overflow-wrap: anywhere; line-height: 1.55; }
.readonly-pre {
  margin: 0;
  padding: 10px 12px;
  background: var(--surf-soft);
  border-left: 2px solid var(--rule-mid);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  line-height: 1.55;
  color: var(--ink-strong);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  overflow-x: auto;
}
.sheet-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; margin-top: 18px; }

@media (max-width: 960px) {
  .filter-strip { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .filter-strip input[type="search"] { grid-column: 1 / 4; }
  .filter-actions { grid-column: 4 / 5; justify-content: flex-end; }
}

@media (max-width: 768px) {
  .wrap { padding: 0 16px; }
  header.site-header { padding-top: 20px; }
  .masthead-inner { gap: 12px; padding-bottom: 14px; }
  .brand h1 { font-size: 1.5rem; }
  .filter-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 10px; }
  .filter-strip input[type="search"], .filter-actions { grid-column: 1 / -1; }
  .filter-actions { justify-content: flex-start; }
  .filter-strip input, .filter-strip select { font-size: 1rem; height: 40px; }
  .btn-compact { height: 40px; padding: 0 16px; }
  .entry-row { grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 20px 0; }
  .entry-rail { flex-direction: row; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; padding-top: 0; }
  .entry-title { margin-bottom: 8px; }
  .form-row, .form-submit-row, .prefill-row { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  .form-rail { padding-top: 0; }
  .form-submit-spacer { display: none; }
  input, select, textarea { font-size: 1rem; }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition-duration: 0.01ms !important; }
}
`.trim();
