---
slug: spell-cascade-extra-casts-unsimulated
title: "Spell Cascade: PoB2 Applies -30% Less Damage Only and Omits Extra Cascades"
title_zh: "多重范围施法辅助：PoB2 仅算 -30% 更少伤害惩罚，未模拟两侧额外层叠"
category: support
severity: advisory
status: active
triggers:
  skills: ["spell cascade", "多重范围施法", "多重範圍施法"]
misconception: "Dropping Spell Cascade because PoB2 support ablation shows a pure -30% DPS loss."
misconception_zh: "看到 PoB2 辅助消融中多重范围施法固定呈现 -30% DPS 负收益，误判其无用并建议替换。"
summary: "PoB2 applies only Spell Cascade's -30% less Damage and -20% less AoE while omitting its 2 extra side cascades (3 total casts), making it look like a pure -30% DPS loss. Never drop it solely on negative PoB2 ablation delta."
summary_zh: "PoB2 仅扣除了多重范围施法的 -30% 更少伤害与 -20% 范围，未计算额外 2 次层叠带来的多段重叠或铺场收益；切勿仅凭面板 -30% 负 delta 建议删掉该辅助。"
evidence_tier: engine_verified
patch_verified: "0.5.5"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: pob2_lua
    ref: "PoB2 Data/Skills/sup_int.lua:7972-8015"
    note: "SupportSpellCascadePlayer statMap maps only -20% AreaOfEffect MORE and -30% Damage MORE; support_spell_cascade_number_of_cascades_per_side = 1 has 0 references in SkillStatMap.lua and Modules/*.lua"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 单向扣分原因**：`Data/Skills/sup_int.lua:7972-8015`（`SupportSpellCascadePlayer`）的 `statMap` 仅注册了 `support_spell_cascade_area_of_effect_+%_final`（`-20%`）与 `support_spell_cascade_damage_+%_final`（`-30%`）；而 `constantStats` 中的 `support_spell_cascade_number_of_cascades_per_side = 1` 在 `Data/SkillStatMap.lua` 与 `Modules/*.lua` 全部为 0 命中。
2. **实战定位**：游戏内多重范围施法会在目标两侧额外各施放 1 次（单次施法共 3 处范围效果）。对于可重叠爆炸法术（大体积 Boss 可吃 2–3 段重叠，净倍率约 1.4x–2.1x）或冰墙/地面/引爆物铺场构筑具有关键收益，切勿仅凭 PoB2 面板 `-30%` 负 delta 直接建议卸下。
3. **1.0 Patch Notes 交叉核对**：PoE2 1.0 官方 Patch Notes 未改动 `Spell Cascade`（0 命中）；保留 `0.5.5` 标记待 1.0 复核。
