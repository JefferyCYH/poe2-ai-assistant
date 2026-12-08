// SPDX-License-Identifier: GPL-3.0-only
import {
  type CookbookBuildSignals,
  EMPTY_COOKBOOK_RUNTIME_BUNDLE,
  matchCookbookForBuild,
  ownValue,
  readOptionalBoolean,
  readStringOr,
} from "@pob4agents/core";
import { detectInstalledEnginePatch, getGameDataStore } from "@pob4agents/importers";
import type {
  CookbookCategory,
  CookbookRuntimeBundle,
  DiagnoseCookbookNote,
  RedTextModEntry,
  RedTextSourceKind,
} from "@pob4agents/schema";
import { resolveAllocatedPassiveNames } from "../inspect_details.js";
import { inferPatchFromTreeVersion, TARGET_GAME_PATCH } from "../version_stamp.js";
import {
  type AnalyzerWorker,
  readInteger,
  readNumberArray,
  readRecord,
  readRecordArray,
  readStringArray,
} from "../worker_adapter.js";
import { makeRedTextEntry } from "./red_text_rules.js";

export interface EquippedItemTriggerInfo {
  readonly slotName?: string | undefined;
  readonly itemName?: string | undefined;
  readonly baseName?: string | undefined;
  readonly nameZh?: string | undefined;
  readonly inWeaponSetActive?: boolean | undefined;
}

export interface CookbookTriageInput {
  readonly probe: Readonly<Record<string, unknown>>;
  readonly skillGroups?: readonly Readonly<Record<string, unknown>>[] | undefined;
  readonly equippedItems?: readonly EquippedItemTriggerInfo[] | undefined;
  readonly allocatedPassives?: readonly string[] | undefined;
  readonly ascendClassName?: string | undefined;
  readonly engineDir?: string | undefined;
  readonly enginePatch?: string | undefined;
  readonly assetsDir?: string | undefined;
  readonly cookbookBundle?: CookbookRuntimeBundle | undefined;
  readonly lang?: string | undefined;
}

export interface CookbookTriageOutput {
  readonly gateEntries: readonly { readonly slug: string; readonly entry: RedTextModEntry }[];
  readonly notes: readonly DiagnoseCookbookNote[];
  readonly warnings: readonly string[];
  readonly coversUnsimulatedSkill: (skillName: string, skillNameZh?: string) => boolean;
}

function pushNonEmpty(target: string[], raw: string | undefined): void {
  if (raw === undefined) {
    return;
  }
  const trimmed = raw.trim();
  if (trimmed.length > 0) {
    target.push(trimmed);
  }
}

export function isSlotActiveForWeaponSet(
  slotName: string | undefined,
  activeWeaponSet: number,
): boolean {
  if (slotName === undefined) {
    return true;
  }
  const low = slotName.trim().toLowerCase();
  if (low === "weapon 1" || low === "weapon 2") {
    return activeWeaponSet !== 2;
  }
  if (low === "weapon 1 swap" || low === "weapon 2 swap") {
    return activeWeaponSet === 2;
  }
  return true;
}

export function extractEquippedItemsFromListing(
  listing: Readonly<Record<string, unknown>>,
): readonly EquippedItemTriggerInfo[] {
  const slots = readRecordArray(listing, "slots");
  const items = readRecordArray(listing, "items");
  if (slots.length === 0 || items.length === 0) {
    return [];
  }
  const byId = new Map<number, Readonly<Record<string, unknown>>>();
  for (const item of items) {
    const id = readInteger(item, "id", 0);
    if (id > 0) {
      byId.set(id, item);
    }
  }
  const out: EquippedItemTriggerInfo[] = [];
  for (const sl of slots) {
    const slotName = readStringOr(sl, "name").trim();
    const selId =
      readInteger(sl, "selItemId", 0) ||
      readInteger(sl, "selectedId", 0) ||
      readInteger(sl, "itemId", 0);
    if (slotName.length === 0 || selId <= 0) {
      continue;
    }
    const meta = byId.get(selId);
    if (meta === undefined) {
      continue;
    }
    const itemName =
      readStringOr(meta, "name").trim() ||
      readStringOr(meta, "title").trim() ||
      readStringOr(meta, "baseName").trim() ||
      undefined;
    const baseName = readStringOr(meta, "baseName").trim() || undefined;
    const nameZh =
      readStringOr(meta, "nameZh").trim() || readStringOr(meta, "itemNameZh").trim() || undefined;
    out.push({
      slotName,
      ...(itemName !== undefined ? { itemName } : {}),
      ...(baseName !== undefined ? { baseName } : {}),
      ...(nameZh !== undefined ? { nameZh } : {}),
    });
  }
  return out;
}

function isNodeActiveForWeaponSet(
  nodeId: number,
  nodeModes: Readonly<Record<string, unknown>>,
  activeWeaponSet: number,
): boolean {
  const rawMode = ownValue(nodeModes, String(nodeId));
  if (typeof rawMode !== "number" || !Number.isFinite(rawMode)) {
    return true;
  }
  const mode = Math.trunc(rawMode);
  return mode === 0 || mode === activeWeaponSet;
}

export function extractAllocatedPassivesFromTreePayload(
  treePayload: Readonly<Record<string, unknown>>,
  options: {
    readonly activeWeaponSet?: number | undefined;
    readonly treeVersion?: string | undefined;
    readonly engineDir?: string | undefined;
    readonly dataDir?: string | undefined;
    readonly lang?: string | undefined;
  },
): readonly string[] {
  const activeWs = options.activeWeaponSet ?? 1;
  const out: string[] = [];
  for (const directName of readStringArray(treePayload, "allocatedPassiveNames")) {
    pushNonEmpty(out, directName);
  }
  const nodeModesRaw = readRecord(treePayload, "nodeModes");
  const allocModesRaw = readRecord(treePayload, "allocModes");
  const nodeModes = Object.keys(nodeModesRaw).length > 0 ? nodeModesRaw : allocModesRaw;
  const treeNodeIds = readNumberArray(treePayload, "allocatedNodes")
    .map((n) => Math.trunc(n))
    .filter((id) => isNodeActiveForWeaponSet(id, nodeModes, activeWs));
  if (treeNodeIds.length > 0 && options.engineDir !== undefined) {
    try {
      const resolved = resolveAllocatedPassiveNames({
        allocatedNodes: treeNodeIds,
        overrides: readRecord(treePayload, "overrides"),
        treeVersion: options.treeVersion,
        engineDir: options.engineDir,
        dataDir: options.dataDir,
        lang: options.lang,
      });
      for (const name of resolved) {
        pushNonEmpty(out, name);
      }
    } catch {
      // Best-effort passive highlight lookup for Cookbook triggers.
    }
  }
  return out;
}

export interface ResolvedCookbookWorkerContext {
  readonly skillGroups?: readonly Readonly<Record<string, unknown>>[] | undefined;
  readonly equippedItems?: readonly EquippedItemTriggerInfo[] | undefined;
  readonly allocatedPassives?: readonly string[] | undefined;
  readonly enginePatch?: string | undefined;
}

/**
 * Fill any omitted Cookbook context fields (`skillGroups`, `equippedItems`,
 * `allocatedPassives`, `enginePatch`) from `probe` first and best-effort RPC fallbacks
 * so `refreshSlotRedTextGate` and `diagnoseBuild` compute identical gate keys and
 * cross-patch stale downgrades.
 */
export async function resolveCookbookContextFromWorker(
  worker: AnalyzerWorker,
  probe: Readonly<Record<string, unknown>>,
  options: {
    readonly skillGroups?: readonly Readonly<Record<string, unknown>>[] | undefined;
    readonly equippedItems?: readonly EquippedItemTriggerInfo[] | undefined;
    readonly allocatedPassives?: readonly string[] | undefined;
    readonly preloadedTreePayload?: Readonly<Record<string, unknown>> | undefined;
    readonly engineDir?: string | undefined;
    readonly enginePatch?: string | undefined;
    readonly assetsDir?: string | undefined;
    readonly cookbookBundle?: CookbookRuntimeBundle | undefined;
    readonly dataDir?: string | undefined;
    readonly lang?: string | undefined;
  },
): Promise<ResolvedCookbookWorkerContext> {
  const { bundle } = resolveRuntimeCookbookBundle({
    probe,
    assetsDir: options.assetsDir,
    engineDir: options.engineDir,
    cookbookBundle: options.cookbookBundle,
  });
  const needsItemFallback = bundle.entries.some(
    (e) =>
      (e.triggers.items?.length ?? 0) > 0 ||
      (e.triggers.all_of?.some((c) => (c.items?.length ?? 0) > 0) ?? false),
  );
  const needsPassiveFallback = bundle.entries.some(
    (e) =>
      (e.triggers.passives?.length ?? 0) > 0 ||
      (e.triggers.all_of?.some((c) => (c.passives?.length ?? 0) > 0) ?? false),
  );

  let skillGroups = options.skillGroups;
  if (skillGroups === undefined) {
    try {
      const skRes = await worker.call("list_skills", {});
      const parsedGroups = readRecordArray(skRes, "groups");
      if (parsedGroups.length > 0) {
        skillGroups = parsedGroups;
      }
    } catch {
      skillGroups = undefined;
    }
  }

  const probeHasEquipped = Array.isArray(probe.equippedActiveItems);
  let equippedItems = options.equippedItems;
  if (equippedItems === undefined && !probeHasEquipped && needsItemFallback) {
    try {
      const itemsRes = await worker.call("list_items", {});
      const parsedItems = extractEquippedItemsFromListing(itemsRes);
      if (parsedItems.length > 0) {
        equippedItems = parsedItems;
      }
    } catch {
      equippedItems = undefined;
    }
  }

  let treeVersion = readStringOr(probe, "treeVersion").trim() || undefined;
  let enginePatch = options.enginePatch;
  if (enginePatch === undefined) {
    if (treeVersion === undefined) {
      try {
        const infoRes = await worker.call("get_build_info", {});
        const infoTreeVer = readStringOr(infoRes, "treeVersion").trim();
        if (infoTreeVer.length > 0) {
          treeVersion = infoTreeVer;
        }
      } catch {
        treeVersion = undefined;
      }
    }
    enginePatch =
      (treeVersion !== undefined ? inferPatchFromTreeVersion(treeVersion) : undefined) ??
      detectInstalledEnginePatch(options.engineDir) ??
      TARGET_GAME_PATCH;
  }

  const activeWs = readInteger(probe, "activeWeaponSet", 1);
  const probeHasPassives = Array.isArray(probe.allocatedPassiveHighlights);
  let allocatedPassives = options.allocatedPassives;
  if (allocatedPassives === undefined && !probeHasPassives && needsPassiveFallback) {
    try {
      const treeRes = options.preloadedTreePayload ?? (await worker.call("get_tree_state", {}));
      const parsedPassives = extractAllocatedPassivesFromTreePayload(treeRes, {
        activeWeaponSet: activeWs,
        treeVersion,
        engineDir: options.engineDir,
        dataDir: options.dataDir,
        lang: options.lang,
      });
      if (parsedPassives.length > 0) {
        allocatedPassives = parsedPassives;
      }
    } catch {
      allocatedPassives = undefined;
    }
  }

  return {
    skillGroups,
    equippedItems,
    allocatedPassives,
    enginePatch,
  };
}

export function collectCookbookSignalsFromBuild(input: CookbookTriageInput): CookbookBuildSignals {
  const skills: string[] = [];
  const items: string[] = [];
  const passives: string[] = [];
  const activeWs = readInteger(input.probe, "activeWeaponSet", 1);

  for (const grp of input.skillGroups ?? []) {
    if (grp.enabled === false) {
      continue;
    }
    const g1 = readRecordArray(grp, "gems");
    const gems = g1.length > 0 ? g1 : readRecordArray(grp, "gemList");
    for (const gem of gems) {
      if (gem.enabled === false) {
        continue;
      }
      pushNonEmpty(skills, readStringOr(gem, "nameSpec"));
      pushNonEmpty(skills, readStringOr(gem, "name"));
      pushNonEmpty(skills, readStringOr(gem, "nameZh"));
    }
  }
  for (const sk of readRecordArray(input.probe, "unsimulatedSkills")) {
    pushNonEmpty(skills, readStringOr(sk, "skillName"));
    pushNonEmpty(skills, readStringOr(sk, "skillNameZh"));
  }

  for (const eq of input.equippedItems ?? []) {
    if (eq.inWeaponSetActive === false || !isSlotActiveForWeaponSet(eq.slotName, activeWs)) {
      continue;
    }
    pushNonEmpty(items, eq.itemName);
    pushNonEmpty(items, eq.baseName);
    pushNonEmpty(items, eq.nameZh);
  }
  for (const activeItem of readRecordArray(input.probe, "equippedActiveItems")) {
    const slotName = readStringOr(activeItem, "slot").trim() || undefined;
    if (
      readOptionalBoolean(activeItem, "inWeaponSetActive") === false ||
      !isSlotActiveForWeaponSet(slotName, activeWs)
    ) {
      continue;
    }
    pushNonEmpty(items, readStringOr(activeItem, "itemName"));
    pushNonEmpty(items, readStringOr(activeItem, "baseName"));
    pushNonEmpty(items, readStringOr(activeItem, "itemNameZh"));
  }
  for (const item of readRecordArray(input.probe, "items")) {
    const slotName = readStringOr(item, "slot").trim() || undefined;
    if (
      readOptionalBoolean(item, "inWeaponSetActive") === false ||
      !isSlotActiveForWeaponSet(slotName, activeWs)
    ) {
      continue;
    }
    pushNonEmpty(items, readStringOr(item, "itemName"));
    pushNonEmpty(items, readStringOr(item, "itemNameZh"));
  }

  pushNonEmpty(passives, input.ascendClassName);
  pushNonEmpty(passives, readStringOr(input.probe, "ascendClassName"));
  pushNonEmpty(passives, readStringOr(input.probe, "ascendClassNameZh"));
  for (const cp of readStringArray(input.probe, "charmCorePassives")) {
    pushNonEmpty(passives, cp);
  }
  for (const hl of readRecordArray(input.probe, "allocatedPassiveHighlights")) {
    pushNonEmpty(passives, readStringOr(hl, "name"));
    pushNonEmpty(passives, readStringOr(hl, "nameZh"));
  }
  for (const node of readRecordArray(input.probe, "passives")) {
    const allocMode = readInteger(node, "allocMode", 0);
    if (allocMode !== 0 && allocMode !== activeWs) {
      continue;
    }
    pushNonEmpty(passives, readStringOr(node, "dn"));
    pushNonEmpty(passives, readStringOr(node, "dnZh"));
    pushNonEmpty(passives, readStringOr(node, "ascendancyName"));
    pushNonEmpty(passives, readStringOr(node, "ascendancyNameZh"));
  }
  for (const p of input.allocatedPassives ?? []) {
    pushNonEmpty(passives, p);
  }

  return { skills, items, passives };
}

function mapCookbookCategoryToSourceKind(category: CookbookCategory): RedTextSourceKind {
  switch (category) {
    case "unique":
      return "unique_item";
    case "ascendancy":
      return "ascendancy";
    case "keystone":
      return "keystone";
    default:
      return "skill_loop";
  }
}

function resolveRuntimeCookbookBundle(input: CookbookTriageInput): {
  readonly bundle: CookbookRuntimeBundle;
  readonly loadWarning?: string | undefined;
} {
  if (input.cookbookBundle !== undefined) {
    return { bundle: input.cookbookBundle };
  }
  try {
    return {
      bundle: getGameDataStore({
        assetsDir: input.assetsDir,
        engineDir: input.engineDir,
      }).getCookbookBundle(),
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const reason = rawMsg
      .replace(/[\r\n\u2028\u2029]+/g, " ")
      .trim()
      .slice(0, 160);
    return {
      bundle: EMPTY_COOKBOOK_RUNTIME_BUNDLE,
      loadWarning: `[cookbook-degraded] Failed to load mechanics_cookbook.json.gz (${reason || "unreadable"}); Cookbook gate/notes skipped for this call.`,
    };
  }
}

export function evaluateCookbookForBuild(input: CookbookTriageInput): CookbookTriageOutput {
  const { bundle, loadWarning } = resolveRuntimeCookbookBundle(input);
  const warnings = loadWarning !== undefined ? [loadWarning] : [];
  const neverCovers = (): boolean => false;
  if (bundle.entries.length === 0) {
    return { gateEntries: [], notes: [], warnings, coversUnsimulatedSkill: neverCovers };
  }
  const signals = collectCookbookSignalsFromBuild(input);
  if (signals.skills.length === 0 && signals.items.length === 0 && signals.passives.length === 0) {
    return { gateEntries: [], notes: [], warnings, coversUnsimulatedSkill: neverCovers };
  }

  const probeTreeVer = readStringOr(input.probe, "treeVersion").trim();
  const enginePatch =
    input.enginePatch ??
    (probeTreeVer.length > 0 ? inferPatchFromTreeVersion(probeTreeVer) : undefined) ??
    detectInstalledEnginePatch(input.engineDir) ??
    TARGET_GAME_PATCH;
  const matched = matchCookbookForBuild(bundle, signals, { enginePatch });
  const preferZh = input.lang === undefined || input.lang.trim().toLowerCase().startsWith("zh");

  const gateEntries = matched.gates.map(({ entry }) => {
    const line = preferZh ? entry.summary_zh : entry.summary;
    const redEntry = makeRedTextEntry({
      kind: "cookbook_gate",
      tier: "core_suspect",
      sourceKind: mapCookbookCategoryToSourceKind(entry.category),
      sourceName: entry.title,
      sourceNameZh: entry.title_zh,
      line,
      parseFailure: "unsimulated",
      impactSummaryOverride: line,
      cookbookSlug: entry.slug,
      gateQuestion: entry.gate_question,
      gateQuestionZh: entry.gate_question_zh,
    });
    return { slug: entry.slug, entry: redEntry };
  });

  const gateOnlyBundle: CookbookRuntimeBundle = {
    schemaVersion: 1,
    generatedFrom: "matched_gates",
    counts: {
      total: matched.gates.length,
      active: matched.gates.length,
      needsReverify: 0,
      upstreamFixed: 0,
      retired: 0,
    },
    entries: matched.gates.map((g) => g.entry),
    archived: [],
  };
  const coversUnsimulatedSkill =
    gateOnlyBundle.entries.length === 0
      ? neverCovers
      : (skillName: string, skillNameZh?: string): boolean => {
          const probeSkills = skillNameZh !== undefined ? [skillName, skillNameZh] : [skillName];
          return (
            matchCookbookForBuild(
              gateOnlyBundle,
              { skills: probeSkills, items: [], passives: [] },
              { enginePatch },
            ).gates.length > 0
          );
        };

  return {
    gateEntries,
    notes: matched.notes,
    warnings,
    coversUnsimulatedSkill,
  };
}
