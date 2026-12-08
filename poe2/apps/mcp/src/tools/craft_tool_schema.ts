// SPDX-License-Identifier: GPL-3.0-only
import { z } from "zod";
import { McpGuardError } from "../security.js";
import {
  assertAllowedBranchKeys,
  requireNonEmptyParam,
  wrapGeminiCompatibleInputSchema,
} from "./schema_compat.js";

const REALM_ENUM = z.enum(["intl", "tw", "cn"]);
const METRIC_ENUM = z.enum([
  "CombinedDPS",
  "TotalDPS",
  "FullDPS",
  "TotalEHP",
  "Life",
  "EnergyShield",
  "Spirit",
]);
const MAX_MCP_CRAFT_SIMS = 1_000 as const;

const CRAFT_MODES = [
  "item_inspect",
  "craft_inspect",
  "craft_odds",
  "craft_plan_v2",
  "craft_next_v2",
  "instill_rank",
  "rune_rank",
] as const;
export type CraftMode = (typeof CRAFT_MODES)[number];

const CRAFT_AND_ITEM_FLAT_SCHEMA = z
  .object({
    mode: z
      .enum(CRAFT_MODES)
      .describe(
        "Operation mode: 'item_inspect', 'craft_inspect', 'craft_odds', 'craft_plan_v2', 'craft_next_v2', 'instill_rank', or 'rune_rank'.",
      ),
    item_text: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Raw PoE2 item clipboard text (EN, TW, or CN; required for item_inspect / craft_next_v2, optional for craft_odds).",
      ),
    base: z
      .string()
      .min(1)
      .optional()
      .describe(
        "PoE2 base item name (EN or ZH; required for craft_inspect / craft_odds / craft_plan_v2, optional override for item_inspect).",
      ),
    ilvl: z.number().int().min(1).max(100).optional().describe("Item level 1..100."),
    lever: z
      .string()
      .min(1)
      .optional()
      .describe("Crafting currency/lever name (craft_inspect / craft_odds)."),
    want: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Target modifiers to hit (craft_odds / craft_plan_v2 / craft_next_v2)."),
    omens: z.array(z.string().min(1)).optional().describe("Optional active omens (craft_odds)."),
    flex: z
      .array(z.string().min(1))
      .optional()
      .describe(
        "Optional flexible target groups '[K:]<mod1|mod2>' (craft_plan_v2 / craft_next_v2).",
      ),
    quality: z
      .number()
      .int()
      .min(0)
      .max(40)
      .optional()
      .describe("Optional catalyst quality 0..40 (craft_odds with Catalysing Exaltation)."),
    catalyst: z
      .string()
      .min(1)
      .optional()
      .describe("Optional catalyst tag, e.g. 'caster', 'life', 'attack' (craft_odds)."),
    buy_price: z
      .number()
      .min(0)
      .optional()
      .describe("Optional finished item buyout price in Ex (craft_plan_v2 / craft_next_v2)."),
    base_cost: z
      .number()
      .min(0)
      .optional()
      .describe("Optional clean base cost in Ex (craft_plan_v2)."),
    catalyst_refill_cost: z
      .number()
      .min(0)
      .optional()
      .describe(
        "Optional Ex cost per 20% Catalyst refill charged on Catalysing Exaltation steps (craft_plan_v2 / craft_next_v2; default 8 Ex).",
      ),
    fractured_buyout: z
      .number()
      .min(0)
      .optional()
      .describe("Optional fractured base buyout in Ex (craft_plan_v2 / craft_next_v2)."),
    fractured_target: z
      .string()
      .min(1)
      .optional()
      .describe("Optional fractured target mod override (craft_plan_v2 / craft_next_v2)."),
    magic_seed_buyout: z
      .number()
      .min(0)
      .optional()
      .describe("Optional 1-mod Magic seed buyout in Ex for arbitrage comparison (craft_plan_v2)."),
    open_prefix: z
      .number()
      .int()
      .min(0)
      .max(3)
      .optional()
      .describe(
        "Minimum open prefix slots required in goal state (craft_plan_v2 / craft_next_v2).",
      ),
    open_suffix: z
      .number()
      .int()
      .min(0)
      .max(3)
      .optional()
      .describe(
        "Minimum open suffix slots required in goal state (craft_plan_v2 / craft_next_v2).",
      ),
    sims: z
      .number()
      .int()
      .min(20)
      .max(MAX_MCP_CRAFT_SIMS)
      .optional()
      .describe("Monte Carlo simulation count 20..1000 (craft_plan_v2 / craft_next_v2)."),
    seed: z
      .number()
      .int()
      .optional()
      .describe("Deterministic PRNG seed (craft_plan_v2 / craft_next_v2)."),
    realm: REALM_ENUM.optional().describe("Trade realm (craft_plan_v2 / craft_next_v2)."),
    build_id: z
      .string()
      .min(1)
      .optional()
      .describe("Cached PoE2 build_id (required for instill_rank / rune_rank)."),
    slot: z
      .string()
      .min(1)
      .optional()
      .describe("Target equipment slot for rune_rank (default Weapon 1)."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(30)
      .optional()
      .describe("Maximum ranked candidates 1..30 (instill_rank / rune_rank)."),
    metric: METRIC_ENUM.optional().describe("Ranking metric (instill_rank / rune_rank)."),
    max_budget_ex: z
      .number()
      .min(0)
      .optional()
      .describe("Optional max budget in Ex (instill_rank / rune_rank)."),
  })
  .strict();

export const CRAFT_AND_ITEM_TOOL_SCHEMA = wrapGeminiCompatibleInputSchema(
  CRAFT_AND_ITEM_FLAT_SCHEMA,
);

export type CraftAndItemRawArgs = z.infer<typeof CRAFT_AND_ITEM_FLAT_SCHEMA>;
type RealmName = z.infer<typeof REALM_ENUM>;
type MetricName = z.infer<typeof METRIC_ENUM>;

export type CraftAndItemArgs =
  | {
      readonly mode: "item_inspect";
      readonly item_text: string;
      readonly base?: string | undefined;
      readonly ilvl?: number | undefined;
    }
  | {
      readonly mode: "craft_inspect";
      readonly base: string;
      readonly ilvl?: number | undefined;
      readonly lever?: string | undefined;
    }
  | {
      readonly mode: "craft_odds";
      readonly base: string;
      readonly ilvl?: number | undefined;
      readonly want: readonly string[];
      readonly item_text?: string | undefined;
      readonly lever?: string | undefined;
      readonly omens?: readonly string[] | undefined;
      readonly quality?: number | undefined;
      readonly catalyst?: string | undefined;
    }
  | {
      readonly mode: "craft_plan_v2";
      readonly base: string;
      readonly ilvl?: number | undefined;
      readonly want: readonly string[];
      readonly flex?: readonly string[] | undefined;
      readonly buy_price?: number | undefined;
      readonly base_cost?: number | undefined;
      readonly fractured_buyout?: number | undefined;
      readonly fractured_target?: string | undefined;
      readonly magic_seed_buyout?: number | undefined;
      readonly catalyst_refill_cost?: number | undefined;
      readonly open_prefix?: number | undefined;
      readonly open_suffix?: number | undefined;
      readonly sims?: number | undefined;
      readonly seed?: number | undefined;
      readonly realm?: RealmName | undefined;
    }
  | {
      readonly mode: "craft_next_v2";
      readonly item_text: string;
      readonly want: readonly string[];
      readonly flex?: readonly string[] | undefined;
      readonly ilvl?: number | undefined;
      readonly buy_price?: number | undefined;
      readonly fractured_buyout?: number | undefined;
      readonly fractured_target?: string | undefined;
      readonly catalyst_refill_cost?: number | undefined;
      readonly open_prefix?: number | undefined;
      readonly open_suffix?: number | undefined;
      readonly sims?: number | undefined;
      readonly seed?: number | undefined;
      readonly realm?: RealmName | undefined;
    }
  | {
      readonly mode: "instill_rank";
      readonly build_id: string;
      readonly limit?: number | undefined;
      readonly metric?: MetricName | undefined;
      readonly max_budget_ex?: number | undefined;
    }
  | {
      readonly mode: "rune_rank";
      readonly build_id: string;
      readonly slot?: string | undefined;
      readonly limit?: number | undefined;
      readonly metric?: MetricName | undefined;
      readonly max_budget_ex?: number | undefined;
    };

const ALLOWED_CRAFT_KEYS_BY_MODE: Readonly<Record<CraftMode, ReadonlySet<string>>> = {
  item_inspect: new Set(["mode", "item_text", "base", "ilvl"]),
  craft_inspect: new Set(["mode", "base", "ilvl", "lever"]),
  craft_odds: new Set([
    "mode",
    "base",
    "ilvl",
    "want",
    "item_text",
    "lever",
    "omens",
    "quality",
    "catalyst",
  ]),
  craft_plan_v2: new Set([
    "mode",
    "base",
    "ilvl",
    "want",
    "flex",
    "buy_price",
    "base_cost",
    "fractured_buyout",
    "fractured_target",
    "magic_seed_buyout",
    "catalyst_refill_cost",
    "open_prefix",
    "open_suffix",
    "sims",
    "seed",
    "realm",
  ]),
  craft_next_v2: new Set([
    "mode",
    "item_text",
    "want",
    "flex",
    "ilvl",
    "buy_price",
    "fractured_buyout",
    "fractured_target",
    "catalyst_refill_cost",
    "open_prefix",
    "open_suffix",
    "sims",
    "seed",
    "realm",
  ]),
  instill_rank: new Set(["mode", "build_id", "limit", "metric", "max_budget_ex"]),
  rune_rank: new Set(["mode", "build_id", "slot", "limit", "metric", "max_budget_ex"]),
};

function requireWantList(val: readonly string[] | undefined, mode: CraftMode): readonly string[] {
  if (val === undefined || val.length === 0) {
    throw new McpGuardError(
      "POE2-INVALID-ARGS",
      `Parameter 'want' (non-empty array) is required when mode='${mode}'.`,
    );
  }
  return val;
}

export function validateCraftAndItemArgs(raw: CraftAndItemRawArgs): CraftAndItemArgs {
  assertAllowedBranchKeys(raw, "mode", raw.mode, ALLOWED_CRAFT_KEYS_BY_MODE, "poe2_craft_and_item");
  const modeLabel = `mode='${raw.mode}'`;
  switch (raw.mode) {
    case "item_inspect":
      return {
        mode: "item_inspect",
        item_text: requireNonEmptyParam(raw.item_text, "item_text", modeLabel),
        base: raw.base,
        ilvl: raw.ilvl,
      };
    case "craft_inspect":
      return {
        mode: "craft_inspect",
        base: requireNonEmptyParam(raw.base, "base", modeLabel),
        ilvl: raw.ilvl,
        lever: raw.lever,
      };
    case "craft_odds":
      return {
        mode: "craft_odds",
        base: requireNonEmptyParam(raw.base, "base", modeLabel),
        want: requireWantList(raw.want, raw.mode),
        ilvl: raw.ilvl,
        item_text: raw.item_text,
        lever: raw.lever,
        omens: raw.omens,
        quality: raw.quality,
        catalyst: raw.catalyst,
      };
    case "craft_plan_v2":
      return {
        mode: "craft_plan_v2",
        base: requireNonEmptyParam(raw.base, "base", modeLabel),
        want: requireWantList(raw.want, raw.mode),
        flex: raw.flex,
        ilvl: raw.ilvl,
        buy_price: raw.buy_price,
        base_cost: raw.base_cost,
        fractured_buyout: raw.fractured_buyout,
        fractured_target: raw.fractured_target,
        magic_seed_buyout: raw.magic_seed_buyout,
        catalyst_refill_cost: raw.catalyst_refill_cost,
        open_prefix: raw.open_prefix,
        open_suffix: raw.open_suffix,
        sims: raw.sims,
        seed: raw.seed,
        realm: raw.realm,
      };
    case "craft_next_v2":
      return {
        mode: "craft_next_v2",
        item_text: requireNonEmptyParam(raw.item_text, "item_text", modeLabel),
        want: requireWantList(raw.want, raw.mode),
        flex: raw.flex,
        ilvl: raw.ilvl,
        buy_price: raw.buy_price,
        fractured_buyout: raw.fractured_buyout,
        fractured_target: raw.fractured_target,
        catalyst_refill_cost: raw.catalyst_refill_cost,
        open_prefix: raw.open_prefix,
        open_suffix: raw.open_suffix,
        sims: raw.sims,
        seed: raw.seed,
        realm: raw.realm,
      };
    case "instill_rank":
      return {
        mode: "instill_rank",
        build_id: requireNonEmptyParam(raw.build_id, "build_id", modeLabel),
        limit: raw.limit,
        metric: raw.metric,
        max_budget_ex: raw.max_budget_ex,
      };
    case "rune_rank":
      return {
        mode: "rune_rank",
        build_id: requireNonEmptyParam(raw.build_id, "build_id", modeLabel),
        slot: raw.slot,
        limit: raw.limit,
        metric: raw.metric,
        max_budget_ex: raw.max_budget_ex,
      };
  }
}
