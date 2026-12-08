// SPDX-License-Identifier: GPL-3.0-only
import { cxToCraftPriceBook, orchestrateBuyVsCraft } from "@pob4agents/analyzer";
import { AppError, EXIT_CODES, echoArg } from "@pob4agents/core";
import {
  CraftMdpSolver,
  computeMatchedTiersForState,
  computeNextStepOutcomes,
  createCraftingState,
  defaultRarityForLever,
  inspectItemText,
} from "@pob4agents/craft";
import { TRADE2_LOCKED_STATUS } from "@pob4agents/schema";
import { loadCraftEngine } from "../../../assets/data_loader.js";
import { parseFloatFlag, parseIntFlag, parseSubFlags } from "../../args.js";
import { resolveCliInput } from "../../clipboard.js";
import { emitCommandOutput } from "../../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../../types.js";
import {
  createCliSecurableMarketPricer,
  mergeDeduplicatedWarnings,
  parseTrade2RealmFlag,
  resolveCliCxPriceBook,
  resolveDefaultLeagueForRealm,
} from "../trade/helpers.js";
import { autoTargetForPlan } from "./auto_target.js";
import { runCraftEmulateCommand } from "./emulate_cmd.js";
import {
  formatCraftPlanMarkdown,
  formatInspectMarkdown,
  serializeInspectionReport,
} from "./format.js";
import { handleCraftInspect, staleBaseFields, withStaleBaseNote } from "./inspect_cmd.js";
import {
  rejectLegacyCraftTarget,
  runCraftBuyVsCraftCommand,
  runCraftForSlotCommand,
  runCraftSweetspotCommand,
} from "./m2_m3.js";
import { handleCraftOmens, runCraftBasePriceCommand } from "./omens_price.js";
import { runCraftVerifyPlaybookCommand } from "./playbook_cmd.js";
import { runCraftNextV2Command, runCraftPlanV2Command } from "./ssp_v2_cmd.js";

async function handleCraftOdds(ctx: CliCommandContext, args: readonly string[]): Promise<number> {
  rejectLegacyCraftTarget(args);
  const parsed = parseSubFlags(
    args,
    {
      booleans: ["--outcomes", "--clipboard"],
      strings: [
        "--base",
        "--ilvl",
        "--lever",
        "--quality",
        "--catalyst",
        "--text",
        "--file",
        "--realm",
        "--league",
      ],
      multiples: ["--want", "--omen", "--exclude"],
    },
    "craft odds",
  );
  const baseName = parsed.strings.get("--base");
  if (baseName === undefined || baseName.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft odds requires --base <BaseName>.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }
  const wants = parsed.multiples.get("--want") ?? [];
  const showOutcomes = parsed.booleans.get("--outcomes") === true;
  if (wants.length === 0 && !showOutcomes) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Specify at least one '--want <mod>' or pass '--outcomes' for the full ModFamily probability distribution.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const ilvl =
    parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", {
      min: 1,
      max: 100,
      fallback: 82,
    }) ?? 82;
  const qualityArg = parseIntFlag(parsed.strings.get("--quality"), "--quality", {
    min: 0,
    max: 40,
  });
  const catalystArgRaw = parsed.strings.get("--catalyst")?.trim().toLowerCase();
  const catalystArg =
    catalystArgRaw !== undefined && catalystArgRaw.length > 0 ? catalystArgRaw : undefined;
  const lever = parsed.strings.get("--lever");
  const omens = parsed.multiples.get("--omen") ?? [];
  const excluded = parsed.multiples.get("--exclude") ?? [];
  const textArg = parsed.strings.get("--text");
  const fileArg = parsed.strings.get("--file");
  const useClipboard = parsed.booleans.get("--clipboard") === true;

  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const state =
    textArg !== undefined || fileArg !== undefined || useClipboard
      ? inspectItemText(
          resolveCliInput({
            inline: textArg,
            filePath: fileArg,
            useClipboard,
            cwd: ctx.cwd,
            io: ctx.io,
            platform: ctx.options.platform,
            clipboardRunner: ctx.options.clipboardRunner,
          }).content,
          engine,
          { baseOverride: baseName, ilvlOverride: ilvl },
        ).state
      : createCraftingState(engine.resolveBase(baseName), ilvl, {
          rarity:
            lever !== undefined ? defaultRarityForLever(engine.resolveLever(lever)) : "NORMAL",
          ...(qualityArg !== undefined ? { quality: qualityArg } : {}),
          ...(catalystArg !== undefined ? { catalystTag: catalystArg } : {}),
        });
  if (qualityArg !== undefined) state.quality = qualityArg;
  if (catalystArg !== undefined) state.catalystTag = catalystArg;
  // After the input is read, so a missing --file is reported before an unknown --base.
  const stale = staleBaseFields(engine, baseName);

  const outcomesPayload = showOutcomes
    ? computeNextStepOutcomes(engine, state, {
        ...(lever !== undefined ? { leverName: lever } : {}),
        omens,
      })
    : null;

  if (showOutcomes && wants.length === 0 && outcomesPayload !== null) {
    const md = `PoE2 ${engine.patch} ${state.base.name} (ilvl ${state.ilvl}) outcomes: ${outcomesPayload.familyCount} families, totalWeight=${outcomesPayload.totalPoolWeight}`;
    return emitCommandOutput(ctx, { ...outcomesPayload, ...stale }, withStaleBaseNote(md, stale));
  }

  const targetSpecs = wants.map((w) => engine.resolveTarget(state.base.poe2dbSlug, w, state.ilvl));
  const targetIds = new Set<string>();
  for (const ts of targetSpecs) {
    for (const id of ts.matchingModIds) {
      targetIds.add(id);
    }
  }

  if (lever !== undefined) {
    const ev = engine.evaluateAction(state, targetIds, lever, omens);
    const matchedTiers = computeMatchedTiersForState(engine, state, targetSpecs, {
      leverName: lever,
      omens,
    });
    const payload: Record<string, unknown> = {
      patch: engine.patch,
      base: state.base.name,
      baseSlug: state.base.poe2dbSlug,
      ilvl: state.ilvl,
      matchedTiers,
      evaluation: {
        lever: ev.lever.name,
        omens: ev.omens.map((o) => o.name),
        hitProbability: ev.hitProbability,
        targetWeight: ev.targetWeight,
        eligiblePoolWeight: ev.eligiblePoolWeight,
        collateralRemoveProbability: ev.collateralRemoveProbability,
        weightConfidence: ev.weightConfidence,
        notes: ev.notes,
        whittling: ev.whittling,
      },
      ...(outcomesPayload !== null
        ? {
            totalPoolWeight: outcomesPayload.totalPoolWeight,
            familyCount: outcomesPayload.familyCount,
            outcomes: outcomesPayload.outcomes,
          }
        : {}),
      ...stale,
    };
    const md = `[${engine.patch}] ${ev.lever.name} -> hit ${(ev.hitProbability * 100).toFixed(4)}% (${ev.targetWeight}/${ev.eligiblePoolWeight}) | confidence=${ev.weightConfidence}`;
    return emitCommandOutput(ctx, payload, withStaleBaseNote(md, stale));
  }

  const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
  const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
  const cxBook = await resolveCliCxPriceBook(ctx, league);
  const solver = new CraftMdpSolver(engine);
  const pb = cxToCraftPriceBook(cxBook, excluded);
  const actions = solver.evaluateNextActions(state, targetSpecs, pb);
  const matchedTiers = computeMatchedTiersForState(engine, state, targetSpecs, { omens });
  const payload: Record<string, unknown> = {
    patch: engine.patch,
    base: state.base.name,
    baseSlug: state.base.poe2dbSlug,
    ilvl: state.ilvl,
    cxSource: cxBook.sourceSummary,
    matchedTiers,
    actions,
    ...(pb.warnings.length > 0 ? { warnings: pb.warnings } : {}),
    ...(outcomesPayload !== null
      ? {
          totalPoolWeight: outcomesPayload.totalPoolWeight,
          familyCount: outcomesPayload.familyCount,
          outcomes: outcomesPayload.outcomes,
        }
      : {}),
    ...stale,
  };
  const top = actions[0];
  const md =
    top !== undefined
      ? `[${engine.patch}] ${state.base.name} (ilvl ${state.ilvl}): top action ${top.lever} (${(top.hitProbability * 100).toFixed(3)}%, ${top.stepCostEx.toFixed(2)} Ex) across ${actions.length} candidate(s).`
      : `[${engine.patch}] ${state.base.name} (ilvl ${state.ilvl}): no eligible candidate actions found.`;
  return emitCommandOutput(ctx, payload, withStaleBaseNote(md, stale));
}

async function handleCraftPlan(ctx: CliCommandContext, args: readonly string[]): Promise<number> {
  // `--target` stays reserved for the build slot, but `--auto-target` is the one
  // mode that reads it, so the legacy mod-target refusal applies only without it.
  if (!args.includes("--auto-target")) {
    rejectLegacyCraftTarget(args);
  }
  const parsed = parseSubFlags(
    args,
    {
      booleans: ["--compare-market", "--auto-target"],
      strings: [
        "--base",
        "--ilvl",
        "--base-cost",
        "--buy-price",
        "--fractured-buyout",
        "--sims",
        "--seed",
        "--realm",
        "--league",
        "--slot",
        "--target",
      ],
      multiples: ["--want", "--exclude"],
    },
    "craft plan",
  );
  const baseName = parsed.strings.get("--base");
  let wants = parsed.multiples.get("--want") ?? [];
  const autoTarget = parsed.booleans.get("--auto-target") === true;
  if (baseName === undefined || baseName.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft plan requires --base <BaseName>.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }
  if (wants.length === 0 && !autoTarget) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft plan requires at least one --want <mod>, or --auto-target with --slot <S>.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }

  const ilvl =
    parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", { min: 1, max: 100, fallback: 82 }) ?? 82;
  const baseCostEx =
    parseFloatFlag(parsed.strings.get("--base-cost"), "--base-cost", { min: 0, fallback: 2.0 }) ??
    2.0;
  const buyPriceEx = parseFloatFlag(parsed.strings.get("--buy-price"), "--buy-price", { min: 0 });
  const fracturedBuyoutEx = parseFloatFlag(
    parsed.strings.get("--fractured-buyout"),
    "--fractured-buyout",
    { min: 0 },
  );
  const nSims =
    parseIntFlag(parsed.strings.get("--sims"), "--sims", { min: 10, max: 50_000, fallback: 600 }) ??
    600;
  const seed = parseIntFlag(parsed.strings.get("--seed"), "--seed", { fallback: 42 }) ?? 42;
  const excluded = parsed.multiples.get("--exclude") ?? [];
  const compareMarket = parsed.booleans.get("--compare-market") === true;
  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
  const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
  const cxBook = await resolveCliCxPriceBook(ctx, league);
  const pb = cxToCraftPriceBook(cxBook, excluded);
  const stale = staleBaseFields(engine, baseName);
  const staleNotes = stale.staleBaseWarning === undefined ? [] : [stale.staleBaseWarning.message];
  const autoTargetPlan = await autoTargetForPlan(ctx, engine, {
    enabled: autoTarget,
    slot: parsed.strings.get("--slot"),
    baseName,
    ilvl,
    league: parsed.strings.get("--league"),
    target: parsed.strings.get("--target"),
  });
  const autoTargetWarnings = autoTargetPlan.warnings;
  if (autoTargetPlan.wants.length > 0) {
    wants = [...autoTargetPlan.wants];
  }

  if (compareMarket) {
    const pricer = createCliSecurableMarketPricer(ctx, realm, league, cxBook);
    const bvc = await orchestrateBuyVsCraft({
      engine,
      baseName,
      ilvl,
      targets: wants,
      realm,
      pricer,
      priceBook: pb,
      baseCostEx,
      nSims,
      seed,
    });
    const tradeWarnings = mergeDeduplicatedWarnings(bvc.warnings, pricer.getTradeWarnings());
    const mergedWarnings = mergeDeduplicatedWarnings(
      bvc.normalPlan.warnings,
      tradeWarnings,
      autoTargetWarnings,
    );
    return emitCommandOutput(
      ctx,
      {
        ...bvc.normalPlan,
        warnings: mergedWarnings,
        cxSource: cxBook.sourceSummary,
        securableLocked: true,
        authTier: bvc.authTier,
        buyVsCraft: bvc.comparison,
        finishedQuote: bvc.finishedQuote,
        fracturedQuote: bvc.fracturedQuote,
        ...stale,
      },
      formatCraftPlanMarkdown(bvc.normalPlan, "PoE2 Crafting MDP Plan (Buy-vs-Craft)", [
        ...staleNotes,
        ...autoTargetWarnings,
        ...tradeWarnings,
      ]),
    );
  }

  const solver = new CraftMdpSolver(engine);
  const plan = solver.planCraft(baseName, ilvl, wants, {
    priceBook: pb,
    baseCostEx,
    buyPriceEx: buyPriceEx ?? null,
    fracturedBaseBuyoutEx: fracturedBuyoutEx ?? null,
    excluded: excluded.length > 0 ? excluded : null,
    nSims,
    seed,
  });

  const mergedWarnings = mergeDeduplicatedWarnings(plan.warnings, autoTargetWarnings);
  return emitCommandOutput(
    ctx,
    { ...plan, warnings: mergedWarnings, cxSource: cxBook.sourceSummary, ...stale },
    formatCraftPlanMarkdown(plan, "PoE2 Crafting MDP Plan", [...staleNotes, ...mergedWarnings]),
  );
}

async function handleCraftNext(ctx: CliCommandContext, args: readonly string[]): Promise<number> {
  rejectLegacyCraftTarget(args);
  const parsed = parseSubFlags(
    args,
    {
      positionals: 1,
      booleans: ["--protect-existing", "--clipboard", "--compare-market"],
      strings: [
        "--text",
        "--file",
        "--base",
        "--ilvl",
        "--base-cost",
        "--buy-price",
        "--sims",
        "--seed",
        "--realm",
        "--league",
      ],
      multiples: ["--want", "--exclude"],
    },
    "craft next",
  );
  const wants = parsed.multiples.get("--want") ?? [];
  if (wants.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft next requires at least one --want <mod>.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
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
  const rep = inspectItemText(resolved.content, engine, {
    ...(baseOverride !== undefined ? { baseOverride } : {}),
    ...(ilvlOverride !== undefined ? { ilvlOverride } : {}),
  });

  const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
  const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
  const cxBook = await resolveCliCxPriceBook(ctx, league);
  const excluded = parsed.multiples.get("--exclude") ?? [];
  const pb = cxToCraftPriceBook(cxBook, excluded);

  let buyPriceEx =
    parseFloatFlag(parsed.strings.get("--buy-price"), "--buy-price", { min: 0 }) ?? null;
  let marketQuote: Record<string, unknown> | undefined;
  let tradeWarnings: readonly string[] = [];
  if (parsed.booleans.get("--compare-market") === true) {
    const pricer = createCliSecurableMarketPricer(ctx, realm, league, cxBook);
    const q = await pricer.quoteFinishedItem({
      baseName: rep.state.base.name,
      ilvl: rep.state.ilvl,
      targets: wants,
      realm,
      statusOption: TRADE2_LOCKED_STATUS,
    });
    if (buyPriceEx === null && q.medianEx !== null && q.medianEx > 0) {
      buyPriceEx = q.medianEx;
    }
    marketQuote = { ...q };
    tradeWarnings = pricer.getTradeWarnings();
  }

  const solver = new CraftMdpSolver(engine);
  const plan = solver.planCraft(rep.state.base, rep.state.ilvl, wants, {
    startingState: rep.state,
    priceBook: pb,
    protectExisting: parsed.booleans.get("--protect-existing") === true,
    baseCostEx:
      parseFloatFlag(parsed.strings.get("--base-cost"), "--base-cost", { min: 0, fallback: 2.0 }) ??
      2.0,
    buyPriceEx,
    excluded: excluded.length > 0 ? excluded : null,
    nSims:
      parseIntFlag(parsed.strings.get("--sims"), "--sims", {
        min: 10,
        max: 50_000,
        fallback: 400,
      }) ?? 400,
    seed: parseIntFlag(parsed.strings.get("--seed"), "--seed", { fallback: 42 }) ?? 42,
  });

  const mergedWarnings = mergeDeduplicatedWarnings(plan.warnings, tradeWarnings);
  const md = `${formatInspectMarkdown(rep)}\n\n${formatCraftPlanMarkdown(plan, "PoE2 Next-Step Craft Evaluation", tradeWarnings)}`;
  return emitCommandOutput(
    ctx,
    {
      ...plan,
      warnings: mergedWarnings,
      cxSource: cxBook.sourceSummary,
      inspection: serializeInspectionReport(rep),
      ...(marketQuote !== undefined ? { marketQuote } : {}),
    },
    md,
  );
}

async function handleCraftGroup(ctx: CliCommandContext): Promise<number> {
  const sub = ctx.subArgs[0];
  const rest = ctx.subArgs.slice(1);
  switch (sub) {
    case "inspect":
      return handleCraftInspect(ctx, rest);
    case "odds":
      return handleCraftOdds(ctx, rest);
    case "plan":
      return handleCraftPlan(ctx, rest);
    case "plan-v2":
      return runCraftPlanV2Command(ctx, rest);
    case "next":
      return handleCraftNext(ctx, rest);
    case "next-v2":
      return runCraftNextV2Command(ctx, rest);
    case "sweetspot":
      return runCraftSweetspotCommand(ctx, rest);
    case "buy-vs-craft":
      return runCraftBuyVsCraftCommand(ctx, rest);
    case "for-slot":
      return runCraftForSlotCommand(ctx, rest);
    case "omens":
      return handleCraftOmens(ctx, rest);
    case "base-price":
      return runCraftBasePriceCommand(ctx, rest);
    case "verify-playbook":
      return runCraftVerifyPlaybookCommand(ctx, rest);
    case "emulate":
      return runCraftEmulateCommand(ctx, rest);
    default:
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        sub === undefined
          ? "Missing craft subcommand. Expected one of: inspect, odds, plan, plan-v2, next, next-v2, sweetspot, buy-vs-craft, for-slot, omens, base-price, verify-playbook, emulate."
          : `Unknown craft subcommand '${echoArg(sub)}'. Expected one of: inspect, odds, plan, plan-v2, next, next-v2, sweetspot, buy-vs-craft, for-slot, omens, base-price, verify-playbook, emulate.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
  }
}

export function registerCraftCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "craft",
    summary:
      "PoE2 0.5.5+ crafting inspector, odds, MDP/SSP-v2 planner, Buy-vs-Craft (#23), playbook verifier, and emulator.",
    usage:
      "<inspect|odds|plan|plan-v2|next|next-v2|sweetspot|buy-vs-craft|for-slot|omens|base-price|verify-playbook|emulate> [options]",
    subcommands: [
      {
        name: "inspect",
        usage: "[--text <txt> | --file <path> | --clipboard | --base <Base> [--ilvl 82]]",
        summary:
          "Inspect trilingual item affixes, open slots, stale-base warnings, and 0.5.5+ legality.",
      },
      {
        name: "odds",
        usage:
          "--base <Base> [--ilvl 82] (--want <mod>... | --outcomes) [--lever <L>] [--omen <O>...]",
        summary:
          "Compute single-step currency + omen hit probabilities or full ModFamily breakdown.",
      },
      {
        name: "plan",
        usage:
          "--base <Base> [--ilvl 82] --want <mod>... [--base-cost 2] [--buy-price <P>] [--compare-market]",
        summary: "Solve optimal Bellman MDP crafting route with P50/P80/P95 replay & Buy-vs-Craft.",
      },
      {
        name: "plan-v2",
        usage:
          "--base <Base> [--ilvl 82] (--want <mod>... | --flex <a|b>...) [--base-cost <ex>] [--buy-price <ex>] [--fractured-buyout <ex> [--fractured-target <mod>]] [--compare-market [--base-rarity normal|magic|any]] [--jackpot [--jackpot-resale <id>=<ex>]] [--compare-v1]",
        summary:
          "Standalone Hypergraph SSP v2 planner: bidirectional pruning, flexible goals, 2D ergonomic gates & multi-routes.",
      },
      {
        name: "next",
        usage:
          "(--text <txt> | --file <path> | --clipboard) --want <mod>... [--protect-existing] [--compare-market]",
        summary: "Evaluate optimal next step and stop-loss verdict on an in-progress item.",
      },
      {
        name: "next-v2",
        usage:
          "(--text <txt> | --file <path> | --clipboard) (--want <mod>... | --flex <a|b>...) [--base-cost <ex>] [--buy-price <ex>] [--fractured-buyout <ex> [--fractured-target <mod>]] [--compare-market [--base-rarity normal|magic|any]] [--jackpot [--jackpot-resale <id>=<ex>]] [--compare-v1]",
        summary:
          "Standalone Hypergraph SSP v2 next-step & multi-route stop-loss evaluator on an in-progress item.",
      },
      {
        name: "sweetspot",
        usage: "--base <Base> --want <mod>... [--lever <L>] [--omen <O>...] [--max-ilvl 84]",
        summary: "Find optimal legal-low-ilvl window blocking high-ilvl dilution mods.",
      },
      {
        name: "buy-vs-craft",
        usage: "--base <Base> [--ilvl 82] --want <mod>... [--realm intl|tw|cn] [--base-cost <ex>]",
        summary: "Deterministic Buy-vs-Craft comparison against securable Trade2 quotes (#23).",
      },
      {
        name: "for-slot",
        usage:
          "--slot <S> --budget <ex> (--base <B> --want <mod>... | --candidates <json|@file>) [--target main]",
        summary: "Rank candidate crafting bundles for an equipment slot under budget (#18 M3).",
      },
      {
        name: "omens",
        usage: "[--modelled-only]",
        summary: "List every crafting omen with modelled/unsupported status, reason and price.",
      },
      {
        name: "base-price",
        usage: "--base <Base> [--realm intl|tw|cn] --league <L>",
        summary:
          "Live securable price of a normal base; a status instead of a guess when unreadable.",
      },
      {
        name: "verify-playbook",
        usage:
          "(--file <playbook.json> | --text '<json>') [--sims 1000] [--seed 42] [--compare-v2]",
        summary:
          "Validate 0.5.5+ legality and Monte Carlo verify a custom JSON crafting flowchart with per-step cost attribution.",
      },
      {
        name: "emulate",
        usage:
          "<start|hover|apply|inspect> [--session <path>] [--base <B>] [--lever <L>] [--omen <O>...]",
        summary:
          "Stateful offline crafting workbench: start, non-mutating hover (removal/whittling preview), apply, and inspect.",
      },
    ],
    handler: handleCraftGroup,
  });
}
