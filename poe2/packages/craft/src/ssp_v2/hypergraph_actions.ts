// SPDX-License-Identifier: GPL-3.0-only
/**
 * CraftSolver v2 (`ssp_v2`) hyperedge action synthesis & adaptive Top-K probability gating.
 * Pure isomorphic module (0 node:* imports, 0 coupling to `mdp/*`).
 */

import {
  AUGMENT_ORB_FLOORS,
  REGAL_ORB_FLOORS,
  TRANSMUTE_ORB_FLOORS,
} from "../rules/version_rules.js";
import type { LeverEntry } from "../types.js";
import {
  calcProgressProb,
  computeActionExpectedMoneyCost,
  type HyperedgeAction,
  type PushLeverFn,
  pruneParetoDominatedActions,
  pushNormalAddWithOptionalLiquidation,
} from "./action_pruning.js";
import { computeJackpotNetRestartCost } from "./jackpot_whitelist.js";
import type { V2PoolCache } from "./pool_cache.js";
import {
  appendAnnulActions,
  appendRareExaltAndDesecrate,
  appendRarePerfectEssences,
  appendRareWhittleAndAnnul,
} from "./rare_actions.js";
import {
  appendAbyssMarkActions,
  appendCatalysingAndGreaterExalt,
  appendNormalAlchemyOpener,
  appendPerSideWhittleActions,
} from "./rare_advanced_actions.js";
import { encodeV2State } from "./state_codec.js";
import type { HumanGateConfig, SspV2State } from "./types.js";

export type { V2PoolCache } from "./pool_cache.js";
export { computeActionExpectedMoneyCost, type HyperedgeAction };

function appendMagicItemActions(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  pushLever: PushLeverFn,
): void {
  const { goalSet } = cache;
  const openP = st.nPref < 1;
  const openS = st.nSuff < 1;
  if (openP || openS) {
    for (const [lname, floor] of AUGMENT_ORB_FLOORS) {
      pushNormalAddWithOptionalLiquidation(
        st,
        freshState,
        cache,
        pushLever,
        lname,
        [],
        openP,
        openS,
        floor,
        "MAGIC",
      );
    }
  }
  const rareOpenP = st.nPref < cache.base.maxPrefixes;
  const rareOpenS = st.nSuff < cache.base.maxSuffixes;
  const regalVariants: ReadonlyArray<readonly [readonly string[], boolean, boolean]> = [
    [[], rareOpenP, rareOpenS],
    [["Omen of Sinistral Coronation"], rareOpenP, false],
    [["Omen of Dextral Coronation"], false, rareOpenS],
  ];
  for (const [lname, floor] of REGAL_ORB_FLOORS) {
    for (const [omens, op, os] of regalVariants) {
      if (!op && !os) continue;
      pushNormalAddWithOptionalLiquidation(
        st,
        freshState,
        cache,
        pushLever,
        lname,
        omens,
        op,
        os,
        floor,
        "RARE",
        "RARE",
      );
    }
  }
  if (!st.hasCrafted) {
    for (const [idx, essList] of cache.matchingEssences.entries()) {
      if ((st.hitMask & (1 << idx)) !== 0) continue;
      const isP = goalSet.allTargets[idx]?.affixSide === "prefix";
      if (isP ? !rareOpenP : !rareOpenS) continue;
      for (const ess of essList.slice(0, 2)) {
        const ns: SspV2State = {
          ...st,
          rarity: "RARE",
          hitMask: st.hitMask | (1 << idx),
          nPref: st.nPref + (isP ? 1 : 0),
          nSuff: st.nSuff + (isP ? 0 : 1),
          hasCrafted: true,
        };
        pushLever(ess.name, [], [[ns, 1.0]], "exact_deterministic");
      }
    }
  }
  if (st.nPref + st.nSuff > 0) {
    appendAnnulActions(st, cache, pushLever);
  }
}

export function synthesizeHyperedgeActions(
  st: SspV2State,
  freshState: SspV2State,
  cache: V2PoolCache,
  baseCostEx: number,
  _gate: HumanGateConfig,
): {
  readonly actions: HyperedgeAction[];
  readonly gatedOutCount: number;
  readonly usedFallbackExemption: boolean;
} {
  const raw: HyperedgeAction[] = [];
  const { goalSet, priceModel, jackpot } = cache;
  const freshCode = encodeV2State(freshState);
  const stCode = encodeV2State(st);

  const pushLever: PushLeverFn = (leverName, omens, trans, confidence, opts) => {
    if (trans.length === 0) return;
    const lv = cache.resolveLeverSafe(leverName);
    if (lv === null) return;
    const omEntries: LeverEntry[] = [];
    for (const o of omens) {
      const oe = cache.resolveLeverSafe(o);
      if (oe === null) return;
      omEntries.push(oe);
    }
    const price = priceModel.effectiveActionCost(lv, omEntries, 1);
    if (price === null) return;

    let freshReturnProb = 0;
    for (const [ns, p] of trans) {
      if (encodeV2State(ns) === freshCode) freshReturnProb += p;
    }
    const replacementReturnProb = Math.min(freshReturnProb, opts?.replacementReturnProb ?? 0);
    const jpProb = Math.min(replacementReturnProb, opts?.jackpotProb ?? 0);
    const jpResale = opts?.jackpotResaleEx ?? 0;
    const jpOutcomes = opts?.jackpotOutcomes;
    const safeBase = Math.max(0.1, baseCostEx);
    const nonJpReplace = Math.max(0, replacementReturnProb - jpProb);
    let jpOffset = 0;
    let jpCost = 0;
    if (jpOutcomes !== undefined && jpOutcomes.length > 0) {
      for (const [p, resale] of jpOutcomes) {
        if (p <= 1e-12) continue;
        const net =
          resale > 0
            ? computeJackpotNetRestartCost(
                safeBase,
                resale,
                jackpot.haircut,
                jackpot.minNetRestartCostEx,
              )
            : safeBase;
        jpCost += p * net;
        jpOffset += p * Math.max(0, safeBase - net);
      }
    } else if (jpProb > 1e-12) {
      const net =
        jpResale > 0
          ? computeJackpotNetRestartCost(
              safeBase,
              jpResale,
              jackpot.haircut,
              jackpot.minNetRestartCostEx,
            )
          : safeBase;
      jpCost = jpProb * net;
      jpOffset = jpProb * Math.max(0, safeBase - net);
    }
    const extraCur = opts?.extraCurrencyCostEx ?? 0;
    const totalCurrencyCost = price.unitCostEx + extraCur;
    const expectedStepCost = totalCurrencyCost + nonJpReplace * safeBase + jpCost;

    raw.push({
      kind: "lever",
      leverName: lv.name,
      omens,
      currencyCostEx: totalCurrencyCost,
      baseCostEx: expectedStepCost,
      freshReturnProb,
      replacementReturnProb,
      jackpotProb: jpProb,
      ...(jpOutcomes !== undefined && jpOutcomes.length > 0 ? { jackpotOutcomes: jpOutcomes } : {}),
      jackpotAvgResaleEx: jpResale,
      jackpotHaircut: jackpot.haircut,
      jackpotMinNetRestartEx: jackpot.minNetRestartCostEx,
      transitions: trans,
      progressProb: calcProgressProb(st, trans, goalSet),
      confidence,
      stockTight: price.stockTight,
      stockWarning: price.stockWarning,
      whittleTieRisk: opts?.whittleTieRisk ?? false,
      jackpotOffsetEx: jpOffset,
      note: opts?.note ?? "",
    });
  };

  let restartAction: HyperedgeAction | null = null;
  if (stCode !== freshCode) {
    restartAction = {
      kind: "restart",
      leverName: "Restart (Fresh Base)",
      omens: [],
      currencyCostEx: 0,
      baseCostEx: Math.max(0.1, baseCostEx),
      freshReturnProb: 1.0,
      replacementReturnProb: 1.0,
      jackpotProb: 0,
      jackpotAvgResaleEx: 0,
      jackpotHaircut: 1.0,
      jackpotMinNetRestartEx: 0.05,
      transitions: [[freshState, 1.0]],
      progressProb: 1.0,
      confidence: "exact_deterministic",
      stockTight: false,
      stockWarning: null,
      whittleTieRisk: false,
      jackpotOffsetEx: 0,
      note: "止损换白底重开",
    };
  }

  if (st.rarity === "NORMAL") {
    for (const [lname, floor] of TRANSMUTE_ORB_FLOORS) {
      pushNormalAddWithOptionalLiquidation(
        st,
        freshState,
        cache,
        pushLever,
        lname,
        [],
        true,
        true,
        floor,
        "MAGIC",
        "MAGIC",
      );
    }
    appendNormalAlchemyOpener(st, freshState, cache, baseCostEx, pushLever);
    return { actions: raw, gatedOutCount: 0, usedFallbackExemption: false };
  }

  if (st.rarity === "MAGIC") {
    appendMagicItemActions(st, freshState, cache, pushLever);
  } else if (st.rarity === "RARE") {
    appendRareExaltAndDesecrate(st, freshState, cache, pushLever);
    appendCatalysingAndGreaterExalt(st, freshState, cache, pushLever);
    appendAbyssMarkActions(st, freshState, cache, pushLever);
    appendRareWhittleAndAnnul(st, freshState, cache, pushLever);
    appendPerSideWhittleActions(st, freshState, cache, pushLever);
    appendAnnulActions(st, cache, pushLever);
    appendRarePerfectEssences(st, cache, pushLever);
  }

  const selected = pruneParetoDominatedActions(raw);
  const gatedOutCount = Math.max(0, raw.length - selected.length);
  if (restartAction !== null) selected.unshift(restartAction);
  return { actions: selected, gatedOutCount, usedFallbackExemption: false };
}
