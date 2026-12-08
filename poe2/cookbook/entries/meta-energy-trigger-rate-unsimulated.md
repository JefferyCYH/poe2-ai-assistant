---
slug: meta-energy-trigger-rate-unsimulated
title: "Meta-Gem Energy Triggers: PoB2 Uses Self-Cast Speed Instead of Energy Rate"
title_zh: "Meta 能量触发技能：PoB2 未模拟能量触发率，误按手动施法速度结算"
category: interaction
severity: gate
status: active
triggers:
  skills: ["cast on critical", "cast on elemental ailment", "cast on dodge", "暴击时施放", "元素异常状态时施放", "躲闪时施放"]
misconception: "Trusting PoB2's Cast Speed-scaled DPS for spells socketed in Cast on Critical, Cast on Elemental Ailment, or Cast on Dodge, or dropping Energy Gain because it shows 0% delta."
misconception_zh: "误把 PoB2 按手动施法速度计算的秒伤当作 Meta 触发技能真实 DPS，或因能量获取词缀显示 0% 变化而忽视其价值。"
summary: "PoB2 does not simulate PoE2 Meta-Gem Energy trigger rates; it calculates socketed spells as self-cast using Cast Speed, falsely inflating DPS with Cast Speed while showing 0% delta for Energy Gain. Evaluate Average Hit and confirm real trigger cadence."
summary_zh: "PoB2 不支持 PoE2 Meta 能量触发机制，误把被触发法术当手动施法吃施法速度且无视能量获取词缀；诊断 CoC/CoEA/CoD 构筑时严禁按面板施法秒伤评估，应看单发均伤并核实真实触发频率。"
gate_question: "Which activator skill generates Energy for your Meta gem, roughly how many boss triggers/sec do you get, and can mana sustain it?"
gate_question_zh: "你的触发构筑实际靠哪个前置技能攒能量？对单体 Boss 每秒大约触发几次嵌入法术，是否已有足够回蓝支撑？"
evidence_tier: engine_verified
patch_verified: "0.5.5"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: pob2_lua
    ref: "PoB2 Data/Skills/act_int.lua:2056-2560"
    note: "MetaCastOnCritPlayer, MetaCastOnElementalAilmentPlayer, and MetaCastOnDodgePlayer centienergy and maximum_energy keys have 0 references in SkillStatMap.lua and CalcTriggers.lua"
  - type: reddit
    ref: "https://www.reddit.com/r/pathofexile2builds/comments/1ulyayu/are_dps_numbers_bugged_in_pob_for_triggered_skills/"
    note: "PoB author LocalIdentity1 confirmed PoE2 Meta trigger mechanics are not yet implemented in PoB2"
  - type: wiki
    ref: "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/issues/181"
    note: "Upstream PoB2 tracking issue for Meta Energy trigger simulation (see also issues/2166)"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 引擎盲区**：`Data/Skills/act_int.lua:2056-2560` 收录了 `cast_on_crit_gain_X_centienergy_per_monster_power_on_crit`、`generic_ongoing_trigger_triggers_at_maximum_energy` 与 `generic_ongoing_trigger_1_maximum_energy_per_Xms_total_cast_time`，但在 `Data/SkillStatMap.lua` 与 `Modules/CalcTriggers.lua` 均为 0 命中。引擎仍将嵌入法术当手动施法按 `Cast Rate` 计算秒伤，使 `% increased Cast Speed` 虚假拉高面板，而 `% increased Energy Gain` 与前置触发技能频率呈 0% 变化。
2. **游戏内真实机制**：Meta 触发频率由前置技能的暴击/异常/翻滚产能量速率乘以能量获取效率，再除以嵌入法术总基础施法时间对应的最大能量上限决定；触发法术本身不吃全局施法速度加速，且需要足够的魔力回复支撑高频触发。
3. **1.0 Patch Notes 交叉核对**：PoE2 1.0 官方 Patch Notes 仅修正异常阈值能量上限 100%、移除 CoC 隐藏能量倍率并调整 CoEA 点燃能量缩放，未改变「能量驱动而非手动施法速度」的核心架构；保留 `0.5.5` 标记待 1.0 复核。
