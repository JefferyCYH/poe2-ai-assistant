// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { foldSearchText } from "@pob4agents/core";
import {
  type CookbookCategory,
  type CookbookEntryFrontmatter,
  CookbookEntryFrontmatterSchema,
  type CookbookSeverity,
} from "@pob4agents/schema";
import { parseCookbookMarkdown } from "./frontmatter.js";
import { renderSafeMarkdownToHtml } from "./markdown_html.js";

export type CookbookEntryStatus = CookbookEntryFrontmatter["status"];

export interface LoadedCookbookEntry {
  readonly frontmatter: CookbookEntryFrontmatter;
  readonly bodyMarkdown: string;
  readonly bodyHtml: string;
  readonly searchBlob: string;
  readonly fileName: string;
}

export interface CookbookCounts {
  readonly total: number;
  readonly active: number;
  readonly needsReverify: number;
  readonly upstreamFixed: number;
  readonly retired: number;
}

export interface CookbookCatalog {
  readonly entries: readonly LoadedCookbookEntry[];
  readonly counts: CookbookCounts;
  readonly patches: readonly string[];
  readonly categories: readonly CookbookCategory[];
}

export interface CookbookFilterQuery {
  readonly q?: string | undefined;
  readonly category?: string | undefined;
  readonly severity?: string | undefined;
  readonly patch?: string | undefined;
  readonly status?: string | undefined;
}

const STATUS_SORT_ORDER: Readonly<Record<CookbookEntryStatus, number>> = {
  active: 0,
  needs_reverify: 1,
  upstream_fixed: 2,
  retired: 3,
} as const;

const SEVERITY_SORT_ORDER: Readonly<Record<CookbookSeverity, number>> = {
  gate: 0,
  advisory: 1,
} as const;

function buildSearchBlob(fm: CookbookEntryFrontmatter, bodyMarkdown: string): string {
  const parts: string[] = [
    fm.slug,
    fm.title,
    fm.title_zh,
    fm.category,
    fm.severity,
    fm.status,
    fm.misconception,
    fm.misconception_zh,
    fm.summary,
    fm.summary_zh,
    fm.contributor,
    fm.patch_verified,
    bodyMarkdown,
  ];
  if (fm.gate_question !== undefined) {
    parts.push(fm.gate_question);
  }
  if (fm.gate_question_zh !== undefined) {
    parts.push(fm.gate_question_zh);
  }
  for (const list of [fm.triggers.skills, fm.triggers.items, fm.triggers.passives]) {
    if (list !== undefined) {
      parts.push(...list);
    }
  }
  if (fm.triggers.all_of !== undefined) {
    for (const clause of fm.triggers.all_of) {
      for (const list of [clause.skills, clause.items, clause.passives]) {
        if (list !== undefined) {
          parts.push(...list);
        }
      }
    }
  }
  return foldSearchText(parts.join(" "));
}

export function loadCookbookCatalog(entriesDir: string): CookbookCatalog {
  if (!fs.existsSync(entriesDir) || !fs.statSync(entriesDir).isDirectory()) {
    throw new Error(
      `Cookbook entries directory does not exist or is not a directory: ${entriesDir}`,
    );
  }

  const fileNames = fs
    .readdirSync(entriesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const entries: LoadedCookbookEntry[] = [];
  const seenSlugs = new Set<string>();
  const patchSet = new Set<string>();
  const categorySet = new Set<CookbookCategory>();

  let active = 0;
  let needsReverify = 0;
  let upstreamFixed = 0;
  let retired = 0;

  for (const fileName of fileNames) {
    const absPath = path.join(entriesDir, fileName);
    const raw = fs.readFileSync(absPath, "utf8");
    const parsed = parseCookbookMarkdown(raw);
    const result = CookbookEntryFrontmatterSchema.safeParse(parsed.frontmatter);
    if (!result.success) {
      const detail = result.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      throw new Error(`Invalid cookbook entry '${fileName}': ${detail}`);
    }

    const fm = result.data;
    if (seenSlugs.has(fm.slug)) {
      throw new Error(`Duplicate cookbook slug '${fm.slug}' in '${fileName}'.`);
    }
    seenSlugs.add(fm.slug);

    if (fm.status === "active") {
      active += 1;
    } else if (fm.status === "needs_reverify") {
      needsReverify += 1;
    } else if (fm.status === "upstream_fixed") {
      upstreamFixed += 1;
    } else {
      retired += 1;
    }

    patchSet.add(fm.patch_verified);
    categorySet.add(fm.category);

    entries.push({
      frontmatter: fm,
      bodyMarkdown: parsed.body,
      bodyHtml: renderSafeMarkdownToHtml(parsed.body),
      searchBlob: buildSearchBlob(fm, parsed.body),
      fileName,
    });
  }

  entries.sort((a, b) => {
    const statusDiff =
      STATUS_SORT_ORDER[a.frontmatter.status] - STATUS_SORT_ORDER[b.frontmatter.status];
    if (statusDiff !== 0) {
      return statusDiff;
    }
    const sevDiff =
      SEVERITY_SORT_ORDER[a.frontmatter.severity] - SEVERITY_SORT_ORDER[b.frontmatter.severity];
    if (sevDiff !== 0) {
      return sevDiff;
    }
    return a.frontmatter.slug.localeCompare(b.frontmatter.slug);
  });

  const patches = [...patchSet].sort((a, b) => b.localeCompare(a));
  const categories = [...categorySet].sort((a, b) => a.localeCompare(b));

  return {
    entries,
    counts: {
      total: entries.length,
      active,
      needsReverify,
      upstreamFixed,
      retired,
    },
    patches,
    categories,
  };
}

export function filterCookbookEntries(
  entries: readonly LoadedCookbookEntry[],
  query: CookbookFilterQuery,
): readonly LoadedCookbookEntry[] {
  const qFolded = query.q !== undefined ? foldSearchText(query.q.trim()) : "";
  const tokens = qFolded.length > 0 ? qFolded.split(/\s+/).filter((t) => t.length > 0) : [];
  const category = query.category?.trim() ?? "";
  const severity = query.severity?.trim() ?? "";
  const patch = query.patch?.trim() ?? "";
  const status = query.status?.trim() ?? "";

  return entries.filter((item) => {
    const fm = item.frontmatter;
    if (category.length > 0 && fm.category !== category) {
      return false;
    }
    if (severity.length > 0 && fm.severity !== severity) {
      return false;
    }
    if (patch.length > 0 && fm.patch_verified !== patch) {
      return false;
    }
    if (status.length > 0 && fm.status !== status) {
      return false;
    }
    if (tokens.length > 0) {
      for (const token of tokens) {
        if (!item.searchBlob.includes(token)) {
          return false;
        }
      }
    }
    return true;
  });
}

export interface PublicCookbookEntryDto {
  readonly slug: string;
  readonly title: string;
  readonly title_zh: string;
  readonly category: CookbookCategory;
  readonly severity: CookbookSeverity;
  readonly status: CookbookEntryStatus;
  readonly misconception: string;
  readonly misconception_zh: string;
  readonly summary: string;
  readonly summary_zh: string;
  readonly gate_question?: string | undefined;
  readonly gate_question_zh?: string | undefined;
  readonly evidence_tier: CookbookEntryFrontmatter["evidence_tier"];
  readonly patch_verified: string;
  readonly verified_at: string;
  readonly contributor: string;
  readonly sources: CookbookEntryFrontmatter["sources"];
  readonly bodyHtml: string;
}

export function toPublicEntryDto(entry: LoadedCookbookEntry): PublicCookbookEntryDto {
  const fm = entry.frontmatter;
  return {
    slug: fm.slug,
    title: fm.title,
    title_zh: fm.title_zh,
    category: fm.category,
    severity: fm.severity,
    status: fm.status,
    misconception: fm.misconception,
    misconception_zh: fm.misconception_zh,
    summary: fm.summary,
    summary_zh: fm.summary_zh,
    ...(fm.gate_question !== undefined ? { gate_question: fm.gate_question } : {}),
    ...(fm.gate_question_zh !== undefined ? { gate_question_zh: fm.gate_question_zh } : {}),
    evidence_tier: fm.evidence_tier,
    patch_verified: fm.patch_verified,
    verified_at: fm.verified_at,
    contributor: fm.contributor,
    sources: fm.sources,
    bodyHtml: entry.bodyHtml,
  };
}
