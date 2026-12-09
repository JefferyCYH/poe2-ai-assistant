// SPDX-License-Identifier: GPL-3.0-only
import { z } from "zod";
import { DiagnoseCookbookNoteSchema } from "./cookbook.js";
import { GameIdSchema } from "./envelope.js";
import { RedTextGateSummarySchema, UnsupportedModsAuditSchema } from "./red_text.js";

/**
 * Version of the CLI <-> daemon RPC. Bump it whenever an action, its params or
 * its result change shape: a CLI only talks to a daemon with the same
 * protocol and CLI version, and restarts any other.
 */
export const DAEMON_PROTOCOL_VERSION = 4;

/** Largest RPC request body the daemon reads; the client refuses larger ones up front. */
export const DAEMON_MAX_RPC_BODY_BYTES = 16 * 1024 * 1024;

export const DaemonStateFileSchema = z.object({
  game: GameIdSchema,
  pid: z.number().int().positive(),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  token: z.string().min(1),
  started_at: z.string().min(1),
  pob_dir: z.string().min(1),
  // Optional so a state file from an older daemon still parses (and mismatches).
  protocol: z.number().int().positive().optional(),
  cli_version: z.string().min(1).optional(),
});

export type DaemonStateFile = z.infer<typeof DaemonStateFileSchema>;

export const BuildPointsSchema = z.object({
  used: z.number().int().nonnegative(),
  total: z.number().int().nonnegative().optional(),
  ascendancyUsed: z.number().int().nonnegative().optional(),
  ascendancyTotal: z.number().int().nonnegative().optional(),
  weaponSet1Used: z.number().int().nonnegative().optional(),
  weaponSet2Used: z.number().int().nonnegative().optional(),
});

export type BuildPoints = z.infer<typeof BuildPointsSchema>;

export const BuildInfoSchema = z.object({
  level: z.number().int().min(1).max(100),
  classId: z.number().int().nonnegative(),
  className: z.string().min(1),
  ascendClassName: z.string(),
  treeVersion: z.string().min(1),
  points: z.union([z.number().int().nonnegative(), BuildPointsSchema]).optional(),
  name: z.string().optional(),
});

export type BuildInfo = z.infer<typeof BuildInfoSchema>;

export const DaemonSlotStatusSchema = z.object({
  alive: z.boolean(),
  hasLoadedBuild: z.boolean(),
  buildInfo: BuildInfoSchema.nullable().optional(),
  hello: z.record(z.string(), z.unknown()).nullable().optional(),
  redTextGate: RedTextGateSummarySchema.nullable().optional(),
  ackedGateKey: z.string().nullable().optional(),
});

export type DaemonSlotStatus = z.infer<typeof DaemonSlotStatusSchema>;

export const DaemonStatusOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  pid: z.number().int().nonnegative().nullable(),
  alive: z.boolean(),
  winLuaHost: z.boolean().optional(),
  stateFile: z.string().min(1),
  engineDir: z.string().min(1).optional(),
  protocol: z.number().int().positive().optional(),
  cliVersion: z.string().min(1).optional(),
  compatible: z.boolean().optional(),
  main: DaemonSlotStatusSchema.optional(),
  slots: z.record(z.string(), DaemonSlotStatusSchema).optional(),
});

export type DaemonStatusOutput = z.infer<typeof DaemonStatusOutputSchema>;

export const RunicWardModelStatusSchema = z.enum(["legacy", "current", "unknown"]);
export type RunicWardModelStatus = z.infer<typeof RunicWardModelStatusSchema>;

export const RunicWardProbeMethodSchema = z.enum([
  "probe",
  "source_fingerprint",
  "inconclusive",
  "inactive",
]);
export type RunicWardProbeMethod = z.infer<typeof RunicWardProbeMethodSchema>;

export const RunicWardDiagnosticSchema = z.strictObject({
  active: z.boolean(),
  status: RunicWardModelStatusSchema.exactOptional(),
  method: RunicWardProbeMethodSchema,
});
export type RunicWardDiagnostic = z.infer<typeof RunicWardDiagnosticSchema>;

export const EngineWarningSchema = z.looseObject({
  code: z.string().min(1),
  severity: z.enum(["critical", "warning", "advisory", "info"]).optional(),
  issue: z.string().min(1).optional(),
  status: RunicWardModelStatusSchema.optional(),
  message: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
});

export type EngineWarning = z.infer<typeof EngineWarningSchema>;

export const MainOutputShieldDiagnosticSchema = z.looseObject({
  installed: z.boolean().optional(),
  triggered: z.boolean().optional(),
  triggerCount: z.number().int().nonnegative().optional(),
  recovered: z.boolean().optional(),
  lastError: z.string().nullable().optional(),
  status: z.string().optional(),
});

export const MissingBaseDetectorDiagnosticSchema = z.looseObject({
  installed: z.boolean().optional(),
  droppedCount: z.number().int().nonnegative().optional(),
  droppedItems: z.array(z.record(z.string(), z.unknown())).optional(),
});

export const EngineDiagnosticsSchema = z.looseObject({
  ok: z.boolean().optional(),
  game: GameIdSchema.optional(),
  mainOutputShield: MainOutputShieldDiagnosticSchema.optional(),
  missingBaseDetector: MissingBaseDetectorDiagnosticSchema.optional(),
  runicWardModel: RunicWardDiagnosticSchema.exactOptional(),
  engineWarnings: z.array(EngineWarningSchema).optional(),
});

export type EngineDiagnostics = z.infer<typeof EngineDiagnosticsSchema>;

export const LoadOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  loaded: z.literal(true),
  target: z.string().min(1),
  sourceLabel: z.string().min(1),
  buildInfo: BuildInfoSchema,
  warnings: z.array(z.string()).optional(),
  fixupWarnings: z.array(z.string()).optional(),
  importWarnings: z.array(z.string()).optional(),
  engineWarnings: z.array(EngineWarningSchema).optional(),
  disconnectedNodesDropped: z.number().int().nonnegative().optional(),
  requestedNodeCount: z.number().int().nonnegative().optional(),
  loadedNodeCount: z.number().int().nonnegative().optional(),
  droppedNodeIds: z.array(z.number().int()).optional(),
});

export type LoadOutput = z.infer<typeof LoadOutputSchema>;

export const SummaryOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  rev: z.number().int().nonnegative().optional(),
  build: BuildInfoSchema,
  primaryDpsKey: z.string().min(1),
  primaryDps: z.number().finite(),
  totalEhp: z.number().finite(),
  life: z.number().finite(),
  spirit: z.number().finite(),
  offence: z.record(z.string(), z.number().finite().nullable()),
  defence: z.record(z.string(), z.number().finite().nullable()),
  warnings: z.array(z.string()),
  engineDiagnostics: EngineDiagnosticsSchema.exactOptional(),
});

export type SummaryOutput = z.infer<typeof SummaryOutputSchema>;

export const RESISTANCE_POLICY = "cap_plus_overcap_buffer_no_equalization" as const;
export const ResistancePolicySchema = z.literal(RESISTANCE_POLICY);
export type ResistancePolicy = z.infer<typeof ResistancePolicySchema>;

export const ResistanceElementNameSchema = z.enum(["Fire", "Cold", "Lightning", "Chaos"]);
export type ResistanceElementName = z.infer<typeof ResistanceElementNameSchema>;

export const ResistanceStatusSchema = z.enum([
  "uncapped",
  "capped_low_overcap",
  "capped_with_buffer",
  "below_floor",
  "healthy",
]);
export type ResistanceStatus = z.infer<typeof ResistanceStatusSchema>;

export const ResistanceElementAuditSchema = z.object({
  final: z.number().finite(),
  total: z.number().finite(),
  cap: z.number().finite(),
  overcapBuffer: z.number().finite(),
  capped: z.boolean(),
  status: ResistanceStatusSchema,
});

export type ResistanceElementAudit = z.infer<typeof ResistanceElementAuditSchema>;

export const ResistanceIssueSchema = z.object({
  code: z.enum(["resistance_uncapped", "resistance_low_overcap_buffer", "chaos_resistance_low"]),
  severity: z.enum(["critical", "warning", "advisory"]),
  element: ResistanceElementNameSchema,
  final: z.number().finite(),
  total: z.number().finite().optional(),
  cap: z.number().finite().optional(),
  deficit: z.number().finite().optional(),
  floor: z.number().finite().optional(),
  overcapBuffer: z.number().finite().optional(),
  recommendedBuffer: z.number().finite().optional(),
  message: z.string().min(1),
});

export type ResistanceIssue = z.infer<typeof ResistanceIssueSchema>;

export const ResistanceAuditSchema = z.object({
  policy: ResistancePolicySchema,
  overcapTargetPct: z.number().finite(),
  elements: z.object({
    Fire: ResistanceElementAuditSchema,
    Cold: ResistanceElementAuditSchema,
    Lightning: ResistanceElementAuditSchema,
    Chaos: ResistanceElementAuditSchema,
  }),
  allElementalCapped: z.boolean(),
  issues: z.array(ResistanceIssueSchema),
});

export type ResistanceAudit = z.infer<typeof ResistanceAuditSchema>;

export const DiagnoseFindingSchema = z.object({
  category: z.string().min(1),
  severity: z.enum(["critical", "warning", "advisory", "info"]),
  code: z.string().min(1).optional(),
  message: z.string().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type DiagnoseFinding = z.infer<typeof DiagnoseFindingSchema>;

export const DehydrationAuditSchema = z.object({
  flagged: z.boolean().optional(),
  inflatedStats: z.array(z.string()).optional(),
  rawPrimaryDps: z.number().finite().optional(),
  dehydratedPrimaryDps: z.number().finite().optional(),
  notes: z.array(z.string()).optional(),
});

export type DehydrationAudit = z.infer<typeof DehydrationAuditSchema>;

export const DiagnoseOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  summary: SummaryOutputSchema.omit({ ok: true, game: true }).or(SummaryOutputSchema),
  audit: z.object({
    resistances: ResistanceAuditSchema,
    dehydration: DehydrationAuditSchema.or(z.record(z.string(), z.unknown())),
    unsupportedMods: UnsupportedModsAuditSchema.exactOptional(),
  }),
  redTextGate: RedTextGateSummarySchema.exactOptional(),
  cookbookNotes: z.array(DiagnoseCookbookNoteSchema).readonly().exactOptional(),
  findings: z.array(DiagnoseFindingSchema),
  warnings: z.array(z.string()).optional(),
});

export type DiagnoseOutput = z.infer<typeof DiagnoseOutputSchema>;

export const StopOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  stopped: z.boolean(),
  pid: z.number().int().positive().nullable().optional(),
});

export type StopOutput = z.infer<typeof StopOutputSchema>;
