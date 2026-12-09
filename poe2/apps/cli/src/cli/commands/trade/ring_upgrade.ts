// SPDX-License-Identifier: GPL-3.0-only
import {
  assessRingListings,
  RING_MIN_COMPARABLE_SELLERS,
  type RingStats,
  readRingStats,
  resolveRingFloors,
} from "@pob4agents/analyzer";
import {
  AppError,
  checkInputItemRaw,
  EXIT_CODES,
  GAME_ID,
  isRecord,
  isUnknownArray,
  normalizePoe2EquipmentSlot,
  readOptionalNumber,
  readStringOr,
} from "@pob4agents/core";
import {
  applyTradeFilters,
  buildBasicSecurableQuery,
  compactTradeListing,
  extractWeightedBodyFromPobQuery,
  lockSecurableQuery,
  tradeListingToPob2ItemText,
} from "@pob4agents/importers";
import { TRADE2_LOCKED_STATUS, type Trade2QueryBody } from "@pob4agents/schema";
import { parseJsonOrFile } from "../../../assets/data_loader.js";
import { callDaemon } from "../../../daemon/index.js";
import { parseFloatFlag, parseIntFlag, parseSubFlags, resolveTargetSlot } from "../../args.js";
import { emitCommandOutput } from "../../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../../types.js";
import {
  collectRedactedTradeWarnings,
  createCliTrade2Session,
  parseTrade2CurrencyFlag,
  parseTrade2RealmFlag,
  resolveDefaultLeagueForRealm,
} from "./helpers.js";
import { parseIntlRingWants } from "./ring_affixes.js";
import { previewRingCraft } from "./ring_craft.js";

const statFlags = {
  FireResist: "--min-fire-res",
  ColdResist: "--min-cold-res",
  LightningResist: "--min-lightning-res",
  ChaosResist: "--min-chaos-res",
  Str: "--min-str",
  Dex: "--min-dex",
  Int: "--min-int",
} as const;

function invalid(message: string): never {
  throw new AppError("POE2-INVALID-ARGS", "InvalidArgs", message, {
    exitCode: EXIT_CODES.INVALID_ARGS,
  });
}

function parseRingArgs(ctx: CliCommandContext) {
  const parsed = parseSubFlags(
    ctx.subArgs.slice(1),
    {
      strings: [
        "--slot",
        "--target",
        "--realm",
        "--league",
        "--budget",
        "--currency",
        "--query",
        "--fetch",
        "--min-dps-pct",
        "--min-ehp-pct",
        "--craft-base",
        "--craft-ilvl",
        ...Object.values(statFlags),
      ],
      multiples: ["--want", "--craft-want"],
    },
    "upgrade ring",
  );
  const { strings } = parsed;
  const slot = normalizePoe2EquipmentSlot(strings.get("--slot"), { command: "upgrade ring" });
  if (slot !== "Ring 1" && slot !== "Ring 2")
    invalid("upgrade ring requires --slot 'Ring 1' or 'Ring 2'.");
  const ringSlot: "Ring 1" | "Ring 2" = slot;
  const budget = parseFloatFlag(strings.get("--budget"), "--budget", { min: 0.01 });
  if (budget === undefined || budget > 1e9)
    invalid("--budget must be between 0.01 and 1000000000.");
  const realm = parseTrade2RealmFlag(strings.get("--realm"));
  const requested: RingStats = {};
  for (const [key, flag] of Object.entries(statFlags)) {
    const n = parseIntFlag(strings.get(flag), flag, {
      min: key.endsWith("Resist") ? -200 : 0,
      max: key.endsWith("Resist") ? 100 : 100_000,
    });
    if (n !== undefined) Object.assign(requested, { [key]: n });
  }
  const craftBase = strings.get("--craft-base")?.trim();
  const wants = parsed.multiples.get("--craft-want") ?? [];
  if (!craftBase && (strings.has("--craft-ilvl") || wants.length > 0))
    invalid("Craft options require --craft-base.");
  const rawQuery = strings.get("--query");
  const marketWants = parsed.multiples.get("--want") ?? [];
  if (marketWants.length > 0) {
    if (realm !== "intl") invalid("--want is supported only with --realm intl (the default).");
    if (rawQuery !== undefined) invalid("--want cannot be combined with a manual --query.");
  }
  const affixFilters = parseIntlRingWants(marketWants);
  return {
    slot: ringSlot,
    target: resolveTargetSlot(strings.get("--target"), ctx.env),
    realm,
    league: resolveDefaultLeagueForRealm(ctx, realm, strings.get("--league")),
    budget,
    currency: parseTrade2CurrencyFlag(strings.get("--currency")),
    fetchLimit:
      parseIntFlag(strings.get("--fetch"), "--fetch", { min: 1, max: 50, fallback: 20 }) ?? 20,
    requested,
    affixFilters,
    minDpsPct: parseFloatFlag(strings.get("--min-dps-pct"), "--min-dps-pct", { min: -100 }) ?? 0,
    minEhpPct: parseFloatFlag(strings.get("--min-ehp-pct"), "--min-ehp-pct", { min: -100 }) ?? 0,
    customQuery:
      rawQuery === undefined ? null : lockSecurableQuery(parseJsonOrFile(rawQuery, ctx.cwd)),
    craftBase,
    ilvl:
      parseIntFlag(strings.get("--craft-ilvl"), "--craft-ilvl", {
        min: 1,
        max: 100,
        fallback: 82,
      }) ?? 82,
    wants,
  };
}

type RingArgs = ReturnType<typeof parseRingArgs>;

function getRingQuery(args: RingArgs, raw: unknown, maxLevel?: number): Trade2QueryBody {
  let base = args.customQuery;
  if (base === null && typeof raw === "string" && raw.length > 0) {
    try {
      const body: unknown = JSON.parse(raw);
      base = extractWeightedBodyFromPobQuery(body, { maxFilters: 20 });
    } catch {
      // An unusable weighted query must not disable verification of a basic search.
    }
  }
  base ??= buildBasicSecurableQuery({ slot: args.slot });
  const filters = isRecord(base.query.filters) ? base.query.filters : {};
  const type: Record<string, unknown> = isRecord(filters.type_filters) ? filters.type_filters : {};
  const typeInner = isRecord(type.filters) ? type.filters : {};
  const requirements = isRecord(filters.req_filters) ? filters.req_filters : {};
  const reqInner = isRecord(requirements.filters) ? requirements.filters : {};
  const level = isRecord(reqInner.lvl) ? reqInner.lvl : {};
  const existingMax = readOptionalNumber(level, "max");
  return applyTradeFilters(
    lockSecurableQuery({
      ...base,
      query: {
        ...base.query,
        ...(args.affixFilters.length > 0
          ? {
              stats: [
                ...(base.query.stats ?? []),
                {
                  type: "and",
                  filters: args.affixFilters.map(({ statId, min }) => ({
                    id: statId,
                    value: { min },
                  })),
                },
              ],
            }
          : {}),
        filters: {
          ...filters,
          ...(maxLevel !== undefined
            ? {
                req_filters: {
                  ...requirements,
                  filters: {
                    ...reqInner,
                    lvl: { ...level, max: Math.min(maxLevel, existingMax ?? maxLevel) },
                  },
                },
              }
            : {}),
          type_filters: {
            ...type,
            filters: {
              ...typeInner,
              category: { option: "accessory.ring" },
              rarity: { option: "rare" },
            },
          },
        },
      },
    }),
    { budget: args.budget, currency: args.currency },
  );
}

function readWarnings(raw: unknown): string[] {
  return isUnknownArray(raw) ? raw.filter((w): w is string => typeof w === "string") : [];
}

function ringVerdictReason(input: {
  preparedStatus: string;
  checkedStatus: string;
  ready: boolean;
  linkOnly: boolean;
  listed: number;
  reconstructed: number;
  evaluated: boolean;
  candidates: ReturnType<typeof assessRingListings>;
}): string {
  if (!input.ready)
    return input.preparedStatus === "ready" ? "missing_build_stats" : input.preparedStatus;
  if (input.linkOnly) return "market_link_only";
  if (input.listed === 0) return "no_sampled_listings";
  if (input.reconstructed === 0) return "no_reconstructable_listings";
  if (!input.evaluated)
    return input.checkedStatus === "ready" ? "missing_pob_rows" : input.checkedStatus;
  if (input.candidates.some((row) => row.buy)) return "listing_below_sample_cap";
  if (!input.candidates.some((row) => row.violations.length === 0))
    return "no_verified_upgrade_in_sample";
  return input.candidates.some((row) => row.quote.maxSuggestedPrice !== null)
    ? "asking_prices_above_cap"
    : "insufficient_comparable_sellers";
}

async function handleRingUpgrade(ctx: CliCommandContext): Promise<number> {
  if (ctx.subArgs[0] !== "ring")
    invalid("Usage: pob2 upgrade ring --slot <Ring 1|Ring 2> --budget <N>.");
  const args = parseRingArgs(ctx);
  const session = createCliTrade2Session(ctx);
  const probe = async (options: {
    snapshot?: string;
    items?: { id: string; itemText: string }[];
  }) => {
    try {
      return await callDaemon(
        "ring_upgrade",
        {
          target: args.target,
          slot: args.slot,
          league: args.league,
          red_text_ack: ctx.flags.redTextAck,
          generate_query: options.snapshot === undefined && args.customQuery === null,
          ...options,
        },
        {
          runtimeDir: ctx.runtimeDir,
          env: ctx.env,
          platform: ctx.options.platform,
          autoStart: false,
          timeoutMs: 120_000,
        },
      );
    } catch {
      return {
        status: "pob_unavailable",
        warnings: [
          "PoB evaluation unavailable; start a compatible daemon and load the build into the requested target.",
        ],
      };
    }
  };
  const prepared: Record<string, unknown> = await probe({});
  const info = isRecord(prepared.evaluation) ? prepared.evaluation : {};
  const before = readRingStats(info.before);
  const snapshot = readStringOr(prepared, "snapshot");
  const floors = resolveRingFloors(before, args.requested);
  const characterLevel = readOptionalNumber(info, "characterLevel");
  const ready =
    prepared.status === "ready" &&
    snapshot.length > 0 &&
    characterLevel !== undefined &&
    characterLevel >= 1 &&
    Number.isInteger(characterLevel) &&
    floors !== null;
  const query = getRingQuery(args, prepared.queryJson, ready ? characterLevel : undefined);
  const search = await session.client.search({
    realm: args.realm,
    league: args.league,
    queryBody: query,
    fetchLimit: args.fetchLimit,
    offline: session.offline || !ready,
  });
  // The default view deduplicates sellers before PoB evaluation. A seller's cheapest
  // listing may fail a build constraint, while another passes.
  const sample = new Map(search.rawEntries.map((entry) => [readStringOr(entry, "id"), entry]));
  sample.delete("");
  const listings = [...sample.values()]
    .slice(0, args.fetchLimit)
    .flatMap((entry) => compactTradeListing(entry) ?? []);
  const items = listings.flatMap(({ id, rarity }) => {
    const entry = sample.get(id);
    if (entry === undefined || rarity.toLowerCase() !== "rare") return [];
    const itemText = tradeListingToPob2ItemText(entry);
    if (Buffer.byteLength(itemText) > 16384 || checkInputItemRaw(itemText).length > 0) return [];
    return [{ id, itemText }];
  });
  const checked: Record<string, unknown> =
    ready && items.length > 0 ? await probe({ snapshot, items }) : {};
  const evaluation =
    checked.status === "ready" && checked.snapshot === snapshot && isRecord(checked.evaluation)
      ? checked.evaluation
      : {};
  const candidates =
    floors === null ? [] : assessRingListings(listings, evaluation.results, { ...args, floors });
  const best = candidates.find((row) => row.buy) ?? null;
  const reason = ringVerdictReason({
    preparedStatus: readStringOr(prepared, "status", "pob_unavailable"),
    checkedStatus: readStringOr(checked, "status", "missing_pob_rows"),
    ready,
    linkOnly: search.tier === "L0",
    listed: listings.length,
    reconstructed: items.length,
    evaluated: isUnknownArray(evaluation.results),
    candidates,
  });
  const craft = args.craftBase
    ? ready && checked.status !== "build_changed"
      ? await previewRingCraft(ctx, { ...args, baseName: args.craftBase }, session)
      : { status: "unavailable" as const, reason: "No stable, verified build context." }
    : { status: "not_requested" as const, reason: "Use --craft-base to preview a modeled route." };
  const warnings = collectRedactedTradeWarnings(
    session,
    [
      ...new Set([
        ...readWarnings(prepared.warnings),
        ...search.warnings,
        ...readWarnings(checked.warnings),
        ...("warnings" in craft ? craft.warnings : []),
      ]),
    ],
    search,
  );
  const result = {
    ok: true,
    game: GAME_ID,
    target: args.target,
    slot: args.slot,
    rev: prepared.rev ?? null,
    realm: args.realm,
    league: args.league,
    currency: args.currency,
    budget: args.budget,
    before,
    floors,
    minDpsPct: args.minDpsPct,
    minEhpPct: args.minEhpPct,
    verdict: best === null ? "wait" : "buy_finished",
    reason,
    best,
    craft,
    market: {
      affixFilters: args.affixFilters,
      tier: search.tier,
      authTier: search.authTier,
      total: search.total,
      fetched: listings.length,
      url: search.searchUrl ?? search.tradeUrl,
      statusOption: TRADE2_LOCKED_STATUS,
    },
    candidates,
    warnings,
  };
  const md = [
    `### PoE2 Ring Upgrade — ${args.slot} (${args.realm}/${args.league}, BD: ${args.target})`,
    `- Verdict: **${result.verdict}** (${reason})`,
    `- Budget: ${args.budget} ${args.currency} | Sampled: ${result.market.fetched} | Passed: ${candidates.filter((row) => row.violations.length === 0).length}`,
    `- Post-equip floors: ${
      Object.entries(floors ?? {})
        .map(([key, value]) => `${key} ≥ ${value}`)
        .join(", ") || "unavailable"
    }; DPS ≥ ${args.minDpsPct}%, EHP ≥ ${args.minEhpPct}%`,
    ...args.affixFilters.map(
      ({ name, statId, min, unit }) => `- Ring affix filter: ${name} ≥ ${min}${unit} (${statId})`,
    ),
    `- Market (${search.tier}): ${result.market.url}`,
    ...candidates
      .slice(0, 5)
      .map(
        (row) =>
          `- ${row.name || row.baseType} [${row.id}]: ${row.price ?? "?"} ${args.currency}${row.goldFee !== null ? ` + ${row.goldFee} gold` : ""}; DPS ${row.dpsPct ?? "?"}%, EHP ${row.ehpPct ?? "?"}%; ${row.violations.length > 0 ? row.violations.join(", ") : `cap ${row.quote.maxSuggestedPrice ?? "unavailable"} (${row.quote.count} other comparable sellers)`}`,
      ),
    `- Craft: ${craft.status}. ${craft.reason}`,
    ...("route" in craft && craft.route !== null
      ? [
          `- Craft model: ${craft.route.profileLabel}; EV ${craft.route.expectedCostEx} Ex, P80 ${craft.route.p80CostEx ?? "?"} Ex, P95 ${craft.route.p95CostEx ?? "?"} Ex. See --json for policy steps.`,
        ]
      : []),
    `- Price cap uses asking prices from at least ${RING_MIN_COMPARABLE_SELLERS} other sellers in this sample, not sale prices. No automatic purchase.`,
    ...warnings.map((w) => `- [warning] ${w}`),
  ].join("\n");
  return emitCommandOutput(ctx, result, md);
}

export function registerUpgradeCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "upgrade",
    summary: "Read-only PoB2 equipment upgrade decisions and price evidence.",
    usage: "ring [options]",
    subcommands: [
      {
        name: "ring",
        usage:
          "--slot <Ring 1|Ring 2> --budget <N> [--realm intl|tw|cn] [--league <L>] [--target <BD>] [--want <condition>]...",
        summary:
          "Evaluate rare rings in the loaded BD. Use --want 'Fire Resistance >= 30' for an international affix floor.",
      },
    ],
    handler: handleRingUpgrade,
  });
}
