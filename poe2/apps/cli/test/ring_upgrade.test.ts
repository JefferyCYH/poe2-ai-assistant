// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isRecord } from "@pob4agents/core";
import { decodeTrade2Shortlink, prepareDualModeQuery } from "@pob4agents/importers";
import { CLI_VERSION, writeDaemonState } from "@pob4agents/pob2-cli";
import { DAEMON_PROTOCOL_VERSION } from "@pob4agents/schema";
import { captureCli } from "./support/cli.js";

const before = { FireResist: 75, ColdResist: 75, LightningResist: 75, ChaosResist: 15 };
const weightedStats = [
  { type: "weight", filters: [{ id: "explicit.stat_3372524247", value: { weight: 10 } }] },
];
const base = { game: "poe2", rev: 4, snapshot: "4:fixture", status: "ready" };
const trades = [
  { id: "cheap-invalid", seller: "A", price: 3 },
  { id: "upgrade", seller: "A", price: 8 },
  { id: "peer1", seller: "B", price: 16 },
  { id: "peer2", seller: "C", price: 20 },
  { id: "peer3", seller: "D", price: 24 },
];

function parseObject(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  assert.ok(isRecord(parsed), raw);
  return parsed;
}

async function fixture(runtimeDir: string) {
  const events: { method: string | undefined; url: string | undefined; body: unknown }[] = [];
  let changed = false;
  let unverified = false;
  const server = http.createServer(async (req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) raw += String(chunk);
    const body = raw === "" ? {} : parseObject(raw);
    events.push({ method: req.method, url: req.url, body });
    let response: unknown;
    if (req.url === "/rpc" && body.action === "ring_upgrade" && isRecord(body.params)) {
      const evaluated = body.params.snapshot !== undefined;
      const evaluation = {
        characterLevel: 90,
        before,
        results: evaluated
          ? trades.map(({ id }) => ({
              id,
              valid: true,
              scoreDelta: 0.1,
              dpsPct: 10,
              ehpPct: 2,
              after: id === "cheap-invalid" ? { ...before, FireResist: 60 } : before,
            }))
          : [],
      };
      response = {
        ok: true,
        game: "poe2",
        result: unverified
          ? { ...base, status: "build_unverified", warnings: ["Acknowledgement required."] }
          : evaluated && changed
            ? { ...base, status: "build_changed", rev: 5 }
            : {
                ...base,
                evaluation,
                ...(body.params.generate_query === true
                  ? { queryJson: JSON.stringify({ query: { stats: weightedStats } }) }
                  : {}),
              },
      };
    } else if (req.url?.includes("/search/")) {
      response = { id: "fixture-query", result: trades.map(({ id }) => id), total: trades.length };
    } else if (req.url?.includes("/fetch/")) {
      response = {
        result: trades.map(({ id, seller, price }) => ({
          id,
          item: {
            name: `Test ${id}`,
            typeLine: "Ruby Ring",
            baseType: "Ruby Ring",
            rarity: "Rare",
            ilvl: 82,
            requirements: [{ name: "Level", values: [["65", 0]] }],
            explicitMods: ["+100 to maximum Life"],
          },
          listing: {
            fee: 10,
            price: { currency: "exalted", amount: price },
            account: { name: `fixture-seller-${seller}` },
            whisper: "fixture-whisper",
          },
        })),
      };
    } else {
      res.statusCode = 404;
      response = {};
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(response));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  writeDaemonState(runtimeDir, {
    game: "poe2",
    pid: process.pid,
    host: "127.0.0.1",
    port: addr.port,
    token: "t".repeat(64),
    started_at: new Date().toISOString(),
    pob_dir: runtimeDir,
    protocol: DAEMON_PROTOCOL_VERSION,
    cli_version: CLI_VERSION,
  });
  const query = JSON.stringify({
    query: {
      status: { option: "online" },
      stats: [],
      filters: {
        type_filters: { filters: { category: { option: "armour.helmet" } } },
        req_filters: { filters: { lvl: { min: 20, max: 70 } } },
      },
    },
    sort: { price: "asc" },
  });
  const env = {
    POB2_RUNTIME_DIR: runtimeDir,
    POB2_CACHE_DIR: path.join(runtimeDir, "cache"),
    POB2_CN_POESESSID: "synthetic-session",
    POB2_CN_TRADE_BASE_URL: `http://127.0.0.1:${addr.port}`,
  };
  return {
    events,
    query,
    env,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    changeBuild: () => {
      changed = true;
    },
    failGate: () => {
      unverified = true;
    },
  };
}

test("custom market query is locked, results are verified in two phases, and a stale build blocks recommendations", async (t) => {
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-ring-fixture-"));
  const f = await fixture(runtimeDir);
  t.after(async () => {
    await f.close();
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  });
  const argv = [
    "upgrade",
    "ring",
    "--slot",
    "Ring 1",
    "--budget",
    "30",
    "--realm",
    "cn",
    "--league",
    "Standard",
    "--query",
    f.query,
    "--json",
  ];
  const result = await captureCli(argv, { env: f.env });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const output = parseObject(result.stdout);
  assert.equal(output.verdict, "buy_finished", result.stdout);
  assert.ok(isRecord(output.best) && output.best.id === "upgrade");
  assert.ok(isRecord(output.best.quote) && output.best.quote.maxSuggestedPrice === 18);
  assert.ok(
    !/fixture-seller|fixture-whisper|synthetic-session/.test(result.stdout + result.stderr),
  );
  assert.equal(f.events.length, 4);
  const [prepare, search, fetch, evaluated] = f.events;
  assert.ok(isRecord(prepare?.body) && isRecord(prepare.body.params));
  assert.equal(prepare.body.params.generate_query, false);
  assert.equal(search?.method, "POST");
  assert.equal(fetch?.method, "GET");
  assert.ok(isRecord(search?.body) && isRecord(search.body.query));
  assert.deepEqual(search.body.query.status, { option: "securable" });
  const filters = search.body.query.filters;
  assert.ok(isRecord(filters));
  assert.deepEqual(filters.type_filters, {
    filters: { category: { option: "accessory.ring" }, rarity: { option: "rare" } },
  });
  assert.deepEqual(filters.req_filters, { filters: { lvl: { min: 20, max: 70 } } });
  assert.ok(isRecord(evaluated?.body) && isRecord(evaluated.body.params));
  assert.equal(evaluated.body.params.snapshot, base.snapshot);
  const items = evaluated.body.params.items;
  assert.ok(Array.isArray(items) && items.length === trades.length);
  assert.ok(isRecord(items[1]) && String(items[1].itemText).includes("LevelReq: 65"));

  f.events.length = 0;
  const preview = await captureCli(
    [
      ...argv,
      "--offline",
      "--craft-base",
      "红玉戒指",
      "--craft-ilvl",
      "82",
      "--craft-want",
      "T1 血量",
    ],
    { env: f.env },
  );
  assert.equal(preview.code, 0, preview.stdout + preview.stderr);
  const offline = parseObject(preview.stdout);
  assert.equal(offline.verdict, "wait");
  assert.ok(isRecord(offline.craft) && offline.craft.status === "not_comparable", preview.stdout);
  assert.ok(isRecord(offline.craft.route), preview.stdout);
  assert.equal(offline.craft.base, "Ruby Ring");
  assert.deepEqual(offline.craft.mustHaveTargets, ["+(100-119) to maximum Life (<=T1)"]);
  assert.deepEqual(
    f.events.map((event) => event.url),
    ["/rpc"],
  );

  f.changeBuild();
  const staleResult = await captureCli(argv, { env: f.env });
  assert.equal(staleResult.code, 0, staleResult.stdout);
  const stale = parseObject(staleResult.stdout);
  assert.equal(stale.reason, "build_changed");
  assert.equal(stale.verdict, "wait");
  assert.equal(stale.best, null);

  f.events.length = 0;
  f.failGate();
  const blocked = parseObject((await captureCli(argv, { env: f.env })).stdout);
  assert.equal(blocked.verdict, "wait");
  assert.equal(blocked.reason, "build_unverified");
  assert.equal(f.events.length, 1, "unacknowledged build must not reach the market");
});

test("offline with no daemon is link-only; invalid positions and absent budgets are rejected", async (t) => {
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-ring-offline-"));
  t.after(() => fs.rmSync(runtimeDir, { recursive: true, force: true }));
  const env = { POB2_RUNTIME_DIR: runtimeDir };
  const argv = ["upgrade", "ring", "--offline", "--json"];
  const result = await captureCli(
    [...argv, "--slot", "Ring 2", "--budget", "10", "--craft-base", "Ruby Ring"],
    { env },
  );
  assert.equal(result.code, 0, result.stdout);
  const output = parseObject(result.stdout);
  assert.equal(output.verdict, "wait");
  assert.equal(output.reason, "pob_unavailable");
  assert.ok(isRecord(output.market) && output.market.tier === "L0");
  assert.ok(isRecord(output.craft) && output.craft.status === "unavailable");
  assert.equal((await captureCli([...argv, "--slot", "Ring 2"], { env })).code, 1);
  assert.equal(
    (await captureCli([...argv, "--slot", "Amulet", "--budget", "10"], { env })).code,
    1,
  );
});

test("international Chinese affixes keep exact Trade2 AND floors alongside PoB weights", async (t) => {
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-ring-affixes-"));
  const f = await fixture(runtimeDir);
  t.after(async () => {
    await f.close();
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  });
  const argv = ["upgrade", "ring", "--slot", "Ring 1", "--budget", "30", "--json"];
  const result = await captureCli(
    [
      ...argv,
      "--offline",
      "--want",
      "血量至少100，火抗>=30%",
      "--want",
      "電抗 ≥ ２５％",
      "--min-fire-res",
      "75",
    ],
    { env: f.env },
  );
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const output = parseObject(result.stdout);
  assert.equal(output.realm, "intl");
  assert.ok(isRecord(output.floors) && output.floors.FireResist === 75);
  assert.ok(isRecord(output.market) && typeof output.market.url === "string");
  assert.equal(new URL(output.market.url).hostname, "www.pathofexile.com");
  assert.equal(output.market.tier, "L0");
  const expected = [
    { name: "maximum Life", statId: "explicit.stat_3299347043", min: 100, unit: "" },
    { name: "Fire Resistance", statId: "explicit.stat_3372524247", min: 30, unit: "%" },
    { name: "Lightning Resistance", statId: "explicit.stat_1671376347", min: 25, unit: "%" },
  ];
  assert.deepEqual(output.market.affixFilters, expected);
  const query = decodeTrade2Shortlink(output.market.url);
  assert.deepEqual(query.query.status, { option: "securable" });
  assert.deepEqual(query.sort, { "statgroup.0": "desc" });
  const andGroup = {
    type: "and",
    filters: expected.map(({ statId, min }) => ({ id: statId, value: { min } })),
  };
  assert.deepEqual(query.query.stats, [
    ...weightedStats.map((group) => ({ ...group, value: {} })),
    andGroup,
  ]);
  for (const authTier of ["guest", "auth"] as const) {
    const prepared = prepareDualModeQuery(query, { realm: "intl", league: "Standard", authTier });
    assert.deepEqual(
      prepared.liveQuery?.query.stats?.find((group) => group.type === "and"),
      andGroup,
    );
  }
  assert.deepEqual(
    f.events.map((event) => event.url),
    ["/rpc"],
  );

  f.events.length = 0;
  for (const [args, diagnostic] of [
    [["--want", "血量>=100，抗性>=30%"], /不够明确/u],
    [["--want", "生命回复>=100"], /不支持词条/u],
    [["--want", "生命>=100 火抗>=30%"], /不支持词条/u],
    [["--want", "火抗"], /无法解析/u],
    [["--want", "血量>=100，火抗>=30%或冰抗>=20%"], /不支持词条/u],
    [["--want", "火抗>=30%", "--want", "Fire Resistance>=20"], /重复指定/u],
    [["--want", "血量>=100%"], /不接受百分比/u],
    [["--want", "火抗>=101%"], /下限必须/u],
    [["--want", "精魂>=20"], /多个同名/u],
    [["--want", "火抗>=30%", "漏写参数的条件"], /takes no positional arguments/u],
    [["--want", "火抗>=30%", "--realm", "cn"], /--realm intl/u],
    [["--want", "火抗>=30%", "--query", f.query], /cannot be combined/u],
  ] as const) {
    const rejected = await captureCli([...argv, ...args], { env: f.env });
    assert.equal(rejected.code, 1, rejected.stdout + rejected.stderr);
    assert.match(rejected.stdout + rejected.stderr, diagnostic);
  }
  assert.equal(f.events.length, 0, "invalid requests must not reach the daemon or the market");
});
