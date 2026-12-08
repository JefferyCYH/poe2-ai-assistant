// SPDX-License-Identifier: GPL-3.0-only
import type { V1ComparisonSnapshot } from "@pob4agents/analyzer";
import type {
  BuyVsCraftOption,
  FracturedComparisonInfo,
  SspV2PlanReport,
  SspV2ProfileId,
  SspV2RoutePlan,
} from "@pob4agents/craft";
import { isZhDisplayLang } from "../../display_lang.js";

function formatRiskTags(route: SspV2RoutePlan, isZh: boolean): string {
  if (route.riskSummary.length === 0) {
    return isZh ? "无显著低概率/黑盒风险" : "No major low-prob / empirical risk";
  }
  return route.riskSummary.map((b) => `[${b.code}]`).join(" ");
}

function formatGateTag(tier: SspV2RoutePlan["gateTier"], isZh: boolean): string {
  if (isZh) {
    return tier === "best" ? "最佳通过" : tier === "secondary" ? "次佳通过" : "超限";
  }
  return tier === "best" ? "Best pass" : tier === "secondary" ? "Secondary pass" : "Over gate";
}

function formatProfileTitle(route: SspV2RoutePlan, isZh: boolean): string {
  if (isZh) return route.profileLabel;
  const enLabels: Readonly<Record<SspV2ProfileId, string>> = {
    safe_steady: "Ergonomic Recommended (best route found by 2D Lagrangian gate search)",
    min_cost: "Lowest Market Cost (pure expected Ex minimum)",
    min_clicks: "Minimum Clicks (fewest average currency clicks)",
  };
  return enLabels[route.profileId];
}

function formatStrategyLabel(
  strategy: BuyVsCraftOption["strategy"],
  frac: FracturedComparisonInfo | null,
  isZh: boolean,
): string {
  if (strategy === "buy_finished") {
    return isZh ? "直购成品" : "Buy finished item";
  }
  if (strategy === "craft_from_fractured") {
    if (frac === null) return isZh ? "买分裂底自制" : "Craft from fractured base";
    const modeTag = isZh
      ? frac.selectionMode === "user_specified"
        ? "指定分裂"
        : "默认最稀有分裂"
      : frac.selectionMode === "user_specified"
        ? "specified"
        : "auto-rarest";
    return isZh
      ? `买分裂底自制（${modeTag}: ${frac.targetLabel}）`
      : `Craft from fractured base (${modeTag}: ${frac.targetLabel})`;
  }
  return isZh ? "白底自制" : "Craft from normal base";
}

function appendBuyVsCraftSection(lines: string[], report: SspV2PlanReport, isZh: boolean): void {
  const bvc = report.buyVsCraft;
  if (bvc === null) return;
  const frac = report.fracturedComparison;
  lines.push(
    "",
    isZh
      ? "#### 买成品 / 分裂底对比 (`buyVsCraft`)"
      : "#### Buy vs Craft Comparison (`buyVsCraft`)",
    isZh
      ? "| 获取方案 | 底材/购入 (Ex) | 制作通货期望 (Ex) | 总期望成本 (Ex) |"
      : "| Acquisition Strategy | Base / Buyout (Ex) | Craft Cost (Ex) | Total Expected (Ex) |",
    "| --- | ---: | ---: | ---: |",
  );
  for (let i = 0; i < bvc.options.length; i += 1) {
    const opt = bvc.options[i];
    if (opt === undefined) continue;
    const star = i === 0 ? " ★" : "";
    const label = formatStrategyLabel(opt.strategy, frac, isZh).replace(/\s*\r?\n\s*/g, " ");
    lines.push(
      `| ${label}${star} | ${opt.baseCostEx.toFixed(1)} | ${opt.craftCostEx.toFixed(1)} | ${opt.totalExpectedEx.toFixed(1)} |`,
    );
  }
  const bestLabel = formatStrategyLabel(bvc.recommendation, frac, isZh).replace(
    /\s*\r?\n\s*/g,
    " ",
  );
  if (isZh) {
    lines.push(
      `- 最优获取方式: **${bestLabel}** (${bvc.bestExpectedEx.toFixed(1)} Ex)${bvc.savingsVsSecondBestEx > 0 ? `，较次优方案省 **${bvc.savingsVsSecondBestEx.toFixed(1)} Ex**` : ""}`,
    );
  } else {
    lines.push(
      `- Best acquisition: **${bestLabel}** (${bvc.bestExpectedEx.toFixed(1)} Ex)${bvc.savingsVsSecondBestEx > 0 ? ` (saves **${bvc.savingsVsSecondBestEx.toFixed(1)} Ex** vs next best)` : ""}`,
    );
  }

  const buyEx = report.buyPriceEx;
  const safeR = report.routes.find((r) => r.profileId === "safe_steady");
  const minR = report.routes.find((r) => r.profileId === "min_cost");
  // Omit the Markdown band note when route costs include user-assumed jackpot resale credits
  // so prose advice never contradicts the no-credit buy-vs-craft verdict table.
  if (
    report.jackpotValuationSource !== "user_assumption" &&
    buyEx !== null &&
    buyEx > 0 &&
    safeR !== undefined &&
    minR !== undefined &&
    minR.expectedCostEx < buyEx &&
    buyEx < safeR.expectedCostEx
  ) {
    const saveVsSafe = safeR.expectedCostEx - buyEx;
    if (isZh) {
      lines.push(
        `- [双口径提示] 成品市价 (${buyEx.toFixed(1)} Ex) 低于体感推荐线 \`safe_steady\` (${safeR.expectedCostEx.toFixed(1)} Ex，直购省 ${saveVsSafe.toFixed(1)} Ex)，但高于极致省钱线 \`min_cost\` (${minR.expectedCostEx.toFixed(1)} Ex，需约 ${minR.expectedRestarts.toFixed(1)} 次重开 / ${minR.expectedClicks.toFixed(1)} 次点击)；仅当愿意承受高重开时自制才更便宜。`,
      );
    } else {
      lines.push(
        `- [Band note] Finished buyout (${buyEx.toFixed(1)} Ex) beats \`safe_steady\` (${safeR.expectedCostEx.toFixed(1)} Ex, saves ${saveVsSafe.toFixed(1)} Ex) but exceeds \`min_cost\` (${minR.expectedCostEx.toFixed(1)} Ex at ~${minR.expectedRestarts.toFixed(1)} restarts / ${minR.expectedClicks.toFixed(1)} clicks).`,
      );
    }
  }
}

function formatJackpotStatus(report: SspV2PlanReport, isZh: boolean): string {
  if (!report.jackpotEnabled) return isZh ? "关" : "off";
  const src = report.jackpotValuationSource;
  if (src === "user_assumption") {
    return isZh
      ? `用户假设估值/${report.graphStats.jackpotBranchesActive}条(不计入buyVsCraft)`
      : `user_assumption/${report.graphStats.jackpotBranchesActive} (excluded from buyVsCraft)`;
  }
  return isZh
    ? `仅分类识别/${report.graphStats.jackpotBranchesActive}条(0估值抵扣)`
    : `classification_only/${report.graphStats.jackpotBranchesActive} (0 resale discount)`;
}

export function formatCraftV2Markdown(
  report: SspV2PlanReport,
  title: string,
  options?: {
    readonly extraWarnings?: readonly string[];
    readonly v1Comparison?: V1ComparisonSnapshot | null;
    readonly lang?: string | undefined;
  },
): string {
  const isZh = options?.lang === undefined || isZhDisplayLang(options.lang);
  const lines: string[] = [
    `### ${title} [PoE2 ${report.patch} · engine=\`ssp_v2\`] — ${report.baseType} (\`${report.baseSlug}\`, ilvl ${report.ilvl})`,
  ];
  if (report.mustHaveTargets.length > 0) {
    lines.push(
      isZh
        ? `- 刚需目标 (mustHave): ${report.mustHaveTargets.join(", ")}`
        : `- Required targets (mustHave): ${report.mustHaveTargets.join(", ")}`,
    );
  }
  if (report.flexibleGoalsSummary.length > 0) {
    lines.push(
      isZh
        ? `- 弹性终点圈 (flex): ${report.flexibleGoalsSummary.join("; ")}`
        : `- Flexible goals (flex): ${report.flexibleGoalsSummary.join("; ")}`,
    );
  }
  const secR = Math.max(
    report.gateConfig.maxExpectedRestarts,
    report.gateConfig.secondaryMaxExpectedRestarts ?? 100,
  );
  const secC = Math.max(
    report.gateConfig.maxExpectedClicks,
    report.gateConfig.secondaryMaxExpectedClicks ?? 1000,
  );
  const recLabel = report.recommendedProfile ?? "none";
  lines.push(
    isZh
      ? `- 最终裁定: \`${report.verdict}\` | 推荐方案: \`${recLabel}\` | 体感约束: 最佳 <=${report.gateConfig.maxExpectedRestarts}重开/<=${report.gateConfig.maxExpectedClicks}点击 · 次佳 <=${secR}重开/<=${secC}点击 (双档拉格朗日寻优) | 风险预警线: 单步 <${(report.gateConfig.stepProbGate * 100).toFixed(0)}%`
      : `- Verdict: \`${report.verdict}\` | Recommended: \`${recLabel}\` | Ergonomic gate: best <=${report.gateConfig.maxExpectedRestarts} restarts/<=${report.gateConfig.maxExpectedClicks} clicks · secondary <=${secR}/<=${secC} (2D Lagrangian) | Step warning: <${(report.gateConfig.stepProbGate * 100).toFixed(0)}%`,
  );
  const truncTag = report.graphStats.truncated
    ? isZh
      ? " · ⚠️ 状态图已截断(>=8000)"
      : " · ⚠️ state graph truncated (>=8000)"
    : "";
  lines.push(
    isZh
      ? `- 双向剪枝图统计: 正向 ${report.graphStats.forwardReachableCount} ∩ 反向 ${report.graphStats.backwardViableCount} -> 有效交集 ${report.graphStats.intersectionStateCount} (剪除死胡同 ${report.graphStats.prunedDeadEnds}, Pareto 劣势剪枝 ${report.graphStats.gatedOutActions}, 止盈白名单=${formatJackpotStatus(report, true)})${truncTag}`
      : `- Pruned hypergraph: forward ${report.graphStats.forwardReachableCount} ∩ backward ${report.graphStats.backwardViableCount} -> active ${report.graphStats.intersectionStateCount} (dead-ends ${report.graphStats.prunedDeadEnds}, Pareto pruned ${report.graphStats.gatedOutActions}, jackpot=${formatJackpotStatus(report, false)})${truncTag}`,
  );
  if (!report.feasible) {
    lines.push(
      isZh
        ? `- [不可达] ${report.infeasibleReason ?? "当前状态空间内不存在可达路线"}`
        : `- [Infeasible] ${report.infeasibleReason ?? "No reachable crafting path in the modeled state space"}`,
    );
  }

  if (report.routes.length > 0) {
    lines.push(
      "",
      isZh
        ? "| 备选路线 | 模型期望 (Ex) | P50 / P80 / P95 | 预计点击 | 预计重开 | 体感门控 | 风险提示 |"
        : "| Route Profile | Model E[Cost] (Ex) | P50 / P80 / P95 | Clicks | Restarts | Gate | Risk Badges |",
      "| --- | ---: | --- | ---: | ---: | --- | --- |",
    );
    for (const r of report.routes) {
      const star = r.profileId === report.recommendedProfile ? " ★" : "";
      const convTag = r.converged ? "" : isZh ? " [未收敛]" : " [unconverged]";
      const fmtP = (v: number | null): string => (v === null ? "N/A" : v.toFixed(0));
      lines.push(
        `| ${r.profileId}${star}${convTag} | ${r.expectedCostEx.toFixed(1)} | ${fmtP(r.p50CostEx)} / ${fmtP(r.p80CostEx)} / ${fmtP(r.p95CostEx)} | ${r.expectedClicks.toFixed(1)} | ${r.expectedRestarts.toFixed(1)} | ${formatGateTag(r.gateTier, isZh)} | ${formatRiskTags(r, isZh)} |`,
      );
    }
  }

  appendBuyVsCraftSection(lines, report, isZh);

  const ms = report.magicSeedComparison;
  if (ms !== undefined && ms !== null) {
    const saveText =
      ms.savesVsNormalEx !== null
        ? ms.savesVsNormalEx >= 0
          ? isZh
            ? `，较白底自制省 **${ms.savesVsNormalEx.toFixed(1)} Ex**`
            : ` (saves **${ms.savesVsNormalEx.toFixed(1)} Ex** vs normal base)`
          : isZh
            ? `，较白底自制贵 **${Math.abs(ms.savesVsNormalEx).toFixed(1)} Ex**`
            : ` (**${Math.abs(ms.savesVsNormalEx).toFixed(1)} Ex** more expensive than normal base)`
        : "";
    lines.push(
      isZh
        ? `- 蓝底种子套利 (\`${ms.targetLabel}\`): 买蓝底 ${ms.magicSeedBuyoutEx.toFixed(1)} Ex + 后续制作期望 ${ms.craftExpectedCostEx.toFixed(1)} Ex = **${ms.totalExpectedEx.toFixed(1)} Ex**${saveText}`
        : `- Magic-seed arbitrage (\`${ms.targetLabel}\`): seed ${ms.magicSeedBuyoutEx.toFixed(1)} Ex + craft ${ms.craftExpectedCostEx.toFixed(1)} Ex = **${ms.totalExpectedEx.toFixed(1)} Ex**${saveText}`,
    );
  }

  for (const r of report.routes) {
    lines.push(
      "",
      `#### ${formatProfileTitle(r, isZh)} (\`${r.profileId}\`, confidence=\`${r.weightConfidence}\`)`,
    );
    if (r.gateNotes.length > 0) {
      lines.push(
        isZh ? `- [门控提示] ${r.gateNotes.join("；")}` : `- [Gate note] ${r.gateNotes.join("; ")}`,
      );
    }
    if (!r.converged) {
      lines.push(
        isZh
          ? "- [收敛提醒] 该路线策略迭代达到上限未完全收敛，数值仅供参考。"
          : "- [Convergence] Policy iteration hit its iteration cap without full convergence; treat figures as approximate.",
      );
    }
    if (!r.playbookComplete) {
      const firstHitPct =
        r.policySteps[0] !== undefined
          ? `${(r.policySteps[0].hitProbability * 100).toFixed(2)}%`
          : "N/A";
      lines.push(
        isZh
          ? `- [概率循环策略摘要 · 非完整线性脚本] 下方仅展示最佳命中分支示例（首步命中 p=${firstHitPct}）；期望流程需重复操作约 **${r.expectedClicks.toFixed(1)} 次点击** / 命中前按 \`onMiss\` 抢救或重开约 **${r.expectedRestarts.toFixed(1)} 次**。`
          : `- [Cyclic policy excerpt · NOT a complete linear script] Steps below show only the best-hit branch (first-step p=${firstHitPct}); expected execution repeats ≈**${r.expectedClicks.toFixed(1)} clicks** with ≈**${r.expectedRestarts.toFixed(1)} restarts**, following each step's \`onMiss\` on miss.`,
      );
    }
    for (const s of r.policySteps) {
      const om = s.omens.length > 0 ? ` + ${s.omens.join(" + ")}` : "";
      const badges =
        s.riskBadges.length > 0
          ? ` ⚠️ ${s.riskBadges.map((b) => `[${b.code}: ${b.message}]`).join(" ")}`
          : "";
      const missPrefix = isZh ? "失手" : "On miss";
      lines.push(
        `  ${s.stepIndex}. [${s.stage}] ${s.action}${om} (${s.stepCostEx.toFixed(2)} Ex, ${(s.hitProbability * 100).toFixed(2)}%) — ${s.goal} | ${missPrefix}: ${s.onMiss}${badges}`,
      );
      if (s.missBranches !== undefined && s.missBranches.length > 1) {
        const treeItems = s.missBranches
          .map(
            (b) =>
              `${b.outcomeStage} (${(b.probability * 100).toFixed(1)}%) -> ${b.recoveryAction}`,
          )
          .join(" | ");
        lines.push(
          isZh ? `     ↳ 失手分支决策树: ${treeItems}` : `     ↳ Miss decision tree: ${treeItems}`,
        );
      }
    }
  }

  const v1 = options?.v1Comparison;
  if (v1 !== undefined && v1 !== null) {
    const v2MinCost = report.routes.find((r) => r.profileId === "min_cost");
    const minDelta = v2MinCost !== undefined ? v2MinCost.expectedCostEx - v1.expectedCostEx : null;
    lines.push(
      "",
      isZh
        ? "#### A/B 实测对照：现有主线 v1 (`CraftMdpSolver`) vs 备选 v2 (`ssp_v2`)"
        : "#### A/B Benchmark: Legacy v1 (`CraftMdpSolver`) vs v2 (`ssp_v2`)",
      isZh
        ? `- v1 期望: **${v1.expectedCostEx.toFixed(1)} Ex** (P50=${v1.p50CostEx.toFixed(0)} / P80=${v1.p80CostEx.toFixed(0)} / P95=${v1.p95CostEx.toFixed(0)}, 重开率 ${(v1.restartRate * 100).toFixed(1)}%, 状态数 ${v1.mdpStatesSolved}, 裁定 \`${v1.recommendation}\`)`
        : `- v1 expected: **${v1.expectedCostEx.toFixed(1)} Ex** (P50=${v1.p50CostEx.toFixed(0)} / P80=${v1.p80CostEx.toFixed(0)} / P95=${v1.p95CostEx.toFixed(0)}, restart ${(v1.restartRate * 100).toFixed(1)}%, states ${v1.mdpStatesSolved}, verdict \`${v1.recommendation}\`)`,
      isZh
        ? `- v2 推荐路线 (\`${report.recommendedProfile}\`) 差值: ${v1.deltaExpectedExVsV2Recommended >= 0 ? "+" : ""}${v1.deltaExpectedExVsV2Recommended.toFixed(1)} Ex${minDelta !== null ? ` | 同口径 \`min_cost\` 差值: ${minDelta >= 0 ? "+" : ""}${minDelta.toFixed(1)} Ex` : ""}`
        : `- v2 recommended (\`${report.recommendedProfile}\`) delta: ${v1.deltaExpectedExVsV2Recommended >= 0 ? "+" : ""}${v1.deltaExpectedExVsV2Recommended.toFixed(1)} Ex${minDelta !== null ? ` | same-metric \`min_cost\` delta: ${minDelta >= 0 ? "+" : ""}${minDelta.toFixed(1)} Ex` : ""}`,
    );
  }

  if (report.modelNotes.length > 0) {
    lines.push(
      "",
      isZh ? "#### 模型边界说明" : "#### Model Assumptions & Boundaries",
      ...report.modelNotes.map((n) => `- ${n}`),
    );
  }

  const seen = new Set<string>();
  for (const w of [...report.warnings, ...(options?.extraWarnings ?? [])]) {
    if (w.length > 0 && !seen.has(w)) {
      seen.add(w);
      lines.push(`- [Note] ${w}`);
    }
  }
  return lines.join("\n");
}
