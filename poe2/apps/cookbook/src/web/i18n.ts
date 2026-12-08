// SPDX-License-Identifier: GPL-3.0-only
import type { CookbookCategory, CookbookEvidenceTier, CookbookSeverity } from "@pob4agents/schema";
import type { CookbookEntryStatus } from "../cookbook/store.js";

export type UiLang = "zh" | "en";

export function parseUiLang(raw: string | null | undefined): UiLang {
  return raw?.trim().toLowerCase() === "en" ? "en" : "zh";
}

export interface UiStrings {
  readonly siteTitle: string;
  readonly siteSubtitle: string;
  readonly navBrowse: string;
  readonly navSubmit: string;
  readonly switchLangLabel: string;
  readonly searchPlaceholder: string;
  readonly filterAllCategories: string;
  readonly filterAllSeverities: string;
  readonly filterAllPatches: string;
  readonly filterAllStatuses: string;
  readonly filterApply: string;
  readonly filterReset: string;
  readonly statsShowing: (shown: number, total: number, active: number) => string;
  readonly emptyState: string;
  readonly labelMisconception: string;
  readonly labelSummary: string;
  readonly labelGateQuestion: string;
  readonly labelDetails: string;
  readonly labelSources: string;
  readonly labelContributor: string;
  readonly labelVerifiedAt: string;
  readonly submitHeading: string;
  readonly submitIntro: string;
  readonly submitNoLoginNote: string;
  readonly fieldMechanicName: string;
  readonly fieldMechanicHint: string;
  readonly fieldGamePatch: string;
  readonly fieldSeverity: string;
  readonly severityGateOption: string;
  readonly severityAdvisoryOption: string;
  readonly fieldMisconception: string;
  readonly fieldMisconceptionHint: string;
  readonly fieldConclusion: string;
  readonly fieldConclusionHint: string;
  readonly fieldEvidence: string;
  readonly fieldEvidenceHint: string;
  readonly fieldContributor: string;
  readonly fieldContributorHint: string;
  readonly submitButton: string;
  readonly submittingButton: string;
  readonly backToBrowse: string;
  readonly receiptTitle: string;
  readonly receiptIdLabel: string;
  readonly receiptIssueLabel: string;
  readonly receiptStatusBridged: string;
  readonly receiptStatusQueued: string;
  readonly errorTitle: string;
  readonly footerNote: string;
}

const ZH_STRINGS: UiStrings = {
  siteTitle: "PoE2 实测机制 Cookbook",
  siteSubtitle: "面向流放之路 2 与 PoB2 的反直觉机制、引擎盲区与实测避坑手册",
  navBrowse: "机制库",
  navSubmit: "免登录投稿",
  switchLangLabel: "English",
  searchPlaceholder: "搜索技能、暗金、天赋、机制关键词...",
  filterAllCategories: "全部分类",
  filterAllSeverities: "全部分级",
  filterAllPatches: "全部版本",
  filterAllStatuses: "全部状态",
  filterApply: "筛选",
  filterReset: "重置",
  statsShowing: (shown, total, active) =>
    `当前显示 ${shown} / ${total} 条机制（其中 ${active} 条生效中）`,
  emptyState: "没有匹配当前筛选条件的机制条目。",
  labelMisconception: "常见误解 / PoB2 面板偏差",
  labelSummary: "实测结论",
  labelGateQuestion: "硬确认闸门问题",
  labelDetails: "展开详细实测与复现步骤",
  labelSources: "证据来源",
  labelContributor: "贡献署名",
  labelVerifiedAt: "验证日期",
  submitHeading: "提交 PoE2 实测机制（无需注册 / 无需 GitHub 账号）",
  submitIntro:
    "仅收录 PoB2 未模拟、算错或面板会严重误导配装决策的反直觉实测机制。常规 PoB2 已算准的机制无需提交。",
  submitNoLoginNote:
    "所有投稿均进入人工预审队列，经核对 PoB2 Lua 源码或实测证据并由维护者合入后，才会展示在公开机制库中。",
  fieldMechanicName: "涉及技能 / 暗金 / 天赋 / 机制名（必填，最多 120 字）",
  fieldMechanicHint: "例如：冰川弩箭 Glacial Bolt / 雨淞辅助 Verglas",
  fieldGamePatch: "当前实测游戏版本（必填）",
  fieldSeverity: "建议分级（必填）",
  severityGateOption: "重要（硬确认 Gate）：会严重误导配装/DPS，需停下与玩家确认",
  severityAdvisoryOption: "一般（软提示 Advisory）：一句话提醒避坑，不阻断计算",
  fieldMisconception: "常见误解 / PoB2 面板错误表现（必填，最多 1000 字）",
  fieldMisconceptionHint: "说明 PoB2 面板或常见攻略会怎么误判，以及导致什么错误推荐。",
  fieldConclusion: "你的实测结论（必填，最多 1500 字）",
  fieldConclusionHint: "用简洁清晰的语言描述游戏内真实生效规则与实战避坑结论。",
  fieldEvidence: "复现步骤与证据链接（必填，最多 3000 字）",
  fieldEvidenceHint:
    "请附 B 站 / YouTube 实测录屏链接、PoE2 Wiki / Reddit 贴、PoB2 Lua 行号或可复现的游戏内验证步骤。",
  fieldContributor: "署名昵称（选填，最多 64 字，收录后致谢）",
  fieldContributorHint: "留空则记为匿名贡献者，无需登录。",
  submitButton: "提交待审稿件",
  submittingButton: "正在提交...",
  backToBrowse: "返回机制库",
  receiptTitle: "投稿已收到",
  receiptIdLabel: "投稿编号",
  receiptIssueLabel: "公开审核进度",
  receiptStatusBridged: "已存入本地队列并同步创建审核工单，维护者复核通过后会正式收录。",
  receiptStatusQueued: "已安全存入本地待审队列，维护者复核通过后会正式收录。",
  errorTitle: "投稿未通过校验",
  footerNote: "PoE2 实测机制 Cookbook · 独立只读浏览与免登录投稿服务 · 零第三方追踪脚本",
};

const EN_STRINGS: UiStrings = {
  siteTitle: "PoE2 Mechanics Cookbook",
  siteSubtitle:
    "Verified empirical mechanics, PoB2 simulation gaps, and build-audit guardrails for Path of Exile 2",
  navBrowse: "Browse",
  navSubmit: "Submit (No Login)",
  switchLangLabel: "中文",
  searchPlaceholder: "Search skills, uniques, passives, mechanics...",
  filterAllCategories: "All categories",
  filterAllSeverities: "All severities",
  filterAllPatches: "All patches",
  filterAllStatuses: "All statuses",
  filterApply: "Filter",
  filterReset: "Reset",
  statsShowing: (shown, total, active) => `Showing ${shown} of ${total} entries (${active} active)`,
  emptyState: "No cookbook entries match your current filters.",
  labelMisconception: "Common Misconception / PoB2 Panel Gap",
  labelSummary: "Verified Conclusion",
  labelGateQuestion: "Gate Confirmation Question",
  labelDetails: "Expand empirical notes & reproduction steps",
  labelSources: "Evidence Sources",
  labelContributor: "Contributor",
  labelVerifiedAt: "Verified",
  submitHeading: "Submit a PoE2 Empirical Mechanic (No GitHub Login Required)",
  submitIntro:
    "Submit counter-intuitive mechanics that PoB2 does not simulate, miscalculates, or where panel numbers mislead build advice. Routine mechanics already solved by PoB2 are out of scope.",
  submitNoLoginNote:
    "Submissions enter a review queue and are never published automatically until verified against PoB2 Lua or empirical tests and merged by maintainers.",
  fieldMechanicName: "Skill / Unique / Passive / Mechanic Name (required, <= 120 chars)",
  fieldMechanicHint: "e.g. Glacial Bolt / Verglas Support",
  fieldGamePatch: "Tested Game Patch (required)",
  fieldSeverity: "Suggested Severity (required)",
  severityGateOption: "Gate (High): Seriously misleads DPS/gear choices; stop and confirm",
  severityAdvisoryOption: "Advisory (Normal): Short pitfall note without blocking",
  fieldMisconception: "Common Misconception / PoB2 Panel Discrepancy (required, <= 1000 chars)",
  fieldMisconceptionHint: "Explain what PoB2 shows or what common advice gets wrong.",
  fieldConclusion: "Your Empirical Conclusion (required, <= 1500 chars)",
  fieldConclusionHint: "Summarize how the mechanic actually behaves in-game.",
  fieldEvidence: "Reproduction Steps & Evidence Links (required, <= 3000 chars)",
  fieldEvidenceHint:
    "Include Bilibili/YouTube clips, PoE2 Wiki/Reddit links, PoB2 Lua references, or concrete in-game test steps.",
  fieldContributor: "Contributor Handle (optional, <= 64 chars)",
  fieldContributorHint: "Optional credit shown once merged; no account needed.",
  submitButton: "Submit for Review",
  submittingButton: "Submitting...",
  backToBrowse: "Back to Cookbook",
  receiptTitle: "Submission Received",
  receiptIdLabel: "Submission ID",
  receiptIssueLabel: "Public Review Tracker",
  receiptStatusBridged:
    "Saved locally and bridged to the public review queue. Maintainers will verify before merging.",
  receiptStatusQueued:
    "Safely saved in the local review queue. Maintainers will verify before merging.",
  errorTitle: "Submission Rejected",
  footerNote:
    "PoE2 Mechanics Cookbook · Standalone Browser & No-Login Submission · Zero 3P Scripts",
};

export function getUiStrings(lang: UiLang): UiStrings {
  return lang === "en" ? EN_STRINGS : ZH_STRINGS;
}

const CATEGORY_LABELS_ZH: Readonly<Record<CookbookCategory, string>> = {
  skill: "技能",
  support: "辅助宝石",
  unique: "暗金装备",
  ascendancy: "升华",
  keystone: "核心天赋",
  interaction: "联动机制",
  defence: "防御机制",
  combat: "战斗结算",
} as const;

const CATEGORY_LABELS_EN: Readonly<Record<CookbookCategory, string>> = {
  skill: "Skill",
  support: "Support",
  unique: "Unique",
  ascendancy: "Ascendancy",
  keystone: "Keystone",
  interaction: "Interaction",
  defence: "Defence",
  combat: "Combat",
} as const;

export function formatCategoryLabel(category: CookbookCategory, lang: UiLang): string {
  return lang === "en" ? CATEGORY_LABELS_EN[category] : CATEGORY_LABELS_ZH[category];
}

export function formatSeverityLabel(severity: CookbookSeverity, lang: UiLang): string {
  if (severity === "gate") {
    return lang === "en" ? "Gate" : "硬确认 · Gate";
  }
  return lang === "en" ? "Advisory" : "软提示 · Advisory";
}

const STATUS_LABELS_ZH: Readonly<Record<CookbookEntryStatus, string>> = {
  active: "生效中",
  needs_reverify: "待复核",
  upstream_fixed: "上游已修复",
  retired: "已退役",
} as const;

const STATUS_LABELS_EN: Readonly<Record<CookbookEntryStatus, string>> = {
  active: "Active",
  needs_reverify: "Needs Reverify",
  upstream_fixed: "Upstream Fixed",
  retired: "Retired",
} as const;

export function formatStatusLabel(status: CookbookEntryStatus, lang: UiLang): string {
  return lang === "en" ? STATUS_LABELS_EN[status] : STATUS_LABELS_ZH[status];
}

const EVIDENCE_LABELS_ZH: Readonly<Record<CookbookEvidenceTier, string>> = {
  engine_verified: "PoB2 源码验证",
  empirical_verified: "游戏实测验证",
  wiki_cross_checked: "Wiki 交叉核验",
} as const;

const EVIDENCE_LABELS_EN: Readonly<Record<CookbookEvidenceTier, string>> = {
  engine_verified: "Engine Verified",
  empirical_verified: "Empirical Verified",
  wiki_cross_checked: "Wiki Cross-Checked",
} as const;

export function formatEvidenceTierLabel(tier: CookbookEvidenceTier, lang: UiLang): string {
  return lang === "en" ? EVIDENCE_LABELS_EN[tier] : EVIDENCE_LABELS_ZH[tier];
}
