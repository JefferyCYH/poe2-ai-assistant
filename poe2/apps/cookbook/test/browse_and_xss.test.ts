// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { isRecord } from "@pob4agents/core";
import { parseCookbookMarkdown } from "../src/cookbook/frontmatter.js";
import { renderSafeMarkdownToHtml } from "../src/cookbook/markdown_html.js";
import {
  COOKBOOK_CSP_HEADER,
  COOKBOOK_SECURITY_HEADERS,
  loadCookbookServerConfig,
  type RunningCookbookServer,
  startCookbookServer,
} from "../src/index.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REAL_ENTRIES_DIR = path.resolve(TEST_DIR, "..", "..", "..", "..", "cookbook", "entries");

function assertSecurityHeaders(headers: Headers): void {
  for (const [name, expected] of Object.entries(COOKBOOK_SECURITY_HEADERS)) {
    assert.equal(headers.get(name), expected, `Expected header ${name}`);
  }
  const csp = headers.get("content-security-policy") ?? "";
  assert.equal(csp, COOKBOOK_CSP_HEADER);
  const directives = csp
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d.length > 0);
  assert.equal(directives.length > 0, true);
  for (const directive of directives) {
    const tokens = directive.split(/\s+/).slice(1);
    for (const token of tokens) {
      assert.equal(
        /^(?:https?:|\/\/)/i.test(token),
        false,
        `Unexpected external scheme in CSP directive: ${directive}`,
      );
      assert.equal(
        token.includes("."),
        false,
        `Unexpected external host in CSP directive: ${directive}`,
      );
    }
  }
}

function assertOnlyLocalAssetsAndSafeExternalLinks(html: string): void {
  assert.equal(html.toLowerCase().includes("turnstile"), false);
  for (const match of html.matchAll(/\bsrc="([^"]+)"/gi)) {
    const src = match[1] ?? "";
    assert.equal(src.startsWith("/"), true, `Expected local src attribute, got ${src}`);
  }
  const safeExternalAnchorRe =
    /^<a\s+href="https?:\/\/[^"]+"\s+target="_blank"\s+rel="noopener noreferrer nofollow">$/;
  for (const match of html.matchAll(/<([a-z0-9]+)\b[^>]*\bhref="([^"]+)"[^>]*>/gi)) {
    const fullTag = match[0];
    const href = match[2] ?? "";
    if (!href.startsWith("/")) {
      assert.equal(
        safeExternalAnchorRe.test(fullTag),
        true,
        `Unexpected external href attribute outside safe anchor: ${fullTag}`,
      );
    }
  }
}

describe("public cookbook browser, API & XSS defenses", () => {
  let tmpDataDir = "";
  let running: RunningCookbookServer;

  before(async () => {
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-browse-"));
    const config = loadCookbookServerConfig({
      host: "127.0.0.1",
      port: 0,
      entriesDir: REAL_ENTRIES_DIR,
      dataDir: tmpDataDir,
      formSecret: "test-secret-at-least-16-bytes-long",
    });
    running = await startCookbookServer({ config });
  });

  after(async () => {
    await running.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it("serves /healthz with loaded counts and strict security headers", async () => {
    const res = await fetch(`${running.url}/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assertSecurityHeaders(res.headers);

    const json: unknown = await res.json();
    assert.equal(isRecord(json), true);
    if (!isRecord(json)) return;
    assert.equal(json.ok, true);
    assert.equal(json.service, "pob2-cookbook");
    assert.equal(json.entriesLoaded, 12);
    assert.equal(json.activeCount, 12);
    assert.equal(json.githubBridgeConfigured, false);
    assert.equal(json.trustCfProxy, false);
    assert.equal(json.loopbackFallbackCount, 0);
    assert.equal(typeof json.uptimeSec, "number");
  });

  it("renders real cookbook entries in Chinese by default and switches to English", async () => {
    const zhRes = await fetch(`${running.url}/`);
    assert.equal(zhRes.status, 200);
    assertSecurityHeaders(zhRes.headers);
    const zhHtml = await zhRes.text();
    assert.equal(zhHtml.includes('<html lang="zh-CN">'), true);
    assert.equal(zhHtml.includes("冰川弩箭"), true);
    assert.equal(zhHtml.includes("雨淞辅助"), true);
    assert.equal(zhHtml.includes("维金化形"), true);
    assertOnlyLocalAssetsAndSafeExternalLinks(zhHtml);
    // Only self-hosted defer script; zero inline script blocks.
    assert.equal(zhHtml.includes("<script>"), false);
    assert.equal(zhHtml.includes('<script src="/assets/app.js" defer></script>'), true);

    const enRes = await fetch(`${running.url}/?lang=en`);
    assert.equal(enRes.status, 200);
    assertSecurityHeaders(enRes.headers);
    const enHtml = await enRes.text();
    assert.equal(enHtml.includes('<html lang="en">'), true);
    assert.equal(enHtml.includes("Glacial Bolt"), true);
    assert.equal(enHtml.includes("Verglas Support"), true);
    assert.equal(enHtml.includes("Verisium Manifestations"), true);
  });

  it("filters entries server-side by q, category, severity, patch, and status", async () => {
    const byQuery = await fetch(`${running.url}/api/entries?q=verglas`);
    assert.equal(byQuery.status, 200);
    assert.equal(byQuery.headers.get("cache-control"), "public, max-age=60");
    assertSecurityHeaders(byQuery.headers);
    const qBody: unknown = await byQuery.json();
    assert.equal(isRecord(qBody), true);
    if (!isRecord(qBody) || !Array.isArray(qBody.entries)) return;
    assert.equal(qBody.filtered, 1);
    const first = qBody.entries[0];
    assert.equal(isRecord(first) && first.slug === "verglas-ice-crystal-extra-cold", true);

    const bySeverity = await fetch(`${running.url}/api/entries?severity=gate&patch=0.5.5`);
    assert.equal(bySeverity.status, 200);
    const sevBody: unknown = await bySeverity.json();
    assert.equal(isRecord(sevBody) && Array.isArray(sevBody.entries), true);
    if (!isRecord(sevBody) || !Array.isArray(sevBody.entries)) return;
    assert.equal(sevBody.filtered, 4);
    const gateSlugs = sevBody.entries
      .filter((entry): entry is Record<string, unknown> => isRecord(entry))
      .map((entry) => entry.slug);
    assert.deepEqual(gateSlugs, [
      "glacial-bolt-crystal-overlap-500ms",
      "meta-energy-trigger-rate-unsimulated",
      "rampage-stomp-cadence-speed-scaling",
      "tempest-bell-shockwave-and-ailment-extra",
    ]);

    const htmlFiltered = await fetch(`${running.url}/?category=support&status=active`);
    const html = await htmlFiltered.text();
    assert.equal(html.includes("雨淞辅助"), true);
    assert.equal(html.includes("冰川弩箭"), false);
  });

  it("serves self-hosted /assets/app.js and applies security headers on 404/405", async () => {
    const jsRes = await fetch(`${running.url}/assets/app.js`);
    assert.equal(jsRes.status, 200);
    assert.equal(jsRes.headers.get("content-type"), "application/javascript; charset=utf-8");
    assertSecurityHeaders(jsRes.headers);
    const jsText = await jsRes.text();
    assert.equal(/https?:\/\//i.test(jsText), false);
    assert.equal(jsText.toLowerCase().includes("turnstile"), false);
    assert.equal(jsText.includes("innerHTML"), false);

    const notFound = await fetch(`${running.url}/no-such-route`);
    assert.equal(notFound.status, 404);
    assertSecurityHeaders(notFound.headers);

    const methodNotAllowed = await fetch(`${running.url}/healthz`, { method: "POST" });
    assert.equal(methodNotAllowed.status, 405);
    assertSecurityHeaders(methodNotAllowed.headers);
  });

  it("returns 400 Bad Request with security headers on malformed request-target URLs without invoking onError", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-badurl-"));
    let errorCount = 0;
    const srv = await startCookbookServer({
      config: loadCookbookServerConfig({
        host: "127.0.0.1",
        port: 0,
        entriesDir: REAL_ENTRIES_DIR,
        dataDir: tmpDir,
        formSecret: "bad-url-secret-key-32-bytes!!!!!",
      }),
      onError: () => {
        errorCount += 1;
      },
    });
    try {
      const rawResponse = await new Promise<string>((resolve, reject) => {
        const socket = net.createConnection({ host: "127.0.0.1", port: srv.port });
        const chunks: Buffer[] = [];
        socket.once("error", reject);
        socket.on("data", (chunk: Buffer) => chunks.push(chunk));
        socket.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        socket.write(
          "GET http://127.0.0.1:99999/ HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        );
      });
      const headEnd = rawResponse.indexOf("\r\n\r\n");
      assert.equal(headEnd > 0, true);
      const headerBlock = rawResponse.slice(0, headEnd);
      const headerLines = headerBlock.split("\r\n");
      assert.equal(headerLines[0]?.startsWith("HTTP/1.1 400 "), true);
      const headers = new Headers();
      for (const line of headerLines.slice(1)) {
        const sep = line.indexOf(":");
        if (sep > 0) {
          headers.set(line.slice(0, sep).trim(), line.slice(sep + 1).trim());
        }
      }
      assert.equal(headers.get("cache-control"), "no-store");
      assertSecurityHeaders(headers);
      assert.equal(errorCount, 0);
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("escapes 100% of XSS/HTML/javascript: payloads in entry metadata and markdown body", async () => {
    const xssDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-xss-"));
    const xssDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-xss-data-"));
    try {
      const maliciousMd = [
        "---",
        "slug: xss-defense-check",
        'title: "Evil <script>alert(1)</script> Title"',
        'title_zh: "恶意 <img src=x onerror=alert(1)> 标题"',
        "category: skill",
        "severity: gate",
        "status: active",
        "triggers:",
        '  skills: ["xss test"]',
        'misconception: "<svg onload=alert(1)> bad"',
        'misconception_zh: "<iframe src=javascript:alert(1)></iframe> 误解"',
        'summary: "Summary with <b>raw</b> and <script>evil()</script>"',
        'summary_zh: "摘要 <script>alert(2)</script>"',
        'gate_question: "Question <img src=1 onerror=alert(3)>?"',
        'gate_question_zh: "确认 <script>alert(4)</script>?"',
        "evidence_tier: empirical_verified",
        'patch_verified: "0.5.5"',
        'verified_at: "2026-12-08"',
        'contributor: "<script>alert(5)</script>"',
        "sources:",
        "  - type: video",
        '    ref: "javascript:alert(6)"',
        '    note: "<img src=x onerror=alert(7)>"',
        "  - type: wiki",
        '    ref: "https://example.com/safe-proof"',
        '    note: "Safe external link"',
        "---",
        "",
        "## Notes <script>alert(8)</script>",
        "",
        "- [Click JS](javascript:alert(9))",
        "- [Click Data](data:text/html,<script>alert(10)</script>)",
        "- [Click VB](vbscript:msgbox(11))",
        "- [Safe Proof](https://example.com/verified)",
        "",
        '<img src="x" onerror="alert(12)">',
        "",
        "```html",
        "<script>alert(13)</script>",
        "```",
      ].join("\n");

      fs.writeFileSync(path.join(xssDir, "xss-defense-check.md"), maliciousMd, "utf8");

      const xssServer = await startCookbookServer({
        config: loadCookbookServerConfig({
          host: "127.0.0.1",
          port: 0,
          entriesDir: xssDir,
          dataDir: xssDataDir,
          formSecret: "xss-test-secret-16-bytes-min",
        }),
      });

      try {
        for (const query of ["", "?lang=en"]) {
          const res = await fetch(`${xssServer.url}/${query}`);
          assert.equal(res.status, 200);
          const html = await res.text();
          assert.equal(html.includes("<script>alert"), false);
          assert.equal(html.includes("<img "), false);
          assert.equal(html.includes("<svg "), false);
          assert.equal(html.includes("<iframe "), false);
          assert.equal(html.includes('href="javascript:'), false);
          assert.equal(html.includes('href="data:'), false);
          assert.equal(html.includes('href="vbscript:'), false);
          assert.equal(html.includes("&lt;script&gt;alert(13)&lt;/script&gt;"), true);
          assert.equal(
            html.includes(
              '<a href="https://example.com/safe-proof" target="_blank" rel="noopener noreferrer nofollow">',
            ),
            true,
          );
          assert.equal(
            html.includes(
              '<a href="https://example.com/verified" target="_blank" rel="noopener noreferrer nofollow">Safe Proof</a>',
            ),
            true,
          );
        }
      } finally {
        await xssServer.close();
      }
    } finally {
      fs.rmSync(xssDir, { recursive: true, force: true });
      fs.rmSync(xssDataDir, { recursive: true, force: true });
    }
  });

  it("rejects prototype pollution keys in frontmatter and escapes inline markdown", () => {
    assert.throws(
      () => parseCookbookMarkdown("---\n__proto__: polluted\n---\nbody"),
      /Forbidden prototype key/,
    );
    assert.throws(
      () => parseCookbookMarkdown("---\nconstructor: polluted\n---\nbody"),
      /Forbidden prototype key/,
    );
    const rendered = renderSafeMarkdownToHtml(
      "Use `foo<bar>` and **<script>x</script>** with [bad](javascript:alert(1))",
    );
    assert.equal(rendered.includes("<script>"), false);
    assert.equal(rendered.includes("javascript:"), false);
    assert.equal(rendered.includes("<code>foo&lt;bar&gt;</code>"), true);
    assert.equal(rendered.includes("<strong>&lt;script&gt;x&lt;/script&gt;</strong>"), true);
  });
});
