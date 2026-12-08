// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "@pob4agents/core";
import {
  craftingModFromEntry,
  createCraftingState,
  DEFAULT_V2_GATE_CONFIG,
  exactBossOmenUnveilProb,
  exactTwoDrawAddProb,
  PriceBook,
  resolveGoalSet,
  selectBoneTierForIlvl,
  Xorshift64Star,
} from "../src/index.js";
import { synthesizeHyperedgeActions } from "../src/ssp_v2/hypergraph_actions.js";
import { compileJackpotPoolForBase } from "../src/ssp_v2/jackpot_whitelist.js";
import { OrderBookPriceModel } from "../src/ssp_v2/orderbook_prices.js";
import { boneFamilyForBaseSlug, V2PoolCache } from "../src/ssp_v2/pool_cache.js";
import { craftingStateToV2State, createFreshV2State } from "../src/ssp_v2/state_codec.js";
import type { SspV2State } from "../src/ssp_v2/types.js";
import { loadRealEngine } from "./ssot_fixture_loader.js";

describe("PoE2 craft hardening: omen validation, exact pool math, overrides & ssp_v2 hyperedges", () => {
  const engine = loadRealEngine();

  it("rejects incompatible, duplicate, and conflicting omens while allowing valid PoE2 multi-omen stacks", () => {
    const ring = engine.resolveBase("Amethyst Ring");
    const ringNormal = engine.getModTiers("Rings", "normal");
    const lifeMod = ringNormal.find((m) => m.familyId === "IncreasedLife" && m.displayTier === 1);
    const fireRes = ringNormal.find((m) => m.familyId === "FireResistance" && m.displayTier === 1);
    assert.ok(lifeMod && fireRes);
    const rareRing = createCraftingState(ring, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(lifeMod), craftingModFromEntry(fireRes)],
    });
    const targetIds = new Set([lifeMod.modId]);

    const badCases: ReadonlyArray<readonly [string, readonly string[], RegExp]> = [
      ["Chaos Orb", ["Omen of Sinistral Exaltation"], /Incompatible omen/i],
      ["Exalted Orb", ["Omen of Sinistral Erasure"], /Incompatible omen/i],
      [
        "Chaos Orb",
        ["Omen of Sinistral Erasure", "Omen of Dextral Erasure"],
        /Conflicting side omens/i,
      ],
      [
        "Ancient Collarbone",
        ["Omen of the Liege", "Omen of the Sovereign"],
        /Conflicting boss omens/i,
      ],
      [
        "Orb of Annulment",
        ["Omen of Light", "Omen of Sinistral Annulment"],
        /Conflicting annul omens/i,
      ],
      [
        "Exalted Orb",
        ["Omen of Sinistral Exaltation", "Omen of Sinistral Exaltation"],
        /Duplicate/i,
      ],
    ];
    for (const [leverName, omens, pattern] of badCases) {
      assert.throws(
        () => engine.evaluateAction(rareRing, targetIds, leverName, omens),
        (err: unknown) =>
          err instanceof AppError && err.code === "POE2-INVALID-ARGS" && pattern.test(err.message),
        `Expected POE2-INVALID-ARGS for ${leverName} + [${omens.join(", ")}]`,
      );
    }

    // Valid PoE2 multi-omen stacks must succeed cleanly
    const whittleErasure = engine.evaluateAction(rareRing, targetIds, "Chaos Orb", [
      "Omen of Whittling",
      "Omen of Sinistral Erasure",
    ]);
    assert.ok(whittleErasure.eligiblePoolWeight > 0);
    const bossNecroEcho = engine.evaluateAction(rareRing, targetIds, "Ancient Collarbone", [
      "Omen of the Sovereign",
      "Omen of Sinistral Necromancy",
      "Omen of Abyssal Echoes",
    ]);
    assert.ok(bossNecroEcho.eligiblePoolWeight > 0);
  });

  it("models Boss Omen 3-choice unveil as 1 guaranteed Boss slot + 2 combined-pool draws (never false 100%)", () => {
    const ring = engine.resolveBase("Amethyst Ring");
    const ulamanPrefixes = engine
      .getModTiers("Rings", "desecrated")
      .filter((m) => m.bossTag === "ulaman" && m.affixSide === "prefix");
    assert.ok(ulamanPrefixes.length >= 2, "Expected >=2 Ulaman prefix mods on Rings");
    const target = ulamanPrefixes[0];
    assert.ok(target !== undefined);

    const state = createCraftingState(ring, 82, { rarity: "RARE" });
    const targetIds = new Set([target.modId]);
    const ev = engine.evaluateAction(state, targetIds, "Ancient Collarbone", [
      "Omen of the Sovereign",
      "Omen of Sinistral Necromancy",
    ]);
    // With >=2 Ulaman prefix mods, guaranteeing 1 Boss slot gives 1/k + (1 - 1/k)*p2 < 1.0!
    assert.ok(
      ev.hitProbability > 1 / ulamanPrefixes.length - 1e-6 && ev.hitProbability < 0.99,
      `Expected Boss Omen prob strictly below 100%, got ${ev.hitProbability}`,
    );

    const combinedPool = engine.eligiblePool(state, {
      sourcePool: "desecrated_combined",
      targetRarity: "RARE",
      sideConstraint: "prefix",
      minModLevel: 40,
    });
    const bossPool = engine.eligiblePool(state, {
      sourcePool: "desecrated",
      targetRarity: "RARE",
      sideConstraint: "prefix",
      minModLevel: 40,
      bossTag: "ulaman",
    });
    const direct = exactBossOmenUnveilProb(bossPool, combinedPool, targetIds);
    assert.ok(Math.abs(ev.hitProbability - direct) < 1e-9);

    const rng = Xorshift64Star.fromSeed(77);
    const sampled = engine.sampleTransition(
      state,
      "Ancient Collarbone",
      ["Omen of the Sovereign", "Omen of Sinistral Necromancy"],
      targetIds,
      rng,
    );
    assert.equal(sampled.mods.length, 1);
    assert.equal(sampled.mods[0]?.isDesecrated, true);
  });

  it("matches Essence of the Abyss Mark side dynamically (prefix removal on 3-suffix item) and caps Greater Exaltation at 1 open slot", () => {
    const ring = engine.resolveBase("Amethyst Ring");
    const ringNormal = engine.getModTiers("Rings", "normal");
    const pick = (fam: string) => ringNormal.find((m) => m.familyId === fam && m.displayTier === 1);
    const life = pick("IncreasedLife");
    const mana = pick("IncreasedMana");
    const fire = pick("FireResistance");
    const cold = pick("ColdResistance");
    const light = pick("LightningResistance");
    assert.ok(life && mana && fire && cold && light);

    // 1P + 3S (suffixes FULL): Essence of the Abyss + Sinistral Crystallisation must succeed at 100% and place Mark on prefix
    const fullSuffRing = createCraftingState(ring, 82, {
      rarity: "RARE",
      mods: [
        craftingModFromEntry(life),
        craftingModFromEntry(fire),
        craftingModFromEntry(cold),
        craftingModFromEntry(light),
      ],
    });
    const evAbyss = engine.evaluateAction(fullSuffRing, new Set<string>(), "Essence of the Abyss", [
      "Omen of Sinistral Crystallisation",
    ]);
    assert.equal(evAbyss.hitProbability, 1.0);
    const sampledAbyss = engine.sampleTransition(
      fullSuffRing,
      "Essence of the Abyss",
      ["Omen of Sinistral Crystallisation"],
      new Set<string>(),
      Xorshift64Star.fromSeed(19),
    );
    const markMod = sampledAbyss.mods.find((m) => m.isAbyssMark);
    assert.ok(markMod !== undefined);
    assert.equal(markMod.affixSide, "prefix");
    assert.equal(
      sampledAbyss.mods.filter((m) => m.affixSide === "suffix").length,
      3,
      "Essence of the Abyss must never create a 4th suffix",
    );

    // Greater Exaltation on a 5-mod item (1 open prefix) must equal single-exalt probability
    const fiveModRing = createCraftingState(ring, 82, {
      rarity: "RARE",
      mods: [
        craftingModFromEntry(life),
        craftingModFromEntry(mana),
        craftingModFromEntry(fire),
        craftingModFromEntry(cold),
        craftingModFromEntry(light),
      ],
    });
    const fireDmgTarget = engine.resolveTarget(
      "Rings",
      "T1 Adds Fire Damage to Attacks",
      82,
    ).matchingModIds;
    const singleEx = engine.evaluateAction(fiveModRing, fireDmgTarget, "Exalted Orb");
    const greaterEx = engine.evaluateAction(fiveModRing, fireDmgTarget, "Exalted Orb", [
      "Omen of Greater Exaltation",
    ]);
    assert.ok(Math.abs(singleEx.hitProbability - greaterEx.hitProbability) < 1e-12);
    assert.match(greaterEx.notes, /capped_by_open_slots=1/);

    // On a 4-mod item (2 open prefixes), Greater Exaltation matches exactTwoDrawAddProb & sampler adds 2 mods
    const elig2 = engine.eligiblePool(fullSuffRing, { targetRarity: "RARE" });
    const greaterEx2 = engine.evaluateAction(fullSuffRing, fireDmgTarget, "Exalted Orb", [
      "Omen of Greater Exaltation",
    ]);
    const exact2 = exactTwoDrawAddProb(elig2, fireDmgTarget, 2, 0);
    assert.ok(Math.abs(greaterEx2.hitProbability - exact2) < 1e-12);
    assert.ok(greaterEx2.hitProbability > singleEx.hitProbability);
    const sampled2 = engine.sampleTransition(
      fullSuffRing,
      "Exalted Orb",
      ["Omen of Greater Exaltation"],
      fireDmgTarget,
      Xorshift64Star.fromSeed(23),
    );
    assert.equal(sampled2.mods.length, 6);
  });

  it("calibrates CastSpeedJewellery ladder weights per CoE data, downgrades remaining w=1 placeholders to unmeasured, supports Cranium/Vertebrae & Catalysing 1+0.20*Q", () => {
    // Craft of Exile PoE2 data: one weight per tier of the ladder -> 1000 on rings, 800 on amulets.
    const ringCast = engine
      .getModTiers("Rings", "normal")
      .filter((m) => m.familyId === "IncreasedCastSpeed");
    assert.equal(ringCast.length, 5);
    assert.ok(
      ringCast.every((m) => m.weight === 1000 && m.weightConfidence === "verified_community"),
    );
    const amuletCast = engine
      .getModTiers("Amulets", "normal")
      .filter((m) => m.familyId === "IncreasedCastSpeed");
    assert.equal(amuletCast.length, 6);
    assert.ok(
      amuletCast.every((m) => m.weight === 800 && m.weightConfidence === "verified_community"),
      "Amulet cast-speed ladder must not be flattened onto the ring 1000 weight",
    );

    const quiverArrows = engine
      .getModTiers("Quivers", "normal")
      .filter((m) => m.modId.startsWith("AdditionalArrowChanceQuiver"));
    assert.ok(quiverArrows.length >= 1);
    assert.ok(
      quiverArrows.every((m) => m.weight === 1 && m.weightConfidence === "unmeasured"),
      "Remaining drop_chance=1 placeholders without override must downgrade to unmeasured",
    );

    // Jewel & Waystone bones
    assert.equal(boneFamilyForBaseSlug("Ruby"), "Cranium");
    assert.equal(boneFamilyForBaseSlug("Waystones_top"), "Vertebrae");
    assert.equal(selectBoneTierForIlvl(82, "Cranium").name, "Preserved Cranium");
    assert.equal(selectBoneTierForIlvl(82, "Vertebrae").name, "Preserved Vertebrae");
    assert.equal(engine.resolveLever("Preserved Cranium").category, "bone");
    assert.equal(engine.resolveLever("Preserved Vertebrae").category, "bone");

    // Catalysing Exaltation: +20% weight per 1% quality (5x at 20%), plus inactive hint when quality=0
    const ring = engine.resolveBase("Amethyst Ring");
    const castIds = engine.resolveTarget("Rings", "T1 Cast Speed", 82).matchingModIds;
    const q0 = createCraftingState(ring, 82, { rarity: "RARE", quality: 0, catalystTag: null });
    const q20 = createCraftingState(ring, 82, {
      rarity: "RARE",
      quality: 20,
      catalystTag: "caster",
    });
    const ev0 = engine.evaluateAction(q0, castIds, "Exalted Orb", [
      "Omen of Catalysing Exaltation",
    ]);
    const ev20 = engine.evaluateAction(q20, castIds, "Exalted Orb", [
      "Omen of Catalysing Exaltation",
    ]);
    assert.match(ev0.notes, /catalyst_inactive/);
    assert.equal(ev20.targetWeight, ev0.targetWeight * 5);
    assert.ok(ev20.hitProbability > ev0.hitProbability * 3.5);
  });

  it("synthesizes Omen of Light reversible desecration, Necromancy+Echoes, Boss Omens, and Sinistral/Dextral Erasure in ssp_v2", () => {
    const ring = engine.resolveBase("Amethyst Ring");
    const ulamanPref = engine
      .getModTiers("Rings", "desecrated")
      .find((m) => m.bossTag === "ulaman" && m.affixSide === "prefix");
    assert.ok(ulamanPref !== undefined);

    const { resolved } = resolveGoalSet(engine, ring.poe2dbSlug, 82, {
      mustHave: [ulamanPref.statText, "T1 Cast Speed"],
    });
    const cache = new V2PoolCache(
      engine,
      ring,
      82,
      resolved,
      new OrderBookPriceModel(PriceBook.build()),
      compileJackpotPoolForBase(null, false, ring.poe2dbSlug, [], resolved.allTargets),
    );
    assert.ok(cache.relevantBossOmens.some((b) => b.omenName === "Omen of the Sovereign"));

    const fresh = createFreshV2State();
    // 1. Missed desecrated suffix -> Omen of Light deterministically clears it without touching hit targets
    const missedDesState: SspV2State = {
      rarity: "RARE",
      hitMask: 0b10, // T1 Cast Speed hit (suffix)
      nPref: 1, // 1 junk prefix
      nSuff: 2, // 1 target suffix + 1 junk desecrated suffix
      whittleState: 3,
      heavyPad: false,
      hasCrafted: false,
      hasDesecrated: true,
      desecratedJunkSide: "suffix",
      fracturedTargetIdx: -1,
    };
    const actsMissed = synthesizeHyperedgeActions(
      missedDesState,
      fresh,
      cache,
      5,
      DEFAULT_V2_GATE_CONFIG,
    ).actions;
    const lightAct = actsMissed.find(
      (a) => a.leverName === "Orb of Annulment" && a.omens.includes("Omen of Light"),
    );
    assert.ok(lightAct !== undefined, "Must synthesize Orb of Annulment + Omen of Light");
    assert.equal(lightAct.transitions.length, 1);
    const cleaned = lightAct.transitions[0]?.[0];
    assert.ok(cleaned !== undefined);
    assert.equal(cleaned.hasDesecrated, false);
    assert.equal(cleaned.desecratedJunkSide, null);
    assert.equal(cleaned.nSuff, 1);
    assert.equal(cleaned.hitMask, 0b10);

    // Also Sinistral Erasure must be synthesized to reroll junk prefix while protecting hit suffix!
    const sinErasure = actsMissed.find(
      (a) => a.leverName === "Chaos Orb" && a.omens.includes("Omen of Sinistral Erasure"),
    );
    assert.ok(sinErasure !== undefined, "Must synthesize Chaos Orb + Omen of Sinistral Erasure");
    assert.ok(
      sinErasure.transitions.every(([ns]) => (ns.hitMask & 0b10) === 0b10),
      "Sinistral Erasure must never remove hit suffix target",
    );

    // 2. Open prefix with unhit Ulaman target -> Boss Omen + Necromancy + Echoes combo synthesized
    const openState: SspV2State = {
      ...missedDesState,
      hasDesecrated: false,
      desecratedJunkSide: null,
      nSuff: 1,
    };
    const actsOpen = synthesizeHyperedgeActions(
      openState,
      fresh,
      cache,
      5,
      DEFAULT_V2_GATE_CONFIG,
    ).actions;
    assert.ok(
      actsOpen.some(
        (a) =>
          a.leverName === "Ancient Collarbone" &&
          a.omens.includes("Omen of the Sovereign") &&
          a.omens.includes("Omen of Sinistral Necromancy") &&
          a.omens.includes("Omen of Abyssal Echoes"),
      ),
      "Must synthesize Boss Omen + Sinistral Necromancy + Abyssal Echoes combo",
    );

    // 3. Concrete CraftingState with junk desecrated suffix maps to desecratedJunkSide="suffix"
    const fireRes = engine
      .getModTiers("Rings", "normal")
      .find((m) => m.familyId === "FireResistance" && m.displayTier === 1);
    assert.ok(fireRes !== undefined);
    const concrete = createCraftingState(ring, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(fireRes, { isDesecrated: true })],
    });
    const projected = craftingStateToV2State(concrete, resolved, cache.modWeightsById);
    assert.equal(projected.hasDesecrated, true);
    assert.equal(projected.desecratedJunkSide, "suffix");
  });
});
