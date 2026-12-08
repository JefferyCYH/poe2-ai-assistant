// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import { AppError } from "@pob4agents/core";
import {
  AsyncMutex,
  type BridgeChildProcess,
  BridgeClient,
  BridgeContractError,
  BridgePool,
  buildEngineLaunchSpec,
  detectDroppedItemsAgainstLoaded,
  type EngineLaunchSpec,
  isValidEngineDir,
  normalizeSlotName,
  parseEngineCaps,
  resolvePinnedLuajitBinary,
  resolveSchemaErrorCode,
  sanitizeBridgeError,
  validatePoe2XmlRoot,
  validateRpcMethod,
} from "@pob4agents/lua-bridge";

class MockNdjsonChild extends EventEmitter implements BridgeChildProcess {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly pid = 4242;
  exitCode: number | null = null;
  killed = false;

  private stdinBuf = "";
  private readonly onRpc: (req: {
    id: number;
    method: string;
    params: Record<string, unknown>;
  }) => void;

  constructor(
    onRpc: (req: { id: number; method: string; params: Record<string, unknown> }) => void,
  ) {
    super();
    this.onRpc = onRpc;
    this.stdin.on("data", (chunk: Buffer | string) => {
      this.stdinBuf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let nl = this.stdinBuf.indexOf("\n");
      while (nl >= 0) {
        const line = this.stdinBuf.slice(0, nl).trim();
        this.stdinBuf = this.stdinBuf.slice(nl + 1);
        if (line.length > 0) {
          const parsed: unknown = JSON.parse(line);
          if (typeof parsed === "object" && parsed !== null) {
            const rec = parsed;
            const idVal = "id" in rec && typeof rec.id === "number" ? rec.id : -1;
            const methodVal = "method" in rec && typeof rec.method === "string" ? rec.method : "";
            const paramsVal =
              "params" in rec && typeof rec.params === "object" && rec.params !== null
                ? rec.params
                : {};
            const paramsObj: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(paramsVal)) {
              paramsObj[k] = v;
            }
            this.onRpc({ id: idVal, method: methodVal, params: paramsObj });
          }
        }
        nl = this.stdinBuf.indexOf("\n");
      }
    });
  }

  emitLine(obj: Record<string, unknown>): void {
    this.stdout.write(`${JSON.stringify(obj)}\n`);
  }

  crash(code = 1): void {
    this.exitCode = code;
    this.emit("exit", code, null);
  }

  kill(): boolean {
    this.killed = true;
    this.exitCode = 0;
    return true;
  }
}

function makeFakeLaunchSpec(
  backend: EngineLaunchSpec["backend"] = "win-lua-host",
): EngineLaunchSpec {
  const tmp = os.tmpdir();
  return {
    exe: "mock-lua",
    args: ["_lua-host"],
    cwd: tmp,
    env: { POB_GAME: "poe2" },
    gameDir: tmp,
    dataRoot: tmp,
    bridgeLua: path.join(tmp, "bridge.lua"),
    runnerLua: path.join(tmp, "headless_runner.lua"),
    backend,
  };
}

describe("@pob4agents/lua-bridge BridgeClient & Engine Discovery", () => {
  it("handles NDJSON handshake, BridgeTransport request/health, batching, and error sanitization", async () => {
    const client = new BridgeClient({
      slotName: "main",
      engineDir: os.tmpdir(),
      runtimeDir: os.tmpdir(),
      launchSpecOverride: makeFakeLaunchSpec("win-lua-host"),
      spawnChild: () => {
        const child = new MockNdjsonChild((req) => {
          if (req.method === "version") {
            child.emitLine({
              id: req.id,
              result: { pobVersion: "0.5.5", caps: { cowSnapshot: true, localeSwitch: true } },
            });
            return;
          }
          if (req.method === "get_stats") {
            // Split across chunks to verify NDJSON partial framing.
            const raw = `${JSON.stringify({ id: req.id, result: { stats: { Life: 2409, Spirit: 160 } } })}\n`;
            child.stdout.write(raw.slice(0, 18));
            child.stdout.write(raw.slice(18));
            return;
          }
          if (req.method === "bad_node") {
            child.emitLine({
              id: req.id,
              error: {
                code: "lua_error",
                message:
                  "Modules/Tree.lua:42: no node 999999\nstack traceback:\n\tModules/Tree.lua:42",
              },
            });
            return;
          }
          child.emitLine({ id: req.id, result: { echoed: req.method } });
        });
        queueMicrotask(() => {
          child.emitLine({ event: "gate_result", data: { ok: true } });
          child.emitLine({ event: "hello", data: { pobVersion: "0.5.5", bridge: "1.8.14" } });
        });
        return child;
      },
    });

    const startRes = await client.start();
    assert.equal(startRes.ok, true);
    assert.equal(client.getPobVersion(), "0.5.5");
    assert.equal(client.getCaps().cowSnapshot, true);

    const healthRes = await client.health();
    assert.equal(healthRes.ok, true);
    if (healthRes.ok) {
      assert.equal(healthRes.value.ready, true);
      assert.equal(healthRes.value.backend, "win-lua-host");
      assert.equal(healthRes.value.engineVersion, "0.5.5");
    }

    const reqRes = await client.request({ id: "req-1", method: "get_stats", params: {} });
    assert.equal(reqRes.ok, true);
    if (reqRes.ok) {
      assert.equal(reqRes.value.id, "req-1");
      assert.deepEqual(reqRes.value.result, { stats: { Life: 2409, Spirit: 160 } });
    }

    const batch = await client.callBatch([
      { method: "list_items", params: {} },
      { method: "list_skills", params: {} },
    ]);
    assert.deepEqual(batch, [{ echoed: "list_items" }, { echoed: "list_skills" }]);

    const errRes = await client.request({ id: "req-err", method: "bad_node", params: {} });
    assert.equal(errRes.ok, false);
    if (!errRes.ok) {
      assert.equal(errRes.error.code, "POE2-LUA-RUNTIME-ERROR");
      assert.doesNotMatch(errRes.error.message, /stack traceback:/i);
      assert.match(errRes.error.message, /pob2 tree/);
    }
    await client.close();
  });

  it("guards stdin EPIPE, detects crash, auto-respawns, and restores lastGoodCode", async () => {
    let spawnCount = 0;
    const restoredCodes: string[] = [];
    let activeChild: MockNdjsonChild | null = null;

    const client = new BridgeClient({
      slotName: "main",
      engineDir: os.tmpdir(),
      runtimeDir: os.tmpdir(),
      launchSpecOverride: makeFakeLaunchSpec(),
      skipVersionProbe: true,
      spawnChild: () => {
        spawnCount += 1;
        const child = new MockNdjsonChild((req) => {
          if (req.method === "import_code") {
            const code = typeof req.params.code === "string" ? req.params.code : "";
            restoredCodes.push(code);
            child.emitLine({ id: req.id, result: { ok: true } });
            return;
          }
          if (req.method === "trigger_epipe") {
            child.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
            return;
          }
          child.emitLine({ id: req.id, result: { gen: spawnCount } });
        });
        activeChild = child;
        queueMicrotask(() => {
          child.emitLine({ event: "gate_result", data: { ok: true } });
          child.emitLine({ event: "hello", data: { pobVersion: "0.5.5" } });
        });
        return child;
      },
    });

    await client.start();
    client.recordLoadedBuild("POB2_SAVED_CODE");
    assert.equal(client.getGeneration(), 1);

    // 1. EPIPE on stdin fails in-flight RPC cleanly (zero uncaught exception)
    await assert.rejects(
      () => client.callRaw("trigger_epipe", {}),
      (err: unknown) => err instanceof AppError && err.code === "POE2-BRIDGE-ERROR",
    );
    assert.equal(client.isAlive(), false);

    // 2. Next call auto-respawns child (gen 2) and automatically restores lastGoodCode!
    const afterRespawn = await client.call("get_stats", {});
    assert.equal(afterRespawn.gen, 2);
    assert.equal(client.getGeneration(), 2);
    assert.deepEqual(restoredCodes, ["POB2_SAVED_CODE"]);

    // 3. Unexpected child crash mid-flight -> next call respawns gen 3
    assert.ok(activeChild !== null);
    const crashingChild: MockNdjsonChild = activeChild;
    crashingChild.crash(139);
    assert.equal(client.isAlive(), false);
    const afterCrash = await client.call("get_stats", {});
    assert.equal(afterCrash.gen, 3);
    await client.close();
  });

  it("enforces per-request timeouts and kills wedged workers", async () => {
    const client = new BridgeClient({
      slotName: "timeout-slot",
      engineDir: os.tmpdir(),
      runtimeDir: os.tmpdir(),
      launchSpecOverride: makeFakeLaunchSpec(),
      skipVersionProbe: true,
      spawnChild: () => {
        const child = new MockNdjsonChild((_req) => {
          // Intentionally never respond to simulate wedged Lua worker.
        });
        queueMicrotask(() => {
          child.emitLine({ event: "gate_result", data: { ok: true } });
          child.emitLine({ event: "hello", data: { pobVersion: "0.5.5" } });
        });
        return child;
      },
    });

    await client.start();
    client.recordLoadedBuild("POB2_TIMEOUT_CODE");
    // A second call still in flight fails with the same error once the wedged worker is killed.
    const timedOut = (err: unknown) =>
      err instanceof AppError &&
      err.code === "POE2-BRIDGE-ERROR" &&
      /'hang_forever' timed out after 60ms/.test(err.message) &&
      err.details?.timedOut === true;
    const longCallRejected = assert.rejects(client.callRaw("hang_long", {}, 10_000), timedOut);
    await assert.rejects(() => client.callRaw("hang_forever", {}, 60), timedOut);
    await longCallRejected;
    assert.equal(client.isAlive(), false);
    assert.equal(client.hasLoadedBuild, false);
    assert.equal(client.lastGoodCode, "POB2_TIMEOUT_CODE");
    assert.equal(client.getRequestCount(), 2);
    await client.close();
  });

  it("blocks PoE1 XML, forbidden RPCs, detects #2582 dropped weapon, and checks Win/POSIX launch specs", () => {
    assert.throws(
      () => validatePoe2XmlRoot("<PathOfBuilding><Build level='90'/></PathOfBuilding>"),
      (err: unknown) => {
        assert.ok(err instanceof BridgeContractError);
        assert.equal(err.contractCode, "POE2-CROSS-GAME-BLOCK");
        assert.equal(
          err.code,
          resolveSchemaErrorCode("POE2-CROSS-GAME-BLOCK", "POE2-INVALID-ARGS"),
        );
        assert.equal(err.exitCode, 1);
        return true;
      },
    );
    validatePoe2XmlRoot("<PathOfBuilding2><Build level='92'/></PathOfBuilding2>");

    for (const bad of [
      "tj_open",
      "tattoo_open",
      "save_build_as",
      "compare_load",
      "export_tree_url",
    ]) {
      assert.throws(() => validateRpcMethod(bad), AppError);
    }
    assert.equal(
      sanitizeBridgeError("a.lua:12: no node 5\nstack traceback:\nfoo").includes("pob2 tree"),
      true,
    );

    const sampleXml = `
      <PathOfBuilding2><Items>
        <Item id="1">Rarity: RARE\nDoom Blade\nMissing 055 Sword\nItem Level: 82</Item>
        <Item id="2">Rarity: NORMAL\nIron Ring</Item>
        <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Ring 1" itemId="2"/></ItemSet>
      </Items></PathOfBuilding2>`;
    const dropped = detectDroppedItemsAgainstLoaded(sampleXml, new Set([2]));
    assert.equal(dropped.length, 1);
    assert.equal(dropped[0]?.issue, "#2582");
    assert.equal(dropped[0]?.severity, "critical");
    assert.equal(dropped[0]?.missingBase, "Missing 055 Sword");

    // Verify Windows vs POSIX engine command rules (zero pob-zh.exe; zero stock PATH luajit)
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-engine-cmd-"));
    try {
      const poe2Dir = path.join(tmpRoot, "PoE2");
      const bridgeDir = path.join(tmpRoot, "Data", "bridge");
      fs.mkdirSync(poe2Dir, { recursive: true });
      fs.mkdirSync(bridgeDir, { recursive: true });
      fs.writeFileSync(path.join(poe2Dir, "Launch.lua"), "-- launch\n", "utf8");
      fs.writeFileSync(path.join(poe2Dir, "lua51.dll"), "MZ", "utf8");
      fs.writeFileSync(path.join(poe2Dir, "zlib1.dll"), "MZ", "utf8");
      fs.writeFileSync(path.join(bridgeDir, "bridge.lua"), "-- bridge\n", "utf8");

      assert.equal(isValidEngineDir(tmpRoot, { platform: "win32", env: {} }), true);
      assert.equal(isValidEngineDir(tmpRoot, { platform: "linux", env: {} }), false);
      assert.equal(resolvePinnedLuajitBinary(tmpRoot, {}), null);

      const winSpec = buildEngineLaunchSpec({
        engineDir: tmpRoot,
        runtimeDir: path.join(tmpRoot, "rt"),
        platform: "win32",
        env: {
          POB2_POESESSID: "secret_cookie_123",
          POB2_CN_POESESSID: "cn_secret",
          POB2_COOKBOOK_AGENT_TOKEN: "cookbook_agent_secret_token",
          POB2_COOKBOOK_INTERNAL_URL: "http://127.0.0.1:38421/internal/agent-submissions",
        },
      });
      assert.equal(winSpec.backend, "win-lua-host");
      assert.equal(winSpec.args.includes("_lua-host"), true);
      assert.equal(
        winSpec.args.every((a) => !a.toLowerCase().includes("pob-zh.exe")),
        true,
      );
      assert.equal(winSpec.env.POB2_POESESSID, undefined);
      assert.equal(winSpec.env.POB2_CN_POESESSID, undefined);
      assert.equal(winSpec.env.POB2_COOKBOOK_AGENT_TOKEN, undefined);
      assert.equal(winSpec.env.POB2_COOKBOOK_INTERNAL_URL, undefined);

      // POSIX requires pinned <engine>/bin/luajit (never stock PATH luajit)
      assert.throws(
        () =>
          buildEngineLaunchSpec({
            engineDir: tmpRoot,
            runtimeDir: path.join(tmpRoot, "rt"),
            platform: "linux",
            env: {},
          }),
        (err: unknown) => err instanceof AppError && err.code === "POE2-ENGINE-NOT-FOUND",
      );

      const binDir = path.join(tmpRoot, "bin");
      fs.mkdirSync(binDir, { recursive: true });
      const pinnedLj = path.join(binDir, "luajit");
      fs.writeFileSync(pinnedLj, "#!/bin/sh\n", "utf8");
      assert.equal(isValidEngineDir(tmpRoot, { platform: "linux", env: {} }), true);
      const posixSpec = buildEngineLaunchSpec({
        engineDir: tmpRoot,
        runtimeDir: path.join(tmpRoot, "rt"),
        platform: "linux",
        env: {},
      });
      assert.equal(posixSpec.backend, "posix-pinned-luajit");
      assert.equal(posixSpec.exe, pinnedLj);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("@pob4agents/lua-bridge BridgePool & AsyncMutex", () => {
  it("serializes per-slot access, locks dual slots without deadlock, and bounds worker pool", async () => {
    assert.equal(normalizeSlotName(undefined), "main");
    assert.equal(normalizeSlotName("Compare"), "compare");
    assert.throws(() => normalizeSlotName("../evil"), AppError);

    const mutex = new AsyncMutex();
    const order: string[] = [];
    await Promise.all([
      mutex.runExclusive(async () => {
        order.push("a-start");
        await new Promise((r) => setTimeout(r, 25));
        order.push("a-end");
      }),
      mutex.runExclusive(async () => {
        order.push("b-start");
        order.push("b-end");
      }),
    ]);
    assert.deepEqual(order, ["a-start", "a-end", "b-start", "b-end"]);

    const pool = new BridgePool({
      maxWorkers: 2,
      initialSlots: ["main", "compare"],
      clientFactory: (slotName) =>
        new BridgeClient({
          slotName,
          engineDir: os.tmpdir(),
          runtimeDir: os.tmpdir(),
          launchSpecOverride: makeFakeLaunchSpec(),
          skipVersionProbe: true,
          spawnChild: () => {
            const child = new MockNdjsonChild((req) => {
              child.emitLine({ id: req.id, result: { slot: slotName, method: req.method } });
            });
            queueMicrotask(() => {
              child.emitLine({ event: "gate_result", data: { ok: true } });
              child.emitLine({ event: "hello", data: { pobVersion: "0.5.5" } });
            });
            return child;
          },
        }),
    });

    assert.deepEqual(pool.listSlots(), ["compare", "main"]);
    await assert.rejects(
      () => pool.runOnDualSlots("main", "main", async () => undefined),
      AppError,
    );

    // Reversed lock order ("main","compare") vs ("compare","main") must not deadlock.
    const [r1, r2] = await Promise.all([
      pool.runOnDualSlots("main", "compare", async (a, b) => {
        const ra = await a.callRaw("ping", {});
        const rb = await b.callRaw("ping", {});
        return `${String(ra.slot)}:${String(rb.slot)}`;
      }),
      pool.runOnDualSlots("compare", "main", async (a, b) => {
        const ra = await a.callRaw("ping", {});
        const rb = await b.callRaw("ping", {});
        return `${String(ra.slot)}:${String(rb.slot)}`;
      }),
    ]);
    assert.equal(r1, "main:compare");
    assert.equal(r2, "compare:main");

    // Worker pool enforces maxWorkers=2 concurrently.
    let activeWorkers = 0;
    let peakWorkers = 0;
    await Promise.all(
      [1, 2, 3, 4].map((idx) =>
        pool.withPoolWorker(async (worker) => {
          activeWorkers += 1;
          peakWorkers = Math.max(peakWorkers, activeWorkers);
          await new Promise((r) => setTimeout(r, 15));
          const res = await worker.callRaw(`job_${idx}`, {});
          activeWorkers -= 1;
          return res;
        }),
      ),
    );
    assert.equal(peakWorkers, 2);
    await pool.closeAll();
  });

  it("resets clean Build state on same-slot cross-build reload (#34-B7)", async () => {
    const XML_PATHFINDER =
      '<PathOfBuilding2><Build className="Ranger" ascendClassName="Pathfinder" level="94"/><Config><Input name="pathfinderFlaskEffect" boolean="true"/></Config><Items><Item id="1">Pathfinder Bow</Item></Items></PathOfBuilding2>';
    const XML_AMAZON =
      '<PathOfBuilding2><Build className="Huntress" ascendClassName="Amazon" level="92"/><Config><Input name="amazonCritSurge" boolean="true"/></Config><Items><Item id="1">Amazon Spear</Item></Items></PathOfBuilding2>';
    const XML_POE1 = '<PathOfBuilding><Build className="Witch" level="90"/></PathOfBuilding>';

    const spawnCountBySlot = new Map<string, number>();

    const makeStatefulClient = (slotName: string): BridgeClient =>
      new BridgeClient({
        slotName,
        engineDir: os.tmpdir(),
        runtimeDir: os.tmpdir(),
        launchSpecOverride: makeFakeLaunchSpec(),
        skipVersionProbe: true,
        spawnChild: () => {
          spawnCountBySlot.set(slotName, (spawnCountBySlot.get(slotName) ?? 0) + 1);
          // Per-process simulated Lua Build table: intentionally leaks residual config/DPS bias
          // if a second build is imported into the SAME dirty Lua process without a clean reset.
          let currentClass = "None";
          let currentAscendancy = "None";
          let baseDps = 0;
          const leakedFlags = new Set<string>();
          const items = new Set<string>();

          const applyXml = (xml: string): void => {
            if (xml.includes('ascendClassName="Pathfinder"')) {
              currentClass = "Ranger";
              currentAscendancy = "Pathfinder";
              baseDps = 100_000;
              leakedFlags.add("pathfinderFlaskEffect");
              items.add("Pathfinder Bow");
            } else if (xml.includes('ascendClassName="Amazon"')) {
              currentClass = "Huntress";
              currentAscendancy = "Amazon";
              baseDps = 200_000;
              leakedFlags.add("amazonCritSurge");
              items.add("Amazon Spear");
            }
          };

          const child = new MockNdjsonChild((req) => {
            if (req.method === "import_code") {
              const code = typeof req.params.code === "string" ? req.params.code : "";
              applyXml(code);
              child.emitLine({ id: req.id, result: { ok: true } });
              return;
            }
            if (req.method === "load_xml") {
              const xml = typeof req.params.xml === "string" ? req.params.xml : "";
              applyXml(xml);
              child.emitLine({ id: req.id, result: { ok: true } });
              return;
            }
            if (req.method === "get_build_info") {
              child.emitLine({
                id: req.id,
                result: {
                  className: currentClass,
                  ascendClassName: currentAscendancy,
                  items: [...items].sort(),
                  configFlags: [...leakedFlags].sort(),
                },
              });
              return;
            }
            if (req.method === "get_stats") {
              // Simulate the exact #34-B7 -2.58% CombinedDPS drift when Pathfinder state leaks into Amazon.
              const hasDrift =
                currentAscendancy === "Amazon" && leakedFlags.has("pathfinderFlaskEffect");
              const combinedDps = hasDrift ? Math.round(baseDps * (1 - 0.0258)) : baseDps;
              child.emitLine({
                id: req.id,
                result: {
                  CombinedDPS: combinedDps,
                  activeFlags: [...leakedFlags].sort(),
                },
              });
              return;
            }
            child.emitLine({ id: req.id, result: { ok: true } });
          });

          queueMicrotask(() => {
            child.emitLine({ event: "gate_result", data: { ok: true } });
            child.emitLine({ event: "hello", data: { pobVersion: "0.5.5" } });
          });
          return child;
        },
      });

    const pool = new BridgePool({
      maxWorkers: 2,
      initialSlots: ["main", "fresh"],
      clientFactory: makeStatefulClient,
    });

    try {
      // 1. Cold load Build A (Ranger/Pathfinder) into slot "main" -> single spawn (gen 1)
      await pool.runOnSlot("main", async (client) => {
        await client.call("import_code", { code: XML_PATHFINDER, mode: "replace" });
        assert.equal(client.getGeneration(), 1);
        const infoA = await client.call("get_build_info", {});
        assert.equal(infoA.ascendClassName, "Pathfinder");
      });
      assert.equal(spawnCountBySlot.get("main"), 1);

      // 2. Rejected PoE1 XML must fail validation BEFORE recycling the live "main" worker
      await assert.rejects(
        () =>
          pool.runOnSlot("main", async (client) => {
            await client.call("import_code", { code: XML_POE1, mode: "replace" });
          }),
        (err: unknown) =>
          err instanceof BridgeContractError && err.contractCode === "POE2-CROSS-GAME-BLOCK",
      );
      assert.equal(spawnCountBySlot.get("main"), 1);

      // 3. Overwrite SAME slot "main" with Build B (Huntress/Amazon) -> clean worker recycle (gen 2)
      const reloadedOnMain = await pool.runOnSlot("main", async (client) => {
        await client.call("import_code", { code: XML_AMAZON, mode: "replace" });
        assert.equal(client.getGeneration(), 2);
        return {
          info: await client.call("get_build_info", {}),
          stats: await client.call("get_stats", {}),
        };
      });
      assert.equal(spawnCountBySlot.get("main"), 2);

      // 4. Cold load Build B into a brand-new "fresh" slot -> must be 100% identical to reloaded "main"
      const coldOnFresh = await pool.runOnSlot("fresh", async (client) => {
        await client.call("import_code", { code: XML_AMAZON, mode: "replace" });
        assert.equal(client.getGeneration(), 1);
        return {
          info: await client.call("get_build_info", {}),
          stats: await client.call("get_stats", {}),
        };
      });
      assert.equal(spawnCountBySlot.get("fresh"), 1);
      assert.deepEqual(reloadedOnMain, coldOnFresh);
      assert.equal(reloadedOnMain.stats.CombinedDPS, 200_000);

      // 5. Consecutive load_xml on the same slot also recycles cleanly (gen 3)
      const reloadedViaLoadXml = await pool.runOnSlot("main", async (client) => {
        await client.callRaw("load_xml", { xml: XML_PATHFINDER });
        assert.equal(client.getGeneration(), 3);
        return {
          info: await client.call("get_build_info", {}),
          stats: await client.call("get_stats", {}),
        };
      });
      assert.equal(reloadedViaLoadXml.info.ascendClassName, "Pathfinder");
      assert.deepEqual(reloadedViaLoadXml.info.items, ["Pathfinder Bow"]);
      assert.equal(reloadedViaLoadXml.stats.CombinedDPS, 100_000);
    } finally {
      await pool.closeAll();
    }
  });

  it("holds every slot, old or new, for the length of an exclusive section", async () => {
    const pool = new BridgePool({
      clientFactory: (slotName) =>
        new BridgeClient({
          slotName,
          engineDir: os.tmpdir(),
          runtimeDir: os.tmpdir(),
          launchSpecOverride: makeFakeLaunchSpec(),
        }),
    });
    const order: string[] = [];
    let finishInFlight = (): void => undefined;
    const inFlight = pool.runOnSlot("main", async () => {
      order.push("main-start");
      await new Promise<void>((resolve) => {
        finishInFlight = resolve;
      });
      order.push("main-end");
    });
    let openSection = (): void => undefined;
    const section = pool.runExclusive(async () => {
      order.push("exclusive-start");
      await new Promise<void>((resolve) => {
        openSection = resolve;
      });
      order.push("exclusive-end");
    });
    // A slot first used while the section is pending or running waits for it.
    const fresh = pool.runOnSlot("fresh", async () => {
      order.push("fresh");
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(order, ["main-start"]);
    finishInFlight();
    await inFlight;
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(order, ["main-start", "main-end", "exclusive-start"]);
    openSection();
    await Promise.all([section, fresh]);
    assert.deepEqual(order, [
      "main-start",
      "main-end",
      "exclusive-start",
      "exclusive-end",
      "fresh",
    ]);
    await pool.closeAll();
  });
});

describe("@pob4agents/lua-bridge parseEngineCaps", () => {
  it("keeps the known boolean flags and drops the rest", () => {
    const caps = parseEngineCaps({
      cowSnapshot: true,
      directCalc: "yes",
      treeTopology: true,
      localeSwitch: false,
      zhReverse: true,
      game: "poe2",
    });
    assert.deepEqual(caps, { cowSnapshot: true, treeTopology: true, localeSwitch: false });
  });
});
