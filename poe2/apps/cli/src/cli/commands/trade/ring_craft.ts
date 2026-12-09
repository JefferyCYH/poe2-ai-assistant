// SPDX-License-Identifier: GPL-3.0-only
import { cxToCraftPriceBook, orchestrateCraftV2 } from "@pob4agents/analyzer";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { TRADE2_LOCKED_STATUS, type Trade2Realm } from "@pob4agents/schema";
import { loadCraftEngine } from "../../../assets/data_loader.js";
import type { CliCommandContext } from "../../types.js";
import { autoTargetForPlanV2 } from "../craft/auto_target.js";
import {
  type CliTrade2Session,
  createCliSecurableMarketPricer,
  resolveCliCxPriceBook,
} from "./helpers.js";

interface RingCraftInput {
  readonly baseName: string;
  readonly ilvl: number;
  readonly wants: readonly string[];
  readonly slot: "Ring 1" | "Ring 2";
  readonly target: string;
  readonly realm: Trade2Realm;
  readonly league: string;
}

export async function previewRingCraft(
  ctx: CliCommandContext,
  input: RingCraftInput,
  session: CliTrade2Session,
) {
  try {
    const engine = loadCraftEngine({
      assetsDir: ctx.options.assetsDir,
      cwd: ctx.cwd,
      env: ctx.env,
    });
    const { base, staleBaseWarning } = engine.resolveBaseDetailed(input.baseName);
    if (staleBaseWarning !== null || !/^rings?$/i.test(base.itemClass)) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "--craft-base must be a current rare-craftable ring base.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const targets = await autoTargetForPlanV2(ctx, engine, {
      ...input,
      enabled: input.wants.length === 0,
    });
    const cx = await resolveCliCxPriceBook(ctx, input.league);
    const market = createCliSecurableMarketPricer(ctx, input.realm, input.league, cx, session);
    // Quote the base only. Affix goals do not establish an equivalent finished item.
    const normalBaseQuote =
      (await market.quoteNormalBase?.({
        baseName: base.name,
        ilvl: input.ilvl,
        targets: [],
        requireStatFilters: true,
        statusOption: TRADE2_LOCKED_STATUS,
      })) ?? null;
    const model = await orchestrateCraftV2({
      engine,
      baseName: base.name,
      ilvl: input.ilvl,
      goalSet: { mustHave: [...input.wants, ...targets.wants], flexibleGroups: targets.flexGroups },
      realm: input.realm,
      priceBook: cxToCraftPriceBook(cx, []),
      baseCostEx: normalBaseQuote?.medianEx ?? undefined,
      baseStockCount: normalBaseQuote?.totalListings ?? null,
    });
    const { plan } = model;
    return {
      status: "not_comparable" as const,
      reason:
        "Craft affix goals and random outcomes do not prove the same post-equip hard constraints.",
      base: base.name,
      normalBaseQuote,
      cxSource: cx.sourceSummary,
      route: plan.routes.find((route) => route.profileId === plan.recommendedProfile) ?? null,
      mustHaveTargets: plan.mustHaveTargets,
      flexibleGoalsSummary: plan.flexibleGoalsSummary,
      warnings: [
        ...targets.warnings,
        ...market.getTradeWarnings(),
        ...plan.warnings,
        ...(plan.infeasibleReason !== null ? [plan.infeasibleReason] : []),
        ...(normalBaseQuote?.medianEx == null
          ? ["No live base price; any route cost uses a model assumption."]
          : []),
      ],
    };
  } catch (err) {
    return {
      status: "unavailable" as const,
      reason: session.authProvider.redact(
        err instanceof AppError ? err.message : "Craft preview could not be calculated.",
      ),
    };
  }
}
