// SPDX-License-Identifier: GPL-3.0-only
/**
 * The daemon RPC actions and the params each accepts: the one list both the
 * client (compile-time types) and the daemon (validation before a handler
 * runs) use. Handlers still receive the raw params, so a key a schema does not
 * name passes through unread, as before; a named key of the wrong type is
 * refused. `null` counts as absent, as the handlers' readers treat it.
 */
import { z } from "zod";

const str = z.string().nullish();
const num = z.number().nullish();
const posInt = z.number().int().positive().nullish();
const bool = z.boolean().nullish();

const NUMERIC_ID_TEXT_RE = /^-?\d+(?:\.\d+)?$/;
const POSITIVE_INT_TEXT_RE = /^[1-9]\d*$/;

function isValidRpcSetIdString(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (NUMERIC_ID_TEXT_RE.test(trimmed)) {
    if (!POSITIVE_INT_TEXT_RE.test(trimmed)) {
      return false;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && String(parsed) === trimmed;
  }
  return true;
}

const idVal = z
  .union([
    z.number().int().positive(),
    z.string().refine(isValidRpcSetIdString, {
      message: "Set ID must be a positive safe integer or a non-empty identifier.",
    }),
  ])
  .nullish();
const record = z.record(z.string(), z.unknown()).nullish();

/** The slot an action works on; the daemon normalises the name. */
const target = { target: str };

const NoParams = z.object({});
const TargetOnly = z.object(target);

const LoadParams = z.object({
  ...target,
  // The first string of code, xml, xml_code, source is the build to load.
  code: str,
  xml: str,
  xml_code: str,
  source: str,
  sourceLabel: str,
  builds_dir: str,
  proxy: str,
  offline: bool,
  buildInfo: record,
});

const EngineRpcParams = z.object({
  ...target,
  method: z.string(),
  params: record,
  red_text_ack: str,
});

const CraftCandidate = z.object({
  baseName: z.string(),
  targets: z.array(z.string()).readonly(),
  label: str,
  ilvl: num,
  estimatedDpsGainPct: num,
  estimatedEhpGainPct: num,
});

export const DAEMON_RPC_PARAMS = {
  ping: NoParams,
  status: NoParams,
  stop: NoParams,
  load: LoadParams,
  slot_load: LoadParams,
  undo: TargetOnly,
  slot_undo: TargetOnly,
  redo: TargetOnly,
  slot_redo: TargetOnly,

  update: z.object({
    check_only: bool,
    offline: bool,
    force: bool,
    proxy: str,
    mirror: str,
    source: str,
    engine_ref: str,
  }),
  lang: z.object({ lang: str }),
  bridge_rpc: EngineRpcParams,
  rpc: EngineRpcParams,
  cpu_ping: z.object({ payload: str }),
  craft_mdp: z.object({ caseId: str }),
  relic_2d: NoParams,

  export: z.object({ ...target, include_xml: bool, format: str }),
  notes: TargetOnly,
  summary: z.object({ ...target, full: bool }),
  audit: z.object({ ...target, overcap: num, chaos_floor: num, all_red: bool }),
  ring_upgrade: z.object({
    ...target,
    slot: z.enum(["Ring 1", "Ring 2"]),
    league: str,
    generate_query: bool,
    snapshot: str,
    red_text_ack: str,
    items: z
      .array(z.object({ id: z.string().min(1), itemText: z.string().min(1).max(16384) }))
      .max(50)
      .nullish(),
  }),
  slot_red_text_gate: z.object({ ...target, red_text_ack: str }),
  diagnose: z.object({
    ...target,
    source: str,
    xml: str,
    code: str,
    sourceLabel: str,
    overcap: num,
    chaos_floor: num,
    node_power: bool,
    all_red: bool,
    full: bool,
    offline: bool,
    red_text_ack: str,
  }),
  compare: z.object({
    ...target,
    ref_source: str,
    ref_xml: str,
    ref_target: str,
    offline: bool,
  }),
  diff: z.object({ ...target, source: str, xml: str, offline: bool }),
  items: z.object({ ...target, slot: str, include_raw: bool, full: bool }),
  skills: z.object({ ...target, full: bool }),
  config: z.object({ ...target, full: bool }),
  config_list: z.object({ ...target, full: bool }),
  tree: TargetOnly,
  sets: TargetOnly,
  switch_set: z.object({
    ...target,
    item_set_id: idVal,
    skill_set_id: idVal,
    spec_id: posInt,
    config_set_id: idVal,
    commit: bool,
    apply: bool,
    red_text_ack: str,
  }),
  tree_jewel_radar: z.object({
    ...target,
    families: z.array(z.string()).readonly().nullish(),
    radiusTier: str,
    topStage2: num,
    includeTimelessQuery: bool,
    mainSkillName: str,
  }),
  tree_optimize: z.object({
    ...target,
    mode: str,
    metric: str,
    limit: num,
    maxPoints: num,
    maxClusterSize: num,
    maxWeaponSetPoints: num,
    protectedNodeIds: z.array(z.number()).readonly().nullish(),
    targetNodeIds: z.array(z.number()).readonly().nullish(),
    red_text_ack: str,
  }),
  // Every other key is the mutation spec, which the analyzer validates.
  what_if: z.looseObject({
    ...target,
    apply: bool,
    variants: z.array(z.unknown()).readonly().nullish(),
    red_text_ack: str,
  }),
  item_ablate: z.object({ ...target, slot: str, raw_item_text: str, include_implicits: bool }),
  ablate: z.object({
    ...target,
    kind: str,
    metric: str,
    top: num,
    pairs: num,
    max_singles: num,
    pair_pool: num,
    dry_run: bool,
    red_text_ack: str,
  }),
  uniques: z.object({
    ...target,
    slot: str,
    stat: str,
    top: num,
    eval_sanctified: bool,
    max_scan: num,
  }),
  item_db: z.object({
    ...target,
    slot: str,
    stat: str,
    top: num,
    eval_sanctified: bool,
    max_scan: num,
  }),

  rune_rank: z.object({
    ...target,
    slot: str,
    item_type: str,
    base_name: str,
    metric: str,
    level: num,
    shaman: bool,
    budget: num,
    limit: num,
    top_live_eval: num,
    red_text_ack: str,
  }),
  rank_instill: z.object({
    ...target,
    metric: str,
    budget: num,
    limit: num,
    top_live_eval: num,
    red_text_ack: str,
  }),
  fix_gaps: z.object({
    ...target,
    overcap: num,
    chaos_target: num,
    apply: bool,
    red_text_ack: str,
  }),
  // `apply` is sent by `spirit --apply`; the handler does not act on it yet.
  spirit: z.object({ ...target, metric: str, full_repack: bool, apply: bool }),
  craft_for_slot: z.object({
    ...target,
    slot: str,
    budgetEx: num,
    candidates: z.array(CraftCandidate).readonly().nullish(),
    realm: str,
    nSims: num,
    seed: num,
    red_text_ack: str,
  }),
} as const;

export type DaemonRpcAction = keyof typeof DAEMON_RPC_PARAMS;

/** What a client may send for `action`. */
export type DaemonRpcParams<A extends DaemonRpcAction> = z.input<(typeof DAEMON_RPC_PARAMS)[A]>;

export function isDaemonRpcAction(name: string): name is DaemonRpcAction {
  return Object.hasOwn(DAEMON_RPC_PARAMS, name);
}
