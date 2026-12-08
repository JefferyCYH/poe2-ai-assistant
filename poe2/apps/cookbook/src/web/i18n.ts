// SPDX-License-Identifier: GPL-3.0-only
import type { CookbookCategory, CookbookEvidenceTier, CookbookSeverity } from "@pob4agents/schema";
import type { CookbookEntryStatus } from "../cookbook/store.js";

export type UiLang = "zh" | "en";

export function parseUiLang(raw: string | null | undefined): UiLang {
  return raw?.trim().toLowerCase() === "en" ? "en" : "zh";
}

export interface UiStrings {
  readonly siteKicker: string;
  readonly siteTitle: string;
  readonly siteSubtitle: string;
  readonly navLabel: string;
  readonly navBrowse: string;
  readonly navSubmit: string;
  readonly submitPageTitle: string;
  readonly switchLangLabel: string;
  readonly searchPlaceholder: string;
  readonly filterAllCategories: string;
  readonly filterAllSeverities: string;
  readonly filterAllPatches: string;
  readonly filterAllStatuses: string;
  readonly filterApply: string;
  readonly filterReset: string;
  readonly emptyState: string;
  readonly labelMisconception: string;
  readonly labelSummary: string;
  readonly labelGateQuestion: string;
  readonly labelDetailsOpen: string;
  readonly labelDetailsClose: string;
  readonly labelSources: string;
  readonly labelContributor: string;
  readonly labelVerifiedAt: string;
  readonly submitHeading: string;
  readonly submitIntro: string;
  readonly submitNoLoginNote: string;
  readonly fieldSeverity: string;
  readonly severityGateOption: string;
  readonly severityAdvisoryOption: string;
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
  siteKicker: "PATH OF EXILE 2 · 实测避坑参考",
  siteTitle: "PoE2 实测机制 Cookbook",
  siteSubtitle: "收录 PoB2 未模拟或容易误导配装决策的流放之路 2 反直觉机制，先看结论，再查证据",
  navLabel: "主导航",
  navBrowse: "机制目录",
  navSubmit: "→\u00A0免登录投稿",
  submitPageTitle: "免登录投稿",
  switchLangLabel: "EN",
  searchPlaceholder: "搜索技能、暗金、天赋或机制关键词...",
  filterAllCategories: "全部分类",
  filterAllSeverities: "全部级别",
  filterAllPatches: "全部版本",
  filterAllStatuses: "全部状态",
  filterApply: "筛选",
  filterReset: "重置",
  emptyState: "当前筛选条件下没有匹配的机制条目。",
  labelMisconception: "常见误判",
  labelSummary: "实测结论",
  labelGateQuestion: "先确认",
  labelDetailsOpen: "→\u00A0查看实测细节与证据",
  labelDetailsClose: "↑\u00A0收起",
  labelSources: "证据与参考来源",
  labelContributor: "贡献署名",
  labelVerifiedAt: "验证日期",
  submitHeading: "提交 PoE2 实测机制",
  submitIntro:
    "仅收录 PoB2 未模拟、计算有误或面板会误导配装决策的反直觉机制；常规已算准的机制无需提交。",
  submitNoLoginNote:
    "无需注册或登录 GitHub 账号。所有稿件均先进入人工复核队列，经核对 PoB2 源码或游戏实测证据后才会收录至公开目录。",
  fieldSeverity: "影响级别",
  severityGateOption: "关键避坑：会严重误导配装或 DPS 判断，需先与玩家核实",
  severityAdvisoryOption: "补充提示：简短避坑提醒，不阻断常规判断",
  fieldContributorHint: "留空则记为匿名贡献者",
  submitButton: "提交待审稿件",
  submittingButton: "正在提交...",
  backToBrowse: "←\u00A0返回机制目录",
  receiptTitle: "投稿已收到",
  receiptIdLabel: "投稿编号",
  receiptIssueLabel: "公开审核进度",
  receiptStatusBridged: "已存入待审队列并同步创建审核工单，复核通过后会正式收录。",
  receiptStatusQueued: "已存入本地待审队列，维护者复核通过后会正式收录。",
  errorTitle: "投稿未通过校验",
  footerNote: "PoE2 实测机制 Cookbook · 独立静态阅读与免登录投稿 · 零第三方脚本",
};

const EN_STRINGS: UiStrings = {
  siteKicker: "PATH OF EXILE 2 · EMPIRICAL REFERENCE",
  siteTitle: "PoE2 Mechanics Cookbook",
  siteSubtitle:
    "Verified Path of Exile 2 mechanics where PoB2 panels omit behavior or mislead build choices",
  navLabel: "Primary navigation",
  navBrowse: "Directory",
  navSubmit: "→\u00A0Submit",
  submitPageTitle: "Submit Entry",
  switchLangLabel: "中文",
  searchPlaceholder: "Search skills, uniques, mechanics...",
  filterAllCategories: "All categories",
  filterAllSeverities: "All levels",
  filterAllPatches: "All patches",
  filterAllStatuses: "All statuses",
  filterApply: "Filter",
  filterReset: "Reset",
  emptyState: "No mechanics match your current filters.",
  labelMisconception: "Common misconception",
  labelSummary: "Verified behavior",
  labelGateQuestion: "Verify first",
  labelDetailsOpen: "→\u00A0View empirical notes & sources",
  labelDetailsClose: "↑\u00A0Collapse",
  labelSources: "Evidence & sources",
  labelContributor: "Contributor",
  labelVerifiedAt: "Verified",
  submitHeading: "Submit a PoE2 empirical mechanic",
  submitIntro:
    "Submit counter-intuitive mechanics that PoB2 omits, miscalculates, or where panel numbers mislead gear and DPS decisions.",
  submitNoLoginNote:
    "No account or GitHub login required. Submissions enter a manual review queue and are published only after maintainers verify PoB2 Lua or in-game evidence.",
  fieldSeverity: "Impact level",
  severityGateOption: "Critical: Misleads DPS or gear decisions; verify before advising",
  severityAdvisoryOption: "Note: Brief caveat without blocking standard review",
  fieldContributorHint: "Optional credit once merged",
  submitButton: "Submit for review",
  submittingButton: "Submitting...",
  backToBrowse: "←\u00A0Back to directory",
  receiptTitle: "Submission received",
  receiptIdLabel: "Submission ID",
  receiptIssueLabel: "Review tracker",
  receiptStatusBridged:
    "Saved locally and bridged to the public review queue. Maintainers will verify before merging.",
  receiptStatusQueued: "Saved to the local review queue. Maintainers will verify before merging.",
  errorTitle: "Submission rejected",
  footerNote:
    "PoE2 Mechanics Cookbook · Standalone Reference & No-Login Submission · Zero 3P Scripts",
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
    return lang === "en" ? "Critical" : "关键避坑";
  }
  return lang === "en" ? "Note" : "补充提示";
}

const STATUS_LABELS_ZH: Readonly<Record<CookbookEntryStatus, string>> = {
  active: "生效中",
  needs_reverify: "待复核",
  upstream_fixed: "PoB2 已修复",
  retired: "已归档",
} as const;

const STATUS_LABELS_EN: Readonly<Record<CookbookEntryStatus, string>> = {
  active: "Active",
  needs_reverify: "Needs re-verify",
  upstream_fixed: "Fixed in PoB2",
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
  engine_verified: "PoB2 source",
  empirical_verified: "In-game test",
  wiki_cross_checked: "Wiki cross-checked",
} as const;

export function formatEvidenceTierLabel(tier: CookbookEvidenceTier, lang: UiLang): string {
  return lang === "en" ? EVIDENCE_LABELS_EN[tier] : EVIDENCE_LABELS_ZH[tier];
}
