---
slug: ember-fusillade-multi-ember-and-ramp-unsimulated
title: "Ember Fusillade: Single-Projectile PoB2 Baseline Omits +Projectiles & Per-Ember Ramp"
title_zh: "灰烬连射：PoB2 仅算单颗投射物，未模拟额外投射物蓄积与连发递增乘区"
category: skill
severity: advisory
status: active
triggers:
  skills: ["ember fusillade", "灰烬连射", "灰燼連射"]
misconception: "Dropping +Projectile supports or gear mods on Ember Fusillade because PoB2 calculates a single projectile hit and shows 0% or negative DPS delta."
misconception_zh: "看到 PoB2 面板上额外投射物词缀/辅助对灰烬连射显示 0 收益或负收益，误建议将其拆掉。"
summary: "PoB2 calculates Ember Fusillade as a single projectile hit and ignores both +Projectiles (which directly multiply Embers accumulated, up to 7-10) and its +5% more damage ramp per Ember fired. Do not drop +Projectile sources over PoB2 panel deltas."
summary_zh: "PoB2 计算灰烬连射时只算单颗余烬且无视额外投射物数量与连发递增乘区；切勿因面板 0 收益或负收益而拆掉额外投射物辅助/词缀，真实单体 DPS 需按实际蓄积发射颗数乘算。"
evidence_tier: engine_verified
patch_verified: "0.5.5"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: pob2_lua
    ref: "PoB2 Data/Skills/act_int.lua:6076-6165"
    note: "blazing_cluster_maximum_number_of_projectiles_allowed, blazing_cluster_delay_between_projectiles_ms = 100, and ember_fusillade_damage_+%_final_per_ember_fired = 5 have 0 references in Modules/*.lua and SkillStatMap.lua"
  - type: wiki
    ref: "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/issues/1850"
    note: "Upstream PoB2 issue confirming single-projectile calculation omits multi-ember accumulation and per-ember ramp"
  - type: wiki
    ref: "https://poe2db.tw/us/Ember_Fusillade"
    note: "In-game skill data confirming +Projectiles scale accumulated Embers (up to 7-10) firing at 0.1s intervals with +5% more damage per Ember fired"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 引擎盲区**：`Data/Skills/act_int.lua:6076-6165` 收录了 `blazing_cluster_maximum_number_of_projectiles_allowed`、`blazing_cluster_delay_between_projectiles_ms = 100` 与 `ember_fusillade_damage_+%_final_per_ember_fired = 5`，但在 `Data/SkillStatMap.lua` 与 `Modules/*.lua` 均为 0 命中。引擎只按单颗余烬命中乘以施法频率输出面板 DPS。
2. **实战机制要点**：额外投射物数量直接转化为每次施法蓄积的余烬颗数（上限 7–10 颗），悬停结束后以 0.1 秒间隔连续齐射并可全数命中同一单体 Boss，且每多发射 1 颗还叠加 `+5% more damage`（20 品质进一步提高单颗递增倍率）。切勿因 PoB2 面板 0 收益或多重投射物负伤惩罚而拆除额外投射物来源。
3. **1.0 Patch Notes 交叉核对**：PoE2 1.0 官方 Patch Notes 仅调整古灵异质品质（改为 40% 更少持续与 25% 更少伤害），未改动基础技能的额外投射物蓄积与连发递增机制；保留 `0.5.5` 标记待 1.0 复核。
