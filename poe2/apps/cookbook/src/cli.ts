#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
import { echoText, redactSecrets } from "@pob4agents/core";
import { loadCookbookServerConfig } from "./config.js";
import { startCookbookServer } from "./http/server.js";

const MIN_NODE_MAJOR = 26;

function formatSafeError(err: unknown, extraSecrets: readonly string[] = []): string {
  const raw = err instanceof Error ? err.message : String(err);
  return echoText(redactSecrets(raw, extraSecrets));
}

async function main(): Promise<void> {
  const major = Number.parseInt(process.versions.node, 10);
  if (!Number.isFinite(major) || major < MIN_NODE_MAJOR) {
    process.stderr.write(
      `pob2-cookbook requires Node.js >= ${MIN_NODE_MAJOR} (detected ${process.versions.node}).\n`,
    );
    process.exitCode = 1;
    return;
  }

  const config = loadCookbookServerConfig();
  const extraSecrets: string[] = [];
  if (config.githubToken !== undefined) extraSecrets.push(config.githubToken);
  if (config.agentToken !== undefined) extraSecrets.push(config.agentToken);
  const running = await startCookbookServer({
    config,
    onError: (err) => {
      process.stderr.write(
        `[pob2-cookbook] request error: ${formatSafeError(err, extraSecrets)}\n`,
      );
    },
    onWarning: (msg) => {
      process.stderr.write(`${msg}\n`);
    },
  });

  const bridgeStatus = config.githubToken !== undefined ? "github-bridge" : "local-only";
  process.stderr.write(
    `[pob2-cookbook] listening on ${running.url} (entries=${running.catalog.counts.total}, active=${running.catalog.counts.active}, mode=${bridgeStatus})\n`,
  );

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    process.stderr.write(`[pob2-cookbook] received ${signal}, shutting down...\n`);
    void running
      .close()
      .catch(() => {})
      .finally(() => {
        process.exit(0);
      });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  const extraSecrets: string[] = [];
  const envGithub = process.env.POB2_COOKBOOK_GITHUB_TOKEN?.trim();
  const envAgent = process.env.POB2_COOKBOOK_AGENT_TOKEN?.trim();
  if (envGithub !== undefined && envGithub.length > 0) extraSecrets.push(envGithub);
  if (envAgent !== undefined && envAgent.length > 0) extraSecrets.push(envAgent);
  process.stderr.write(`[pob2-cookbook] fatal: ${formatSafeError(err, extraSecrets)}\n`);
  process.exitCode = 1;
});
