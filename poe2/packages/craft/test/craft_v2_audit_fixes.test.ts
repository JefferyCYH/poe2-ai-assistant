// SPDX-License-Identifier: GPL-3.0-only
/**
 * Regression tests for the audit fixes landed on top of the craft-v2 hardening PR:
 * boss-omen base gating, shared catalyst scalars/refill cost, normalised Abyss Mark
 * distributions, and weight-provenance (not hit-certainty) confidence labels.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AppError } from "@pob4agents/core";
import {
  bossOmenAllowedOnBaseSlug,
  CATALYSING_EXALT_WEIGHT_PER_QUALITY,
  CATALYSING_EXALT_WEIGHT_PER_QUALITY_ABOVE_CAP,
  CATALYSING_QUALITY_BASE_CAP,
  CraftSspV2Solver,
  catalysingModWeight,
  catalysingWeightScalar,
  computeNextStepOutcomes,
  createCraftingState,
  DEFAULT_CATALYST_REFILL_COST_EX,
  DEFAULT_V2_GATE_CONFIG,
  PriceBook,
  resolveGoalSet,
} from "../src/index.js";
import { synthesizeHyperedgeActions } from "../src/ssp_v2/hypergraph_actions.js";
import { compileJackpotPoolForBase } from "../src/ssp_v2/jackpot_whitelist.js";
import { OrderBookPriceModel } from "../src/ssp_v2/orderbook_prices.js";
import { V2PoolCache } from "../src/ssp_v2/pool_cache.js";
import { isUnitDistribution } from "../src/ssp_v2/pool_transitions.js";
import { createFreshV2State } from "../src/ssp_v2/state_codec.js";
import type { SspV2State } from "../src/ssp_v2/types.js";
import { loadRealEngine } from "./ssot_fixture_loader.js";

function bossOmenCacheFor(baseName: string, want: string): V2PoolCache {
  const engine = loadRealEngine();
  const base = engine.resolveBase(baseName);
  const goal = resolveGoalSet(engine, base.poe2dbSlug, 82, { mustHave: [want] }).resolved;
  const priceModel = new OrderBookPriceModel(PriceBook.build(), null);
  const jackpot = compileJackpotPoolForBase(null, false, base.poe2dbSlug, [], goal.allTargets);
  return new V2PoolCache(engine, base, 82, goal, priceModel, jackpot);
}

describe("craft v2 audit fixes: boss omen base legality", () => {
  const engine = loadRealEngine();

  it("only legalises the boss omens on weapon/jewellery bases (Sceptres excluded: no boss pool)", () => {
    for (const slug of [
      "Bows",
      "Wands",
      "One_Hand_Swords",
      "Two_Hand_Maces",
      "Quarterstaves",
      "Crossbows",
      "Amulets",
      "Rings",
      "Belts",
      "Talismans",
    ]) {
      assert.equal(bossOmenAllowedOnBaseSlug(slug), true, `${slug} must accept boss omens`);
    }
    for (const slug of [
      "Body_Armours_str",
      "Body_Armours_int",
      "Helmets_str",
      "Gloves_dex",
      "Boots_int",
      "Shields_str",
      "Bucklers",
      "Foci",
      "Sceptres",
    ]) {
      assert.equal(bossOmenAllowedOnBaseSlug(slug), false, `${slug} must reject boss omens`);
    }
  });

  it("rejects Omen of the Liege on an armour base but keeps it legal on weapons and jewellery", () => {
    const armour = engine.resolveBase("Expert Keth Raiment");
    const bossMod = engine
      .getModTiers(armour.poe2dbSlug, "desecrated")
      .find((m) => m.bossTag === "amanamu");
    assert.ok(bossMod !== undefined, "Body armour desecrated pool still carries Amanamu mods");
    const armourState = createCraftingState(armour, 82, { rarity: "RARE" });
    assert.throws(
      () =>
        engine.evaluateAction(armourState, new Set([bossMod.modId]), "Ancient Rib", [
          "Omen of the Liege",
        ]),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "POE2-INVALID-ARGS" &&
        /Weapon or Jewellery/.test(err.message),
      "Armour + boss omen must be rejected as POE2-INVALID-ARGS",
    );

    const ring = engine.resolveBase("Amethyst Ring");
    const ringState = createCraftingState(ring, 82, { rarity: "RARE" });
    const ringBoss = engine
      .getModTiers("Rings", "desecrated")
      .filter((m) => m.bossTag === "amanamu" && m.affixSide === "prefix");
    const first = ringBoss[0];
    assert.ok(first !== undefined);
    const ev = engine.evaluateAction(ringState, new Set([first.modId]), "Ancient Collarbone", [
      "Omen of the Liege",
    ]);
    assert.ok(ev.hitProbability > 0, "Jewellery + boss omen stays legal");

    const bow = engine.resolveBase("Adherent Bow");
    const bowState = createCraftingState(bow, 82, { rarity: "RARE" });
    const bowBoss = engine.getModTiers("Bows", "desecrated").find((m) => m.bossTag === "amanamu");
    assert.ok(bowBoss !== undefined);
    const bowEv = engine.evaluateAction(bowState, new Set([bowBoss.modId]), "Ancient Jawbone", [
      "Omen of the Liege",
    ]);
    assert.ok(bowEv.hitProbability > 0, "Weapon + boss omen stays legal");
  });

  it("never surfaces a boss omen hyperedge on an armour base, and keeps it on jewellery", () => {
    const armourCache = bossOmenCacheFor("Expert Keth Raiment", "of Amanamu");
    assert.equal(armourCache.relevantBossOmens.length, 0);

    const ringCache = bossOmenCacheFor("Amethyst Ring", "of Amanamu");
    assert.ok(ringCache.relevantBossOmens.length >= 1);
    assert.ok(
      ringCache.relevantBossOmens.some((b) => b.omenName === "Omen of the Liege"),
      "Amethyst Ring Amanamu targets must map to Omen of the Liege",
    );
  });
});

describe("craft v2 audit fixes: catalyst scalars & refill cost", () => {
  const engine = loadRealEngine();
  const pb = PriceBook.build();

  it("keeps one piecewise catalyst weight scalar for engine and ssp_v2", () => {
    // Source: Craft of Exile live PoE 2 0.5.5.5 `packages/files/package_poe2.js` --
    // `exaltedParams` (~byte 507825) branches on `gameConstants.maximumDefaultQuality` (20):
    // `1 + 0.2*q` at or below the cap, `1 + 0.2*20 + 0.12*(q-20)` above it; `getModulationForTags`
    // (~byte 96494) applies it to matching-tag weights. CoE's live run gives x1.0 / x5.0 / x7.4.
    assert.equal(CATALYSING_EXALT_WEIGHT_PER_QUALITY, 0.2);
    assert.equal(CATALYSING_EXALT_WEIGHT_PER_QUALITY_ABOVE_CAP, 0.12);
    assert.equal(CATALYSING_QUALITY_BASE_CAP, 20);
    assert.equal(catalysingWeightScalar(0), 1.0);
    assert.equal(catalysingWeightScalar(20), 5.0);
    assert.equal(catalysingWeightScalar(21), 5.12);
    assert.equal(catalysingWeightScalar(30), 6.2);
    assert.equal(catalysingWeightScalar(40), 7.4);
    assert.equal(catalysingWeightScalar(50), 8.6);
    assert.equal(catalysingModWeight(1000, 20), 5000);
    assert.equal(catalysingModWeight(1000, 40), 7400);
    assert.equal(catalysingModWeight(1000, 0), 1000);

    // `craft odds` (engine) and the v2 cache must agree on the boosted weight.
    const ring = engine.resolveBase("Amethyst Ring");
    const castIds = engine.resolveTarget("Rings", "T1 Cast Speed", 82).matchingModIds;
    const state = createCraftingState(ring, 82, {
      rarity: "RARE",
      quality: 20,
      catalystTag: "caster",
    });
    const plain = createCraftingState(ring, 82, { rarity: "RARE", quality: 0 });
    const evBoosted = engine.evaluateAction(state, castIds, "Exalted Orb", [
      "Omen of Catalysing Exaltation",
    ]);
    const evPlain = engine.evaluateAction(plain, castIds, "Exalted Orb", [
      "Omen of Catalysing Exaltation",
    ]);
    assert.equal(evBoosted.targetWeight, evPlain.targetWeight * 5);
  });

  it("labels catalyst-dependent odds as empirical_estimate and charges the default refill cost", () => {
    const ring = engine.resolveBase("Amethyst Ring");
    const goal = resolveGoalSet(engine, ring.poe2dbSlug, 82, {
      mustHave: ["T1 maximum Mana", "T1 Cast Speed"],
    }).resolved;
    const priceModel = new OrderBookPriceModel(pb, null);
    const jackpot = compileJackpotPoolForBase(null, false, ring.poe2dbSlug, [], goal.allTargets);

    const defaultCache = new V2PoolCache(engine, ring, 82, goal, priceModel, jackpot);
    assert.equal(defaultCache.catalystRefillCostEx, DEFAULT_CATALYST_REFILL_COST_EX);

    const cheapCache = new V2PoolCache(engine, ring, 82, goal, priceModel, jackpot, {
      catalystRefillCostEx: 3.5,
    });

    const rare: SspV2State = {
      rarity: "RARE",
      hitMask: 0b1,
      nPref: 1,
      nSuff: 1,
      whittleState: 0,
      sideWhittleMask: 0,
      heavyPad: false,
      hasCrafted: false,
      hasAbyssMark: false,
      hasDesecrated: false,
      desecratedJunkSide: null,
      fracturedTargetIdx: -1,
    };
    const fresh = createFreshV2State();
    const findCatalysing = (cache: V2PoolCache) =>
      synthesizeHyperedgeActions(rare, fresh, cache, 5, DEFAULT_V2_GATE_CONFIG).actions.find((a) =>
        a.omens.includes("Omen of Catalysing Exaltation"),
      );

    const defAction = findCatalysing(defaultCache);
    assert.ok(
      defAction !== undefined,
      "Catalysing Exaltation must be synthesized on a caster ring",
    );
    assert.equal(defAction.confidence, "empirical_estimate");

    const lever = engine.resolveLever(defAction.leverName);
    const omenEntries = defAction.omens.map((o) => engine.resolveLever(o));
    const rawCurrency = pb.actionCost(lever, omenEntries);
    assert.ok(
      Math.abs(defAction.currencyCostEx - rawCurrency - DEFAULT_CATALYST_REFILL_COST_EX) < 1e-9,
      `default refill cost must be charged once, got ${defAction.currencyCostEx} vs ${rawCurrency}`,
    );

    const cheapAction = findCatalysing(cheapCache);
    assert.ok(cheapAction !== undefined);
    assert.ok(
      Math.abs(cheapAction.currencyCostEx - rawCurrency - 3.5) < 1e-9,
      "overridden refill cost must replace the hardcoded 8 Ex",
    );
  });
});

describe("craft v2 audit fixes: distributions & confidence semantics", () => {
  const engine = loadRealEngine();

  it("flags a short transition distribution instead of rescaling it", () => {
    const fresh = createFreshV2State();
    assert.equal(isUnitDistribution([[fresh, 1.0]]), true);
    assert.equal(isUnitDistribution([[fresh, 0.6]]), false);
    assert.equal(isUnitDistribution([]), false);
  });

  it("only emits normalised Essence of the Abyss Phase A distributions", () => {
    const ring = engine.resolveBase("Amethyst Ring");
    const goal = resolveGoalSet(engine, ring.poe2dbSlug, 82, {
      mustHave: ["T1 maximum Mana", "T1 Cast Speed"],
    }).resolved;
    const priceModel = new OrderBookPriceModel(PriceBook.build(), null);
    const jackpot = compileJackpotPoolForBase(null, false, ring.poe2dbSlug, [], goal.allTargets);
    const cache = new V2PoolCache(engine, ring, 82, goal, priceModel, jackpot);
    const fresh = createFreshV2State();
    const fiveMod: SspV2State = {
      rarity: "RARE",
      hitMask: 0b11,
      nPref: 3,
      nSuff: 2,
      whittleState: 3,
      sideWhittleMask: 0,
      heavyPad: false,
      hasCrafted: false,
      hasAbyssMark: false,
      hasDesecrated: false,
      desecratedJunkSide: null,
      fracturedTargetIdx: -1,
    };
    const abyss = synthesizeHyperedgeActions(
      fiveMod,
      fresh,
      cache,
      5,
      DEFAULT_V2_GATE_CONFIG,
    ).actions.filter((a) => a.leverName === "Essence of the Abyss");
    assert.ok(abyss.length >= 1, "Essence of the Abyss Phase A must be available on a 5-mod rare");
    for (const act of abyss) {
      assert.equal(isUnitDistribution(act.transitions), true, `${act.note} must sum to 1`);
    }
  });

  it("reports weight provenance, not boss-slot certainty, as confidence", () => {
    const ring = engine.resolveBase("Amethyst Ring");
    const ringState = createCraftingState(ring, 82, { rarity: "RARE" });
    const report = computeNextStepOutcomes(engine, ringState, {
      leverName: "Ancient Collarbone",
      omens: ["Omen of the Sovereign"],
    });
    assert.equal(
      report.weightConfidence,
      "empirical_estimate",
      "desecrated weights are community estimates, so a boss omen can never be exact_deterministic",
    );
    assert.equal(
      report.deterministicBossSlotModId,
      null,
      "Rings carry several Ulaman mods, so the guaranteed slot is not a single known mod",
    );
    assert.ok(report.probabilitySum > 0);
  });

  it("keeps plan-v2 solving with the shared catalyst scalar and refill cost", () => {
    const solver = new CraftSspV2Solver(engine);
    const plan = solver.planCraftV2("Amethyst Ring", 82, {
      mustHave: ["T1 maximum Mana", "T1 Cast Speed"],
    });
    assert.equal(plan.ok, true);
    assert.ok(plan.graphStats.forwardReachableCount > 0);
  });
});
