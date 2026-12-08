---
slug: scarred-faith-es-recoup-unsimulated
title: "Scarred Faith: PoB2 Applies ES Penalties Only and Drops Prevented-Phys Recoup"
title_zh: "创痛信仰：PoB2 仅套用禁充能与护甲上限惩罚，丢弃核心物伤回溯护盾收益"
category: keystone
severity: advisory
status: active
triggers:
  passives: ["scarred faith", "创痛信仰", "伤痕信念", "創痛信仰"]
misconception: "Unallocating Scarred Faith because PoB2 shows severe ES recovery loss without modeling its prevented Physical Damage recouped as ES."
misconception_zh: "看到点出创痛信仰后 PoB2 护盾回复与可用上限暴跌，误以为该基石纯负收益而建议取消。"
summary: "PoB2 applies Scarred Faith's downsides (no ES recharge, Armour cap on ES recovery) while dropping its core upside (5% prevented Phys recouped as ES per enemy Power) and missing its no-ES-regen line. Do not recommend unallocating it over PoB2 recovery drops."
summary_zh: "PoB2 对创痛信仰只算了禁充能与护甲截断上限两个负面惩罚，完全丢弃了「被减免物伤按敌方力量回溯为护盾」的核心收益且漏禁护盾再生；勿仅因面板回复暴跌就建议取消该基石。"
evidence_tier: engine_verified
patch_verified: "0.5.5"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: pob2_lua
    ref: "PoB2 TreeData/0_5/tree.lua:105893"
    note: "Scarred Faith keystone defines 4 stat lines"
  - type: pob2_lua
    ref: "PoB2 Data/ModCache.lua:3090,5342,6957"
    note: "Line 1 (5% prevented Phys recouped as ES per enemy Power) has non-empty extra dropped by Classes/PassiveTree.lua:490; Line 3 (no ES regen) parses to nil; Lines 2 and 4 (NoEnergyShieldRecharge and ArmourESRecoveryCap via ModParser.lua:5598 and CalcDefence.lua:1431-1434) apply normally"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 单向解析失衡**：`TreeData/0_5/tree.lua:105893` 列出 `Scarred Faith` 的 4 条词缀，但在引擎中出现严重偏科：
   - 第 1 行核心正面词条（每点敌人力量将 5% 被减免物理伤害回溯为护盾）在 `Data/ModCache.lua:3090` 带非空 `extra`，按 `Classes/PassiveTree.lua:490`（`if mod.list and not mod.extra`）被整行丢弃；
   - 第 3 行禁用护盾再生在 `Data/ModCache.lua:6957` 解析为 `nil`（未生效，搭配护盾秒回时面板反而会错算未禁止）；
   - 第 2 行（`ModCache.lua:5342`，`NoEnergyShieldRecharge`）与第 4 行（`ModParser.lua:5598` & `CalcDefence.lua:1431-1434`，`ArmourESRecoveryCap` 将可回复护盾上限截断为护甲值）均正常生效。
2. **实战价值与诊断提醒**：面对 Power 20 的传奇 Boss，高护甲构筑可将减免掉的物理伤害按 100% 回溯为能量护盾。评估护甲+护盾混合构筑时，切勿因面板护盾回复暴跌就建议取消 `Scarred Faith`，同时也需人工核查构筑是否误依赖了已被禁用的护盾再生。
3. **1.0 Patch Notes 交叉核对**：PoE2 1.0 官方 Patch Notes 未改动 `Scarred Faith`（0 命中）；保留 `0.5.5` 标记待 1.0 复核。
