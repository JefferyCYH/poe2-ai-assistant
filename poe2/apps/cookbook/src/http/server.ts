// SPDX-License-Identifier: GPL-3.0-only
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { decodeCookbookPrefill } from "@pob4agents/core";
import { COOKBOOK_SERVICE_NAME, type CookbookServerConfig } from "../config.js";
import {
  type CookbookCatalog,
  type CookbookFilterQuery,
  filterCookbookEntries,
  loadCookbookCatalog,
  toPublicEntryDto,
} from "../cookbook/store.js";
import { resolveClientIpDetailed } from "../security/client_ip.js";
import { FormTokenManager } from "../security/form_token.js";
import { SubmissionRateLimiter } from "../security/rate_limiter.js";
import { GithubIssueBridge } from "../submissions/github_bridge.js";
import { LocalSubmissionStore } from "../submissions/local_store.js";
import { renderBrowsePage } from "../web/browse_page.js";
import { CLIENT_APP_JS } from "../web/client_script.js";
import { parseUiLang } from "../web/i18n.js";
import { renderSubmitPage } from "../web/submit_page.js";
import { renderPrefillConfirmationPage, renderPrefillErrorPage } from "../web/submit_prefill.js";
import { applySecurityHeaders, sendHtml, sendJson } from "./headers.js";
import { handleInternalAgentSubmissionPost } from "./internal_agent_handler.js";
import { handleSubmissionPost, type SubmissionHandlerDeps } from "./submission_handler.js";

export interface CookbookHttpServerOptions {
  readonly config: CookbookServerConfig;
  readonly now?: (() => number) | undefined;
  readonly githubFetchImpl?: typeof fetch | undefined;
  readonly onError?: ((err: unknown) => void) | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export interface RunningCookbookServer {
  readonly server: http.Server;
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly catalog: CookbookCatalog;
  close(): Promise<void>;
}

function parseFilterQuery(params: URLSearchParams): CookbookFilterQuery {
  return {
    q: params.get("q") ?? undefined,
    category: params.get("category") ?? undefined,
    severity: params.get("severity") ?? undefined,
    patch: params.get("patch") ?? undefined,
    status: params.get("status") ?? undefined,
  };
}

interface RouterRuntimeState {
  readonly config: CookbookServerConfig;
  readonly catalog: CookbookCatalog;
  readonly startedAtMs: number;
  readonly submissionDeps: SubmissionHandlerDeps;
  loopbackFallbackCount: number;
}

async function dispatchCookbookRequest(
  req: IncomingMessage,
  res: ServerResponse,
  state: RouterRuntimeState,
): Promise<void> {
  const { config, catalog, startedAtMs, submissionDeps } = state;
  const { now, formTokens, githubBridge } = submissionDeps;
  const method = (req.method ?? "GET").toUpperCase();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
  } catch {
    sendJson(
      res,
      400,
      {
        ok: false,
        code: "INVALID_REQUEST_URL",
        error: "Bad Request",
      },
      { "Cache-Control": "no-store" },
    );
    return;
  }
  const pathname = parsedUrl.pathname;

  if (pathname === "/healthz") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, { Allow: "GET, HEAD" });
      return;
    }
    const uptimeSec = Math.max(0, Math.floor((now() - startedAtMs) / 1_000));
    sendJson(
      res,
      200,
      {
        ok: true,
        service: COOKBOOK_SERVICE_NAME,
        entriesLoaded: catalog.counts.total,
        activeCount: catalog.counts.active,
        githubBridgeConfigured: githubBridge !== null,
        trustCfProxy: config.trustCfProxy,
        loopbackFallbackCount: state.loopbackFallbackCount,
        uptimeSec,
      },
      { "Cache-Control": "no-store" },
    );
    return;
  }

  if (pathname === "/internal/agent-submissions") {
    await handleInternalAgentSubmissionPost(req, res, submissionDeps);
    return;
  }

  const clientIpResolution = resolveClientIpDetailed({
    remoteAddress: req.socket.remoteAddress,
    headers: req.headers,
    trustCfProxy: config.trustCfProxy,
  });
  if (clientIpResolution.loopbackFallback) {
    state.loopbackFallbackCount += 1;
  }

  if (pathname === "/assets/app.js") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, { Allow: "GET, HEAD" });
      return;
    }
    applySecurityHeaders(res);
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.writeHead(200);
    res.end(method === "HEAD" ? "" : CLIENT_APP_JS);
    return;
  }

  if (pathname === "/api/entries") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, { Allow: "GET, HEAD" });
      return;
    }
    const filterQuery = parseFilterQuery(parsedUrl.searchParams);
    const filtered = filterCookbookEntries(catalog.entries, filterQuery);
    sendJson(
      res,
      200,
      {
        ok: true,
        total: catalog.counts.total,
        active: catalog.counts.active,
        filtered: filtered.length,
        entries: filtered.map((e) => toPublicEntryDto(e)),
      },
      { "Cache-Control": "public, max-age=60" },
    );
    return;
  }

  if (pathname === "/" || pathname === "") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, { Allow: "GET, HEAD" });
      return;
    }
    const lang = parseUiLang(parsedUrl.searchParams.get("lang"));
    const filterQuery = parseFilterQuery(parsedUrl.searchParams);
    const filtered = filterCookbookEntries(catalog.entries, filterQuery);
    const html = renderBrowsePage({
      lang,
      catalog,
      filteredEntries: filtered,
      query: filterQuery,
    });
    sendHtml(res, 200, method === "HEAD" ? "" : html, { "Cache-Control": "no-cache" });
    return;
  }

  if (pathname === "/submit") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, { Allow: "GET, HEAD" });
      return;
    }
    const lang = parseUiLang(parsedUrl.searchParams.get("lang"));
    if (parsedUrl.searchParams.has("prefill")) {
      const rawPrefill = parsedUrl.searchParams.get("prefill") ?? "";
      const decoded = decodeCookbookPrefill(rawPrefill, {
        existingEntries: submissionDeps.existingEntries,
      });
      if (!decoded.ok) {
        const errorHtml = renderPrefillErrorPage({
          lang,
          code: decoded.code,
          fieldErrors: decoded.fieldErrors,
          formErrors: decoded.formErrors,
        });
        sendHtml(res, 400, method === "HEAD" ? "" : errorHtml, { "Cache-Control": "no-store" });
        return;
      }
      const formToken = formTokens.issue("cli_prefill");
      const confirmHtml = renderPrefillConfirmationPage({
        lang,
        formToken,
        submission: decoded.data,
        overlapWarnings: decoded.overlapWarnings,
        rawPrefillParam: rawPrefill,
      });
      sendHtml(res, 200, method === "HEAD" ? "" : confirmHtml, { "Cache-Control": "no-store" });
      return;
    }
    const formToken = formTokens.issue("web_form");
    const html = renderSubmitPage({
      lang,
      formToken,
      defaultPatch: config.defaultPatch,
    });
    sendHtml(res, 200, method === "HEAD" ? "" : html, { "Cache-Control": "no-store" });
    return;
  }

  if (pathname === "/api/submissions") {
    if (method !== "POST") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" }, { Allow: "POST" });
      return;
    }
    await handleSubmissionPost(req, res, submissionDeps, clientIpResolution.ip);
    return;
  }

  sendJson(res, 404, { ok: false, error: "Not Found" }, { "Cache-Control": "no-store" });
}

export function createCookbookRequestHandler(options: CookbookHttpServerOptions): {
  readonly handler: (req: IncomingMessage, res: ServerResponse) => void;
  readonly catalog: CookbookCatalog;
} {
  const { config } = options;
  const now = options.now ?? (() => Date.now());
  const startedAtMs = now();
  const catalog = loadCookbookCatalog(config.entriesDir);

  const formTokens = new FormTokenManager({
    secret: config.formSecret,
    minFillMs: config.minFillMs,
    tokenTtlMs: config.tokenTtlMs,
    now,
  });

  const rateLimiter = new SubmissionRateLimiter({
    ipHourlyLimit: config.ipHourlyLimit,
    ipDailyLimit: config.ipDailyLimit,
    agentHourlyLimit: config.agentHourlyLimit,
    agentDailyLimit: config.agentDailyLimit,
    globalHourlyLimit: config.globalHourlyLimit,
    postIpHourlyLimit: config.postIpHourlyLimit,
    postGlobalHourlyLimit: config.postGlobalHourlyLimit,
    now,
  });

  const localStore = new LocalSubmissionStore(config.dataDir, config.formSecret);
  const githubBridge =
    config.githubToken !== undefined
      ? new GithubIssueBridge({
          token: config.githubToken,
          repo: config.githubRepo,
          apiBaseUrl: config.githubApiBaseUrl,
          timeoutMs: config.githubTimeoutMs,
          fetchImpl: options.githubFetchImpl,
        })
      : null;

  const state: RouterRuntimeState = {
    config,
    catalog,
    startedAtMs,
    submissionDeps: {
      config,
      now,
      formTokens,
      rateLimiter,
      localStore,
      githubBridge,
      existingEntries: catalog.entries.map((entry) => entry.frontmatter),
    },
    loopbackFallbackCount: 0,
  };

  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    void dispatchCookbookRequest(req, res, state).catch((err) => {
      options.onError?.(err);
      if (!res.headersSent) {
        sendJson(
          res,
          500,
          {
            ok: false,
            code: "INTERNAL_ERROR",
            messageZh: "服务内部错误，请稍后重试。",
            messageEn: "Internal server error. Please try again later.",
          },
          { "Cache-Control": "no-store" },
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  };

  return { handler, catalog };
}

export async function startCookbookServer(
  options: CookbookHttpServerOptions,
): Promise<RunningCookbookServer> {
  if (options.config.agentToken !== undefined && options.config.trustCfProxy) {
    const warn =
      options.onWarning ??
      ((msg: string) => {
        process.stderr.write(`${msg}\n`);
      });
    warn(
      "[pob2-cookbook] warning: POB2_COOKBOOK_AGENT_TOKEN and POB2_COOKBOOK_TRUST_CF_PROXY are both enabled; ensure upstream Anubis explicitly DENYs ^/internal/ as the primary edge barrier (Node also rejects proxy-forwarded headers on /internal/agent-submissions).",
    );
  }
  const { handler, catalog } = createCookbookRequestHandler(options);
  const server = http.createServer(handler);
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 64;
  server.maxConnections = options.config.maxConnections;

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(options.config.port, options.config.host);
  });

  const addr = server.address();
  const port = addr !== null && typeof addr === "object" ? addr.port : options.config.port;
  const host = options.config.host;
  const hostForUrl = host.includes(":") ? `[${host}]` : host;
  const url = `http://${hostForUrl}:${port}`;

  return {
    server,
    host,
    port,
    url,
    catalog,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err !== undefined && err !== null) {
            reject(err);
          } else {
            resolve();
          }
        });
      }),
  };
}
