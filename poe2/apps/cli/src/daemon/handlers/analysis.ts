// SPDX-License-Identifier: GPL-3.0-only
import {
  type AnalyzerWorker,
  appendRedTextGateWarningIfNeeded,
  buildSummary,
  compareBuilds,
  createBuildSourceResolver,
  diagnoseBuild,
  diffBuilds,
  type ExportedBuildData,
  ensureCodeAndXml,
  ensureSlotRedTextGate,
  evaluateSetSwitch,
  exportBuildFromWorker,
  extractBuildNotes,
  extractNotesFromXmlFallback,
  inspectAllocatedTree,
  inspectBuildConfig,
  inspectBuildSets,
  inspectEquippedItems,
  inspectSkillGroups,
  JEWEL_RADIUS_SIZES,
  markSlotRedTextProbeDegraded,
  RED_TEXT_PROBE_DEGRADED_PREFIX,
  refreshSlotRedTextGate,
  runDeepAudit,
  runWhatIf,
  runWhatIfVariants,
  SPECIAL_JEWEL_FAMILIES,
  type SpecialJewelFamily,
  scanSpecialJewelRadar,
  updateSlotRedTextGate,
} from "@pob4agents/analyzer";
import {
  AppError,
  EXIT_CODES,
  echoArg,
  GAME_ID,
  isRecord,
  readNonBlankString,
  readOptionalBoolean,
  readOptionalNumber,
} from "@pob4agents/core";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import type { DaemonRpcHost } from "../types.js";
import { registerAblateHandler } from "./ablate.js";
import { requireBridgePool } from "./engine.js";
import { registerItemEvalHandlers } from "./item_eval.js";
import { registerRingUpgradeHandler } from "./ring_upgrade.js";
import { handleTreeOptimizeRpc } from "./tree_optimize.js";
import { runKeepingRev, wrapBridgeClientAsAnalyzerWorker } from "./worker_bridge.js";

async function runAnalyzerOnSlot<T extends object>(
  host: DaemonRpcHost,
  rawTarget: string | undefined,
  fn: (worker: AnalyzerWorker) => Promise<T>,
): Promise<Record<string, unknown>> {
  const target = normalizeSlotName(rawTarget);
  const rec = host.requireLoadedSlot(target);
  const pool = requireBridgePool(host);
  return pool.runOnSlot(target, async (client) => {
    await host.ensureSlotRehydrated(target, client);
    const worker = wrapBridgeClientAsAnalyzerWorker(client, rec, host.engineDir, () =>
      host.persistSlotsRecovery(),
    );
    const result = await fn(worker);
    return Object.fromEntries(Object.entries(result));
  });
}

function parseJewelFamilies(raw: unknown): readonly SpecialJewelFamily[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const allowed = new Set<string>(SPECIAL_JEWEL_FAMILIES);
  const out: SpecialJewelFamily[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      continue;
    }
    const low = item.trim().toLowerCase();
    const hit = SPECIAL_JEWEL_FAMILIES.find((f) => f.toLowerCase() === low);
    if (hit !== undefined && allowed.has(hit)) {
      out.push(hit);
    }
  }
  return out.length > 0 ? out : undefined;
}

function parseRadiusTier(raw: string | undefined): keyof typeof JEWEL_RADIUS_SIZES | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const low = raw.trim().toLowerCase();
  if (Object.hasOwn(JEWEL_RADIUS_SIZES, low)) {
    return low;
  }
  return undefined;
}

async function handleExportRpc(
  host: DaemonRpcHost,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const target = normalizeSlotName(readNonBlankString(params, "target"));
  const includeXml =
    readOptionalBoolean(params, "include_xml") === true ||
    readNonBlankString(params, "format") === "xml";
  const rec = host.requireLoadedSlot(target);
  const pool = host.getBridgePool();

  let exported: ExportedBuildData | null = null;
  if (pool?.hasSlot(target)) {
    exported = await pool.runOnSlot(target, async (client) => {
      await host.ensureSlotRehydrated(target, client);
      if (!client.hasLoadedBuild) {
        return null;
      }
      return exportBuildFromWorker(client, {
        includeXml,
        fallbackCodeOrXml: rec.committedCode ?? "",
      });
    });
  }

  if (exported === null) {
    if (rec.committedCode === null) {
      host.requireLoadedSlot(target);
    }
    const pair = ensureCodeAndXml(rec.committedCode ?? "");
    exported = includeXml ? { code: pair.code, xml: pair.xml } : { code: pair.code };
  }

  return {
    ok: true,
    game: GAME_ID,
    target,
    format: includeXml ? "xml" : "code",
    code: exported.code,
    ...(includeXml && exported.xml !== undefined ? { xml: exported.xml } : {}),
  };
}

async function handleCompareRpc(
  host: DaemonRpcHost,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const target = normalizeSlotName(readNonBlankString(params, "target"));
  const refSource = readNonBlankString(params, "ref_source");
  const refXml = readNonBlankString(params, "ref_xml");
  const refTarget = readNonBlankString(params, "ref_target");
  host.requireLoadedSlot(target);
  const offline = readOptionalBoolean(params, "offline") ?? (host.offline ? true : undefined);
  const sourceResolver = createBuildSourceResolver({
    engineDir: host.engineDir,
    env: host.getEnv(),
    offline,
    platform: host.getPlatform(),
  });
  requireBridgePool(host);

  if (refSource === undefined && refXml === undefined && refTarget !== undefined) {
    const normRef = normalizeSlotName(refTarget);
    if (normRef === target) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Cannot compare build slot '${target}' against itself.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const refRec = host.requireLoadedSlot(normRef);
    const refCode = refRec.committedCode ?? "";
    const resolvedRefXml = ensureCodeAndXml(refCode).xml;
    return runAnalyzerOnSlot(host, target, (worker) =>
      compareBuilds(worker, {
        refXml: resolvedRefXml,
        sourceResolver,
        engineDir: host.engineDir,
      }),
    );
  }

  return runAnalyzerOnSlot(host, target, (worker) =>
    compareBuilds(worker, {
      refSource,
      refXml,
      sourceResolver,
      engineDir: host.engineDir,
    }),
  );
}

const NUMERIC_SET_ID_RE = /^-?\d+(?:\.\d+)?$/;
const POSITIVE_INT_SET_ID_RE = /^[1-9]\d*$/;

function readOptionalSetId(
  params: Readonly<Record<string, unknown>>,
  key: string,
): number | string | undefined {
  const val = params[key];
  if (val === undefined || val === null) {
    return undefined;
  }
  if (typeof val === "number") {
    if (!Number.isSafeInteger(val) || val < 1) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Invalid ${key} '${echoArg(String(val))}'; expected a positive safe integer or non-empty identifier.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    return val;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed.length === 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Invalid ${key}: expected a non-empty set identifier.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (NUMERIC_SET_ID_RE.test(trimmed)) {
      if (!POSITIVE_INT_SET_ID_RE.test(trimmed)) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Invalid ${key} '${echoArg(val)}'; numeric set IDs must be positive integers.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      const parsed = Number(trimmed);
      if (!Number.isSafeInteger(parsed) || String(parsed) !== trimmed) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Invalid ${key} '${echoArg(val)}'; numeric set ID exceeds safe integer range.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      return parsed;
    }
    return trimmed;
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    `Invalid ${key}: expected a positive safe integer or non-empty string.`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

function readOptionalSpecId(
  params: Readonly<Record<string, unknown>>,
  key: string,
): number | undefined {
  const val = params[key];
  if (val === undefined || val === null) {
    return undefined;
  }
  if (typeof val !== "number" || !Number.isSafeInteger(val) || val < 1) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Invalid ${key} '${echoArg(String(val))}'; expected a positive safe integer.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return val;
}

function registerMutationAndItemRpcHandlers(host: DaemonRpcHost): void {
  host.registerRpcHandler("sets", async (params) =>
    runAnalyzerOnSlot(host, readNonBlankString(params, "target"), (worker) =>
      inspectBuildSets(worker),
    ),
  );

  host.registerRpcHandler("switch_set", async (params) => {
    const target = normalizeSlotName(readNonBlankString(params, "target"));
    const commit =
      readOptionalBoolean(params, "commit") === true ||
      readOptionalBoolean(params, "apply") === true;
    const ack = readNonBlankString(params, "red_text_ack");
    const rec = host.requireLoadedSlot(target);
    const itemSetId = readOptionalSetId(params, "item_set_id");
    const skillSetId = readOptionalSetId(params, "skill_set_id");
    const specId = readOptionalSpecId(params, "spec_id");
    const configSetId = readOptionalSetId(params, "config_set_id");
    return runAnalyzerOnSlot(host, target, async (worker) => {
      const gateRev = rec.rev;
      const gate = await ensureSlotRedTextGate(rec, worker);
      const run = () =>
        evaluateSetSwitch(
          worker,
          {
            ...(itemSetId !== undefined ? { itemSetId } : {}),
            ...(skillSetId !== undefined ? { skillSetId } : {}),
            ...(specId !== undefined ? { specId } : {}),
            ...(configSetId !== undefined ? { configSetId } : {}),
          },
          { commit, target },
        );
      const out = await (commit ? run() : runKeepingRev(rec, run));
      const stamped = appendRedTextGateWarningIfNeeded(
        rec,
        gate,
        ack,
        { ...out, rev: rec.rev },
        gateRev,
      );
      if (commit) {
        await refreshSlotRedTextGate(rec, worker).catch(() => markSlotRedTextProbeDegraded(rec));
      }
      return stamped;
    });
  });

  host.registerRpcHandler("what_if", async (params) => {
    const target = normalizeSlotName(readNonBlankString(params, "target"));
    const apply = readOptionalBoolean(params, "apply") === true;
    const ack = readNonBlankString(params, "red_text_ack");
    const rec = host.requireLoadedSlot(target);
    const rawVariants = params.variants;
    if (Array.isArray(rawVariants)) {
      const variants = rawVariants.filter((item): item is Record<string, unknown> =>
        isRecord(item),
      );
      return runAnalyzerOnSlot(host, target, async (worker) => {
        const gate = await ensureSlotRedTextGate(rec, worker);
        const out = await runKeepingRev(rec, () => runWhatIfVariants(worker, variants, { target }));
        return appendRedTextGateWarningIfNeeded(rec, gate, ack, { ...out, rev: rec.rev });
      });
    }
    const {
      target: _ignoredTarget,
      apply: _ignoredApply,
      red_text_ack: _ignoredAck,
      ...spec
    } = params;
    return runAnalyzerOnSlot(host, target, async (worker) => {
      const gateRev = rec.rev;
      const gate = await ensureSlotRedTextGate(rec, worker);
      const run = () => runWhatIf(worker, spec, { apply, target });
      const out = await (apply ? run() : runKeepingRev(rec, run));
      const stamped = appendRedTextGateWarningIfNeeded(
        rec,
        gate,
        ack,
        { ...out, rev: rec.rev },
        gateRev,
      );
      if (apply) {
        await refreshSlotRedTextGate(rec, worker).catch(() => markSlotRedTextProbeDegraded(rec));
      }
      return stamped;
    });
  });

  registerItemEvalHandlers(host, (rawTarget, run) => runAnalyzerOnSlot(host, rawTarget, run));
}

export function registerAnalysisRpcHandlers(host: DaemonRpcHost): void {
  registerRingUpgradeHandler(host);
  const buildResolver = (offline?: boolean) =>
    createBuildSourceResolver({
      engineDir: host.engineDir,
      env: host.getEnv(),
      offline,
      platform: host.getPlatform(),
    });

  host.registerRpcHandler("export", (params) => handleExportRpc(host, params));

  host.registerRpcHandler("notes", async (params) => {
    const target = normalizeSlotName(readNonBlankString(params, "target"));
    const rec = host.requireLoadedSlot(target);
    const pool = host.getBridgePool();
    if (pool !== null) {
      return runAnalyzerOnSlot(host, target, (worker) => extractBuildNotes(worker));
    }
    const { xml } = ensureCodeAndXml(rec.committedCode ?? "");
    return { ok: true, game: GAME_ID, ...extractNotesFromXmlFallback(xml) };
  });

  host.registerRpcHandler("summary", async (params) => {
    const target = normalizeSlotName(readNonBlankString(params, "target"));
    const rec = host.requireLoadedSlot(target);
    const full = readOptionalBoolean(params, "full") === true;
    const res = await runAnalyzerOnSlot(host, target, (worker) => buildSummary(worker, { full }));
    return { ...res, rev: rec.rev };
  });

  host.registerRpcHandler("audit", async (params) => {
    const target = normalizeSlotName(readNonBlankString(params, "target"));
    const rec = host.requireLoadedSlot(target);
    return runAnalyzerOnSlot(host, target, async (worker) => {
      const res = await runDeepAudit(worker, {
        overcapTarget: readOptionalNumber(params, "overcap"),
        chaosFloor: readOptionalNumber(params, "chaos_floor"),
        engineDir: host.engineDir,
        allRed: readOptionalBoolean(params, "all_red"),
        target,
      });
      const probeDegraded = res.warnings.some((w) => w.startsWith(RED_TEXT_PROBE_DEGRADED_PREFIX));
      if (probeDegraded) {
        markSlotRedTextProbeDegraded(rec);
      } else {
        updateSlotRedTextGate(rec, res.redTextGate);
      }
      return res;
    });
  });

  host.registerRpcHandler("diagnose", async (params) => {
    const target = normalizeSlotName(readNonBlankString(params, "target"));
    const source =
      readNonBlankString(params, "source") ??
      readNonBlankString(params, "xml") ??
      readNonBlankString(params, "code");
    if (source !== undefined) {
      const offline = readOptionalBoolean(params, "offline") ?? (host.offline ? true : undefined);
      await host.loadIntoSlot({
        target,
        source,
        sourceLabel: readNonBlankString(params, "sourceLabel"),
        ...(offline !== undefined ? { offline } : {}),
      });
    }
    const rec = host.requireLoadedSlot(target);
    const includeNodePower = readOptionalBoolean(params, "node_power");
    const ack = readNonBlankString(params, "red_text_ack");
    return runAnalyzerOnSlot(host, target, async (worker) => {
      const res = await diagnoseBuild(worker, {
        overcapTarget: readOptionalNumber(params, "overcap"),
        chaosFloor: readOptionalNumber(params, "chaos_floor"),
        includeNodePower,
        engineDir: host.engineDir,
        allRed: readOptionalBoolean(params, "all_red"),
        full: readOptionalBoolean(params, "full") === true,
        target,
      });
      const probeDegraded = res.audit.warnings.some((w) =>
        w.startsWith(RED_TEXT_PROBE_DEGRADED_PREFIX),
      );
      if (probeDegraded) {
        markSlotRedTextProbeDegraded(rec);
      } else {
        updateSlotRedTextGate(rec, res.redTextGate);
      }
      if (includeNodePower === true) {
        return appendRedTextGateWarningIfNeeded(rec, res.redTextGate, ack, { ...res });
      }
      return res;
    });
  });

  host.registerRpcHandler("compare", (params) => handleCompareRpc(host, params));

  host.registerRpcHandler("diff", async (params) => {
    const offline = readOptionalBoolean(params, "offline") ?? (host.offline ? true : undefined);
    return runAnalyzerOnSlot(host, readNonBlankString(params, "target"), (worker) =>
      diffBuilds(worker, {
        source: readNonBlankString(params, "source"),
        xml: readNonBlankString(params, "xml"),
        sourceResolver: buildResolver(offline),
        engineDir: host.engineDir,
      }),
    );
  });

  host.registerRpcHandler("items", async (params) =>
    runAnalyzerOnSlot(host, readNonBlankString(params, "target"), (worker) =>
      inspectEquippedItems(worker, {
        slot: readNonBlankString(params, "slot"),
        includeRaw: readOptionalBoolean(params, "include_raw"),
        full: readOptionalBoolean(params, "full") === true,
      }),
    ),
  );

  host.registerRpcHandler("skills", async (params) =>
    runAnalyzerOnSlot(host, readNonBlankString(params, "target"), (worker) =>
      inspectSkillGroups(worker, {
        full: readOptionalBoolean(params, "full") === true,
      }),
    ),
  );

  const configHandler = async (
    params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> => {
    const target = normalizeSlotName(readNonBlankString(params, "target"));
    const rec = host.requireLoadedSlot(target);
    const full = readOptionalBoolean(params, "full") === true;
    const res = await runAnalyzerOnSlot(host, target, (worker) =>
      inspectBuildConfig(worker, { full }),
    );
    res.rev = rec.rev;
    if (isRecord(res.raw) && typeof res.raw.rev === "number") {
      res.raw = { ...res.raw, rev: rec.rev };
    }
    return res;
  };
  host.registerRpcHandler("config", configHandler);
  host.registerRpcHandler("config_list", configHandler);

  host.registerRpcHandler("tree", async (params) =>
    runAnalyzerOnSlot(host, readNonBlankString(params, "target"), (worker) =>
      inspectAllocatedTree(worker),
    ),
  );

  host.registerRpcHandler("tree_jewel_radar", async (params) =>
    runAnalyzerOnSlot(host, readNonBlankString(params, "target"), (worker) =>
      scanSpecialJewelRadar(worker, {
        families: parseJewelFamilies(params.families),
        radiusTier: parseRadiusTier(readNonBlankString(params, "radiusTier")),
        topStage2: readOptionalNumber(params, "topStage2"),
        includeTimelessQuery: readOptionalBoolean(params, "includeTimelessQuery"),
        mainSkillName: readNonBlankString(params, "mainSkillName"),
        engineDir: host.engineDir,
      }),
    ),
  );

  host.registerRpcHandler("tree_optimize", async (params) =>
    handleTreeOptimizeRpc(host, params, runAnalyzerOnSlot),
  );
  registerMutationAndItemRpcHandlers(host);
  // Ablation is a downstream optimisation, so it runs behind the same red-text
  // gate as `what-if`, `tree prune` and the solvers.
  registerAblateHandler(host, (rawTarget, ack, run) => {
    const target = normalizeSlotName(rawTarget);
    const rec = host.requireLoadedSlot(target);
    return runAnalyzerOnSlot(host, target, async (worker) => {
      const gateRev = rec.rev;
      const gate = await ensureSlotRedTextGate(rec, worker);
      const out = await runKeepingRev(rec, () => run(worker));
      return appendRedTextGateWarningIfNeeded(rec, gate, ack, { ...out, rev: rec.rev }, gateRev);
    });
  });
}
