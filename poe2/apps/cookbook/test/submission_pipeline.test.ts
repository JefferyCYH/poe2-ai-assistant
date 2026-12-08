// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { isRecord } from "@pob4agents/core";
import {
  loadCookbookServerConfig,
  sanitizeMarkdownForGithubIssue,
  startCookbookServer,
} from "../src/index.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REAL_ENTRIES_DIR = path.resolve(TEST_DIR, "..", "..", "..", "..", "cookbook", "entries");
const TOKEN_INPUT_RE = /name="_form_token"\s+value="([^"]+)"/;

async function fetchFormToken(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/submit`);
  assert.equal(res.status, 200);
  const html = await res.text();
  const match = TOKEN_INPUT_RE.exec(html);
  assert.notEqual(match, null);
  return match?.[1] ?? "";
}

interface CapturedGithubRequest {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

async function startMockGithubServer(
  responder: (req: CapturedGithubRequest, res: http.ServerResponse) => void | Promise<void>,
): Promise<{
  readonly baseUrl: string;
  readonly requests: CapturedGithubRequest[];
  close(): Promise<void>;
}> {
  const requests: CapturedGithubRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      let body: unknown = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = null;
      }
      const captured: CapturedGithubRequest = {
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        body,
      };
      requests.push(captured);
      void Promise.resolve(responder(captured, res));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.equal(addr !== null && typeof addr === "object", true);
  const port = addr !== null && typeof addr === "object" ? addr.port : 0;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("submission persistence & least-privilege GitHub Issue bridge", () => {
  it("persists local-only JSONL submissions, supports HTML progressive fallback, and never mutates entriesDir", async () => {
    let clockMs = 1_765_300_000_000;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-local-"));
    const entriesBefore = fs.readdirSync(REAL_ENTRIES_DIR).sort();

    const running = await startCookbookServer({
      config: loadCookbookServerConfig({
        host: "127.0.0.1",
        port: 0,
        entriesDir: REAL_ENTRIES_DIR,
        dataDir,
        formSecret: "local-only-secret-key-32-bytes!!",
        minFillMs: 100,
      }),
      now: () => clockMs,
    });

    try {
      const token = await fetchFormToken(running.url);
      clockMs += 250;

      // Submit via non-JS form-urlencoded with Accept: text/html.
      const formBody = new URLSearchParams({
        _form_token: token,
        website_url: "",
        lang: "zh",
        category: "unique",
        entity_kind: "unique_item",
        entity_name_zh: "测试未收录暗金机制",
        triggers_items: "测试未收录暗金机制",
        trigger_condition: "仅当装备该暗金且暴击触发额外投射物时出现面板偏差",
        game_patch: "1.0.0",
        severity: "advisory",
        pob_behavior: "PoB2 面板当前完全没有计算该暗金词条提供的额外触发投射物伤害。",
        actual_behavior: "游戏内实战中每次暴击都会稳定触发一次额外投射物并造成全额伤害。",
        summary_zh: "该暗金暴击额外投射物在 PoB2 中未建模，实际单体输出高于面板。",
        evidence_type: "ingame_test",
        repro_steps: "游戏内测试 100 次暴击并记录木桩总伤，对比未装备时的数据差异。",
        contributor: "流放者小明",
      });

      const res = await fetch(`${running.url}/api/submissions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html",
        },
        body: formBody.toString(),
      });
      assert.equal(res.status, 202);
      assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
      const html = await res.text();
      assert.equal(html.includes("投稿已收到"), true);
      assert.equal(/CB-\d{8}-[0-9a-f]{8}/.test(html), true);

      // Verify JSONL record was written cleanly.
      const jsonlPath = path.join(dataDir, "submissions.jsonl");
      assert.equal(fs.existsSync(jsonlPath), true);
      const rawLines = fs.readFileSync(jsonlPath, "utf8").trim().split("\n");
      assert.equal(rawLines.length, 1);
      const parsed: unknown = JSON.parse(rawLines[0] ?? "{}");
      assert.equal(isRecord(parsed), true);
      if (!isRecord(parsed)) return;
      assert.equal(parsed.recordType, "submission");
      assert.equal(parsed.status, "queued_local");
      assert.equal(parsed.bridgeState, "disabled");
      assert.equal(parsed.entity_name_zh, "测试未收录暗金机制");
      assert.equal(parsed.submitted_via, "web_form");
      assert.equal(typeof parsed.clientIpHash, "string");

      // Submit via JSON in local-only mode and verify HTTP receipt status matches JSONL status strictly.
      const token2 = await fetchFormToken(running.url);
      clockMs += 250;
      const jsonRes = await fetch(`${running.url}/api/submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _form_token: token2,
          website_url: "",
          lang: "en",
          category: "skill",
          entity_kind: "active_skill",
          entity_name_en: "Unified Local Queue Status Check",
          triggers: { skills: ["Unified Local Queue Status Check"] },
          trigger_condition: "Triggered when testing unified local queue status matching",
          game_patch: "1.0.0",
          severity: "advisory",
          pob_behavior: "Status mismatch check PoB2 behavior description string.",
          actual_behavior: "Status mismatch check actual in-game behavior description.",
          summary_zh: "用于验证本地待审队列与 HTTP 回执状态严格一致的测试摘要。",
          evidence_type: "ingame_test",
          repro_steps: "Status mismatch check concrete in-game reproduction steps 1 2 3.",
        }),
      });
      assert.equal(jsonRes.status, 202);
      const httpReceipt: unknown = await jsonRes.json();
      assert.equal(isRecord(httpReceipt), true);
      if (!isRecord(httpReceipt)) return;
      const rawLinesAfter = fs.readFileSync(jsonlPath, "utf8").trim().split("\n");
      assert.equal(rawLinesAfter.length, 2);
      const persistedSecond: unknown = JSON.parse(rawLinesAfter[1] ?? "{}");
      assert.equal(isRecord(persistedSecond), true);
      if (!isRecord(persistedSecond)) return;
      assert.equal(httpReceipt.status, "queued_local");
      assert.equal(httpReceipt.status, persistedSecond.status);
      assert.equal(httpReceipt.bridgeState, "disabled");
      assert.equal(persistedSecond.bridgeState, "disabled");

      // Entries directory and public GET / remain untouched.
      assert.deepEqual(fs.readdirSync(REAL_ENTRIES_DIR).sort(), entriesBefore);
      const browseHtml = await (await fetch(`${running.url}/`)).text();
      assert.equal(browseHtml.includes("测试未收录暗金机制"), false);
    } finally {
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("bridges to GitHub Issue with sanitized mentions/backticks and respects exposeIssueUrl", async () => {
    let clockMs = 1_765_400_000_000;
    const secretPat = "github_pat_TESTSECRETVALUE1234567890";
    const mockGh = await startMockGithubServer((_req, res) => {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          number: 987,
          html_url: "https://github.com/exilemoulei/pob4agents/issues/987",
        }),
      );
    });

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-bridge-"));
    const running = await startCookbookServer({
      config: loadCookbookServerConfig({
        host: "127.0.0.1",
        port: 0,
        entriesDir: REAL_ENTRIES_DIR,
        dataDir,
        formSecret: "bridge-secret-key-32-bytes-long!",
        minFillMs: 100,
        githubToken: secretPat,
        githubRepo: "exilemoulei/pob4agents",
        githubApiBaseUrl: mockGh.baseUrl,
        exposeIssueUrl: true,
      }),
      now: () => clockMs,
    });

    try {
      const health: unknown = await (await fetch(`${running.url}/healthz`)).json();
      assert.equal(isRecord(health) && health.githubBridgeConfigured === true, true);

      const token = await fetchFormToken(running.url);
      clockMs += 200;

      const res = await fetch(`${running.url}/api/submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          _form_token: token,
          website_url: "",
          category: "skill",
          entity_kind: "active_skill",
          entity_name_en: "Ping @octocat Mechanic",
          triggers: { skills: ["Ping @octocat Mechanic", "a`[click](https://evil.example)"] },
          trigger_condition: "Triggered when testing GitHub mention sanitization in body",
          game_patch: "1.0.0",
          severity: "gate",
          gate_question_zh: "请在优化构筑前确认该机制的实战触发频率与范围？",
          pob_behavior: "Mentions @maintainer, cross-ref #123 and breaks ```fence``` with <tag>.",
          actual_behavior: "Verified with @org/team and other/repo#456 safely neutralized in-game.",
          summary_zh: "用于验证 GitHub Issue 正文对艾特、井号、代码块和尖括号的清洗。",
          evidence_type: "ingame_test",
          repro_steps: "Steps:\n```lua\nfoo()\n```\nRef: https://example.com/clip tested 50x.",
          contributor: "@tester",
        }),
      });
      assert.equal(res.status, 201);
      const body: unknown = await res.json();
      assert.equal(isRecord(body), true);
      if (!isRecord(body)) return;
      assert.equal(body.ok, true);
      assert.equal(body.status, "bridged_github");
      assert.equal(body.bridgeState, "bridged");
      assert.equal(body.issueNumber, 987);
      assert.equal(body.issueUrl, "https://github.com/exilemoulei/pob4agents/issues/987");

      // Inspect exact HTTP request received by mock GitHub server.
      assert.equal(mockGh.requests.length, 1);
      const ghReq = mockGh.requests[0];
      assert.equal(ghReq?.method, "POST");
      assert.equal(ghReq?.url, "/repos/exilemoulei/pob4agents/issues");
      assert.equal(ghReq?.authorization, `Bearer ${secretPat}`);
      assert.equal(isRecord(ghReq?.body), true);
      if (isRecord(ghReq?.body)) {
        assert.deepEqual(ghReq.body.labels, ["cookbook-submission"]);
        const title = String(ghReq.body.title);
        const issueBody = String(ghReq.body.body);
        assert.equal(title.startsWith("[Cookbook v2]"), true);
        assert.equal(title.includes("@octocat"), false);
        assert.equal(issueBody.includes("@maintainer"), false);
        assert.equal(issueBody.includes("@org"), false);
        assert.equal(issueBody.includes("@tester"), false);
        assert.equal(issueBody.includes("#123"), false);
        assert.equal(issueBody.includes("#\u200B123"), true);
        assert.equal(issueBody.includes("#456"), false);
        assert.equal(issueBody.includes("#\u200B456"), true);
        assert.equal(issueBody.includes("```"), false);
        assert.equal(issueBody.includes("<tag>"), false);
        assert.equal(issueBody.includes("&lt;tag&gt;"), true);
        assert.equal(issueBody.includes("[click](https://evil.example)"), false);
        assert.equal(issueBody.includes("`a'(click)(https://evil.example)`"), true);
      }

      // Verify both submission and bridge_update records exist in submissions.jsonl.
      const lines = fs
        .readFileSync(path.join(dataDir, "submissions.jsonl"), "utf8")
        .trim()
        .split("\n");
      assert.equal(lines.length, 2);
      const updateRec: unknown = JSON.parse(lines[1] ?? "{}");
      assert.equal(isRecord(updateRec) && updateRec.recordType === "bridge_update", true);
      assert.equal(isRecord(updateRec) && updateRec.status === "bridged_github", true);
      assert.equal(isRecord(updateRec) && updateRec.bridgeState === "bridged", true);
      assert.equal(isRecord(updateRec) && updateRec.issueNumber === 987, true);
    } finally {
      await running.close();
      await mockGh.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }

    // Verify exposeIssueUrl: false hides public URL while keeping submissionId & issueNumber.
    const hiddenDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-hidden-"));
    const mockGh2 = await startMockGithubServer((_req, res) => {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          number: 988,
          html_url: "https://github.com/exilemoulei/pob4agents/issues/988",
        }),
      );
    });
    const hiddenServer = await startCookbookServer({
      config: loadCookbookServerConfig({
        host: "127.0.0.1",
        port: 0,
        entriesDir: REAL_ENTRIES_DIR,
        dataDir: hiddenDataDir,
        formSecret: "hidden-url-secret-key-32-bytes!!",
        minFillMs: 100,
        githubToken: secretPat,
        githubApiBaseUrl: mockGh2.baseUrl,
        exposeIssueUrl: false,
      }),
      now: () => clockMs,
    });
    try {
      const token = await fetchFormToken(hiddenServer.url);
      clockMs += 200;
      const res = await fetch(`${hiddenServer.url}/api/submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          _form_token: token,
          category: "skill",
          entity_kind: "active_skill",
          entity_name_en: "Hidden URL Test",
          triggers: { skills: ["Hidden URL Test"] },
          trigger_condition: "Triggered when exposeIssueUrl is configured to false",
          game_patch: "1.0.0",
          severity: "advisory",
          pob_behavior: "Test PoB2 behavior for hidden issue URL verification.",
          actual_behavior: "Test actual behavior for hidden issue URL verification.",
          summary_zh: "隐藏公开工单链接配置生效时只返回投稿编号和工单号。",
          evidence_type: "ingame_test",
          repro_steps: "Concrete reproduction steps verifying exposeIssueUrl=false behavior.",
        }),
      });
      assert.equal(res.status, 201);
      const body: unknown = await res.json();
      assert.equal(isRecord(body), true);
      if (isRecord(body)) {
        assert.equal(body.issueNumber, 988);
        assert.equal(body.issueUrl, undefined);
      }
    } finally {
      await hiddenServer.close();
      await mockGh2.close();
      fs.rmSync(hiddenDataDir, { recursive: true, force: true });
    }
  });

  it("degrades cleanly to queued_local on GitHub 500 or timeout without losing data or leaking PAT", async () => {
    let clockMs = 1_765_500_000_000;
    const secretPat = "github_pat_DO_NOT_LEAK_ME_99999";

    // Case A: GitHub returns HTTP 500 that echoes the secret token in error body.
    const failingGh = await startMockGithubServer((_req, res) => {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end(`upstream failed for token ${secretPat}`);
    });

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-fail-"));
    const running = await startCookbookServer({
      config: loadCookbookServerConfig({
        host: "127.0.0.1",
        port: 0,
        entriesDir: REAL_ENTRIES_DIR,
        dataDir,
        formSecret: "fallback-secret-key-32-bytes!!!!",
        minFillMs: 100,
        githubToken: secretPat,
        githubApiBaseUrl: failingGh.baseUrl,
        githubTimeoutMs: 500,
      }),
      now: () => clockMs,
    });

    try {
      const token = await fetchFormToken(running.url);
      clockMs += 200;
      const res = await fetch(`${running.url}/api/submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          _form_token: token,
          category: "skill",
          entity_kind: "active_skill",
          entity_name_en: "Upstream 500 Resilience",
          triggers: { skills: ["Upstream 500 Resilience"] },
          trigger_condition: "Triggered when GitHub API responds with HTTP 500",
          game_patch: "1.0.0",
          severity: "advisory",
          pob_behavior: "Upstream 500 resilience PoB2 behavior description text.",
          actual_behavior: "Upstream 500 resilience actual behavior description text.",
          summary_zh: "GitHub 桥接返回 500 时安全降级到本地队列且不泄露密钥。",
          evidence_type: "ingame_test",
          repro_steps: "Concrete test steps for GitHub 500 resilience verification.",
        }),
      });
      assert.equal(res.status, 202);
      const rawResponse = await res.text();
      assert.equal(rawResponse.includes(secretPat), false);
      const parsed: unknown = JSON.parse(rawResponse);
      assert.equal(
        isRecord(parsed) && parsed.ok === true && parsed.status === "queued_local",
        true,
      );

      const jsonlRaw = fs.readFileSync(path.join(dataDir, "submissions.jsonl"), "utf8");
      assert.equal(jsonlRaw.includes(secretPat), false);
      const lines = jsonlRaw.trim().split("\n");
      assert.equal(lines.length, 2);
      assert.equal(lines[0]?.includes("Upstream 500 Resilience"), true);
      assert.equal(lines[1]?.includes('"bridge_update"'), true);
    } finally {
      await running.close();
      await failingGh.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }

    // Case B: GitHub hangs beyond timeoutMs -> aborts cleanly and preserves local JSONL.
    const slowDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-timeout-"));
    const hangingGh = await startMockGithubServer((_req, res) => {
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end("{}");
        }
      }, 2_000);
      timer.unref();
    });
    const slowServer = await startCookbookServer({
      config: loadCookbookServerConfig({
        host: "127.0.0.1",
        port: 0,
        entriesDir: REAL_ENTRIES_DIR,
        dataDir: slowDataDir,
        formSecret: "timeout-secret-key-32-bytes!!!!!",
        minFillMs: 100,
        githubToken: secretPat,
        githubApiBaseUrl: hangingGh.baseUrl,
        githubTimeoutMs: 150,
      }),
      now: () => clockMs,
    });
    try {
      const token = await fetchFormToken(slowServer.url);
      clockMs += 200;
      const res = await fetch(`${slowServer.url}/api/submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          _form_token: token,
          category: "skill",
          entity_kind: "active_skill",
          entity_name_en: "Upstream Timeout Resilience",
          triggers: { skills: ["Upstream Timeout Resilience"] },
          trigger_condition: "Triggered when GitHub API exceeds timeoutMs budget",
          game_patch: "1.0.0",
          severity: "gate",
          gate_question_zh: "请确认当前是否需要等待上游超时降级到本地队列？",
          pob_behavior: "Timeout test PoB2 behavior description text for resilience.",
          actual_behavior: "Timeout test actual behavior description text for resilience.",
          summary_zh: "GitHub 桥接超时后干净中断并完整保留本地 JSONL 投稿记录。",
          evidence_type: "ingame_test",
          repro_steps: "Concrete test steps for GitHub timeout resilience verification.",
        }),
      });
      assert.equal(res.status, 202);
      const body: unknown = await res.json();
      assert.equal(isRecord(body) && body.ok === true && body.status === "queued_local", true);
      const jsonlRaw = fs.readFileSync(path.join(slowDataDir, "submissions.jsonl"), "utf8");
      assert.equal(jsonlRaw.includes(secretPat), false);
      assert.equal(jsonlRaw.includes("Upstream Timeout Resilience"), true);
    } finally {
      await slowServer.close();
      await hangingGh.close();
      fs.rmSync(slowDataDir, { recursive: true, force: true });
    }
  });

  it("degrades cleanly to queued_local on GitHub 422 without leaking PAT", async () => {
    let clockMs = 1_765_550_000_000;
    const secretPat = "github_pat_DO_NOT_LEAK_ME_99999";

    // Case C: GitHub returns HTTP 422 Unprocessable Entity (e.g. missing label or permission error).
    const unprocessableDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cookbook-422-"));
    const unprocessableGh = await startMockGithubServer((_req, res) => {
      res.writeHead(422, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          message: "Validation Failed",
          errors: [{ resource: "Issue", code: "missing_field", field: "labels" }],
          debugToken: secretPat,
        }),
      );
    });
    const unprocessableServer = await startCookbookServer({
      config: loadCookbookServerConfig({
        host: "127.0.0.1",
        port: 0,
        entriesDir: REAL_ENTRIES_DIR,
        dataDir: unprocessableDataDir,
        formSecret: "unprocessable-secret-32-bytes!!!",
        minFillMs: 100,
        githubToken: secretPat,
        githubApiBaseUrl: unprocessableGh.baseUrl,
      }),
      now: () => clockMs,
    });
    try {
      const token = await fetchFormToken(unprocessableServer.url);
      clockMs += 200;
      const res = await fetch(`${unprocessableServer.url}/api/submissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          _form_token: token,
          category: "skill",
          entity_kind: "active_skill",
          entity_name_en: "Upstream 422 Resilience",
          triggers: { skills: ["Upstream 422 Resilience"] },
          trigger_condition: "Triggered when GitHub API rejects with HTTP 422",
          game_patch: "1.0.0",
          severity: "advisory",
          pob_behavior: "422 test PoB2 behavior description text for resilience.",
          actual_behavior: "422 test actual behavior description text for resilience.",
          summary_zh: "GitHub 桥接返回 422 时降级到本地待审队列并隐藏令牌。",
          evidence_type: "ingame_test",
          repro_steps: "Concrete test steps for GitHub 422 resilience verification.",
        }),
      });
      assert.equal(res.status, 202);
      const rawResponse = await res.text();
      assert.equal(rawResponse.includes(secretPat), false);
      const body: unknown = JSON.parse(rawResponse);
      assert.equal(
        isRecord(body) &&
          body.ok === true &&
          body.status === "queued_local" &&
          body.bridgeState === "fallback",
        true,
      );
      const jsonlRaw = fs.readFileSync(
        path.join(unprocessableDataDir, "submissions.jsonl"),
        "utf8",
      );
      assert.equal(jsonlRaw.includes(secretPat), false);
      const lines = jsonlRaw.trim().split("\n");
      assert.equal(lines.length, 2);
      const updateRec: unknown = JSON.parse(lines[1] ?? "{}");
      assert.equal(
        isRecord(updateRec) &&
          updateRec.recordType === "bridge_update" &&
          updateRec.status === "queued_local" &&
          updateRec.bridgeState === "fallback" &&
          typeof updateRec.bridgeError === "string" &&
          updateRec.bridgeError.includes("HTTP 422"),
        true,
      );
    } finally {
      await unprocessableServer.close();
      await unprocessableGh.close();
      fs.rmSync(unprocessableDataDir, { recursive: true, force: true });
    }
  });

  it("sanitizes markdown mentions, issue cross-refs, triple backticks, and HTML brackets while preserving emails and headings", () => {
    const out = sanitizeMarkdownForGithubIssue(
      "# Heading\nPing @user1, (@team-a), ref #123 and org/repo#456, C#, email test@example.com, ```code```, and <b>bold</b>",
    );
    assert.equal(out.includes("# Heading"), true);
    assert.equal(out.includes("C#"), true);
    assert.equal(out.includes("@user1"), false);
    assert.equal(out.includes("@team-a"), false);
    assert.equal(out.includes("#123"), false);
    assert.equal(out.includes("#\u200B123"), true);
    assert.equal(out.includes("#456"), false);
    assert.equal(out.includes("#\u200B456"), true);
    assert.equal(out.includes("test@example.com"), true);
    assert.equal(out.includes("```"), false);
    assert.equal(out.includes("<b>"), false);
    assert.equal(out.includes("&lt;b&gt;bold&lt;/b&gt;"), true);
  });
});
