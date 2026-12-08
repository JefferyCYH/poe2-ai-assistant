// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cxToCraftPriceBook } from "@pob4agents/analyzer";
import { AppError, EXIT_CODES, isRecord } from "@pob4agents/core";
import {
  type CraftPlaybookSpec,
  type CraftPlaybookStepSpec,
  type CraftPlaybookVerifyReport,
  CraftSspV2Solver,
  verifyCraftPlaybook,
} from "@pob4agents/craft";
import { loadCraftEngine } from "../../../assets/data_loader.js";
import { parseIntFlag, parseSubFlags } from "../../args.js";
import { emitCommandOutput } from "../../output.js";
import type { CliCommandContext } from "../../types.js";
import {
  parseTrade2RealmFlag,
  resolveCliCxPriceBook,
  resolveDefaultLeagueForRealm,
} from "../trade/helpers.js";

function readStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x === "string" && x.trim().length > 0) out.push(x.trim());
  }
  return out;
}

function parseStepSpec(raw: unknown, index: number): CraftPlaybookStepSpec {
  if (!isRecord(raw) || typeof raw.lever !== "string" || raw.lever.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Playbook step[${index}] must be an object with a non-empty 'lever' string.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const id =
    typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id.trim() : `step_${index + 1}`;
  return {
    id,
    lever: raw.lever.trim(),
    ...(Array.isArray(raw.omens) ? { omens: readStringList(raw.omens) } : {}),
    ...(typeof raw.quality === "number" ? { quality: raw.quality } : {}),
    ...(typeof raw.catalyst === "string" ? { catalyst: raw.catalyst.trim() } : {}),
    ...(Array.isArray(raw.targetMods) ? { targetMods: readStringList(raw.targetMods) } : {}),
    ...(typeof raw.onHit === "string" ? { onHit: raw.onHit.trim() } : {}),
    ...(typeof raw.onMiss === "string" ? { onMiss: raw.onMiss.trim() } : {}),
    ...(typeof raw.maxAttempts === "number" ? { maxAttempts: raw.maxAttempts } : {}),
  };
}

function parsePlaybookSpecJson(rawText: string): CraftPlaybookSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Invalid playbook JSON: ${err instanceof Error ? err.message : String(err)}`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (!isRecord(parsed) || typeof parsed.base !== "string" || parsed.base.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Playbook JSON must include a non-empty 'base' string.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const ilvl = typeof parsed.ilvl === "number" && Number.isFinite(parsed.ilvl) ? parsed.ilvl : 82;
  const goalTargets = readStringList(parsed.goalTargets);
  const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
  const steps = rawSteps.map((s, i) => parseStepSpec(s, i));
  return {
    base: parsed.base.trim(),
    ilvl,
    ...(typeof parsed.baseCostEx === "number" && Number.isFinite(parsed.baseCostEx)
      ? { baseCostEx: parsed.baseCostEx }
      : {}),
    goalTargets,
    steps,
  };
}

interface V2PlaybookBaseline {
  readonly safeSteadyEx: number | null;
  readonly minCostEx: number | null;
  readonly deltaVsSafeSteadyEx: number | null;
}

function formatVerifyMarkdown(
  report: CraftPlaybookVerifyReport,
  v2: V2PlaybookBaseline | null,
): string {
  const lines: string[] = [
    `### PoE2 Crafting Playbook Verification — ${report.baseType} (\`${report.baseSlug || "unknown"}\`, ilvl ${report.ilvl})`,
    `- 状态: ${report.valid ? "✅ 合法通过 (valid)" : "❌ 存在非法步骤 (invalid)"} | 目标: ${report.goalTargets.join(", ") || "N/A"} | 模拟次数: ${report.nSims} (seed=${report.seed})`,
  ];
  if (!report.valid) {
    lines.push("", "#### 合法性问题 (`legalityIssues`)");
    for (const iss of report.legalityIssues) {
      lines.push(`- [${iss.stepId}] \`${iss.code}\`: ${iss.message}`);
    }
    return lines.join("\n");
  }
  lines.push(
    `- 期望成本: **${report.expectedCostEx?.toFixed(2) ?? "N/A"} Ex** (P50=${report.p50CostEx ?? "N/A"} / P80=${report.p80CostEx ?? "N/A"} / P95=${report.p95CostEx ?? "N/A"})`,
    `- 预计点击: ${report.expectedClicks?.toFixed(1) ?? "N/A"} | 预计重开: ${report.expectedRestarts?.toFixed(2) ?? "N/A"} (重开率 ${(report.restartRate * 100).toFixed(1)}%) | 完成率: ${(report.completionRate * 100).toFixed(1)}%`,
  );
  if (v2 !== null) {
    lines.push(
      `- 对比 \`ssp_v2\`: safe_steady=${v2.safeSteadyEx !== null ? `${v2.safeSteadyEx.toFixed(1)} Ex` : "N/A"}, min_cost=${v2.minCostEx !== null ? `${v2.minCostEx.toFixed(1)} Ex` : "N/A"}${v2.deltaVsSafeSteadyEx !== null ? ` (本方案差值 ${v2.deltaVsSafeSteadyEx >= 0 ? "+" : ""}${v2.deltaVsSafeSteadyEx.toFixed(1)} Ex)` : ""}`,
    );
  }
  if (report.perStepAttribution.length > 0) {
    lines.push(
      "",
      "| Step ID | 通货 + 预兆 | 平均点击 | 平均成本 (Ex) | 成本占比 |",
      "| --- | --- | ---: | ---: | ---: |",
    );
    for (const s of report.perStepAttribution) {
      const act = s.omens.length > 0 ? `${s.lever} + ${s.omens.join(" + ")}` : s.lever;
      lines.push(
        `| ${s.stepId} | ${act} | ${s.avgClicks.toFixed(2)} | ${s.avgCostEx.toFixed(2)} | ${s.costSharePct.toFixed(1)}% |`,
      );
    }
  }
  for (const w of report.warnings) {
    lines.push(`- [Note] ${w}`);
  }
  return lines.join("\n");
}

export async function runCraftVerifyPlaybookCommand(
  ctx: CliCommandContext,
  args: readonly string[],
): Promise<number> {
  const parsed = parseSubFlags(
    args,
    {
      positionals: 1,
      booleans: ["--compare-v2"],
      strings: ["--file", "--text", "--sims", "--seed", "--realm", "--league"],
      multiples: ["--exclude"],
    },
    "craft verify-playbook",
  );

  const filePath = parsed.strings.get("--file") ?? parsed.positionals[0];
  const inlineText = parsed.strings.get("--text");
  let rawJson: string;
  if (inlineText !== undefined && inlineText.trim().length > 0) {
    rawJson = inlineText;
  } else if (filePath !== undefined && filePath.trim().length > 0) {
    rawJson = readFileSync(resolve(ctx.cwd, filePath), "utf8");
  } else {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft verify-playbook requires --file <playbook.json> or --text '<json>'.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const spec = parsePlaybookSpecJson(rawJson);
  const nSims =
    parseIntFlag(parsed.strings.get("--sims"), "--sims", {
      min: 20,
      max: 20_000,
      fallback: 1000,
    }) ?? 1000;
  const seed = parseIntFlag(parsed.strings.get("--seed"), "--seed", { fallback: 42 }) ?? 42;
  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });
  const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
  const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
  const cxBook = await resolveCliCxPriceBook(ctx, league);
  const pb = cxToCraftPriceBook(cxBook, parsed.multiples.get("--exclude") ?? []);

  const report = verifyCraftPlaybook(engine, spec, { priceBook: pb, nSims, seed });
  let v2Baseline: V2PlaybookBaseline | null = null;
  if (parsed.booleans.get("--compare-v2") === true && report.valid) {
    const bEntry = engine.resolveBase(spec.base);
    const solver = new CraftSspV2Solver(engine);
    const v2 = solver.planCraftV2(
      bEntry,
      spec.ilvl,
      { mustHave: spec.goalTargets },
      {
        priceBook: pb,
        baseCostEx: spec.baseCostEx ?? 2.0,
        nSims: Math.min(400, nSims),
        seed,
      },
    );
    const safeR = v2.routes.find((r) => r.profileId === "safe_steady");
    const minR = v2.routes.find((r) => r.profileId === "min_cost");
    const safeEx = safeR?.expectedCostEx ?? null;
    v2Baseline = {
      safeSteadyEx: safeEx,
      minCostEx: minR?.expectedCostEx ?? null,
      deltaVsSafeSteadyEx:
        safeEx !== null && report.expectedCostEx !== null
          ? Number((report.expectedCostEx - safeEx).toFixed(2))
          : null,
    };
  }

  const md = formatVerifyMarkdown(report, v2Baseline);
  return emitCommandOutput(
    ctx,
    {
      ...report,
      cxSource: cxBook.sourceSummary,
      ...(v2Baseline !== null ? { v2Comparison: v2Baseline } : {}),
    },
    md,
  );
}
