---
slug: witchbane-no-mercy-concentration-unsimulated
title: "Witchbane & No Mercy: Concentration Mechanic Unsimulated (0% Panel Delta)"
title_zh: "女巫克星与绝无慈悲：猎巫人专注值体系未被 PoB2 模拟（面板 0% 收益）"
category: ascendancy
severity: advisory
status: active
triggers:
  passives: ["witchbane", "no mercy", "女巫克星", "绝无慈悲", "絕無慈悲"]
misconception: "Treating Witchhunter's Witchbane + No Mercy ascendancy nodes as zero-DPS nodes because PoB2 shows 0% damage change."
misconception_zh: "看到 PoB2 点出女巫克星与绝无慈悲面板 DPS 变化为 0%，误判该升华路线无输出收益。"
summary: "PoB2 completely omits Witchhunter's Concentration mechanic (Witchbane + No Mercy parse to nil), showing 0% DPS gain. In real boss fights, depleting Concentration (30% boss max life) grants up to 40% More Damage and 50% less enemy cooldown recovery."
summary_zh: "PoB2 完全未模拟猎巫人女巫克星与绝无慈悲的专注值体系，面板显示 0% 收益；实战对单体 Boss 打空专注条后可稳定提供最高 40% 更多伤害与 50% 敌方冷却减速，切勿误判为空点升华。"
evidence_tier: engine_verified
patch_verified: "0.5.5"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: pob2_lua
    ref: "PoB2 Data/ModCache.lua:5172,5277-5279"
    note: "No Mercy (up to 40% more Damage based on missing Concentration) and all 3 Witchbane lines parse to nil and are skipped by Classes/PassiveTree.lua:490 (TreeData/0_5/tree.lua:29538,100700)"
  - type: wiki
    ref: "https://poe2db.tw/us/Concentration"
    note: "Enemies have Concentration equal to 30% max life, reduced by 100% of hit damage; depleted Concentration lowers enemy cooldown recovery by 50%"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 引擎盲区**：`TreeData/0_5/tree.lua:29538`（`Witchbane`）与 `100700`（`No Mercy`）的四条核心词缀在 `Data/ModCache.lua:5172, 5277-5279` 全部解析为 `nil`，经 `Classes/PassiveTree.lua:490` 直接跳过；`Modules/*.lua` 中对 `Concentration`、`Witchbane`、`No Mercy` 均为 0 命中。
2. **实战输出与控场收益**：敌人拥有相当于 30% 最大生命的专注条，击中按 100% 伤害削减（需 5 秒不受伤才缓慢恢复）；压空 Boss 专注后，`No Mercy` 稳定提供最高 40% 独立更多伤害，同时使 Boss 技能冷却回复速度降低 50%。评估猎巫人升华收益时严禁按面板 0% 低估。
3. **1.0 Patch Notes 交叉核对**：PoE2 1.0 官方 Patch Notes 未改动 `Witchbane`、`No Mercy` 或 `Concentration`（0 命中）；保留 `0.5.5` 标记待 1.0 复核。
