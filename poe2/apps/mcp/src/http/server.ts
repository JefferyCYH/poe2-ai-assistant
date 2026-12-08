// SPDX-License-Identifier: GPL-3.0-only
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { type NodeIncomingMessageLike, toNodeHandler } from "@modelcontextprotocol/node";
import { AppError, EXIT_CODES, isLoopbackHost } from "@pob4agents/core";
import { type AuthMiddleware, authContextToSdkAuthInfo, DEV_LOCAL_AUTH_CONTEXT } from "../auth.js";
import { MCP_HEALTH_SERVICE_NAME, MCP_SERVER_VERSION, type McpServerConfig } from "../config.js";
import { BuildCacheStore } from "../runtime/build_cache.js";
import { resolveRuntimeCacheVersion } from "../runtime/cache_version.js";
import { McpEnginePool, type McpEngineWorkerFactory } from "../runtime/engine_pool.js";
import { ReadOnlyResultCache } from "../runtime/result_cache.js";
import { sanitizeErrorMessage } from "../security.js";
import type { McpRuntimeServices } from "../tools/types.js";
import {
  type AccessLogSink,
  attachResponseByteCounter,
  type McpExchangeLogMeta,
  normalizeAccessLogPath,
  normalizeLogProtocolVersion,
  runWithMcpExchangeLogRecorder,
  sanitizeLogToken,
} from "./access_log.js";
import { createDualEraMcpHandler } from "./mcp_handler.js";
import { resolveClientIp, SlidingWindowRateLimiter, UserMcpRateLimiter } from "./rate_limit.js";
import { drainRejectedRequestBody, iterateRequestBodyGracefully } from "./request_body.js";

export interface ExtraHttpRouteContext {
  readonly pathname: string;
  readonly method: string;
  readonly clientIp: string;
  readonly setErrorCode: (errorCode: string) => void;
}

export type ExtraHttpRouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  context: ExtraHttpRouteContext,
) => Promise<boolean> | boolean;

export interface McpHttpServerOptions {
  readonly config: McpServerConfig;
  readonly authenticateRequest?: AuthMiddleware | undefined;
  readonly extraRoutes?: ExtraHttpRouteHandler | undefined;
  readonly workerFactory?: McpEngineWorkerFactory | undefined;
  readonly cache?: BuildCacheStore | undefined;
  readonly enginePool?: McpEnginePool | undefined;
  readonly resultCache?: ReadOnlyResultCache | undefined;
  readonly onError?: ((err: Error) => void) | undefined;
  readonly onAccessLog?: AccessLogSink | undefined;
  readonly prewarmEngine?: boolean | undefined;
}

export interface RunningMcpHttpServer {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly services: McpRuntimeServices;
  readonly httpServer: http.Server;
  close(): Promise<void>;
}

const CORS_ALLOW_METHODS = "POST, OPTIONS" as const;
const CORS_ALLOW_HEADERS =
  "Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id" as const;
const CORS_EXPOSE_HEADERS = "WWW-Authenticate, Mcp-Session-Id, Retry-After" as const;
const MCP_BODY_MAX_BYTES = 2 * 1024 * 1024;
const ONE_MINUTE_MS = 60 * 1_000;

export const HTTP_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

function buildMcpCorsHeaders(config: McpServerConfig): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": config.corsOrigin,
    "Access-Control-Expose-Headers": CORS_EXPOSE_HEADERS,
    ...(config.corsOrigin !== "*" ? { Vary: "Origin" } : {}),
  };
}

function applySecurityHeaders(res: ServerResponse): void {
  for (const [key, val] of Object.entries(HTTP_SECURITY_HEADERS)) {
    res.setHeader(key, val);
  }
}

function buildAuthProbeRequest(req: IncomingMessage, config: McpServerConfig): Request {
  const headers = new Headers();
  for (const [key, val] of Object.entries(req.headers)) {
    if (val === undefined || key.startsWith(":")) {
      continue;
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, val);
    }
  }
  const base = config.publicUrl ?? `http://${config.host}:${config.port}`;
  const url = new URL(req.url ?? "/", base).toString();
  return new Request(url, { method: "GET", headers });
}

/** Write the JSON headers and body but leave the response open — see `writeJson` for the usual case. */
function writeJsonHead(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  extraHeaders: Readonly<Record<string, string>> = {},
): number {
  const serialized = JSON.stringify(body);
  const respBytes = Buffer.byteLength(serialized, "utf8");
  res.writeHead(status, {
    ...HTTP_SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(respBytes),
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.write(serialized);
  return respBytes;
}

function writeJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  extraHeaders: Readonly<Record<string, string>> = {},
): number {
  const respBytes = writeJsonHead(res, status, body, extraHeaders);
  res.end();
  return respBytes;
}

function parsePathname(rawUrl: string | undefined): string {
  if (rawUrl === undefined || rawUrl.length === 0) {
    return "/";
  }
  const qIdx = rawUrl.indexOf("?");
  const hashIdx = rawUrl.indexOf("#");
  let cut = rawUrl.length;
  if (qIdx >= 0 && qIdx < cut) {
    cut = qIdx;
  }
  if (hashIdx >= 0 && hashIdx < cut) {
    cut = hashIdx;
  }
  return rawUrl.slice(0, cut) || "/";
}

function hasOversizedContentLength(req: IncomingMessage, maxBytes: number): boolean {
  const raw = req.headers["content-length"];
  if (typeof raw !== "string") {
    return false;
  }
  const trimmed = raw.trim();
  return /^\d+$/.test(trimmed) && Number.parseInt(trimmed, 10) > maxBytes;
}

interface HttpDispatchDeps {
  readonly config: McpServerConfig;
  readonly cache: BuildCacheStore;
  readonly enginePool: McpEnginePool;
  readonly authenticator: AuthMiddleware;
  readonly extraRoutes: ExtraHttpRouteHandler | undefined;
  readonly ipLimiter: SlidingWindowRateLimiter;
  readonly nodeMcpHandler: (req: NodeIncomingMessageLike, res: ServerResponse) => Promise<void>;
  readonly onError: ((err: Error) => void) | undefined;
  readonly onAccessLog: AccessLogSink | undefined;
}

function readHeaderFirst(value: string | readonly string[] | undefined): string | null {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }
  return null;
}

function readResponseContentLength(res: ServerResponse): number {
  const raw = res.getHeader("content-length");
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    return Number.parseInt(raw.trim(), 10);
  }
  return 0;
}

function emitHttpAccessLog(params: {
  readonly sink: AccessLogSink | undefined;
  readonly res: ServerResponse;
  readonly startedMs: number;
  readonly method: string;
  readonly pathname: string;
  readonly clientIp: string;
  readonly accept: string | null;
  readonly protoHeader: string | null;
  readonly directErrorCode: string | null;
  readonly mcpMeta: McpExchangeLogMeta | null;
  readonly writtenBytes: number;
}): void {
  if (params.sink === undefined) {
    return;
  }
  const status = params.res.statusCode;
  if (params.pathname === "/health" && status === 200) {
    return;
  }
  const meta = params.mcpMeta;
  const isError = meta !== null ? meta.isError : status >= 400;
  const errorCode =
    meta !== null
      ? meta.errorCode
      : (params.directErrorCode ?? (status >= 400 ? `http:${status}` : null));
  const respBytes =
    params.writtenBytes > 0
      ? params.writtenBytes
      : meta !== null
        ? meta.respBytes
        : readResponseContentLength(params.res);
  params.sink({
    ts: new Date().toISOString(),
    method: params.method,
    path: normalizeAccessLogPath(params.pathname),
    status,
    durationMs: Math.max(0, Math.round(performance.now() - params.startedMs)),
    clientIp: params.clientIp,
    accept: params.accept,
    protocolVersion: meta?.protocolVersion ?? normalizeLogProtocolVersion(params.protoHeader),
    rpcMethod: meta?.rpcMethod ?? null,
    toolName: meta?.toolName ?? null,
    isError,
    errorCode,
    respBytes,
  });
}

async function dispatchHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HttpDispatchDeps,
): Promise<void> {
  const startedMs = performance.now();
  const method = (req.method ?? "GET").toUpperCase();
  const pathname = parsePathname(req.url);
  const clientIp = resolveClientIp(req, deps.config.trustProxy);
  const acceptHeader = sanitizeLogToken(readHeaderFirst(req.headers.accept));
  const protoHeader = sanitizeLogToken(readHeaderFirst(req.headers["mcp-protocol-version"]));
  const getWrittenBytes = attachResponseByteCounter(res);
  let directErrorCode: string | null = null;
  const mcpLogSlot: { meta: McpExchangeLogMeta | null } = { meta: null };
  applySecurityHeaders(res);

  try {
    if (deps.extraRoutes !== undefined) {
      const handled = await deps.extraRoutes(req, res, {
        pathname,
        method,
        clientIp,
        setErrorCode: (code) => {
          directErrorCode = sanitizeLogToken(code);
        },
      });
      if (handled) {
        return;
      }
    }

    if (pathname === "/health") {
      if (method !== "GET" && method !== "HEAD") {
        directErrorCode = "method_not_allowed";
        writeJson(res, 405, { ok: false, error: "method_not_allowed" }, { Allow: "GET, HEAD" });
        return;
      }
      if (method === "HEAD") {
        res.writeHead(200, {
          ...HTTP_SECURITY_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
        });
        res.end();
        return;
      }
      writeJson(res, 200, {
        ok: true,
        service: MCP_HEALTH_SERVICE_NAME,
        version: MCP_SERVER_VERSION,
        pool: deps.enginePool.stats(),
        cache: deps.cache.stats(),
      });
      return;
    }

    if (pathname !== "/mcp") {
      directErrorCode = "not_found";
      writeJson(res, 404, { ok: false, error: "not_found" });
      return;
    }

    const mcpCorsHeaders = buildMcpCorsHeaders(deps.config);

    if (method === "OPTIONS") {
      res.writeHead(204, {
        ...HTTP_SECURITY_HEADERS,
        ...mcpCorsHeaders,
        "Access-Control-Allow-Methods": CORS_ALLOW_METHODS,
        "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
        "Access-Control-Max-Age": "600",
      });
      res.end();
      return;
    }

    const ipDecision = deps.ipLimiter.consume(clientIp);
    if (!ipDecision.allowed) {
      directErrorCode = "rate_limit_exceeded";
      writeJson(
        res,
        429,
        { ok: false, error: "rate_limit_exceeded", retry_after: ipDecision.retryAfterSec },
        { ...mcpCorsHeaders, "Retry-After": String(ipDecision.retryAfterSec) },
      );
      return;
    }

    if (hasOversizedContentLength(req, MCP_BODY_MAX_BYTES)) {
      directErrorCode = "payload_too_large";
      // Answer first so the peer learns immediately, then read off what it already queued before
      // the response finishes: ending a `Connection: close` response on a half-sent body makes
      // Node reset the socket, and that RST is what eats the 413 on slow/loaded machines.
      writeJsonHead(
        res,
        413,
        { ok: false, error: "payload_too_large" },
        { ...mcpCorsHeaders, Connection: "close" },
      );
      await drainRejectedRequestBody(req);
      res.end();
      return;
    }

    const authResult = await deps.authenticator(buildAuthProbeRequest(req, deps.config));
    if (!authResult.ok) {
      directErrorCode = sanitizeLogToken(authResult.error);
      const extra: Record<string, string> = { ...mcpCorsHeaders };
      if (authResult.wwwAuthenticate !== undefined) {
        extra["WWW-Authenticate"] = authResult.wwwAuthenticate;
      }
      writeJson(
        res,
        authResult.status,
        {
          ok: false,
          error: authResult.error,
          error_description: authResult.errorDescription,
        },
        extra,
      );
      return;
    }

    for (const [key, val] of Object.entries(mcpCorsHeaders)) {
      res.setHeader(key, val);
    }

    const wrappedReq: NodeIncomingMessageLike = {
      ...(req.method !== undefined ? { method: req.method } : {}),
      ...(req.url !== undefined ? { url: req.url } : {}),
      headers: req.headers,
      auth: authContextToSdkAuthInfo(authResult.auth),
      [Symbol.asyncIterator]: () => iterateRequestBodyGracefully(req),
    };
    if (deps.onAccessLog !== undefined) {
      await runWithMcpExchangeLogRecorder(
        (meta) => {
          mcpLogSlot.meta = meta;
        },
        () => deps.nodeMcpHandler(wrappedReq, res),
      );
    } else {
      await deps.nodeMcpHandler(wrappedReq, res);
    }
    if (res.statusCode === 413 && !req.destroyed && !req.readableEnded) {
      // Fallback for a 413 that did not come from the drained iterator (the transport rejects a
      // declared oversized Content-Length before reading): never leave the peer's bytes queued
      // in the kernel, where its pending writes would turn our 413 into a reset.
      await drainRejectedRequestBody(req);
    }
  } catch (err) {
    try {
      deps.onError?.(err instanceof Error ? err : new Error(String(err)));
    } catch {
      // Never let a faulty error sink prevent writing the 500 response.
    }
    directErrorCode = "http:500";
    if (!res.headersSent) {
      const extra = pathname === "/mcp" ? buildMcpCorsHeaders(deps.config) : {};
      writeJson(res, 500, { ok: false, error: "internal_error" }, extra);
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    try {
      emitHttpAccessLog({
        sink: deps.onAccessLog,
        res,
        startedMs,
        method,
        pathname,
        clientIp,
        accept: acceptHeader,
        protoHeader,
        directErrorCode,
        mcpMeta: mcpLogSlot.meta,
        writtenBytes: getWrittenBytes(),
      });
    } catch (logErr) {
      try {
        deps.onError?.(logErr instanceof Error ? logErr : new Error(String(logErr)));
      } catch {
        // Never allow logging sink errors to escape finally and crash the server.
      }
    }
  }
}

/**
 * Start the stateless PoE2 MCP Streamable HTTP server (`GET /health`, `POST /mcp`, plus optional `extraRoutes`).
 * Refuses to start unauthenticated unless `config.allowDevUnauthenticated` is explicitly true.
 */
export async function startMcpHttpServer(
  options: McpHttpServerOptions,
): Promise<RunningMcpHttpServer> {
  const { config } = options;
  const authenticator: AuthMiddleware =
    options.authenticateRequest ??
    (() => {
      if (config.allowDevUnauthenticated) {
        return { ok: true, auth: DEV_LOCAL_AUTH_CONTEXT };
      }
      return {
        ok: false,
        status: 401,
        error: "unauthorized",
        errorDescription: "Authentication is required.",
      };
    });

  if (options.authenticateRequest === undefined && !config.allowDevUnauthenticated) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Refusing to start MCP HTTP server without authenticateRequest. Supply an AuthMiddleware or explicitly enable allowDevUnauthenticated for local development.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (
    options.authenticateRequest === undefined &&
    config.allowDevUnauthenticated &&
    !isLoopbackHost(config.host)
  ) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Refusing to start unauthenticated MCP HTTP server on a non-loopback host.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const ownsPool = options.enginePool === undefined;
  const cacheVersion = resolveRuntimeCacheVersion(config);
  const cache =
    options.cache ??
    new BuildCacheStore({
      dataDir: config.dataDir,
      maxEntries: config.cacheMaxEntries,
      maxTotalBytes: config.cacheMaxTotalBytes,
      ttlMs: config.cacheTtlMs,
      maxLockQueueDepth: config.maxQueueDepth,
      ...cacheVersion,
    });
  const enginePool =
    options.enginePool ??
    new McpEnginePool({
      poolSize: config.poolSize,
      maxQueueDepth: config.maxQueueDepth,
      requestTimeoutMs: config.requestTimeoutMs,
      engineDir: config.engineDir,
      runtimeDir: config.runtimeDir,
      assetsDir: config.assetsDir,
      workerFactory: options.workerFactory,
    });
  const resultCache =
    options.resultCache ?? new ReadOnlyResultCache({ ttlMs: config.cacheTtlMs, ...cacheVersion });
  const services: McpRuntimeServices = { config, cache, enginePool, resultCache, cacheVersion };
  const userRateLimiter = new UserMcpRateLimiter({
    toolCallLimit: config.rateLimitUserPerMin,
    windowMs: ONE_MINUTE_MS,
  });
  const mcpHandler = createDualEraMcpHandler(services, {
    maxRequestBodySize: MCP_BODY_MAX_BYTES,
    userRateLimiter,
    ...(options.onError !== undefined ? { onerror: options.onError } : {}),
  });
  const nodeMcpHandler = toNodeHandler(mcpHandler, {
    maxRequestBodySize: MCP_BODY_MAX_BYTES,
    ...(options.onError !== undefined ? { onerror: options.onError } : {}),
  });
  const deps: HttpDispatchDeps = {
    config,
    cache,
    enginePool,
    authenticator,
    extraRoutes: options.extraRoutes,
    ipLimiter: new SlidingWindowRateLimiter({
      limit: config.rateLimitMcpPerMin,
      windowMs: ONE_MINUTE_MS,
    }),
    nodeMcpHandler,
    onError: options.onError,
    onAccessLog: options.onAccessLog,
  };

  const httpServer = http.createServer((req, res) => {
    void dispatchHttpRequest(req, res, deps).catch((err) => {
      try {
        deps.onError?.(err instanceof Error ? err : new Error(String(err)));
      } catch {
        // Last-resort unhandled rejection guard.
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(config.port, config.host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const addr = httpServer.address();
  const boundPort = typeof addr === "object" && addr !== null ? addr.port : config.port;
  const host = config.host;
  const url = `http://${host}:${boundPort}`;

  let warmupPromise: Promise<void> | null = null;
  if (options.prewarmEngine === true) {
    warmupPromise = enginePool
      .warmup((err) => {
        options.onError?.(new Error(`engine prewarm warning: ${sanitizeErrorMessage(err)}`));
      })
      .catch(() => {});
  }

  let closed = false;
  return {
    host,
    port: boundPort,
    url,
    services,
    httpServer,
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      resultCache.clear();
      await mcpHandler.close().catch(() => {});
      httpServer.closeIdleConnections();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      if (ownsPool) {
        await enginePool.close().catch(() => {});
      }
      if (warmupPromise !== null) {
        await warmupPromise.catch(() => {});
      }
    },
  };
}
