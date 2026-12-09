// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { assessRingListings, resolveRingFloors } from "@pob4agents/analyzer";
import type { CompactListingRow } from "@pob4agents/importers";

const before = { FireResist: 75, ColdResist: 75, LightningResist: 75, ChaosResist: 20 };
const policy = {
  budget: 30,
  currency: "exalted",
  floors: { ...before, Str: 120 },
  minDpsPct: 0,
  minEhpPct: 0,
} as const;

function listing(
  id: string,
  price: number,
  overrides: Partial<CompactListingRow> = {},
): CompactListingRow {
  return {
    id,
    accountKey: `seller-${id}`,
    name: `Ring ${id}`,
    rarity: "Rare",
    baseType: "Ruby Ring",
    corrupted: false,
    ilvl: 82,
    priceAmount: price,
    priceCurrency: "exalted",
    priceEx: price,
    goldFee: 3000,
    indexed: "",
    mods: [],
    statValuesById: {},
    ...overrides,
  };
}

function engine(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    valid: true,
    scoreDelta: 0.1,
    dpsPct: 10,
    ehpPct: 2,
    after: { ...before, Str: 125 },
    ...overrides,
  };
}

test("ring floors keep effective resistances by default and allow explicit overrides", () => {
  assert.deepEqual(resolveRingFloors(before, { ChaosResist: 0, Dex: 100 }), {
    ...before,
    ChaosResist: 0,
    Dex: 100,
  });
  assert.equal(resolveRingFloors({ FireResist: 75 }, {}), null);
});

test("missing or failed PoB evaluation, resistance or attributes cannot make a high DPS ring an upgrade", () => {
  const listings = ["unmeasured", "low", "invalid", "unknown", "zero", "nonfinite", "no-gain"].map(
    (id) => listing(id, 1),
  );
  const rows = assessRingListings(
    listings,
    [
      engine("low", { dpsPct: 100, after: { ...before, ColdResist: 70, Str: 110 } }),
      engine("invalid", { valid: false, reason: "level_requirement" }),
      engine("unknown", { after: { ...before, FireResist: undefined, Str: 125 }, ehpPct: null }),
      engine("zero", { scoreDelta: 0 }),
      engine("nonfinite", { dpsPct: Number.POSITIVE_INFINITY }),
      engine("no-gain", { dpsPct: 0, ehpPct: 0 }),
    ],
    policy,
  );
  const reasons = new Map(rows.map((row) => [row.id, row.violations]));
  assert.ok(reasons.get("unmeasured")?.includes("not_verified_by_pob"));
  assert.deepEqual(reasons.get("low"), ["ColdResist:70<75", "Str:110<120"]);
  assert.ok(reasons.get("invalid")?.includes("level_requirement"));
  assert.deepEqual(reasons.get("unknown"), ["FireResist:missing", "ehp_missing"]);
  assert.deepEqual(reasons.get("zero"), ["no_positive_upgrade"]);
  assert.deepEqual(reasons.get("nonfinite"), ["dps_missing"]);
  assert.deepEqual(reasons.get("no-gain"), ["no_positive_upgrade"]);
  assert.ok(rows.every((row) => !row.buy && row.quote.maxSuggestedPrice === null));
});

test("price evidence uses independent comparable sellers only, without exposing seller data", () => {
  const listings = [
    listing("offer", 8),
    listing("a", 16),
    listing("a2", 25, { accountKey: "seller-a" }),
    listing("b", 20),
    listing("same", 2, { accountKey: "seller-offer" }),
    listing("hidden", 2, { accountKey: "hidden" }),
    listing("currency", 5, { priceCurrency: "divine" }),
    listing("base", 5, { baseType: "Sapphire Ring" }),
    listing("corrupt", 5, { corrupted: true }),
    listing("budget", 31),
    listing("different-score", 22),
    listing("failed", 7),
  ];
  const run = () =>
    assessRingListings(
      listings,
      listings.map(({ id }) =>
        engine(
          id,
          id === "different-score" ? { scoreDelta: 0.7 } : id === "failed" ? { ehpPct: -1 } : {},
        ),
      ),
      policy,
    );
  const sparse = run().find((row) => row.id === "offer");
  assert.deepEqual(sparse?.quote, { count: 2, median: null, maxSuggestedPrice: null });
  assert.equal(sparse?.buy, false);
  listings.push(listing("c", 24));
  const rows = run();
  const offer = rows.find((row) => row.id === "offer");
  assert.deepEqual(offer?.quote, { count: 3, median: 20, maxSuggestedPrice: 18 });
  assert.equal(offer?.buy, true);
  assert.deepEqual(
    rows
      .filter((row) => row.buy)
      .slice(0, 2)
      .map((row) => row.id),
    ["same", "offer"],
  );
  assert.equal(offer.goldFee, 3000);
  assert.equal(rows.find((row) => row.id === "b")?.buy, false);
  assert.ok(!JSON.stringify(rows).includes("seller-"));
});
