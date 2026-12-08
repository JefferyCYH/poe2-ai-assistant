// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, ENGINE_SUBDIR, EXIT_CODES } from "@pob4agents/core";
import { locatePoe2Assets } from "./asset_locator.js";
import { isRunningAsSea, resolveRealExecPath, toPosixPath } from "./paths.js";

export const POSIX_LUAJIT_COMMIT = "2460b3ff93a1c955de3d62cfc825de7d68dc272e" as const;
export const POSIX_LUAUTF8_TAG = "0.1.6" as const;

const SESSION_ENV_VARS_TO_STRIP: readonly string[] = [
  "POB2_POESESSID",
  "POB2_POE_COOKIE",
  "POB2_CN_POESESSID",
  "POESESSID",
  "POE_COOKIE",
  "POB2_OAUTH_TOKEN",
  "POB2_COOKBOOK_AGENT_TOKEN",
  "POB2_COOKBOOK_INTERNAL_URL",
];

export interface EngineValidationOptions {
  readonly dataDir?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly execPath?: string | undefined;
}

export interface EngineLaunchOptions {
  readonly engineDir: string;
  readonly dataDir?: string | undefined;
  readonly runtimeDir: string;
  readonly luaDir?: string | undefined;
  readonly assetsDir?: string | undefined;
  readonly slotName?: string | undefined;
  readonly lang?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly execPath?: string | undefined;
  readonly cliEntryArgs?: readonly string[] | undefined;
}

export interface EngineLaunchSpec {
  readonly exe: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly gameDir: string;
  readonly dataRoot: string;
  readonly bridgeLua: string;
  readonly runnerLua: string;
  readonly backend: "win-lua-host" | "posix-pinned-luajit" | "custom-cmd";
}

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDir(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function resolveGameDir(engineDir: string): string {
  const eng = path.resolve(engineDir);
  const sub = path.join(eng, ENGINE_SUBDIR);
  if (isDir(sub)) {
    return sub;
  }
  if (isFile(path.join(eng, "Launch.lua")) && isFile(path.join(eng, "GameVersions.lua"))) {
    return eng;
  }
  return sub;
}

export function resolveDataRoot(
  engineDir: string,
  dataDir?: string | undefined,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
  const explicitRaw = dataDir?.trim() || env.POB2_DATA_DIR?.trim();
  if (explicitRaw) {
    const explicit = path.resolve(explicitRaw);
    if (
      path.basename(explicit).toLowerCase() === "poe2" &&
      isDir(path.join(path.dirname(explicit), "bridge"))
    ) {
      return path.dirname(explicit);
    }
    return explicit;
  }
  const eng = path.resolve(engineDir);
  if (isDir(path.join(eng, "Data"))) {
    return path.join(eng, "Data");
  }
  if (isDir(path.join(path.dirname(eng), "Data"))) {
    return path.join(path.dirname(eng), "Data");
  }
  return path.join(eng, "Data");
}

export function resolveBridgeLua(
  engineDir: string,
  dataDir?: string | undefined,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
  const eng = path.resolve(engineDir);
  const dataRoot = resolveDataRoot(eng, dataDir, env);
  const candidates = [
    path.join(dataRoot, "bridge", "bridge.lua"),
    path.join(eng, "Data", "bridge", "bridge.lua"),
    path.join(path.dirname(eng), "Data", "bridge", "bridge.lua"),
  ];
  for (const cand of candidates) {
    if (isFile(cand)) {
      return cand;
    }
  }
  return candidates[0] ?? path.join(dataRoot, "bridge", "bridge.lua");
}

/**
 * Locate pinned PoB2 LuaJIT binary on POSIX (`POB2_LUAJIT`, `<engine>/bin/luajit`, or bundled
 * standalone SEA `<execDir>/runtime/bin/luajit`). Never falls back to stock `luajit` on `PATH`
 * because PoB2 requires compound assignment (`+=` / `..=`) from pinned commit `2460b3f`.
 */
export function resolvePinnedLuajitBinary(
  engineDir?: string | undefined,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
  execPath?: string | undefined,
): string | null {
  const envLj = env.POB2_LUAJIT?.trim();
  if (envLj) {
    const resolved = path.resolve(envLj);
    if (isFile(resolved)) {
      return resolved;
    }
    return null;
  }
  const candidates: string[] = [];
  if (engineDir) {
    const eng = path.resolve(engineDir);
    candidates.push(path.join(eng, "bin", "luajit"), path.join(path.dirname(eng), "bin", "luajit"));
  }
  const execDir = path.dirname(resolveRealExecPath(execPath));
  candidates.push(
    path.join(execDir, "runtime", "bin", "luajit"),
    path.resolve(execDir, "..", "runtime", "bin", "luajit"),
  );
  for (const cand of candidates) {
    if (isFile(cand)) {
      return cand;
    }
  }
  return null;
}

export function isValidEngineDir(
  engineDir: string | undefined,
  options: EngineValidationOptions = {},
): boolean {
  if (!engineDir || engineDir.trim().length === 0) {
    return false;
  }
  const env = options.env ?? process.env;
  const plat = options.platform ?? process.platform;
  const eng = path.resolve(engineDir);
  const gameDir = resolveGameDir(eng);
  if (!isDir(gameDir) || !isFile(path.join(gameDir, "Launch.lua"))) {
    return false;
  }
  const bridgeLua = resolveBridgeLua(eng, options.dataDir, env);
  if (!isFile(bridgeLua)) {
    return false;
  }
  if ((env.POB2_ENGINE_CMD ?? "").trim().length > 0) {
    return true;
  }
  if (plat === "win32") {
    return isFile(path.join(gameDir, "lua51.dll")) && isFile(path.join(gameDir, "zlib1.dll"));
  }
  return resolvePinnedLuajitBinary(eng, env, options.execPath) !== null;
}

export function stripSessionSecretsFromEnv(
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const key of SESSION_ENV_VARS_TO_STRIP) {
    delete out[key];
  }
  return out;
}

export function splitCommandLine(command: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (ch === undefined) {
      continue;
    }
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (escaping) {
    current += "\\";
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function resolveRunnerLua(options: EngineLaunchOptions, env: Readonly<NodeJS.ProcessEnv>): string {
  if (options.luaDir) {
    return path.join(path.resolve(options.luaDir), "headless_runner.lua");
  }
  const assets = locatePoe2Assets({
    assetsDir: options.assetsDir,
    execPath: options.execPath,
    env,
  });
  return assets.headlessRunnerPath;
}

function resolveWinLuaHostBinPath(): string | null {
  let moduleDir: string | null = null;
  if (typeof __dirname === "string" && __dirname.length > 0) {
    moduleDir = __dirname;
  } else {
    try {
      const metaUrl = import.meta.url;
      if (typeof metaUrl === "string" && metaUrl.length > 0) {
        moduleDir = path.dirname(fileURLToPath(metaUrl));
      }
    } catch {
      moduleDir = null;
    }
  }
  if (moduleDir !== null) {
    const sibling = path.join(moduleDir, "win_lua_host_bin.js");
    if (isFile(sibling)) {
      return sibling;
    }
  }
  return null;
}

export function buildEngineLaunchSpec(options: EngineLaunchOptions): EngineLaunchSpec {
  const env = options.env ?? process.env;
  const plat = options.platform ?? process.platform;
  const eng = path.resolve(options.engineDir);
  const gameDir = resolveGameDir(eng);
  const dataRoot = resolveDataRoot(eng, options.dataDir, env);
  const bridgeLua = resolveBridgeLua(eng, options.dataDir, env);
  const runnerLua = resolveRunnerLua(options, env);

  if (!isDir(gameDir) || !isFile(path.join(gameDir, "Launch.lua"))) {
    throw new AppError(
      "POE2-ENGINE-NOT-FOUND",
      "EngineUnavailable",
      `PoE2 engine directory not found or missing Launch.lua at ${gameDir}`,
      { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
    );
  }
  if (!isFile(bridgeLua)) {
    throw new AppError(
      "POE2-ENGINE-NOT-FOUND",
      "EngineUnavailable",
      `PoB2 bridge.lua not found at ${bridgeLua}`,
      { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
    );
  }
  if (!isFile(runnerLua)) {
    throw new AppError(
      "POE2-ASSET-NOT-FOUND",
      "AssetMissing",
      `Bundled PoB2 headless_runner.lua not found at ${runnerLua}`,
      { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
    );
  }

  const slot = (options.slotName ?? "main").trim() || "main";
  const userDirName = slot === "main" ? "pob2_user" : `pob2_user_${slot}`;
  const userDir = path.join(path.resolve(options.runtimeDir), userDirName);
  const engineRootForData =
    path.basename(dataRoot).toLowerCase() === "data" ? path.dirname(dataRoot) : eng;

  const childEnv = stripSessionSecretsFromEnv(env);
  childEnv.POB_ZH_HEADLESS = "1";
  childEnv.POB_GAME = "poe2";
  childEnv.POB2_ENGINE_ROOT = eng;
  childEnv.POB_ENGINE_ROOT = engineRootForData;
  childEnv.POB2_DATA_ROOT = dataRoot;
  childEnv.POB2_USER_PATH = userDir;
  childEnv.POB2_READONLY_GAME_DIR = "1";
  if (options.lang) {
    childEnv.POB2_LANG = options.lang;
    childEnv.POB_LANG = options.lang;
  }
  const pob2Proxy = (env.POB2_PROXY ?? "").trim();
  if (pob2Proxy) {
    childEnv.HTTPS_PROXY ??= pob2Proxy;
    childEnv.HTTP_PROXY ??= pob2Proxy;
  }

  const override = (env.POB2_ENGINE_CMD ?? "").trim();
  if (override.length > 0) {
    const rendered = override
      .replaceAll("{engine_dir}", eng)
      .replaceAll("{game_dir}", gameDir)
      .replaceAll("{data_dir}", dataRoot)
      .replaceAll("{bridge_lua}", bridgeLua)
      .replaceAll("{runner_lua}", runnerLua);
    const parts = splitCommandLine(rendered);
    const exe = parts[0];
    if (!exe) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "POB2_ENGINE_CMD resolved to an empty command.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    return {
      exe,
      args: parts.slice(1),
      cwd: gameDir,
      env: childEnv,
      gameDir,
      dataRoot,
      bridgeLua,
      runnerLua,
      backend: "custom-cmd",
    };
  }

  if (plat === "win32") {
    if (!isFile(path.join(gameDir, "lua51.dll")) || !isFile(path.join(gameDir, "zlib1.dll"))) {
      throw new AppError(
        "POE2-ENGINE-NOT-FOUND",
        "EngineUnavailable",
        `Windows native Slim host requires PoE2/lua51.dll + PoE2/zlib1.dll under ${gameDir} (pob-zh.exe is intentionally unused in pob2).`,
        { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
      );
    }
    const exe = resolveRealExecPath(options.execPath);
    let prefix: string[];
    if (options.cliEntryArgs !== undefined) {
      prefix = [...options.cliEntryArgs];
    } else if (isRunningAsSea()) {
      prefix = [];
    } else {
      const hostBin = resolveWinLuaHostBinPath();
      if (hostBin !== null) {
        prefix = [hostBin];
      } else {
        prefix = process.argv[1] ? [path.resolve(process.argv[1])] : [];
      }
    }
    return {
      exe,
      args: [...prefix, "_lua-host", runnerLua, gameDir, bridgeLua],
      cwd: gameDir,
      env: childEnv,
      gameDir,
      dataRoot,
      bridgeLua,
      runnerLua,
      backend: "win-lua-host",
    };
  }

  const luajitBin = resolvePinnedLuajitBinary(eng, env, options.execPath);
  if (luajitBin === null) {
    throw new AppError(
      "POE2-ENGINE-NOT-FOUND",
      "EngineUnavailable",
      `No pinned PoB2 LuaJIT runtime (${POSIX_LUAJIT_COMMIT.slice(0, 7)}) at ${path.join(eng, "bin", "luajit")} or bundled runtime/bin/luajit (stock luajit lacks += syntax). Run \`pob2 bootstrap\` or set POB2_LUAJIT.`,
      { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
    );
  }
  const luajitBinDir = toPosixPath(path.dirname(luajitBin));
  const cpathPrefix = `${luajitBinDir}/?.so`;
  const existingCpath = (childEnv.LUA_CPATH ?? "").trim();
  childEnv.LUA_CPATH =
    existingCpath.length > 0 ? `${cpathPrefix};${existingCpath}` : `${cpathPrefix};;`;
  return {
    exe: luajitBin,
    args: [runnerLua, gameDir, bridgeLua],
    cwd: gameDir,
    env: childEnv,
    gameDir,
    dataRoot,
    bridgeLua,
    runnerLua,
    backend: "posix-pinned-luajit",
  };
}
