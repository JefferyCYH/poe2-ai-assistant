---
slug: surpassing-slam-aftershocks-unsimulated
title: "Surpassing Slam Aftershocks: AftershockChance & 1.0 Overflow Unsimulated"
title_zh: "猛击余震溢出几率：PoB2 未乘算 AftershockChance 且 1.0 起全来源支持超 100% 溢出"
category: combat
severity: advisory
status: active
triggers:
  skills: ["tectonic slams", "破釜一击", "破釜一擊"]
  passives: ["earthbreaker", "mountain splitter", "裂地之灵", "开山裂地", "裂地之靈", "開山裂地"]
misconception: "Assuming Earthbreaker, Mountain Splitter, Tectonic Slams, or passive Slam Aftershock chance add 0% DPS because PoB2 does not multiply AftershockChance into Slam output."
misconception_zh: "看到 PoB2 中裂地之灵、开山裂地、破釜一击或猛击余震天赋面板 DPS 变化为 0%，误判其无输出收益。"
summary: "PoB2 never multiplies AftershockChance into Slam DPS and drops Earthbreaker, Mountain Splitter, and Tectonic Slams stats (0% panel delta). From PoE2 1.0, all Slam Aftershock chance is Surpassing (>100% procs multiple Aftershocks); do not undervalue it."
summary_zh: "PoB2 完全不把猛击余震几率与破釜一击计入面板 DPS；1.0 起所有猛击余震几率均为可超 100% 多次触发的溢出机制，评估裂地之灵/开山裂地/余震天赋时切勿按面板 0% 收益低估。"
evidence_tier: engine_verified
patch_verified: "1.0.0"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: patch_notes
    ref: "https://pathofexile2.com/community/post/683"
    note: "PoE2 1.0 Patch Notes: all sources of Slam Aftershock chance are now Surpassing; Earthbreaker raised to 35% Surpassing; Tectonic Slams adjusted to 35% less Aftershock damage; mace implicits add 20-25% Empowered Slam Aftershock chance"
  - type: pob2_lua
    ref: "PoB2 Data/SkillStatMap.lua:2705"
    note: "slam_aftershock_chance_% maps to AftershockChance with 0 references in Modules/*.lua; Data/ModCache.lua:1066,1575,2256,3022-3023,5377,6694 drop Earthbreaker/Mountain Splitter/passive aftershock lines and Data/Skills/sup_str.lua:7406 Tectonic Slams has no statMap"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 引擎盲区**：虽然 `Data/SkillStatMap.lua:2705-2706` 定义了 `slam_aftershock_chance_% -> AftershockChance`，但 `Modules/CalcOffence.lua` 等计算模块对 `AftershockChance` 的引用次数为 0；同时 `Data/ModCache.lua:1066, 1575, 2256, 3022-3023, 5377, 6694` 中泰坦 `Earthbreaker`、`Mountain Splitter` 与天赋树猛击余震词条均带 `extra` 或 `nil` 被 `Classes/PassiveTree.lua:490` 丢弃，`Data/Skills/sup_str.lua:7406-7445` 的 `Tectonic Slams`（破釜一击）无 `statMap`。所有猛击余震来源在 PoB2 面板均呈 0% 收益。
2. **PoE2 1.0 溢出（Surpassing）正式规则**：官方 1.0 Patch Notes 确立全来源猛击余震几率统一为可超 100% 多次触发的 Surpassing 机制（例如 135% = 必出 1 次余震 + 35% 几率出第 2 次），泰坦 `Earthbreaker` 提升至 35% Surpassing、`Tectonic Slams` 余震伤害惩罚回调至 -35%、三款锤基底新增 20–25% 强化猛击余震基底词缀。真实期望输出随总余震几率线性叠加（注：熔岩裂隙类余震另有独立 0.5s 间隔与 -70% 更少伤害规则，不混同计算）。
