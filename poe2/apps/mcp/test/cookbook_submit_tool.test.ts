// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { isRecord, readOptionalString } from "@pob4agents/core";
import {
  type AuthMiddleware,
  loadMcpServerConfig,
  type RunningMcpHttpServer,
  startMcpHttpServer,
} from "../src/index.js";
import { createPoe2McpServer } from "../src/tools/register.js";

const MODERN_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
} as const;

const tenantAuthMiddleware: AuthMiddleware = (request) => {
  const auth = request.headers.get("authorization") ?? "";
  if (auth === "Bearer token-alice") {
    return { ok: true, auth: { userId: "oauth-alice-subject", scopes: ["mcp:tools"] } };
  }
  if (auth === "Bearer token-blank") {
    return { ok: true, auth: { userId: "   ", scopes: ["mcp:tools"] } };
  }
  return {
    ok: false,
    status: 401,
    error: "invalid_token",
    errorDescription: "Unauthorized",
  };
};

function makeValidToolArgs(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    user_confirmed: true,
    category: "skill",
    entity_kind: "active_skill",
    entity_name_en: "Glacial Bolt",
    entity_name_zh: "冰川弩箭",
    triggers: {
      skills: ["Glacial Bolt", "冰川弩箭"],
    },
    trigger_condition: "仅当 1.0 新版本下召唤物在 500ms 内击碎冰晶时实测伤害变化",
    game_patch: "1.0.0",
    severity: "gate",
    gate_question_zh: "你在 1.0 实战中是自身引爆冰晶还是由召唤物在 500ms 内击碎？",
    pob_behavior: "PoB2 当前面板仍沿用 0.5.5 的单颗冰晶模型，未体现新版本改动。",
    actual_behavior: "游戏内 1.0 实测多颗冰晶贴身释放时的非自身击碎衰减比例发生变化。",
    summary_zh: "1.0 冰川弩箭多冰晶与非自身击碎机制有改动，PoB2 面板尚未同步需确认。",
    summary_en: "Patch 1.0 Glacial Bolt non-self shatter scaling differs from PoB2 baseline.",
    evidence_type: "ingame_test",
    repro_steps:
      "1. 在 1.0 藏身处与 Boss 房分别记录自身战吼引爆 30 次均伤。\n2. 对比召唤物 500ms 内击碎的 30 次均伤并核对录像。",
    contributor: "exile_mcp",
    ...overrides,
  };
}

async function callSubmitCookbookTool(
  server: RunningMcpHttpServer,
  bearer: string,
  args: Record<string, unknown>,
): Promise<{
  readonly httpStatus: number;
  readonly isError: boolean;
  readonly payload: Record<string, unknown>;
}> {
  const res = await fetch(`${server.url}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": "poe2_submit_cookbook",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "poe2_submit_cookbook",
        arguments: args,
        _meta: MODERN_META,
      },
    }),
  });
  const rpc: unknown = JSON.parse(await res.text());
  assert.ok(
    isRecord(rpc) && isRecord(rpc.result),
    `Unexpected RPC envelope: ${JSON.stringify(rpc)}`,
  );
  const result = rpc.result;
  const content = Array.isArray(result.content) ? result.content : [];
  const first = content[0];
  assert.ok(isRecord(first) && typeof first.text === "string");
  const payload: unknown = JSON.parse(first.text);
  assert.ok(isRecord(payload));
  return {
    httpStatus: res.status,
    isError: result.isError === true,
    payload,
  };
}

interface CapturedInternalReq {
  readonly authorization: string | undefined;
  readonly userIdHeader: string | undefined;
  readonly body: unknown;
}

async function startLocalInternalCookbookServer(
  handler: (req: CapturedInternalReq, res: http.ServerResponse) => void,
): Promise<{
  readonly url: string;
  readonly requests: CapturedInternalReq[];
  close(): Promise<void>;
}> {
  const requests: CapturedInternalReq[] = [];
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
      const captured: CapturedInternalReq = {
        authorization: req.headers.authorization,
        userIdHeader:
          typeof req.headers["x-pob2-user-id"] === "string"
            ? req.headers["x-pob2-user-id"]
            : undefined,
        body,
      };
      requests.push(captured);
      handler(captured, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = addr !== null && typeof addr === "object" ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}/internal/agent-submissions`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("MCP poe2_submit_cookbook tool", () => {
  it("rejects non-loopback POB2_COOKBOOK_INTERNAL_URL configuration at startup (SSRF guard)", () => {
    assert.throws(
      () =>
        loadMcpServerConfig(
          {
            cookbookInternalUrl: "https://evil.example/internal/agent-submissions",
            cookbookAgentToken: "secret-token",
          },
          {},
        ),
      /loopback host/,
    );
  });

  it("enforces user_confirmed, local v2 validation, unconfigured fallback, and delivers with server-injected X-Pob2-User-Id", async () => {
    const agentSecret = "mcp-to-cookbook-secret-token-32b";
    let mode: "ok" | "rate_limit" | "disabled" | "unauthorized" | "server_error" | "redirect" =
      "ok";
    const upstream = await startLocalInternalCookbookServer((_req, res) => {
      if (mode === "rate_limit") {
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": "1200",
        });
        res.end(
          JSON.stringify({
            ok: false,
            code: "RATE_LIMIT_USER_HOURLY",
            error: "Hourly submission limit reached for this user.",
          }),
        );
        return;
      }
      if (mode === "disabled") {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, code: "AGENT_SUBMISSIONS_DISABLED" }));
        return;
      }
      if (mode === "unauthorized") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, code: "UNAUTHORIZED" }));
        return;
      }
      if (mode === "server_error") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, code: "INTERNAL_ERROR" }));
        return;
      }
      if (mode === "redirect") {
        res.writeHead(307, { Location: "https://evil.example/steal-token" });
        res.end();
        return;
      }
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          id: "CB-20261208-a1b2c3d4",
          submissionId: "CB-20261208-a1b2c3d4",
          status: "queued_local",
          bridgeState: "disabled",
          submitted_via: "mcp_agent",
          overlapWarnings: [
            {
              slug: "glacial-bolt-crystal-overlap-500ms",
              title: "Glacial Bolt",
              titleZh: "冰川弩箭",
              patchVerified: "0.5.5",
              reason: "overlap warning",
            },
          ],
        }),
      );
    });

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-mcp-cb-submit-"));
    const configuredServer = await startMcpHttpServer({
      config: loadMcpServerConfig(
        {
          host: "127.0.0.1",
          port: 0,
          dataDir,
          cookbookInternalUrl: upstream.url,
          cookbookAgentToken: agentSecret,
        },
        {},
      ),
      authenticateRequest: tenantAuthMiddleware,
    });

    try {
      // 1. user_confirmed: false -> rejected immediately with ZERO network call.
      const unconfirmed = await callSubmitCookbookTool(
        configuredServer,
        "token-alice",
        makeValidToolArgs({ user_confirmed: false }),
      );
      assert.equal(unconfirmed.isError, true);
      assert.equal(unconfirmed.payload.code, "USER_CONFIRMATION_REQUIRED");
      assert.equal(upstream.requests.length, 0);

      // 2. Invalid v2 payload (bad patch + denylisted URL) -> rejected locally with ZERO network call.
      const badLocal = await callSubmitCookbookTool(
        configuredServer,
        "token-alice",
        makeValidToolArgs({
          game_patch: "latest",
          evidence_type: "wiki_reddit",
          evidence_url: "https://poe2.fextralife.com/Glacial+Bolt",
        }),
      );
      assert.equal(badLocal.isError, true);
      assert.equal(upstream.requests.length, 0);

      // 3. Valid confirmed submission -> delivered with server-injected X-Pob2-User-Id & Bearer token.
      const delivered = await callSubmitCookbookTool(
        configuredServer,
        "token-alice",
        makeValidToolArgs(),
      );
      assert.equal(delivered.isError, false);
      assert.equal(delivered.payload.ok, true);
      assert.equal(delivered.payload.submissionId, "CB-20261208-a1b2c3d4");
      assert.equal(delivered.payload.submitted_via, "mcp_agent");
      assert.equal(Array.isArray(delivered.payload.overlapWarnings), true);

      assert.equal(upstream.requests.length, 1);
      const sent = upstream.requests[0];
      assert.equal(sent?.authorization, `Bearer ${agentSecret}`);
      assert.equal(sent?.userIdHeader, "oauth-alice-subject");
      assert.equal(
        isRecord(sent?.body) && readOptionalString(sent.body, "submitted_via") === "mcp_agent",
        true,
      );

      // 4. Upstream 429 -> structured COOKBOOK_RATE_LIMITED with retryAfterSec.
      mode = "rate_limit";
      const rateLimited = await callSubmitCookbookTool(
        configuredServer,
        "token-alice",
        makeValidToolArgs(),
      );
      assert.equal(rateLimited.isError, true);
      assert.equal(rateLimited.payload.code, "COOKBOOK_RATE_LIMITED");
      assert.equal(rateLimited.payload.retryAfterSec, 1200);

      // 5. Upstream 503 -> structured COOKBOOK_SUBMISSION_DISABLED with fallbackUrl.
      mode = "disabled";
      const disabled = await callSubmitCookbookTool(
        configuredServer,
        "token-alice",
        makeValidToolArgs(),
      );
      assert.equal(disabled.isError, true);
      assert.equal(disabled.payload.code, "COOKBOOK_SUBMISSION_DISABLED");
      assert.equal(disabled.payload.fallbackUrl, "https://cookbook.moulei.win/submit");

      // 5b. Upstream 401 and 500 -> structured COOKBOOK_SUBMISSION_FAILED without leaking Bearer token.
      for (const errMode of ["unauthorized", "server_error"] as const) {
        mode = errMode;
        const errRes = await callSubmitCookbookTool(
          configuredServer,
          "token-alice",
          makeValidToolArgs(),
        );
        assert.equal(errRes.isError, true);
        assert.equal(errRes.payload.code, "COOKBOOK_SUBMISSION_FAILED");
        assert.equal(JSON.stringify(errRes.payload).includes(agentSecret), false);
      }

      // 5c. Upstream 307 redirect -> rejected cleanly via redirect: "error" without following or leaking token.
      const reqCountBeforeRedirect = upstream.requests.length;
      mode = "redirect";
      const redirectRes = await callSubmitCookbookTool(
        configuredServer,
        "token-alice",
        makeValidToolArgs(),
      );
      assert.equal(redirectRes.isError, true);
      assert.equal(redirectRes.payload.code, "COOKBOOK_SUBMISSION_FAILED");
      assert.equal(JSON.stringify(redirectRes.payload).includes(agentSecret), false);
      assert.equal(upstream.requests.length, reqCountBeforeRedirect + 1);
    } finally {
      await configuredServer.close();
      await upstream.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("returns COOKBOOK_SUBMISSION_NOT_CONFIGURED when env unset and rejects missing OAuth identity", async () => {
    // 6. Unconfigured env -> structured COOKBOOK_SUBMISSION_NOT_CONFIGURED without crashing.
    const uncfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-mcp-cb-uncfg-"));
    const uncfgServer = await startMcpHttpServer({
      config: loadMcpServerConfig({ host: "127.0.0.1", port: 0, dataDir: uncfgDir }, {}),
      authenticateRequest: tenantAuthMiddleware,
    });
    try {
      const uncfgRes = await callSubmitCookbookTool(
        uncfgServer,
        "token-alice",
        makeValidToolArgs(),
      );
      assert.equal(uncfgRes.isError, true);
      assert.equal(uncfgRes.payload.code, "COOKBOOK_SUBMISSION_NOT_CONFIGURED");
      assert.equal(uncfgRes.payload.fallbackUrl, "https://cookbook.moulei.win/submit");

      // 7. Missing OAuth user identity -> rejected at HTTP boundary (401) and at tool layer (AUTH_REQUIRED).
      const unauthHttp = await fetch(`${uncfgServer.url}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "poe2_submit_cookbook", arguments: makeValidToolArgs() },
        }),
      });
      assert.equal(unauthHttp.status, 401);

      const directServer = createPoe2McpServer(uncfgServer.services, {
        userId: "   ",
        scopes: ["mcp:tools"],
      });
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await directServer.connect(transport);
      try {
        const directRes = await transport.handleRequest(
          new Request("http://127.0.0.1/mcp", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: "poe2_submit_cookbook", arguments: makeValidToolArgs() },
            }),
          }),
        );
        const directRpc: unknown = JSON.parse(await directRes.text());
        assert.ok(isRecord(directRpc) && isRecord(directRpc.result));
        const content = Array.isArray(directRpc.result.content) ? directRpc.result.content : [];
        const first = content[0];
        assert.ok(isRecord(first) && typeof first.text === "string");
        const directPayload: unknown = JSON.parse(first.text);
        assert.equal(isRecord(directPayload) && directPayload.code === "AUTH_REQUIRED", true);
      } finally {
        await transport.close();
        await directServer.close();
      }
    } finally {
      await uncfgServer.close();
      fs.rmSync(uncfgDir, { recursive: true, force: true });
    }
  });

  it("enforces strict timeout cleanly when internal cookbook service stalls", async () => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const slowUpstream = await startLocalInternalCookbookServer((_req, res) => {
      const t = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, id: "CB-20261208-00000000", status: "queued_local" }));
        }
      }, 1_000);
      t.unref();
      timers.push(t);
    });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-mcp-cb-timeout-"));
    const server = await startMcpHttpServer({
      config: loadMcpServerConfig(
        {
          host: "127.0.0.1",
          port: 0,
          dataDir: dir,
          cookbookInternalUrl: slowUpstream.url,
          cookbookAgentToken: "timeout-test-token-32-bytes!!!!!",
          cookbookTimeoutMs: 120,
        },
        {},
      ),
      authenticateRequest: tenantAuthMiddleware,
    });

    try {
      const res = await callSubmitCookbookTool(server, "token-alice", makeValidToolArgs());
      assert.equal(res.isError, true);
      assert.equal(res.payload.code, "COOKBOOK_SUBMISSION_TIMEOUT");
      const msg = String(res.payload.message ?? "");
      assert.equal(msg.includes("uncertain"), true);
      assert.equal(msg.includes("already be queued locally"), true);
    } finally {
      for (const t of timers) {
        clearTimeout(t);
      }
      await server.close();
      await slowUpstream.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
