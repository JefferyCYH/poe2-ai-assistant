---
slug: shaman-adaptation-mitigation-unsimulated
title: "Reactive Growth & Avatar of Evolution: Shaman Adaptation Stacks Unsimulated"
title_zh: "应激生长与进化具象：萨满元素适应层数与翻倍减伤未被 PoB2 模拟"
category: defence
severity: advisory
status: active
triggers:
  passives: ["reactive growth", "avatar of evolution", "应激生长", "进化具象", "應激生長", "進化具象"]
misconception: "Undervaluing Shaman's Reactive Growth + Avatar of Evolution defensive nodes because PoB2 omits Adaptation stacks and Double Adaptation Effect."
misconception_zh: "看到 PoB2 元素最大承伤与 EHP 涨幅有限，误判萨满应激生长与进化具象的防御升华收益偏低。"
summary: "PoB2 drops Shaman's Adaptation stacks and Double Adaptation Effect lines on Reactive Growth and Avatar of Evolution (mod.extra discarded), applying only flat 10% less ele damage and 15% phys-as-ele. Real multi-hit elemental mitigation is much higher."
summary_zh: "PoB2 完全未模拟萨满「应激生长 + 进化具象」的元素适应层数与翻倍效果（满层额外提供 30%–60% 更少对应元素承受），面板元素承伤与 EHP 显著偏低，切勿据此误判该防御升华收益低。"
evidence_tier: engine_verified
patch_verified: "0.5.5"
verified_at: "2026-12-08"
contributor: "pob4agents"
sources:
  - type: pob2_lua
    ref: "PoB2 Data/ModCache.lua:1280,3635-3638,5224"
    note: "All Adaptation stack, duration, and Double Adaptation Effect lines parse to nil or non-empty extra and are dropped by Classes/PassiveTree.lua:490 (TreeData/0_5/tree.lua:121194,126914)"
  - type: wiki
    ref: "https://poe2db.tw/us/Reactive_Growth"
    note: "Base max 3 Adaptation stacks grant 10% less matching Elemental damage taken per stack; Avatar of Evolution extends duration to 5s and doubles Adaptation effect (up to 60% less)"
---

## 详细实测说明 / Detailed Notes

1. **PoB2 引擎盲区**：`TreeData/0_5/tree.lua:121194`（`Reactive Growth`）与 `126914`（`Avatar of Evolution`）的所有「适应（Adaptation）」词条在 `Data/ModCache.lua:1280, 3635-3638, 5224` 均返回 `nil` 或带非空 `extra` 余串，按 `Classes/PassiveTree.lua:490` 被整行丢弃。PoB2 仅生效了基础常驻 `10% less Elemental Damage taken` 与 `15% Physical Damage taken as Elemental`。
2. **实战防御收益**：实战受击时会按最高元素伤害类型叠加适应层数（基础上限 3 层），每层匹配适应提供 10% 更少对应元素伤害承受；点出 `Avatar of Evolution` 后适应持续 5 秒且效果翻倍（每层 20%，满层额外 60% 更少对应元素承受，且 15% 物转元承受在纯物伤战斗中也能触发适应）。评估萨满元素承伤与 EHP 时切勿按面板低估。
3. **1.0 Patch Notes 交叉核对**：PoE2 1.0 官方 Patch Notes 未改动 `Shaman`、`Reactive Growth`、`Avatar of Evolution` 或 `Adaptation`（0 命中）；保留 `0.5.5` 标记待 1.0 复核。
