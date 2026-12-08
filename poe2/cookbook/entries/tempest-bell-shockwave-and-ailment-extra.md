---
slug: tempest-bell-shockwave-and-ailment-extra
title: "Tempest Bell: Unsimulated Shockwave Cadence & +30% Extra Elemental per Ailment"
title_zh: "风雷钟：敲击触发频率、每种元素异常 +30% 额外元素伤与品质递增未被模拟"
category: skill
severity: gate
status: active
triggers:
  skills: ["tempest bell", "风雷钟", "風雷鐘"]
misconception: "Evaluating Tempest Bell boss DPS from PoB2's static single-hit Shockwave panel while missing strike-driven shockwaves, ailment extra elemental damage, and quality ramp."
misconception_zh: "仅按 PoB2 静态单次冲击波面板评估风雷钟 Boss 输出，忽略敲钟触发频率、每种元素异常 +30% 额外元素伤及品质递增。"
summary: "PoB2 omits Tempest Bell shockwave trigger rate (strict 300ms cap driven by strike hits, 10-hit limit), +30% Phys gained as extra Elemental damage per Elemental Ailment on the Bell, and quality per-hit ramp. Confirm ailment count and bell uptime first."
summary_zh: "PoB2 未模拟风雷钟的敲击触发频率（上限 0.3s/次）、每种元素异常 +30% 物理获额外元素伤与品质递增，面板严重低估风雷钟真实 Boss 输出；优化前须先核实异常种数与敲钟循环。"
gate_question: "How many Tempest Bells do you strike simultaneously on bosses, and how many Elemental Ailments (Shock/Chill/Freeze/Ignite) stay active on the Bell?"
gate_question_zh: "实战打 Boss 时你通常同时敲几口风雷钟，能在钟体上稳定挂出几种元素异常（感电/冰缓/冰冻/点燃）？"
evidence_tier: engine_verified
patch_verified: "0.5.5"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: pob2_lua
    ref: "PoB2 Data/Skills/act_int.lua:21105-21380"
    note: "bell_shockwave_cooldown_ms = 300, tempest_bell_physical_damage_%_as_elemental_per_ailment = 30, bell_hit_limit = 10, and tempest_bell_damage_+%_final_per_time_hit = 0.15 have 0 references in Modules/*.lua and SkillStatMap.lua"
  - type: wiki
    ref: "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/issues/2123"
    note: "Upstream PoB2 issue tracking unsimulated Tempest Bell shockwave hits and elemental ailment extra damage"
  - type: wiki
    ref: "https://poe2db.tw/us/Tempest_Bell"
    note: "In-game skill data confirming strict 0.3s shockwave interval, 10-hit limit, and +30% Phys gained as extra Elemental per ailment"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 引擎盲区**：`Data/Skills/act_int.lua:21105-21380` 中 `statSets[1]` 带有 `base_deal_no_damage`，`statSets[3]`（Shockwave）收录了 `bell_shockwave_cooldown_ms = 300`、`tempest_bell_physical_damage_%_as_elemental_per_ailment = 30`、`bell_hit_limit = 10` 及 `qualityStats` 的 `tempest_bell_damage_+%_final_per_time_hit = 0.15`，但上述 4 个统计键在 `Data/SkillStatMap.lua` 与 `Modules/*.lua` 均为 0 命中。
2. **实战机制要点**：主攻击技能击中钟体触发冲击波，严格受 0.3 秒内部间隔限制（最高约 3.33 次/秒，不可被冷却缩减修改）且默认受击 10 次后碎裂；钟体每带一种元素异常（感电/冰缓/冰冻/点燃）即获得 30% 物理伤害为额外对应元素伤，20 品质每次受击再叠加 3% 更多伤害。
3. **1.0 Patch Notes 交叉核对**：PoE2 1.0 官方 Patch Notes 仅澄清 `Target` 措辞涵盖风雷钟、调整古灵异质品质（+5 次击中上限）并修复空掌交互 Bug，冲击波间隔与异常额外伤核心未改；保留 `0.5.5` 标记待 1.0 复核。
