// SPDX-License-Identifier: GPL-3.0-only
/**
 * The engine methods the CLI calls and the params it sends each: PoB's
 * `bridge.lua` plus the handlers in `assets/lua`. `call` checks a name and its
 * params against this table at compile time; the daemon's `rpc` passthrough
 * and the generic request port use `callRaw`, which the engine checks instead.
 * Results stay records that callers narrow. Add a method here before calling it.
 */

type NoParams = Readonly<Record<string, never>>;

export type EngineMethodParams = {
  // Engine and session
  version: NoParams;
  set_locale: { readonly lang: string };
  get_engine_diagnostics: NoParams;
  pump: { readonly seconds: number };

  // Whole build
  import_code: { readonly code: string; readonly mode: "replace" };
  export_code: NoParams;
  save_xml: NoParams;
  get_build_info: NoParams;
  get_build_header: NoParams;
  get_notes: NoParams;
  set_build_field: { readonly field: "level"; readonly value: number };

  // Stats
  get_stats: NoParams;
  get_sidebar: NoParams;
  // Provided by direct_calc_kernel.lua; advertised via `caps.directCalc`.
  direct_calc: NoParams;
  // Provided by fast_calc_cow.lua; advertised via `caps.clearDerivedCache`.
  clear_derived_cache: {
    readonly stats: readonly string[];
    readonly baseline: Readonly<Record<string, unknown>>;
  };

  // Copy-on-write snapshots
  // fast_calc_cow.lua captures `isolateDerivedStats` on snapshot and clears `clearDerivedStats` on restore.
  cow_snapshot: { readonly isolateDerivedStats: readonly string[] };
  cow_restore: {
    readonly snapId: string;
    readonly clearDerivedStats: readonly string[];
    readonly drop?: boolean;
    readonly rebuild?: boolean;
  };
  cow_drop: { readonly snapId: string };

  // Skills and config
  list_skills: NoParams;
  set_skill_set: { readonly id: number | string };
  set_gem: {
    readonly group: number;
    readonly index: number;
    readonly level?: number;
    readonly quality?: number;
    readonly enabled?: boolean;
  };
  set_group: { readonly index: number; readonly enabled: boolean };
  select_best_main_skill: { readonly apply: boolean };
  set_skill_weapon_set: {
    readonly index: number;
    readonly gemIndex?: number;
    readonly set1?: boolean;
    readonly set2?: boolean;
  };
  list_config: NoParams;
  set_config_set: { readonly id: number | string };
  set_config: { readonly var: string; readonly value: unknown };
  // fast_calc_cow.lua overrides set_custom_mods for PoB2 (reading `text` or `list`); bridge.lua fallback reads `list`.
  set_custom_mods: {
    readonly text: string;
    readonly list: readonly {
      readonly title: string;
      readonly enabled: boolean;
      readonly text: string;
    }[];
  };

  // Items
  list_items: NoParams;
  set_item_set: { readonly id: number | string };
  item_raw: { readonly id: number | string };
  item_tooltip: { readonly raw: string; readonly slotName: string; readonly compare: boolean };
  add_item: { readonly raw: string; readonly slotName?: string };
  equip_item: { readonly id: number | string; readonly slotName: string };
  unequip_slot: { readonly slotName: string };
  set_slot_active: { readonly slotName: string; readonly active: boolean };
  get_weapon_set_state: NoParams;
  set_weapon_swap: { readonly on: boolean };
  rank_uniques_slot: {
    readonly slot: string;
    readonly top: number;
    readonly evalSanctified: boolean;
    readonly maxScan: number;
    readonly stat?: string;
  };
  trade_generate_query: {
    readonly slotName: string;
    readonly league?: string | undefined;
  };
  trade_eval_items: {
    readonly slotName: string;
    readonly items: readonly { readonly id: string; readonly itemText: string }[];
    readonly stat?: string;
    readonly ehpWeight?: number;
    readonly includeRingConstraints?: boolean;
  };

  // Passive tree
  get_tree_state: NoParams;
  list_specs: NoParams;
  set_active_spec: { readonly index: number };
  // Provided by tree_topology_kernel.lua (advertised via `caps.treeTopology`); callers fall back to tree.lua.
  get_tree_topology: { readonly version?: string };
  tree_data: NoParams;
  tree_click: { readonly id: number };
  tree_attribute: { readonly id: number; readonly attribute: number };
  set_alloc_mode: { readonly mode: number };
  eval_isolated_node: { readonly id: number };
  toggle_isolated_node: { readonly id: number };
  node_power: { readonly maxDepth: number };

  // Analysis kernels
  compute_grad_build: { readonly includeResists: boolean };
  deep_audit_probe: NoParams;
  eval_honest_dehydration: NoParams;
  get_spirit_breakdown: NoParams;
  red_text_probe: NoParams;
};

export type EngineMethod = keyof EngineMethodParams;

/** Calls one engine method from the table, for code that is handed a bridge. */
export type EngineCaller = <M extends EngineMethod>(
  method: M,
  params: EngineMethodParams[M],
) => Promise<Record<string, unknown>>;

/** One call in a batch; `method` picks the params type, required unless the method takes none. */
export type EngineCall = {
  readonly [M in EngineMethod]: EngineMethodParams[M] extends NoParams
    ? { readonly method: M; readonly params?: NoParams | undefined }
    : { readonly method: M; readonly params: EngineMethodParams[M] };
}[EngineMethod];
