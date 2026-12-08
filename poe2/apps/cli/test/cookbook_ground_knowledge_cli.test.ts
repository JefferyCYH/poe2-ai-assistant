// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { z } from "zod";
import { formatAuditMarkdown } from "../src/cli/commands/builds/audit_format.js";
import { captureCli } from "./support/cli.js";

const GroundCookbookJsonSchema = z.object({
  ok: z.literal(true),
  cookbookCount: z.number().int().nonnegative(),
  cookbookEntries: z.array(
    z.object({
      slug: z.string(),
      title: z.string(),
      titleZh: z.string(),
      effectiveSeverity: z.enum(["gate", "advisory"]),
      evidenceTier: z.enum(["engine_verified", "empirical_verified", "wiki_cross_checked"]),
      stale: z.boolean(),
    }),
  ),
});

const KnowledgeStatusCookbookSchema = z.object({
  ok: z.literal(true),
  cookbook: z.object({
    total: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    needsReverify: z.number().int().nonnegative(),
    staleByPatch: z.number().int().nonnegative(),
    upstreamFixed: z.number().int().nonnegative(),
    retired: z.number().int().nonnegative(),
    byEvidenceTier: z.object({
      engine_verified: z.number().int().nonnegative(),
      empirical_verified: z.number().int().nonnegative(),
      wiki_cross_checked: z.number().int().nonnegative(),
    }),
  }),
});

const KnowledgeAuditCookbookSchema = z.object({
  ok: z.literal(true),
  passed: z.boolean(),
  cookbook: z.object({
    staleByPatch: z.number().int().nonnegative(),
    staleSlugs: z.array(z.string()),
  }),
  findings: z.array(z.string()),
});

describe("Cookbook CLI integration: ground, knowledge status/audit/show, and diagnose formatting", () => {
  let runtimeDir = "";
  const env = { POB2_OFFLINE: "1" } as const;

  before(() => {
    runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-cli-"));
  });
  after(() => {
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  });

  it("surfaces Cookbook entries in `pob2 ground` for both EN and ZH queries", async () => {
    const enRes = await captureCli(["ground", "glacial bolt", "--json"], { env, runtimeDir });
    assert.equal(enRes.code, 0, enRes.stderr);
    const enParsed = GroundCookbookJsonSchema.parse(JSON.parse(enRes.stdout));
    assert.ok(enParsed.cookbookCount >= 1);
    assert.ok(
      enParsed.cookbookEntries.some((e) => e.slug === "glacial-bolt-crystal-overlap-500ms"),
    );

    const zhRes = await captureCli(["ground", "雨淞"], { env, runtimeDir });
    assert.equal(zhRes.code, 0, zhRes.stderr);
    assert.ok(zhRes.stdout.includes("verglas-ice-crystal-extra-cold"));
    assert.ok(zhRes.stdout.includes("Verified Mechanics Cookbook Matches"));

    const rampageRes = await captureCli(["ground", "Rampage", "--json"], { env, runtimeDir });
    assert.equal(rampageRes.code, 0, rampageRes.stderr);
    const rampageParsed = GroundCookbookJsonSchema.parse(JSON.parse(rampageRes.stdout));
    assert.ok(
      rampageParsed.cookbookEntries.some((e) => e.slug === "rampage-stomp-cadence-speed-scaling"),
    );

    const bellRes = await captureCli(["ground", "风雷钟", "--json"], { env, runtimeDir });
    assert.equal(bellRes.code, 0, bellRes.stderr);
    const bellParsed = GroundCookbookJsonSchema.parse(JSON.parse(bellRes.stdout));
    assert.ok(
      bellParsed.cookbookEntries.some((e) => e.slug === "tempest-bell-shockwave-and-ailment-extra"),
    );

    const slamRes = await captureCli(["ground", "余震溢出", "--json"], { env, runtimeDir });
    assert.equal(slamRes.code, 0, slamRes.stderr);
    const slamParsed = GroundCookbookJsonSchema.parse(JSON.parse(slamRes.stdout));
    assert.ok(
      slamParsed.cookbookEntries.some((e) => e.slug === "surpassing-slam-aftershocks-unsimulated"),
    );
  });

  it("reports Cookbook evidence tiers and stale counts in `pob2 knowledge status/audit/show`", async () => {
    const statusJson = await captureCli(["knowledge", "status", "--json"], { env, runtimeDir });
    assert.equal(statusJson.code, 0, statusJson.stderr);
    const statusParsed = KnowledgeStatusCookbookSchema.parse(JSON.parse(statusJson.stdout));
    assert.equal(statusParsed.cookbook.active, 12);
    assert.equal(statusParsed.cookbook.byEvidenceTier.engine_verified, 9);
    assert.equal(statusParsed.cookbook.byEvidenceTier.empirical_verified, 3);

    const statusText = await captureCli(["knowledge", "status"], { env, runtimeDir });
    assert.equal(statusText.code, 0, statusText.stderr);
    assert.ok(statusText.stdout.includes("empirical_verified=3"));

    const auditStale = await captureCli(["knowledge", "audit", "--patch", "1.0", "--json"], {
      env,
      runtimeDir,
    });
    assert.equal(auditStale.code, 0, auditStale.stderr);
    const auditParsed = KnowledgeAuditCookbookSchema.parse(JSON.parse(auditStale.stdout));
    assert.equal(auditParsed.cookbook.staleByPatch, 11);
    assert.equal(
      auditParsed.cookbook.staleSlugs.includes("surpassing-slam-aftershocks-unsimulated"),
      false,
    );
    assert.ok(auditParsed.findings.some((f) => f.includes("glacial-bolt-crystal-overlap-500ms")));

    const auditStrictFail = await captureCli(
      ["knowledge", "audit", "--patch", "1.0", "--strict", "--json"],
      { env, runtimeDir },
    );
    assert.equal(auditStrictFail.code, 1);

    const shown = await captureCli(
      ["knowledge", "show", "glacial-bolt-crystal-overlap-500ms", "--json"],
      { env, runtimeDir },
    );
    assert.equal(shown.code, 0, shown.stderr);
    assert.ok(shown.stdout.includes("glacial-bolt-crystal-overlap-500ms"));
  });

  it("renders compact Cookbook notes with stale notices in diagnose/audit Markdown output", () => {
    const md = formatAuditMarkdown(
      {
        resistances: { policy: "cap_plus_overcap_buffer_no_equalization" },
        findings: [],
        cookbookNotes: [
          {
            slug: "glacial-bolt-crystal-overlap-500ms",
            title: "Glacial Bolt",
            titleZh: "冰川弩箭",
            summary: "Single crystal baseline.",
            summaryZh: "单冰晶基线。",
            category: "skill",
            patchVerified: "0.5.5",
            stale: true,
            staleNotice: "[Last verified in 0.5.5, pending re-verification for 1.0]",
            staleNoticeZh: "[上次验证于 0.5.5，当前 1.0 待复核]",
            downgradedFromGate: true,
            evidenceTier: "engine_verified",
            matchedBy: ["skill:glacial bolt"],
          },
        ],
      },
      { lang: "zh" },
    );

    assert.ok(md.includes("PoE2 实测机制备注 (Cookbook)"));
    assert.ok(md.includes("glacial-bolt-crystal-overlap-500ms"));
    assert.ok(md.includes("上次验证于 0.5.5，当前 1.0 待复核"));
    assert.ok(md.includes("gate->advisory"));
  });
});
