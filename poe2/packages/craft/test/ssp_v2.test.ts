// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  CraftSspV2Solver,
  craftingModFromEntry,
  createCraftingState,
  DEFAULT_V2_GATE_CONFIG,
  inspectItemText,
  PriceBook,
  parseJackpotWhitelistDoc,
  resolveGoalSet,
} from "../src/index.js";
import { evaluateAffineMetric } from "../src/ssp_v2/affine_eval.js";
import { computeJackpotNetRestartCost } from "../src/ssp_v2/jackpot_whitelist.js";
import { OrderBookPriceModel } from "../src/ssp_v2/orderbook_prices.js";
import {
  craftingStateToV2State,
  createFreshV2State,
  decodeV2State,
  encodeV2State,
  isGoalSatisfiedV2,
} from "../src/ssp_v2/state_codec.js";
import type { SspV2State } from "../src/ssp_v2/types.js";
import { findRepoRoot, loadRealEngine } from "./ssot_fixture_loader.js";

function loadSsotJackpotDoc() {
  const fp = path.join(findRepoRoot(), "assets", "data", "craft_jackpot_whitelist.json");
  const raw: unknown = JSON.parse(readFileSync(fp, "utf8"));
  const parsed = parseJackpotWhitelistDoc(raw);
  assert.equal(parsed.ok, true, "SSOT craft_jackpot_whitelist.json must parse cleanly");
  return parsed.value;
}

describe("@pob4agents/craft ssp_v2 standalone alternative engine", () => {
  it("round-trips 29-bit state encoding losslessly across all fields (incl. sideWhittleMask, hasAbyssMark, fracturedTargetIdx & desecratedJunkSide)", () => {
    const sample: SspV2State = {
      rarity: "RARE",
      hitMask: 0b10110101,
      nPref: 3,
      nSuff: 2,
      whittleState: 2,
      sideWhittleMask: 0b10,
      heavyPad: true,
      hasCrafted: true,
      hasAbyssMark: true,
      hasDesecrated: true,
      desecratedJunkSide: "suffix",
      fracturedTargetIdx: 5,
    };
    const code = encodeV2State(sample);
    assert.ok(code >= 0 && code < 1 << 29);
    assert.deepEqual(decodeV2State(code), sample);
    assert.equal(encodeV2State(createFreshV2State()), 0);
  });

  it("parses SSOT craft_jackpot_whitelist.json (classification-only v2) and enforces positive net restart floor", () => {
    const doc = loadSsotJackpotDoc();
    assert.equal(doc.schemaVersion, 2);
    assert.ok(doc.entries.length >= 5);
    assert.equal(doc.defaultResaleHaircut, 1.0);
    assert.equal(doc.minNetRestartCostEx, 0.05);
    assert.ok(
      doc.entries.every((e) => e.estimatedResaleEx === undefined),
      "SSOT craft_jackpot_whitelist.json must remain classification-only with zero hardcoded prices",
    );
    // Resale far exceeds base cost -> clamped strictly above 0 to forbid negative cycles
    const clamped = computeJackpotNetRestartCost(2.0, 200.0, 0.85, 0.05);
    assert.equal(clamped, 0.05);
  });

  it("computes whittleState accurately from concrete mod requiredLevels", () => {
    const engine = loadRealEngine();
    const base = engine.resolveBase("Attuned Wand");
    const mods = engine.getModTiers(base.poe2dbSlug, "normal");
    const { resolved } = resolveGoalSet(engine, base.poe2dbSlug, 82, {
      mustHave: ["T1 Spell Damage"],
    });
    const targetMod = mods.find((m) => resolved.allTargets[0]?.matchingModIds.has(m.modId));
    assert.ok(targetMod !== undefined);
    const lowJunk = mods.find(
      (m) =>
        !resolved.allTargets[0]?.matchingModIds.has(m.modId) &&
        m.requiredLevel < targetMod.requiredLevel,
    );
    const highJunk = mods.find(
      (m) =>
        !resolved.allTargets[0]?.matchingModIds.has(m.modId) &&
        m.requiredLevel > targetMod.requiredLevel,
    );
    assert.ok(lowJunk !== undefined);

    const safeState = createCraftingState(base, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(targetMod), craftingModFromEntry(lowJunk)],
    });
    assert.equal(craftingStateToV2State(safeState, resolved).whittleState, 1);

    if (highJunk !== undefined) {
      const brickState = createCraftingState(base, 82, {
        rarity: "RARE",
        mods: [craftingModFromEntry(targetMod), craftingModFromEntry(highJunk)],
      });
      assert.equal(craftingStateToV2State(brickState, resolved).whittleState, 3);
    }
  });

  it("solves multi-route plan with bidirectional pruning, Top-3 gate exemption & explicit risk badges", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const report = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage", "T2 Cast Speed"] },
      { nSims: 120, seed: 42 },
    );

    assert.equal(report.ok, true);
    assert.equal(report.engine, "ssp_v2");
    assert.deepEqual(report.gateConfig, DEFAULT_V2_GATE_CONFIG);
    assert.equal(report.routes.length, 3);
    assert.deepEqual(
      report.routes.map((r) => r.profileId),
      ["safe_steady", "min_cost", "min_clicks"],
    );
    assert.ok(report.graphStats.intersectionStateCount > 0);
    assert.ok(report.graphStats.intersectionStateCount <= report.graphStats.forwardReachableCount);

    const minCost = report.routes.find((r) => r.profileId === "min_cost");
    const minClicks = report.routes.find((r) => r.profileId === "min_clicks");
    assert.ok(minCost !== undefined && minClicks !== undefined);
    assert.ok(Number.isFinite(minCost.expectedCostEx) && minCost.expectedCostEx > 0);
    assert.ok(minCost.policySteps.length > 0);
    assert.ok(minClicks.expectedClicks <= minCost.expectedClicks + 1.0);
  });

  it("supports flexible GoalSet (N-of-K) reducing expected cost versus strict conjunction", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const strictPlan = solver.planCraftV2(
      "Sapphire Ring",
      82,
      { mustHave: ["T2 maximum Life", "T2 Fire Resistance", "T2 Cold Resistance"] },
      { nSims: 80, seed: 7 },
    );
    const flexPlan = solver.planCraftV2(
      "Sapphire Ring",
      82,
      {
        mustHave: ["T2 maximum Life"],
        flexibleGroups: [
          {
            candidates: ["T2 Fire Resistance", "T2 Cold Resistance", "T2 Lightning Resistance"],
            minCount: 1,
          },
        ],
      },
      { nSims: 80, seed: 7 },
    );

    assert.equal(flexPlan.flexibleGoalsSummary.length, 1);
    const strictMin = strictPlan.routes.find((r) => r.profileId === "min_cost");
    const flexMin = flexPlan.routes.find((r) => r.profileId === "min_cost");
    assert.ok(strictMin !== undefined && flexMin !== undefined);
    assert.ok(
      flexMin.expectedCostEx < strictMin.expectedCostEx,
      `Expected flex cost (${flexMin.expectedCostEx}) < strict cost (${strictMin.expectedCostEx})`,
    );

    const { resolved } = resolveGoalSet(engine, "Rings", 82, {
      mustHave: ["T2 maximum Life"],
      flexibleGroups: [{ candidates: ["T2 Fire Resistance", "T2 Cold Resistance"], minCount: 1 }],
    });
    assert.equal(isGoalSatisfiedV2(0b001, resolved), false);
    assert.equal(isGoalSatisfiedV2(0b011, resolved), true);
    assert.equal(isGoalSatisfiedV2(0b101, resolved), true);
  });

  it("applies finisher brick multiplier, stock-depth slippage, and jackpot liquidation cleanly", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const jackpotDoc = loadSsotJackpotDoc();

    const basePlan = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage"] },
      { baseCostEx: 3.0, nSims: 100, seed: 11 },
    );
    const finisherPlan = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage"] },
      {
        baseCostEx: 3.0,
        finisher: {
          divineRollHitProb: 0.5,
          finalCorruptSuccessProb: 0.5,
          finalCorruptCostEx: 1.0,
          label: "Vaal +1 Socket",
        },
        nSims: 100,
        seed: 11,
      },
    );
    const jpBasePlan = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage"] },
      { baseCostEx: 15.0, nSims: 100, seed: 11 },
    );
    const jpOverride: Record<string, number> = {};
    for (const entry of jackpotDoc.entries) {
      jpOverride[entry.id] = 40;
    }
    const jackpotPlan = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage"] },
      {
        baseCostEx: 15.0,
        jackpotWhitelist: jackpotDoc,
        jackpotResaleOverridesEx: jpOverride,
        enableJackpot: true,
        nSims: 100,
        seed: 11,
      },
    );

    const baseMin = basePlan.routes.find((r) => r.profileId === "min_cost");
    const finMin = finisherPlan.routes.find((r) => r.profileId === "min_cost");
    const jpBaseMin = jpBasePlan.routes.find((r) => r.profileId === "min_cost");
    const jpMin = jackpotPlan.routes.find((r) => r.profileId === "min_cost");
    assert.ok(
      baseMin !== undefined &&
        finMin !== undefined &&
        jpBaseMin !== undefined &&
        jpMin !== undefined,
    );
    assert.ok(
      finMin.expectedCostEx > baseMin.expectedCostEx * 1.5,
      `Finisher cost (${finMin.expectedCostEx}) should reflect brick+divine cost`,
    );
    assert.equal(finisherPlan.finisherApplied, true);
    assert.ok(
      finMin.riskSummary.some((b) => b.code === "FINISHER_BRICK_RISK"),
      "Finisher route should emit FINISHER_BRICK_RISK badge",
    );
    assert.equal(jackpotPlan.jackpotEnabled, true);
    assert.ok(
      jpMin.expectedCostEx < jpBaseMin.expectedCostEx,
      `Jackpot offset (${jpMin.expectedCostEx}) must reduce cost vs no-jackpot baseline (${jpBaseMin.expectedCostEx})`,
    );

    const pb = PriceBook.build();
    const model = new OrderBookPriceModel(pb, null, 3);
    const scarce = model.effectiveBaseCost(5.0, 20);
    assert.equal(scarce.stockTight, true);
    assert.ok(scarce.unitCostEx > 5.0);
  });

  it("converges internal fractured-base loops so analytical expectation matches Monte-Carlo replay", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    const base = engine.resolveBase("Ancestral Tiara");
    const mods = engine.getModTiers(base.poe2dbSlug, "normal");
    const flatEs = mods.find(
      (m) => m.displayTier === 1 && m.statText.includes("to maximum Energy Shield"),
    );
    assert.ok(flatEs !== undefined);
    const fracStart = createCraftingState(base, 82, {
      rarity: "RARE",
      mods: [craftingModFromEntry(flatEs, { fractured: true })],
    });
    const plan = solver.planCraftV2(
      base,
      82,
      {
        mustHave: ["T1 maximum Energy Shield", "T1 increased Energy Shield", "T1 Fire Resistance"],
      },
      { startingState: fracStart, nSims: 300, seed: 42 },
    );
    const minCost = plan.routes.find((r) => r.profileId === "min_cost");
    assert.ok(minCost !== undefined && minCost.p50CostEx !== null && minCost.p95CostEx !== null);
    // Analytical expectation must stay consistent with Monte-Carlo envelope (no 9x truncation drift)
    assert.ok(
      minCost.p50CostEx <= minCost.expectedCostEx * 1.5 &&
        minCost.expectedCostEx <= minCost.p95CostEx * 1.5,
      `Expected (${minCost.expectedCostEx}) must sit within MC envelope [P50/1.5=${(minCost.p50CostEx / 1.5).toFixed(1)}, 1.5*P95=${(minCost.p95CostEx * 1.5).toFixed(1)}]`,
    );
  });

  it("preserves 0% tactical prep (Augment prefix sacrifice) via Pareto pruning and satisfies Lagrangian gate", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);

    // 1. Tactical prep preservation on Soaring Spear: 0.05 Ex Augment preps sacrifice prefix for Alloy
    const spear = solver.planCraftV2(
      "Soaring Spear",
      82,
      {
        mustHave: [
          "T1 increased Attack Speed",
          "T1 Physical Damage as Mana",
          "T1 effect of Socketed Augment Items",
        ],
      },
      { nSims: 120, seed: 42 },
    );
    const spearMin = spear.routes.find((r) => r.profileId === "min_cost");
    const spearSafe = spear.routes.find((r) => r.profileId === "safe_steady");
    const spearClicks = spear.routes.find((r) => r.profileId === "min_clicks");
    assert.ok(spearMin !== undefined && spearSafe !== undefined && spearClicks !== undefined);
    assert.ok(
      spearMin.policySteps.some(
        (s) =>
          s.hitProbability === 0 &&
          (s.action.includes("Augmentation") || s.action.includes("Exalted")),
      ),
      "Exact dominance pruning must preserve 0% tactical sacrifice prefix-prep step (Augment/Exalt)",
    );
    // Fix B + Two-tier gate: Soaring Spear is infeasible under Best (<=30/<=150),
    // so 2D Lagrangian safe_steady auto-falls back to Secondary (<=100/<=1000) without being dominated by min_clicks
    assert.ok(
      spearSafe.expectedCostEx <= spearClicks.expectedCostEx * 1.01,
      `Secondary-tier safe_steady (${spearSafe.expectedCostEx}) must not blow past min_clicks (${spearClicks.expectedCostEx})`,
    );
    assert.equal(
      spearSafe.gateTier,
      "secondary",
      "Soaring Spear should fall back cleanly to Secondary gate (<=100 restarts / <=1000 clicks)",
    );
    assert.ok(spearSafe.expectedRestarts <= 100.01 && spearSafe.expectedClicks <= 1000.01);
    assert.ok(
      spearSafe.gateNotes.some((n) => n.includes("次佳门控")),
      "Secondary-tier fallback must explicitly disclose tier switch",
    );

    // Alloy isolation: Extra Cold Damage on Foci must NOT match plain normal IncreasedCastSpeed5
    const alloyGoal = resolveGoalSet(engine, "Foci", 83, {
      mustHave: ["Extra Cold Damage"],
    }).resolved;
    const alloySpec = alloyGoal.allTargets[0];
    assert.ok(alloySpec !== undefined);
    assert.equal(alloySpec.matchingModIds.has("IncreasedCastSpeed5"), false);
    assert.equal(
      alloySpec.matchingModIds.has("AlloyCastSpeedDamageAsExtraColdHybridOneHand1"),
      true,
    );

    // CastSpeedJewellery is calibrated per ladder via weights_overrides.json (ring 1000 / amulet 800)
    const ammyCast = engine
      .getModTiers("Amulets", "normal")
      .find((m) => m.modId === "CastSpeedJewellery6");
    assert.ok(ammyCast !== undefined && ammyCast.weight === 800);

    // Extreme low-weight warning + no improper-cycle trap on remaining w=1 placeholder (Quivers AdditionalArrow)
    const quiverLowW = solver.planCraftV2(
      "Broadhead Quiver",
      82,
      { mustHave: ["Additional Arrow"] },
      { nSims: 60, seed: 42 },
    );
    assert.ok(
      quiverLowW.warnings.some((w) => w.includes("[EXTREME_LOW_WEIGHT]")),
      "Quivers AdditionalArrow w=1 placeholder must emit [EXTREME_LOW_WEIGHT] warning",
    );

    // Fix A: Fractured target Tiara must verdict "craft" (same-profile comparison, not cross-profile stop_loss_restart)
    const fracTiara = inspectItemText(
      [
        "Rarity: Rare",
        "Fractured Tiara Base",
        "Ancestral Tiara",
        "--------",
        "Item Level: 82",
        "--------",
        "+72 to maximum Energy Shield (fractured)",
      ].join("\n"),
      engine,
    ).state;
    const tiaraFlex = solver.planCraftV2(
      "Ancestral Tiara",
      82,
      {
        mustHave: ["T1 maximum Energy Shield", "T1 increased Energy Shield"],
        flexibleGroups: [
          {
            candidates: ["T1 Fire Resistance", "T1 Cold Resistance", "T1 Lightning Resistance"],
            minCount: 2,
          },
        ],
      },
      { startingState: fracTiara, nSims: 120, seed: 42 },
    );
    assert.equal(
      tiaraFlex.verdict,
      "craft",
      "Fractured target base must not false-positive stop_loss_restart via cross-profile comparison",
    );

    // 2. Lagrangian ergonomic gate automatically steers Daggerfoot Shoes inside <=30 restarts & <=150 clicks
    const boots = solver.planCraftV2(
      "Daggerfoot Shoes",
      81,
      {
        mustHave: [
          "T1 Evasion and Energy Shield",
          "T1 Deflection Rating",
          "T1 Rarity of Items found",
        ],
      },
      { nSims: 120, seed: 42 },
    );
    const safe = boots.routes.find((r) => r.profileId === "safe_steady");
    const minClicks = boots.routes.find((r) => r.profileId === "min_clicks");
    assert.ok(safe !== undefined && minClicks !== undefined);
    assert.equal(
      safe.exceedsHumanGate,
      false,
      "Lagrangian search should satisfy <=30 restarts & <=150 clicks",
    );
    assert.ok(safe.expectedRestarts <= 30.01 && safe.expectedClicks <= 150.01);
    assert.ok(
      safe.expectedCostEx < minClicks.expectedCostEx,
      `Lagrangian sweet-spot (${safe.expectedCostEx}) should beat extreme min_clicks (${minClicks.expectedCostEx})`,
    );

    // 3. Base-stock equilibrium + [STOCK_TIGHT] risk badge + stock-aware safe_steady cap
    const scarceBoots = solver.planCraftV2(
      "Daggerfoot Shoes",
      81,
      {
        mustHave: [
          "T1 Evasion and Energy Shield",
          "T1 Deflection Rating",
          "T1 Rarity of Items found",
        ],
      },
      { baseCostEx: 10, baseStockCount: 10, nSims: 80, seed: 42 },
    );
    const scSafe = scarceBoots.routes.find((r) => r.profileId === "safe_steady");
    const scMin = scarceBoots.routes.find((r) => r.profileId === "min_cost");
    assert.ok(scSafe !== undefined && scMin !== undefined);
    assert.ok(
      scMin.expectedCostEx <= scSafe.expectedCostEx + 1e-2,
      `Equilibrium min_cost (${scMin.expectedCostEx}) must never exceed safe_steady (${scSafe.expectedCostEx})`,
    );
    assert.ok(
      scSafe.riskSummary.some((b) => b.code === "STOCK_TIGHT") ||
        scMin.riskSummary.some((b) => b.code === "STOCK_TIGHT"),
      "Scarce base stock must surface [STOCK_TIGHT] in route riskSummary",
    );
  });

  it("classifies Foci byproducts without discount and discounts cleanly under user resale override", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);
    // Expanded SSOT jackpot whitelist classifies Foci cleanly (0 discount) & activates on user override
    const focusJp = solver.planCraftV2(
      "Tasalian Focus",
      83,
      {
        mustHave: ["T1 maximum Energy Shield", "T1 increased Energy Shield"],
      },
      {
        baseCostEx: 15,
        jackpotWhitelist: loadSsotJackpotDoc(),
        enableJackpot: true,
        nSims: 60,
        seed: 42,
      },
    );
    assert.equal(focusJp.jackpotEnabled, true);
    assert.equal(focusJp.jackpotValuationSource, "classification_only");
    const focusJpUser = solver.planCraftV2(
      "Tasalian Focus",
      83,
      {
        mustHave: ["T1 maximum Energy Shield", "T1 increased Energy Shield"],
      },
      {
        baseCostEx: 15,
        jackpotWhitelist: loadSsotJackpotDoc(),
        jackpotResaleOverridesEx: { focus_t1_spell_crit_or_skills: 200 },
        enableJackpot: true,
        nSims: 60,
        seed: 42,
      },
    );
    assert.equal(focusJp.feasible, true);
    assert.equal(focusJpUser.feasible, true);
    assert.equal(focusJpUser.jackpotValuationSource, "user_assumption");
    const classRoute = focusJp.routes.find((r) => r.profileId === "min_cost");
    const userRoute = focusJpUser.routes.find((r) => r.profileId === "min_cost");
    assert.ok(
      classRoute !== undefined && userRoute !== undefined,
      "Both classification-only and user-assumed Foci plans must emit a min_cost route",
    );
    assert.ok(
      userRoute.expectedCostEx < classRoute.expectedCostEx,
      `User resale override on Foci (${userRoute.expectedCostEx}) must actually trigger jackpot transition discount vs classification-only (${classRoute.expectedCostEx})`,
    );
  });

  it("accounts for replacement base cost on corrupt brick, samples geometric Divine rolls, and evaluates default/custom fractured buyouts", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);

    // 1. High-cost white base (100 Ex) + 50% corrupt brick: exact 2x multiplier including replacement base
    const goals = {
      mustHave: [
        "T1 Evasion and Energy Shield",
        "T1 Deflection Rating",
        "T1 Rarity of Items found",
      ],
    };
    const noCorrupt = solver.planCraftV2("Daggerfoot Shoes", 81, goals, {
      baseCostEx: 100,
      nSims: 120,
      seed: 42,
    });
    const withCorrupt = solver.planCraftV2("Daggerfoot Shoes", 81, goals, {
      baseCostEx: 100,
      finisher: { finalCorruptSuccessProb: 0.5, finalCorruptCostEx: 10 },
      nSims: 120,
      seed: 42,
    });
    const mcBase = noCorrupt.routes.find((r) => r.profileId === "min_cost");
    const mcCorrupt = withCorrupt.routes.find((r) => r.profileId === "min_cost");
    assert.ok(mcBase !== undefined && mcCorrupt !== undefined);
    const expectedExact = (mcBase.expectedCostEx + 10) * 2;
    assert.ok(
      Math.abs(mcCorrupt.expectedCostEx - expectedExact) <= 1.0,
      `Corrupt min_cost (${mcCorrupt.expectedCostEx}) must match exact 2*(base+10)=${expectedExact} including 100 Ex replacement base`,
    );

    // 2. Geometric Divine roll MC sampling reflects spread across P50 -> P95 on an already-goal item
    const shoeBase = engine.resolveBase("Daggerfoot Shoes");
    const shoeMods = engine.getModTiers(shoeBase.poe2dbSlug, "normal");
    const t2Move = shoeMods.find(
      (m) => m.displayTier === 2 && m.statText.includes("increased Movement Speed"),
    );
    assert.ok(t2Move !== undefined);
    const doneShoes = createCraftingState(shoeBase, 81, {
      rarity: "RARE",
      mods: [craftingModFromEntry(t2Move)],
    });
    const withDivine = solver.planCraftV2(
      "Daggerfoot Shoes",
      81,
      { mustHave: ["T2 increased Movement Speed"] },
      {
        startingState: doneShoes,
        baseCostEx: 2,
        finisher: { divineRollHitProb: 0.25 },
        nSims: 400,
        seed: 42,
      },
    );
    const divMin = withDivine.routes.find((r) => r.profileId === "min_cost");
    assert.ok(divMin !== undefined && divMin.p50CostEx !== null && divMin.p95CostEx !== null);
    assert.equal(divMin.policySteps.length, 1);
    assert.equal(divMin.policySteps[0]?.stage, "GOAL -> FINISHER");
    assert.ok(
      divMin.p95CostEx - divMin.p50CostEx > 1000,
      `Geometric Divine sampling should widen P95-P50 spread (got P50=${divMin.p50CostEx}, P95=${divMin.p95CostEx})`,
    );

    // 3. Fractured buyout: default auto_rarest vs user_specified fractured target
    const focusGoals = {
      mustHave: [
        "T1 Spell Damage",
        "T1 maximum Energy Shield",
        "T1 increased Energy Shield",
        "+2 to Level of all Spell Skills",
      ],
    };
    const fracAuto = solver.planCraftV2("Tasalian Focus", 83, focusGoals, {
      buyPriceEx: 3500,
      fracturedBaseBuyoutEx: 400,
      nSims: 80,
      seed: 42,
    });
    assert.ok(fracAuto.fracturedComparison !== null);
    assert.equal(fracAuto.fracturedComparison.selectionMode, "auto_rarest");
    assert.equal(fracAuto.fracturedComparison.inGoalSet, true);
    assert.ok(fracAuto.buyVsCraft !== null);
    assert.ok(
      fracAuto.buyVsCraft.options.some((o) => o.strategy === "craft_from_fractured"),
      "buyVsCraft.options must include craft_from_fractured when fracturedBaseBuyoutEx > 0",
    );
    if (fracAuto.buyVsCraft.recommendation === "craft_from_fractured") {
      assert.equal(
        fracAuto.verdict,
        "craft",
        "verdict must be craft (not buy) when craft_from_fractured beats buy_finished",
      );
    }

    const fracCustom = solver.planCraftV2("Tasalian Focus", 83, focusGoals, {
      buyPriceEx: 3500,
      fracturedBaseBuyoutEx: 400,
      fracturedTarget: "T1 increased Energy Shield",
      nSims: 80,
      seed: 42,
    });
    assert.ok(fracCustom.fracturedComparison !== null);
    assert.equal(fracCustom.fracturedComparison.selectionMode, "user_specified");
    assert.equal(fracCustom.fracturedComparison.inGoalSet, true);
    assert.ok(fracCustom.fracturedComparison.targetLabel.includes("increased Energy Shield"));
  });

  it("marks cyclic lucky-branch playbooks incomplete, propagates improper policies, validates nSims & fractured tier range", () => {
    const engine = loadRealEngine();
    const solver = new CraftSspV2Solver(engine);

    // 1. Maintainer blocker: cyclic multi-click Wand T1 Spell Damage must NOT claim playbookComplete=true
    const wandT1 = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T1 increased Spell Damage"] },
      { nSims: 60, seed: 42 },
    );
    assert.equal(wandT1.feasible, true);
    for (const r of wandT1.routes) {
      assert.ok(r.expectedClicks > 5, `${r.profileId} should require many clicks`);
      assert.equal(
        r.playbookComplete,
        false,
        `${r.profileId} with ${r.expectedClicks} expected clicks must report playbookComplete=false`,
      );
    }

    // 2. Broader fractured quote (T2 Spell Damage) rejected for stricter T1 Spell Damage goal
    assert.throws(
      () =>
        solver.planCraftV2(
          "Attuned Wand",
          82,
          { mustHave: ["T1 Spell Damage"] },
          { fracturedBaseBuyoutEx: 20, fracturedTarget: "T2 Spell Damage", nSims: 40 },
        ),
      /档位范围宽于目标|tier/i,
    );

    // 3. Invalid nSims rejected before solve, and infeasible report sets recommendedProfile=null
    assert.throws(
      () =>
        solver.planCraftV2(
          "Attuned Wand",
          82,
          { mustHave: ["T2 Spell Damage"] },
          { nSims: Number.POSITIVE_INFINITY },
        ),
      /nSims/i,
    );
    const infeasible = solver.planCraftV2(
      "Attuned Wand",
      82,
      { mustHave: ["T2 Spell Damage"] },
      {
        excluded: [
          "Orb of Transmutation",
          "Greater Orb of Transmutation",
          "Perfect Orb of Transmutation",
        ],
        nSims: 40,
      },
    );
    assert.equal(infeasible.feasible, false);
    assert.equal(infeasible.recommendedProfile, null);

    // 4. Improper policy (0.0001 chance into closed non-goal loop) must yield AFFINE_INF_COST, not ~1e8
    const fresh = createFreshV2State();
    const dummyRaw = {
      kind: "lever" as const,
      leverName: "Test",
      omens: [],
      currencyCostEx: 1,
      baseCostEx: 1,
      freshReturnProb: 0,
      replacementReturnProb: 0,
      jackpotProb: 0,
      jackpotAvgResaleEx: 0,
      jackpotHaircut: 1,
      jackpotMinNetRestartEx: 0.05,
      transitions: [[fresh, 1]] as const,
      progressProb: 0,
      confidence: "exact_deterministic" as const,
      stockTight: false,
      stockWarning: null,
      whittleTieRisk: false,
      jackpotOffsetEx: 0,
      note: "",
    };
    const vals = evaluateAffineMetric(
      3,
      0,
      new Set([2]),
      [1],
      [
        {
          actionIdx: 0,
          raw: dummyRaw,
          optCost: 1,
          moneyCost: 1,
          clickCost: 1,
          transitions: [
            [2, 0.9999],
            [1, 0.0001],
          ],
        },
        {
          actionIdx: 0,
          raw: dummyRaw,
          optCost: 1,
          moneyCost: 1,
          clickCost: 1,
          transitions: [[1, 1.0]],
        },
        undefined,
      ],
      (a) => a.moneyCost,
      0,
      0,
      false,
    );
    assert.ok(
      (vals[0] ?? 0) >= 1e12,
      `0.0001 chance into closed non-goal loop must stay AFFINE_INF_COST, got ${vals[0]}`,
    );
  });
});
