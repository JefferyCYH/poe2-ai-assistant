// SPDX-License-Identifier: GPL-3.0-only
import { cxToCraftPriceBook, orchestrateCraftV2 } from "@pob4agents/analyzer";
import { AppError, checkInputItemRaw, EXIT_CODES } from "@pob4agents/core";
import { type GoalSetInput, inspectItemText } from "@pob4agents/craft";
import { loadCraftEngine } from "../../../assets/data_loader.js";
import { parseIntFlag } from "../../args.js";
import { resolveCliInput } from "../../clipboard.js";
import { resolveDisplayLang } from "../../display_lang.js";
import { emitCommandOutput } from "../../output.js";
import type { CliCommandContext } from "../../types.js";
import {
  createCliSecurableMarketPricer,
  mergeDeduplicatedWarnings,
  parseTrade2RealmFlag,
  resolveCliCxPriceBook,
  resolveDefaultLeagueForRealm,
} from "../trade/helpers.js";
import { autoTargetForPlanV2 } from "./auto_target.js";
import { formatInspectMarkdown, serializeInspectionReport } from "./format.js";
import { rejectLegacyCraftTarget } from "./m2_m3.js";
import {
  assertCraftableClipboardText,
  parseBaseRarityFlag,
  parseFinisherSpec,
  parseFlexibleGroups,
  parseJackpotResaleOverrides,
  parseNextV2SubFlags,
  parsePlanV2SubFlags,
  parseStrictFloatFlag,
  parseV2GateConfig,
  resolveJackpotConfig,
} from "./ssp_v2_flags.js";
import { formatCraftV2Markdown } from "./ssp_v2_format.js";

export async function runCraftPlanV2Command(
  ctx: CliCommandContext,
  args: readonly string[],
): Promise<number> {
  // `--target` stays reserved for the daemon build slot, and `--auto-target` is the mode
  // that reads it, so the legacy mod-target refusal applies only when `--auto-target` is absent.
  if (!args.includes("--auto-target")) {
    rejectLegacyCraftTarget(args);
  }
  const parsed = parsePlanV2SubFlags(args);

  const baseName = parsed.strings.get("--base");
  if (baseName === undefined || baseName.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft plan-v2 requires --base <BaseName>.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const rawWants = parsed.multiples.get("--want") ?? [];
  const flexRaw = parsed.multiples.get("--flex") ?? [];
  const autoTarget = parsed.booleans.get("--auto-target") === true;
  const flexMin =
    parseIntFlag(parsed.strings.get("--flex-min"), "--flex-min", { min: 1, max: 8, fallback: 1 }) ??
    1;
  const flexGroups = parseFlexibleGroups(flexRaw, flexMin);
  if (rawWants.length === 0 && flexGroups.length === 0 && !autoTarget) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft plan-v2 requires at least one --want <mod>, --flex <mod1|mod2>, or --auto-target --slot <S>.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const ilvl =
    parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", { min: 1, max: 100, fallback: 82 }) ?? 82;
  const baseCostEx = parseStrictFloatFlag(parsed.strings.get("--base-cost"), "--base-cost", {
    min: 0,
  });
  const catalystRefillCostEx = parseStrictFloatFlag(
    parsed.strings.get("--catalyst-refill-cost"),
    "--catalyst-refill-cost",
    { min: 0 },
  );
  const baseRarity = parseBaseRarityFlag(parsed.strings.get("--base-rarity"));
  const baseStockCount = parseIntFlag(parsed.strings.get("--base-stock"), "--base-stock", {
    min: 0,
  });
  const buyPriceEx = parseStrictFloatFlag(parsed.strings.get("--buy-price"), "--buy-price", {
    min: 0,
  });
  const fracturedBuyoutEx = parseStrictFloatFlag(
    parsed.strings.get("--fractured-buyout"),
    "--fractured-buyout",
    { min: 0 },
  );
  const fracturedTarget = parsed.strings.get("--fractured-target")?.trim() || null;
  const magicSeedBuyoutEx = parseStrictFloatFlag(
    parsed.strings.get("--magic-seed-buyout"),
    "--magic-seed-buyout",
    { min: 0 },
  );
  const minOpenPrefixes = parseIntFlag(parsed.strings.get("--open-prefix"), "--open-prefix", {
    min: 0,
    max: 3,
  });
  const minOpenSuffixes = parseIntFlag(parsed.strings.get("--open-suffix"), "--open-suffix", {
    min: 0,
    max: 3,
  });
  const nSims =
    parseIntFlag(parsed.strings.get("--sims"), "--sims", { min: 20, max: 50_000, fallback: 600 }) ??
    600;
  const seed = parseIntFlag(parsed.strings.get("--seed"), "--seed", { fallback: 42 }) ?? 42;
  const excluded = parsed.multiples.get("--exclude") ?? [];
  const compareMarket = parsed.booleans.get("--compare-market") === true;
  const compareV1 = parsed.booleans.get("--compare-v1") === true;

  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });
  const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
  const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
  const autoRes = await autoTargetForPlanV2(ctx, engine, {
    enabled: autoTarget,
    slot: parsed.strings.get("--slot"),
    baseName,
    ilvl,
    league,
    target: parsed.strings.get("--target"),
  });
  const wants = [...rawWants];
  for (const w of autoRes.wants) {
    if (!wants.includes(w)) wants.push(w);
  }
  const mergedFlexGroups = [...flexGroups, ...autoRes.flexGroups];
  const cxBook = await resolveCliCxPriceBook(ctx, league);
  const pb = cxToCraftPriceBook(cxBook, excluded);
  const pricer = compareMarket
    ? createCliSecurableMarketPricer(ctx, realm, league, cxBook)
    : undefined;
  const jpResale = parseJackpotResaleOverrides(parsed.multiples.get("--jackpot-resale") ?? []);
  const jp = resolveJackpotConfig(
    ctx,
    parsed.booleans.get("--jackpot") === true,
    parsed.strings.get("--jackpot-file"),
    jpResale,
    engine,
  );

  const goalSet: GoalSetInput = {
    mustHave: wants,
    flexibleGroups: mergedFlexGroups,
    ...(minOpenPrefixes !== undefined ? { minOpenPrefixes } : {}),
    ...(minOpenSuffixes !== undefined ? { minOpenSuffixes } : {}),
  };
  const staleWarning = engine.resolveBaseDetailed(baseName).staleBaseWarning;
  const res = await orchestrateCraftV2({
    engine,
    baseName,
    ilvl,
    goalSet,
    realm,
    pricer,
    priceBook: pb,
    baseCostEx,
    baseRarity,
    baseStockCount: baseStockCount ?? null,
    buyPriceEx: buyPriceEx ?? null,
    fracturedBaseBuyoutEx: fracturedBuyoutEx ?? null,
    fracturedTarget,
    magicSeedBuyoutEx: magicSeedBuyoutEx ?? null,
    gateConfig: parseV2GateConfig(parsed.strings),
    finisher: parseFinisherSpec(parsed.strings),
    jackpotWhitelist: jp.doc,
    jackpotResaleOverridesEx: jpResale,
    enableJackpot: jp.enabled,
    catalystRefillCostEx,
    compareWithV1: compareV1,
    nSims,
    seed,
  });

  const tradeWarnings = pricer !== undefined ? pricer.getTradeWarnings() : [];
  const staleNotes = staleWarning !== null ? [staleWarning.message] : [];
  const mergedWarnings = mergeDeduplicatedWarnings(
    autoRes.warnings,
    res.warnings,
    tradeWarnings,
    staleNotes,
  );
  if (!res.plan.feasible) {
    throw new AppError(
      "POE2-CRAFT-UNREACHABLE",
      "InvalidArgs",
      res.plan.infeasibleReason ??
        `Crafting goal is unreachable for ${res.plan.baseType} (ilvl ${res.plan.ilvl}).`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        details: {
          feasible: false,
          recommendedProfile: res.plan.recommendedProfile,
          baseType: res.plan.baseType,
          baseSlug: res.plan.baseSlug,
          ilvl: res.plan.ilvl,
          graphStats: res.plan.graphStats,
          warnings: mergedWarnings,
        },
      },
    );
  }
  const md = formatCraftV2Markdown(res.plan, "PoE2 Crafting Hypergraph SSP Plan (v2)", {
    extraWarnings: mergedWarnings,
    v1Comparison: res.v1Comparison,
    lang: resolveDisplayLang(ctx),
  });

  return emitCommandOutput(
    ctx,
    {
      ...res.plan,
      warnings: mergedWarnings,
      cxSource: cxBook.sourceSummary,
      securableLocked: res.securableLocked,
      authTier: res.authTier,
      ...(res.finishedQuote !== null ? { finishedQuote: res.finishedQuote } : {}),
      ...(res.normalBaseQuote !== null ? { normalBaseQuote: res.normalBaseQuote } : {}),
      ...(res.v1Comparison !== null ? { v1Comparison: res.v1Comparison } : {}),
      ...(staleWarning !== null ? { staleBaseWarning: staleWarning } : {}),
    },
    md,
  );
}

export async function runCraftNextV2Command(
  ctx: CliCommandContext,
  args: readonly string[],
): Promise<number> {
  rejectLegacyCraftTarget(args);
  const parsed = parseNextV2SubFlags(args);

  const wants = parsed.multiples.get("--want") ?? [];
  const flexRaw = parsed.multiples.get("--flex") ?? [];
  const flexMin =
    parseIntFlag(parsed.strings.get("--flex-min"), "--flex-min", { min: 1, max: 8, fallback: 1 }) ??
    1;
  const flexGroups = parseFlexibleGroups(flexRaw, flexMin);
  if (wants.length === 0 && flexGroups.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft next-v2 requires at least one --want <mod> or --flex <mod1|mod2>.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const resolved = resolveCliInput({
    inline: parsed.strings.get("--text") ?? parsed.positionals[0],
    filePath: parsed.strings.get("--file"),
    useClipboard: parsed.booleans.get("--clipboard") === true,
    cwd: ctx.cwd,
    io: ctx.io,
    platform: ctx.options.platform,
    clipboardRunner: ctx.options.clipboardRunner,
  });
  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });
  const baseOverride = parsed.strings.get("--base");
  const ilvlOverride = parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", { min: 1, max: 100 });
  checkInputItemRaw(resolved.content, { expectedGame: "poe2" });
  assertCraftableClipboardText(resolved.content);
  const rep = inspectItemText(resolved.content, engine, {
    ...(baseOverride !== undefined ? { baseOverride } : {}),
    ...(ilvlOverride !== undefined ? { ilvlOverride } : {}),
  });
  if (rep.document.mirrored) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Cannot craft on a Mirrored item (already copied/locked).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (rep.document.unidentified) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Cannot craft on an Unidentified item; identify the item first.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
  const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
  const cxBook = await resolveCliCxPriceBook(ctx, league);
  const excluded = parsed.multiples.get("--exclude") ?? [];
  const pb = cxToCraftPriceBook(cxBook, excluded);
  const compareMarket = parsed.booleans.get("--compare-market") === true;
  const pricer = compareMarket
    ? createCliSecurableMarketPricer(ctx, realm, league, cxBook)
    : undefined;
  const jpResale = parseJackpotResaleOverrides(parsed.multiples.get("--jackpot-resale") ?? []);
  const jp = resolveJackpotConfig(
    ctx,
    parsed.booleans.get("--jackpot") === true,
    parsed.strings.get("--jackpot-file"),
    jpResale,
    engine,
  );

  const nextMinOpenPrefixes = parseIntFlag(parsed.strings.get("--open-prefix"), "--open-prefix", {
    min: 0,
    max: 3,
  });
  const nextMinOpenSuffixes = parseIntFlag(parsed.strings.get("--open-suffix"), "--open-suffix", {
    min: 0,
    max: 3,
  });
  const res = await orchestrateCraftV2({
    engine,
    baseName: rep.state.base.name,
    ilvl: rep.state.ilvl,
    goalSet: {
      mustHave: wants,
      flexibleGroups: flexGroups,
      ...(nextMinOpenPrefixes !== undefined ? { minOpenPrefixes: nextMinOpenPrefixes } : {}),
      ...(nextMinOpenSuffixes !== undefined ? { minOpenSuffixes: nextMinOpenSuffixes } : {}),
    },
    startingState: rep.state,
    realm,
    pricer,
    priceBook: pb,
    baseCostEx: parseStrictFloatFlag(parsed.strings.get("--base-cost"), "--base-cost", { min: 0 }),
    baseRarity: parseBaseRarityFlag(parsed.strings.get("--base-rarity")),
    baseStockCount:
      parseIntFlag(parsed.strings.get("--base-stock"), "--base-stock", { min: 0 }) ?? null,
    buyPriceEx:
      parseStrictFloatFlag(parsed.strings.get("--buy-price"), "--buy-price", { min: 0 }) ?? null,
    fracturedBaseBuyoutEx:
      parseStrictFloatFlag(parsed.strings.get("--fractured-buyout"), "--fractured-buyout", {
        min: 0,
      }) ?? null,
    fracturedTarget: parsed.strings.get("--fractured-target")?.trim() || null,
    magicSeedBuyoutEx:
      parseStrictFloatFlag(parsed.strings.get("--magic-seed-buyout"), "--magic-seed-buyout", {
        min: 0,
      }) ?? null,
    gateConfig: parseV2GateConfig(parsed.strings),
    finisher: parseFinisherSpec(parsed.strings),
    jackpotWhitelist: jp.doc,
    jackpotResaleOverridesEx: jpResale,
    enableJackpot: jp.enabled,
    catalystRefillCostEx: parseStrictFloatFlag(
      parsed.strings.get("--catalyst-refill-cost"),
      "--catalyst-refill-cost",
      { min: 0 },
    ),
    compareWithV1: parsed.booleans.get("--compare-v1") === true,
    nSims:
      parseIntFlag(parsed.strings.get("--sims"), "--sims", {
        min: 20,
        max: 50_000,
        fallback: 400,
      }) ?? 400,
    seed: parseIntFlag(parsed.strings.get("--seed"), "--seed", { fallback: 42 }) ?? 42,
  });

  const tradeWarnings = pricer !== undefined ? pricer.getTradeWarnings() : [];
  const mergedWarnings = mergeDeduplicatedWarnings(res.warnings, tradeWarnings);
  if (!res.plan.feasible) {
    throw new AppError(
      "POE2-CRAFT-UNREACHABLE",
      "InvalidArgs",
      res.plan.infeasibleReason ??
        `Crafting goal is unreachable from current item (${res.plan.baseType}, ilvl ${res.plan.ilvl}).`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        details: {
          feasible: false,
          recommendedProfile: res.plan.recommendedProfile,
          baseType: res.plan.baseType,
          baseSlug: res.plan.baseSlug,
          ilvl: res.plan.ilvl,
          graphStats: res.plan.graphStats,
          warnings: mergedWarnings,
        },
      },
    );
  }
  const md = `${formatInspectMarkdown(rep)}\n\n${formatCraftV2Markdown(
    res.plan,
    "PoE2 Next-Step Hypergraph Evaluation (v2)",
    {
      extraWarnings: mergedWarnings,
      v1Comparison: res.v1Comparison,
      lang: resolveDisplayLang(ctx),
    },
  )}`;

  return emitCommandOutput(
    ctx,
    {
      ...res.plan,
      warnings: mergedWarnings,
      cxSource: cxBook.sourceSummary,
      securableLocked: res.securableLocked,
      authTier: res.authTier,
      inspection: serializeInspectionReport(rep),
      ...(res.normalBaseQuote !== null ? { normalBaseQuote: res.normalBaseQuote } : {}),
      ...(res.finishedQuote !== null ? { finishedQuote: res.finishedQuote } : {}),
      ...(res.v1Comparison !== null ? { v1Comparison: res.v1Comparison } : {}),
    },
    md,
  );
}
