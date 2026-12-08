---
slug: rampage-stomp-cadence-speed-scaling
title: "Rampage: Stomp Cadence Ignores Attack & Movement Speed"
title_zh: "横冲直撞：持续踩踏频率不吃攻速与移速，仅受动作速度减速影响"
category: skill
severity: gate
status: active
triggers:
  skills: ["rampage", "横冲直撞", "橫衝直撞"]
misconception: "Stacking Attack/Skill Speed or Movement Speed to increase Rampage stomp cadence, or trusting PoB2's Attack Speed-scaled TotalDPS."
misconception_zh: "误以为堆攻速/技能速度或移速可提高横冲直撞每秒踩踏频率，或轻信 PoB2 按攻速缩放的 TotalDPS。"
summary: "Rampage sustained stomp cadence scales with neither Attack/Skill Speed nor Movement Speed (move speed only scales travel speed; Action Speed slows reduce stomp rate). PoB2 shows single-hit average as CombinedDPS while still scaling Speed/TotalDPS with Attack Speed."
summary_zh: "横冲直撞持续踩踏频率不吃攻速也不吃移速，仅受动作速度减速影响；PoB2 面板 CombinedDPS 仅算单次均伤且攻速会误导 TotalDPS，勿盲目堆攻速或避开负攻速高增伤辅助。"
gate_question: "Are you using Rampage for single-target bossing or map traversal, and did you gear Attack/Movement Speed assuming faster stomp rate?"
gate_question_zh: "你当前是用横冲直撞打 Boss 站桩输出还是刷图位移？配装上是否把攻速/移速当成了踩踏频率来源？"
evidence_tier: empirical_verified
patch_verified: "0.5.5"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: video
    ref: "https://youtu.be/YNngXS4vzmQ"
    note: "Frame-by-frame boss kill and movement speed tests confirming Attack/Skill Speed and Movement Speed do not increase sustained stomp cadence while Action Speed slows reduce it"
  - type: pob2_lua
    ref: "PoB2 Data/Skills/act_str.lua:15698-15828"
    note: "bear_rampage_base_movement_speed = 55 and display_charge_speed_is_move_speed have 0 references in Modules/*.lua; CalcOffence.lua still scales Speed/TotalDPS with Attack Speed"
  - type: wiki
    ref: "https://poe2db.tw/us/Rampage"
    note: "0.4.0d tooltip fix: Run speed is affected by movement speed modifiers instead of Attack speed modifiers"
  - type: reddit
    ref: "https://www.reddit.com/r/PathOfExile2/comments/1q44mo6/druid_rampage_dps_testing_attack_speed_boots_slows/"
    note: "Community test thread documenting Attack Speed, boot Movement Speed, and Chilled Ground slow comparisons"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 引擎偏差**：`Data/Skills/act_str.lua:15698-15828`（`BearRampagePlayer`）标有 `base_skill_show_average_damage_instead_of_dps`、`bear_rampage_base_movement_speed = 55` 与 `display_charge_speed_is_move_speed`。`Data/SkillStatMap.lua:127-128` 仅映射了 `showAverage = true`，而移速替代键在 `Modules/*.lua` 均为 0 命中；`Modules/CalcOffence.lua:2734-2744, 4700-4704, 6137` 仍用攻击速度计算 `Speed` 与 `TotalDPS`，导致堆攻速面板虚涨、负攻速高增伤辅助看似亏 DPS。
2. **视频逐帧实机复现**：对比面板 499 DPS 与堆攻速后 1036 DPS 击杀同一 Boss，同帧与音轨核对掉血速率一致；对比 0 移速、+35% 移速鞋与加速神殿，踩踏间隔无变化（移速仅加快奔跑位移速度）；仅冰缓地面等动作速度减速（Slow/Action Speed）会真正拉长踩踏间隔并降低实战 DPS。
3. **1.0 Patch Notes 交叉核对**：PoE2 1.0 官方 Patch Notes 仅调整怒气消耗（5 降至 4/秒）与全等级约 +6% 更多伤害，未改动速度与踩踏频率机制；保留 `0.5.5` 实测标记待 1.0 开服复核。
