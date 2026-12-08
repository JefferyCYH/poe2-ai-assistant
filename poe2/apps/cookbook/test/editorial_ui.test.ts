// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  loadCookbookServerConfig,
  type RunningCookbookServer,
  startCookbookServer,
} from "../src/index.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REAL_ENTRIES_DIR = path.resolve(TEST_DIR, "..", "..", "..", "..", "cookbook", "entries");

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe("Swiss editorial typography, palette & human-readable copy contract", () => {
  let tmpDataDir = "";
  let running: RunningCookbookServer;

  before(async () => {
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-editorial-"));
    const config = loadCookbookServerConfig({
      host: "127.0.0.1",
      port: 0,
      entriesDir: REAL_ENTRIES_DIR,
      dataDir: tmpDataDir,
      formSecret: "editorial-ui-test-secret-32-byte",
    });
    running = await startCookbookServer({ config });
  });

  after(async () => {
    await running.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it("renders white-paper editorial palette with zero dark gold, box-shadows, 999px pills, or emojis", async () => {
    for (const route of ["/", "/?lang=en", "/submit", "/submit?lang=en"]) {
      const res = await fetch(`${running.url}${route}`);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      const html = await res.text();

      assert.equal(html.includes("--paper: #FFFFFF;"), true);
      assert.equal(html.includes("--ink-strong: #18181B;"), true);
      assert.equal(html.includes("--accent: #1E40AF;"), true);
      assert.equal(html.includes("--warn: #B91C1C;"), true);
      assert.equal(html.includes("--surf-warn: #FDF3F2;"), true);
      assert.equal(html.includes("Source Han Sans SC"), true);

      assert.equal(html.includes("#0f1115"), false);
      assert.equal(html.includes("#d4a756"), false);
      assert.equal(html.includes("box-shadow"), false);
      assert.equal(/border-radius:\s*999px/i.test(html), false);
      assert.equal(EMOJI_RE.test(html), false, `Unexpected emoji in ${route}`);
    }
  });

  it("uses plainspoken Chinese & English editorial labels while preserving machine data-* and option values", async () => {
    const zhHtml = await (await fetch(`${running.url}/`)).text();
    assert.equal(zhHtml.includes("关键避坑"), true);
    assert.equal(zhHtml.includes("补充提示"), true);
    assert.equal(zhHtml.includes("先确认"), true);
    assert.equal(zhHtml.includes("实测结论"), true);
    assert.equal(zhHtml.includes("常见误判"), true);
    assert.equal(zhHtml.includes("查看实测细节与证据"), true);
    assert.equal(zhHtml.includes("硬确认 · Gate"), false);
    assert.equal(zhHtml.includes("硬确认闸门问题"), false);
    assert.equal(zhHtml.includes("软提示 · Advisory"), false);
    assert.equal(zhHtml.includes('data-severity="gate"'), true);
    assert.equal(zhHtml.includes('data-severity="advisory"'), true);
    assert.equal(zhHtml.includes('<option value="gate">'), true);
    assert.equal(zhHtml.includes('<option value="advisory">'), true);
    assert.equal(zhHtml.includes('class="entry-row entry-card"'), true);

    const enHtml = await (await fetch(`${running.url}/?lang=en`)).text();
    assert.equal(enHtml.includes("Critical"), true);
    assert.equal(enHtml.includes("Note"), true);
    assert.equal(enHtml.includes("Verify first"), true);
    assert.equal(enHtml.includes("Verified behavior"), true);
    assert.equal(enHtml.includes("Common misconception"), true);
    assert.equal(enHtml.includes("Gate Confirmation Question"), false);
    assert.equal(enHtml.includes('data-severity="gate"'), true);
    assert.equal(enHtml.includes('data-severity="advisory"'), true);
    assert.equal(zhHtml.includes('<h3 class="details-subhead">'), true);
    assert.equal(zhHtml.includes('<h4 class="details-subhead">'), false);
    assert.equal(zhHtml.includes("@media (max-width: 960px)"), true);
    assert.equal(zhHtml.includes("repeat(2, minmax(0, 1fr))"), true);
    assert.equal(zhHtml.includes("color: var(--note-bar);"), true);
    assert.equal(enHtml.includes('placeholder="Search skills, uniques, mechanics..."'), true);

    const jsText = await (await fetch(`${running.url}/assets/app.js`)).text();
    assert.equal(jsText.includes("PREFILL_PARSE_ERROR"), true);
    assert.equal(jsText.includes("ALL_OF_PARSE_ERROR"), true);
    assert.equal(jsText.includes('key === "gate_question_zh" && !isGateSeverity'), true);
    assert.equal(jsText.includes('gateInput.value = ""'), false);
    assert.equal(jsText.includes("res.nonJson"), true);
  });

  it("renders needs_reverify marker in #9A3412 style and Swiss left-rail submit form cleanly", async () => {
    const customDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-reverify-"));
    const customData = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-reverify-data-"));
    try {
      const sampleMd = [
        "---",
        "slug: reverify-sample-entry",
        'title: "Sample Reverify Mechanic"',
        'title_zh: "待复核示例机制"',
        "category: combat",
        "severity: advisory",
        "status: needs_reverify",
        "triggers:",
        '  skills: ["sample skill"]',
        'misconception: "Sample misconception text."',
        'misconception_zh: "示例常见误判文案。"',
        'summary: "Sample verified summary text."',
        'summary_zh: "示例实测结论文案。"',
        "evidence_tier: empirical_verified",
        'patch_verified: "0.5.5"',
        'verified_at: "2026-12-08"',
        'contributor: "tester"',
        "sources:",
        "  - type: ingame_test",
        '    ref: "Local test log"',
        "---",
        "",
        "Sample detail paragraph.",
      ].join("\n");
      fs.writeFileSync(path.join(customDir, "reverify-sample-entry.md"), sampleMd, "utf8");

      const srv = await startCookbookServer({
        config: loadCookbookServerConfig({
          host: "127.0.0.1",
          port: 0,
          entriesDir: customDir,
          dataDir: customData,
          formSecret: "reverify-test-secret-32-bytes!!!",
        }),
      });
      try {
        const zhHtml = await (await fetch(`${srv.url}/`)).text();
        assert.equal(zhHtml.includes('class="entry-status-reverify">待复核</span>'), true);
        assert.equal(zhHtml.includes('data-status="needs_reverify"'), true);

        const enHtml = await (await fetch(`${srv.url}/?lang=en`)).text();
        assert.equal(enHtml.includes('class="entry-status-reverify">Needs re-verify</span>'), true);

        const submitZh = await (await fetch(`${srv.url}/submit`)).text();
        assert.equal(submitZh.includes("返回机制目录"), true);
        assert.equal(submitZh.includes('class="editorial-form"'), true);
        assert.equal(submitZh.includes('class="form-row"'), true);
        assert.equal(submitZh.includes('class="hp-field"'), true);
      } finally {
        await srv.close();
      }
    } finally {
      fs.rmSync(customDir, { recursive: true, force: true });
      fs.rmSync(customData, { recursive: true, force: true });
    }
  });
});
