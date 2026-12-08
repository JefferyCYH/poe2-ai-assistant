// SPDX-License-Identifier: GPL-3.0-only
import { z } from "zod";
import {
  CookbookEntryFrontmatterSchema,
  CookbookRuntimeBundleSchema,
  DiagnoseCookbookNoteSchema,
} from "./cookbook.js";
import { CookbookSubmissionV2Schema } from "./cookbook_submission.js";
import {
  CraftInspectBaseOutputSchema,
  CraftOddsOutputSchema,
  CraftPlanOutputSchema,
  FactCardSchema,
  HallucinationWarningSchema,
  StaleBaseWarningSchema,
  WhatIfOutputSchema,
} from "./craft.js";
import {
  DaemonStateFileSchema,
  DaemonStatusOutputSchema,
  DiagnoseOutputSchema,
  LoadOutputSchema,
  ResistanceAuditSchema,
  StopOutputSchema,
  SummaryOutputSchema,
} from "./daemon.js";
import {
  CraftL10nDocSchema,
  DataManifestSchema,
  ModsviewWeightsDocSchema,
  QuestSpectreCatalogSchema,
  RuneInstillCatalogSchema,
  Trade2StatI18nDocSchema,
  WegameRunesGemsSchema,
  WeightsOverridesSchema,
} from "./data_assets.js";
import { ErrorEnvelopeSchema } from "./envelope.js";
import { CliErrorEnvelopeSchema } from "./error.js";
import { DataFingerprintSchema, SchemaDriftReportSchema } from "./fingerprint.js";
import {
  ActiveSkillDetailSchema,
  AllocatedTreeNotableEntrySchema,
  BuildSetsSummarySchema,
  SetSwitchOutputSchema,
} from "./inspect.js";
import {
  RedTextGateSummarySchema,
  RedTextModEntrySchema,
  RedTextNativeConfigHintSchema,
  UnsupportedModsAuditSchema,
} from "./red_text.js";
import {
  TabletInspectOutputSchema,
  TabletPlanInputSchema,
  TabletPlanOutputSchema,
  TabletRegexOutputSchema,
  WaystoneRegexOutputSchema,
} from "./tablet.js";
import {
  Trade2AuthContextSchema,
  Trade2PriceResultSchema,
  Trade2QueryBodySchema,
  Trade2SearchOutputSchema,
} from "./trade.js";

export type JsonSchemaTarget = "draft-2020-12" | "draft-7";

export interface ToJsonSchemaOptions {
  readonly target?: JsonSchemaTarget;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toJsonSchema(
  schema: z.ZodType,
  options: ToJsonSchemaOptions = {},
): Record<string, unknown> {
  const target = options.target ?? "draft-2020-12";
  const raw: unknown = z.toJSONSchema(schema, { target });
  if (!isPlainRecord(raw)) {
    throw new Error("Zod toJSONSchema did not return a JSON object");
  }
  return raw;
}

export const SCHEMA_REGISTRY = {
  ErrorEnvelope: ErrorEnvelopeSchema,
  CliErrorEnvelope: CliErrorEnvelopeSchema,
  DataFingerprint: DataFingerprintSchema,
  SchemaDriftReport: SchemaDriftReportSchema,
  DaemonStateFile: DaemonStateFileSchema,
  DaemonStatusOutput: DaemonStatusOutputSchema,
  LoadOutput: LoadOutputSchema,
  SummaryOutput: SummaryOutputSchema,
  ResistanceAudit: ResistanceAuditSchema,
  DiagnoseOutput: DiagnoseOutputSchema,
  RedTextModEntry: RedTextModEntrySchema,
  RedTextNativeConfigHint: RedTextNativeConfigHintSchema,
  RedTextGateSummary: RedTextGateSummarySchema,
  UnsupportedModsAudit: UnsupportedModsAuditSchema,
  AllocatedTreeNotableEntry: AllocatedTreeNotableEntrySchema,
  ActiveSkillDetail: ActiveSkillDetailSchema,
  BuildSetsSummary: BuildSetsSummarySchema,
  SetSwitchOutput: SetSwitchOutputSchema,
  StopOutput: StopOutputSchema,
  Trade2AuthContext: Trade2AuthContextSchema,
  Trade2QueryBody: Trade2QueryBodySchema,
  Trade2PriceResult: Trade2PriceResultSchema,
  Trade2SearchOutput: Trade2SearchOutputSchema,
  TabletPlanInput: TabletPlanInputSchema,
  TabletPlanOutput: TabletPlanOutputSchema,
  TabletInspectOutput: TabletInspectOutputSchema,
  TabletRegexOutput: TabletRegexOutputSchema,
  WaystoneRegexOutput: WaystoneRegexOutputSchema,
  StaleBaseWarning: StaleBaseWarningSchema,
  CraftInspectBaseOutput: CraftInspectBaseOutputSchema,
  CraftOddsOutput: CraftOddsOutputSchema,
  CraftPlanOutput: CraftPlanOutputSchema,
  WhatIfOutput: WhatIfOutputSchema,
  HallucinationWarning: HallucinationWarningSchema,
  FactCard: FactCardSchema,
  CraftL10nDoc: CraftL10nDocSchema,
  RuneInstillCatalog: RuneInstillCatalogSchema,
  WegameRunesGems: WegameRunesGemsSchema,
  ModsviewWeightsDoc: ModsviewWeightsDocSchema,
  WeightsOverrides: WeightsOverridesSchema,
  Trade2StatI18nDoc: Trade2StatI18nDocSchema,
  QuestSpectreCatalog: QuestSpectreCatalogSchema,
  DataManifest: DataManifestSchema,
  CookbookEntryFrontmatter: CookbookEntryFrontmatterSchema,
  CookbookRuntimeBundle: CookbookRuntimeBundleSchema,
  CookbookSubmissionV2: CookbookSubmissionV2Schema,
  DiagnoseCookbookNote: DiagnoseCookbookNoteSchema,
} as const;

export type SchemaRegistryName = keyof typeof SCHEMA_REGISTRY;

export function exportAllJsonSchemas(
  options: ToJsonSchemaOptions = {},
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, schema] of Object.entries(SCHEMA_REGISTRY)) {
    out[name] = toJsonSchema(schema, options);
  }
  return out;
}
