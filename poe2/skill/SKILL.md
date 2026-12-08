---
name: pob-poe2
description: PoE2 (流放之路2/降临) headless PoB2 (`pob2`): diagnose, what-if, craft, securable trade, tablet/relic, WeGame, Spirit/instill/rune. 精魂 护符 涂灌 符文 PoE2做装 PoE2市集 碑牌 石板 圣物 预兆 Waystone Charm Omen 开荒 练级.
---

# PoE2 Headless PoB2 Skill (`pob4agents2`, `pob2`)

> **首屏红线**
> 1. **默认 Markdown 优先**：`load`/`diagnose`/`skills`/`items`/`spirit` 直读 Markdown；展全红字用 `diagnose --all-red`，禁 `export --xml` 手解。
> 2. **禁 `/tmp` 拆 JSON**：禁 `--json`/`--fields` 重定向 `/tmp/*.json` 用 `python -c`/`node -e` 拆解（易路径错位/猜错字段）。
> 3. **体检限 5–8 步**：`load`→`diagnose`→`items`/`skills`/`spirit` 即答；命中 `RED-TEXT-GATE` 按已有 Markdown 停闸确认，禁续跑 `summary`/`audit`/`--help` 或遍历 `item inspect`（初诊限 1–2 槽）。
> 4. **禁 `;`/`&&` 串烧**：每条 `pob2` 单跑；`load <url>`/`diagnose --node-power`/`trade recommend` 等慢命令务必单跑。
> 5. **禁整块回读截断文件**：落盘（`output.txt`）禁整块 `read_file`，改 Markdown、`--fields`/`--section` 或极小切片。
> 6. **禁复写长码 + 权限逃生**：`>4,096` 字符走 `--clipboard`/`@file`/`-`，禁回显原文/Cookie；`POE2-RUNTIME-DIR-PERMISSION`/`EACCES` 设 `POB2_RUNTIME_DIR=<工作区>/.pob2-runtime`。
> 7. **纯中文汇报**：中文提问全中文作答（技能/辅助/装备/天赋/术语/红字，如 Presence→存在范围、Shock Effect→感电效果），禁贴英文或混杂；仅索要英文名或国际服市集/PoB 检索时附英文；禁为译名额外跑命令，缺译直接通顺意译。
> 8. **做装止步**：拿到 `plan-v2`/`next-v2` 路线结论即直接作答，不反查 `craft odds --outcomes` 拆权重表。

## 1. 实证执行红线
1. **禁翻源码/裸 `--json`**：取字段用 `--json --fields`/`--section` 或查 `references/`，禁裸 `--json` 与读 `node_modules`/源码。
2. **两查无果标 `[PoB2未模拟]`**：`ground`/`item inspect`/`db` 查 2 次无建模即标 `[PoB2未模拟]` 仅列事实、禁盲探；缺文件试 1 次即停。
3. **CoW `restoreFallback`**：`what-if` 默认 `applied=false` 试算；非空 `restoreFallback` 必原样转述。
4. **信封与错误码**：JSON 含 `ok`/`game:"poe2"`；`rc=1` 如 `POE2-UNKNOWN-BASE`/`POE2-CROSS-GAME-BLOCK`/`POE2-NO-OP`（全码表/迁移见 §4）；`rc=5` 引擎故障（`status`/`stop`/`bootstrap`）。
5. **红字闸门**：`redTextGate.required=true` 先停问，禁跑 `instill rank`/`rune rank`/`diagnose --node-power`/`fix-gaps`/换装/市集，禁自填 `--red-text-ack`/`--custom-mods`。

## 2. PoE2 `0.5.5+` / `1.0` 核心铁律
- **实测唯一真源**：DPS/EHP/抗性/精魂/做装概率/开荒阶段必出自 `pob2`，禁估算或套 PoE1。
- **反 PoE1 脑补**：`items` 仅列名；未读 `item inspect`/`ground` 原文的暗金/新基底（`Mageblood`/`Runeforged` 等）只列名，禁按 PoE1 或字面脑补。
- **防御/辅助**：护甲先于元抗/两步转化等细则见 §4；常规辅助（如 Rapid Attacks II）仅同组同族限 1 可跨组，全构筑限 1 仅血脉辅助（Lineage Support）与全局保留。
- **抗性/精魂**：满抗+溢抗禁三抗配平；未保留精魂 `<0` 不可进图，先核双武器组与重复组及护符。
- **做装**：`T1` 最强，无重铸/改造/同化预兆/合成器，单件限 1 `Crafted`（破裂占槽，`Desecrated` 限 1）；先锁后做/先可撤销后不可撤销（定序见 `references/craft-playbook.md`），优先 `plan-v2`（支持 `--auto-target --slot` 与 `--compare-market` 买/做比价）。
- **WeGame/Trade2**：WeGame 必转述 `warnings`；`trade`/`tablet` 锁 `securable` 禁密语/`--status`；Cookie 仅走 `POB2_POESESSID`/`POB2_CN_POESESSID`。

## 3. 核心命令速查（`--target` 构筑槽，`--slot` 装备槽，做装目标用 `--want`）
```powershell
pob2 load <src> [--target main|ref] | pob2 import <src> [--load] # --clipboard/@file/-/URL/WeGame
pob2 diagnose [--all-red] [--node-power] [--fields F] | pob2 summary | pob2 audit
pob2 compare [REF] | pob2 diff <src> | pob2 ground "<kw>"
pob2 <items|skills|tree|config|notes|export> [--slot S] [--xml]
pob2 what-if <equip|tree|skill|config|apply> ... [--apply] # CoW回滚; undo/redo
pob2 verify <item|tree|gem|config> --expect up|down|flat | pob2 ablate | pob2 knowledge <status|audit|show|remember|promote|forget>
pob2 cookbook draft (--json @file|- | --category ...) # 实测机制草稿预填链接(先展示待确认/禁编造; 见 knowledge-and-verify.md)
pob2 item <inspect|db> --slot S | pob2 instill <rank|lookup|bridge> | pob2 rune <rank|inspect> --slot S
pob2 fix-gaps [--apply] | pob2 spirit [--apply] | pob2 trade <link|recommend> --slot S [--ehp-weight W]
pob2 tablet <plan|inspect|regex> | pob2 relic plan | pob2 regex waystone --avoid "<词>" | --list # 无需 --target
pob2 craft <inspect|odds|plan|plan-v2|next|next-v2|omens|base-price|verify-playbook|emulate> --want "<mod>"
pob2 bootstrap | pob2 status [--no-start] | pob2 update [--check] | pob2 lang | pob2 stop
```

## 4. 按需参考（不预读）
- I/O、错误码/迁移、防御转化、`what-if`、WeGame/求解器/沙箱：`references/audit-and-whatif.md`
- `item`/`craft`、`0.2.1+` 地板、`0.5.5+` 合法性与做装定序：`references/craft-and-items.md`、`references/craft-playbook.md`
- `trade`（`securable`/`POB2_*`）、`tablet`/圣物与 `regex waystone`：`references/trade-and-tablets.md`
- 验证/消融/记忆、`craft omens`/`base-price`：`references/knowledge-and-verify.md`
- 开荒/练级路线、商人正则与 `.build`：`references/campaign-leveling.md`
