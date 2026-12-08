// SPDX-License-Identifier: GPL-3.0-only
import type { McpServer } from "@modelcontextprotocol/server";
import { GAME_ID } from "@pob4agents/core";
import { z } from "zod";
import { formatToolError, formatToolSuccess } from "../security.js";
import { wrapGeminiCompatibleInputSchema } from "./schema_compat.js";
import type { McpToolContext } from "./types.js";

export const MCP_GUIDE_TOPICS = ["core", "audit", "craft", "trade", "mechanics"] as const;
export type McpGuideTopic = (typeof MCP_GUIDE_TOPICS)[number];

/**
 * Concise MCP-wide anti-hallucination and workflow instructions (~1.5 KB UTF-8).
 * Delivered via MCP `instructions` during `initialize` / `server/discover`.
 */
export const MCP_SERVER_INSTRUCTIONS = [
  "PoE2 Headless PoB2 MCP Rules (mandatory across all tools):",
  "1. Tool Truth Only: Report DPS, EHP, resists, Spirit, passives, skills, and item mods ONLY from tool outputs; never guess from memory.",
  "2. Verbatim Guard: Never fabricate unseen gem, inherent skill quality, ascendancy, keystone, or unique text. Distinguish skill inherent quality (`inherentQualityStats`) from ascendancy/external bonuses (`externalQualitySources`). Verify via `poe2_inspect_build` (`tree`/`skills`/`items`/`sets`) or `poe2_ground`; if unmodeled after checking, mark `[PoB2未模拟]`.",
  "3. Red-Text Two-Stage Gate: When `redTextGate.required=true` or `coreSuspects` is non-empty, STOP before optimization/commit. Present source, verbatim `lines`, and `nativeConfigHints` (existing PoB2 native toggles) and wait for explicit user confirmation. NEVER auto-fill `red_text_ack` or guess `custom_mods`.",
  "4. Non-Destructive Trials: `poe2_what_if` defaults to `commit=false` (dry-run); pass `commit=true` ONLY when saving is explicitly requested. Use `poe2_inspect_build(view='sets')` and `poe2_what_if(action='switch_set')` for multi-set builds.",
  "5. Chinese-First & PoE2 Mechanics: Reply in Chinese for Chinese prompts. Follow PoE2 rules (Spirit pool, Charms, Armour before elemental resist, two-step final conversion, Lineage/global-reservation supports 1-per-build, normal supports stack across groups, no Scouring/Alteration/Homogenising/Recombinator); never assume PoE1 or unreleased patch values. Call `poe2_get_guide` for topic details.",
  "6. Cookbook Submission: Call `poe2_submit_cookbook` ONLY when PoB2 miscalculates or omits a verified in-game mechanic AND the player explicitly approved the shown structured draft; never fabricate `game_patch` or `repro_steps`.",
].join("\n");

/**
 * Compact inline reminder (~440 bytes UTF-8) injected into `poe2_import_build`
 * and `poe2_diagnose_build` payloads for web clients that ignore server `instructions`.
 */
export const MCP_COMPACT_AGENT_RULES =
  "1.仅以工具返回真值为准，未见原文的升华/基石/技能固有品质/暗金绝不编造（区分inherentQualityStats与externalQualitySources），缺原文调poe2_inspect_build或poe2_ground；2.redTextGate.required=true时先列coreSuspects原文与nativeConfigHints停机待确认，禁自填red_text_ack/custom_mods；3.poe2_what_if默认commit=false试算；4.中文优先汇报，禁套PoE1机制，详规调poe2_get_guide。";

const GUIDE_CORE = [
  "# PoE2 MCP 核心防幻觉与工作流总纲",
  "",
  "## 核心铁律",
  "1. **仅以工具返回真值为准**：严禁凭记忆猜测 DPS、EHP、抗性、精魂、技能倍率、天赋或装备词缀。",
  "2. **未见原文绝不编造**：技能宝石固有品质（`inherentQualityStats`）、升华大点（`ascendancyNotables`）、基石（`keystones`）与暗金词条必须来自 `poe2_inspect_build` 或 `poe2_ground` 的实查原文；务必区分技能固有品质加成与升华/装备外部赋予的加成（`externalQualitySources`）。核实两次仍无建模则标 `[PoB2未模拟]`。",
  "3. **红字两段停机确认闸门**：当 `redTextGate.required=true` 或 `coreSuspects` 非空时，先完整列出红字来源、`lines` 原文与 `nativeConfigHints`（提示 PoB2 已有原生配置开关可优先勾选），停机等待用户确认后再做优化或提交；严禁自填 `red_text_ack` 或猜测 `custom_mods`。",
  "4. **变更默认非破坏性试算**：`poe2_what_if` 默认 `commit=false` 试算对比，仅在明确需要落盘保存时传 `commit=true`；切套前先用 `poe2_inspect_build(view='sets')` 查看，再用 `poe2_what_if(action='switch_set')` 试算。",
  "5. **中文汇报与 PoE2 机制边界**：中文提问默认全中文作答，严禁套用 PoE1 经验或硬写未开服版本专属数值。",
  "",
  "## 标准调用顺序",
  "- 导入：`poe2_import_build` -> 获取 `build_id`、缺失核心槽位告警与基础摘要。",
  "- 体检：`poe2_diagnose_build` -> 获取精简后的摘要、红字 `coreSuspects`/`nativeConfigHints`、抗性/脱水与高优先级 `findings`。",
  "- 细查：`poe2_inspect_build`（`tree`/`skills`/`items`/`sets`/`config`/`notes`/`uniques`/`item_ablate`）与 `poe2_ground`。",
  "- 试算与导出：`poe2_what_if`（`equip`/`tree`/`skill`/`config`/`switch_set`）-> 明确确认后 `commit=true` -> `poe2_export_build`。",
  "- 专题细则：`poe2_get_guide(topic='audit'|'craft'|'trade'|'mechanics')`。",
].join("\n");

const GUIDE_AUDIT = [
  "# PoE2 MCP 体检、红字闸门与原文核验规范",
  "",
  "1. **缺失核心槽位先止损**：导入后若 `missingCoreSlots` 非空，先向用户指出缺失槽位并确认导入来源是否完整。",
  "2. **读懂精简诊断载荷**：`poe2_diagnose_build` 为适配 24 KB 响应预算做了优先级投影，优先保留 `summary`、`redTextGate`、`audit.unsupportedMods.coreSuspects`（含 `lines` 与 `nativeConfigHints`）与高优先级 `findings`；在极限响应预算下 `findings` 可能被裁剪甚至清空，调用方务必检查 `findingsOmitted` 与 `projection`（含 `droppedSections`）元数据。需要全量装备、天赋、技能或备注时，按视图调用 `poe2_inspect_build`。",
  "3. **红字两段停机确认**：",
  "   - 当 `redTextGate.required=true` 时，禁止直接执行 `commit=true` 落盘、换装、做装或市集推荐。",
  "   - 逐条展示 `coreSuspects` 的来源名称、`lines` 原文与影响方向；若附带 `nativeConfigHints`，优先提示用户 PoB2 已有对应原生配置变量可勾选。",
  "   - 仅在用户明确回复确认后，才可传对应的 `red_text_ack` 或按用户指令调整配置。",
  "4. **升华、基石与技能品质防串台**：",
  "   - 调用 `poe2_inspect_build(view='tree')` 读取 `ascendancyNotables`、`keystones` 与 `specs` 原文。",
  "   - 调用 `poe2_inspect_build(view='skills')` 读取 `activeSkillDetails`：分别核对 `inherentQualityStats`（技能自身品质）与 `externalQualitySources`（升华等外部加成），切勿把升华效果误说成技能固有品质。",
  "5. **多套配置核验**：调用 `poe2_inspect_build(view='sets')` 查看 `itemSets`/`skillSets`/`specs`/`configSets`，用 `poe2_what_if(action='switch_set', commit=false)` 试算切套前后变化。",
].join("\n");

const GUIDE_CRAFT = [
  "# PoE2 MCP 做装与装备分析规范",
  "",
  "1. **PoE2 做装硬边界**：",
  "   - 词缀阶位以 `T1` 为最高；已移除重铸石（Scouring）、改造石（Alteration）、同化预兆（Homogenising Omens）与合成器（Recombinator）。",
  "   - 单件装备最多 1 条 `Crafted` 词缀（破裂词缀占词缀槽），`Desecrated` 独立最多 1 条。",
  "2. **工具调用边界**：",
  "   - 查现穿装备原文与词缀拆分：`poe2_craft_and_item(mode='item_inspect', ...)` 或 `poe2_inspect_build(view='items', slot=...)`。",
  "   - 查基底词缀池与权重：`mode='craft_inspect'`；查单步概率：`mode='craft_odds'`；求最优步骤与期望成本：`mode='craft_plan_v2'`。",
  "   - 涂灌/符文实测收益排行：`mode='instill_rank'` / `mode='rune_rank'`（红字闸门未确认前勿直接给最终推荐）。",
  "3. **结论止步原则**：`craft_plan_v2` 给出清晰路线与边界披露后即可直接作答，不必重复反查底层词缀权重表。",
].join("\n");

const GUIDE_TRADE = [
  "# PoE2 MCP 市集、碑牌与异界图正则规范",
  "",
  "1. **仅限一口价（securable）**：`poe2_trade_and_regex(mode='trade_link')` 强制锁定 `securable` 即时直购，禁止密语交易或绕过锁定状态。",
  "2. **凭据零接触**：严禁在任何参数中传递 `POESESSID`、Cookie 或鉴权头；服务端会自动拦截 `POE2-COOKIE-REJECTED`。",
  "3. **参数与模式**：",
  "   - `mode='trade_link'`：支持 `realm`（`intl`/`tw`/`cn`）、`league`、`budget`（正数或正数字字符串）、`currency` 与 `max_level`，并至少提供 `item_text`/`base`/`name`/`slot` 之一。",
  "   - `mode='tablet_plan'`：碑牌策略规划（支持 `strategy`、`realm`、`budget` 档位 `'starter'|'mid'|'endgame'`、`slots`、`waystone_mods`、`unique_name`）。",
  "   - `mode='tablet_regex'`：碑牌筛选正则（仅支持 `strategy`、`realm`、`preset`、`max_chars`，不要传 `budget`）。",
  "   - `mode='waystone_regex'`：异界图洗图避坑正则，先按构筑机制确认需规避词缀。",
].join("\n");

const GUIDE_MECHANICS = [
  "# PoE2 机制边界（严禁套用 PoE1 经验）",
  "",
  "1. **精魂与技能辅助**：",
  "   - PoE2 使用独立精魂池（`SpiritUnreserved` 已扣减保留精魂，当 `SpiritUnreserved < 0` 即精魂超支、无法正常启用全部保留技能），光环/持续触发技能通常消耗精魂而非魔力保留；核对精魂缺口时先检查双武器组（Weapon Set 1/2）与重复启用技能组。",
  "   - 常规辅助宝石可跨不同技能组复用（同技能组同族限 1）；全构筑唯一限制仅适用于血脉辅助（Lineage Support）与全局保留类辅助。",
  "2. **防御与伤害转化**：",
  "   - 护甲在元素抗性之前参与减伤（按相关机制卡核实），伤害转化采用两步最终转化规则。",
  "   - 存在偏斜（Deflection）、50% 基础格挡上限、护符（Charms）与双武器组天赋分配（`allocMode` 0/1/2）。",
  "   - 混沌伤害对能量护盾造成 2 倍伤害，流血与中毒无视能量护盾。",
  "3. **品质与触发机制**：",
  "   - 技能具体品质效果必须以 `poe2_inspect_build(view='skills')` 返回的 `inherentQualityStats` 原文为准，切勿主观套用旧规则或把升华效果混为品质效果。",
  "   - PoE2 无 PoE1 的 0.033s CoC 档位（改用元能量 Meta Energy 等机制）；遇到不确定机制先调 `poe2_ground`，不硬套未开服版本数值。",
].join("\n");

const GUIDE_CONTENT_MAP: ReadonlyMap<McpGuideTopic, string> = new Map([
  ["core", GUIDE_CORE],
  ["audit", GUIDE_AUDIT],
  ["craft", GUIDE_CRAFT],
  ["trade", GUIDE_TRADE],
  ["mechanics", GUIDE_MECHANICS],
]);

interface GuideResourceDescriptor {
  readonly topic: McpGuideTopic;
  readonly name: string;
  readonly uri: string;
  readonly title: string;
  readonly description: string;
}

export const POE2_MCP_GUIDE_RESOURCES: readonly GuideResourceDescriptor[] = [
  {
    topic: "core",
    name: "pob2-guide-core",
    uri: "pob2://guide/core",
    title: "PoE2 MCP Core Anti-Hallucination Guide",
    description: "Core anti-hallucination rules, red-text gate, and standard MCP tool workflow.",
  },
  {
    topic: "audit",
    name: "pob2-guide-audit",
    uri: "pob2://guide/audit",
    title: "PoE2 MCP Audit & Red-Text Gate Guide",
    description:
      "Red-text two-stage confirmation gate, compact diagnose projection, and verbatim inspect workflow.",
  },
  {
    topic: "craft",
    name: "pob2-guide-craft",
    uri: "pob2://guide/craft",
    title: "PoE2 MCP Crafting Guide",
    description: "PoE2 crafting boundaries and CraftSolver v2 / item inspection rules.",
  },
  {
    topic: "trade",
    name: "pob2-guide-trade",
    uri: "pob2://guide/trade",
    title: "PoE2 MCP Trade & Regex Guide",
    description: "Securable-only Trade2 links, tablet planning, and waystone regex rules.",
  },
  {
    topic: "mechanics",
    name: "pob2-guide-mechanics",
    uri: "pob2://guide/mechanics",
    title: "PoE2 vs PoE1 Mechanics Boundaries",
    description: "Key PoE2 mechanics differences to prevent PoE1 assumptions.",
  },
] as const;

export function getMcpGuideContent(topic: McpGuideTopic = "core"): string {
  return GUIDE_CONTENT_MAP.get(topic) ?? GUIDE_CORE;
}

const GET_GUIDE_SCHEMA = z
  .object({
    topic: z
      .enum(MCP_GUIDE_TOPICS)
      .optional()
      .describe(
        "Guide topic: 'core' (default overview & anti-hallucination rules), 'audit' (red-text gate & diagnose/inspect), 'craft' (PoE2 crafting rules), 'trade' (securable Trade2 & regex), or 'mechanics' (PoE2 vs PoE1 boundaries).",
      ),
  })
  .strict();

export function registerGuideToolAndResources(server: McpServer, ctx: McpToolContext): void {
  const { config } = ctx.services;

  server.registerTool(
    "poe2_get_guide",
    {
      title: "Get PoE2 MCP Rules & Guide",
      description:
        "Read PoE2 MCP anti-hallucination rules and topic guides ('core' default, 'audit', 'craft', 'trade', 'mechanics'). Zero-engine read-only reference for clients that do not read MCP resources or instructions.",
      inputSchema: wrapGeminiCompatibleInputSchema(GET_GUIDE_SCHEMA),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ topic }) => {
      try {
        const resolvedTopic: McpGuideTopic = topic ?? "core";
        const guide = getMcpGuideContent(resolvedTopic);
        return formatToolSuccess(
          {
            ok: true,
            game: GAME_ID,
            topic: resolvedTopic,
            availableTopics: [...MCP_GUIDE_TOPICS],
            guide,
            bytes: Buffer.byteLength(guide, "utf8"),
          },
          config.maxResponseBytes,
        );
      } catch (err) {
        return formatToolError(err, config.maxResponseBytes);
      }
    },
  );

  for (const res of POE2_MCP_GUIDE_RESOURCES) {
    server.registerResource(
      res.name,
      res.uri,
      {
        title: res.title,
        description: res.description,
        mimeType: "text/markdown",
      },
      async (uri) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: getMcpGuideContent(res.topic),
          },
        ],
      }),
    );
  }
}
