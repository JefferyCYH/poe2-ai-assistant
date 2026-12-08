# 断言验证、全维度消融与本地记忆（PoE2 `pob2`）

这份参考只在需要时读。四条命令各自解决一个具体问题：

## 1. `pob2 verify` —— 先预测，再验证

`what-if` 告诉你「变了多少」；`verify` 再检查「是否和你说的方向一致」。它跑的是同一个 CoW 事务（`apply=false`），所以回滚与 `verified` 证明与 `what-if` 完全一致。

```powershell
pob2 verify tree --node 33631 --deallocate --expect down
pob2 verify item --slot Gloves --file "gloves.txt" --expect up
pob2 verify gem --group 1 --gem-index 1 --gem-level 21 --expect up
pob2 verify config --config-key usePowerCharges --config-value false --expect flat
```

- `--expect up|down|flat` 必填；不写会直接报错，不会默认成某个方向。
- 判定指标默认取 `summary` 的主指标顺序（`FullDPS → CombinedDPS → MinionCombinedDPS → TotalDPS → TotalDotDPS → TotalEHP → Life`），可用 `--metric` 指定。
- `flat` 用绝对容差（默认 `1e-6`），`up`/`down` 用相对容差（`1e-4`），浮点噪声不会被当成涨跌。
- **预测不成立时命令仍 exit 0**，输出 `expectation.met=false` 和 `reason`。脚本要卡失败请加 `--fail-on-mismatch`（exit 1 / `POE2-EXPECT-MISMATCH`）。
- 红字闸门与 `what-if` 相同：`redTextGate.required=true` 时先问用户，再 `--red-text-ack <gateKey>`。

## 2. `pob2 ablate` —— 每项移除一次，排出损失

```powershell
pob2 ablate --kind node --top 10 --pairs 3
pob2 ablate --kind all --metric ehp --max-singles 60
pob2 ablate --kind node --dry-run          # 只列候选，不测量
```

- `loss` 是「没有这一项时损失多少」，**正数=损失**；负数表示移除反而变强（例如去掉了副作用）。
- 节点是**路径贡献**：引擎会连带移除因此不可达的点，报告会列出 `removedNodes`/`orphaned`；宝石是「组内禁用」，不是删除组。
- 诚实标记必须一起读：`complete`（是否全部测到）、`qualityComplete`（且无跳过项/跳过对）、`skippedCandidates`。跳过率 >50% 时命令直接失败（`POE2-ABLATE-INCOMPLETE`），不会把残缺排名当结论。
- `--pairs K` 给两两交互：`interaction > 0` 表示两者一起移除比各自损失之和更痛（超加成）。
- `--kind all` 可能耗时数分钟：交互式问答先用 `--kind node`。

## 3. `pob2 knowledge` —— 出处分级 + 本地记忆

```powershell
pob2 knowledge status                          # 事实卡按 official/manual/unverified 分级 + 记忆健康度
pob2 knowledge show flux                       # 某主题的事实卡（带出处）与记忆
pob2 knowledge remember --topic spirit --text "训练1 精魂 215" --command "pob2 summary"
pob2 knowledge promote <id> --evidence @evidence.json
pob2 knowledge forget <id>
pob2 knowledge audit --strict                  # 有缺出处/陈旧/无证据就 exit 1
```

- 事实卡：`assets/data/mechanics_facts.json`（只读、随包发布）。信任级别由 `source_ref` 推导：PoB2 `.lua`/RePoE → `official`；patch notes / poe2db / poe2wiki → `manual`；仓库内笔记或无法识别 → `unverified`。**不补造日期**：没有复核日期的卡全部计入 `unknownAge`。
- 记忆：`POB2_MEMORY_DIR`，默认 `<runtime>/memory/memory.json`（目录 0700、文件 0600）。`remember` 只写 `unverified`；`promote` 必须带引擎证据（`command`、`metric`、`before`/`after`/`delta`、`rev`、`statsDigest`、`patch`、`treeVersion`）。
- **记忆不是事实**：`ground`/`data` 永不读它，`unverified` 条目永不当作结论；条目记录的 `patch`/`treeVersion` 与当前引擎不一致时报 `stale`，不能再引用。
- 记忆容量 2000 条；损坏的 store 报 `POE2-MEMORY-INVALID` 且拒绝覆盖写入。

## 4. `pob2 craft omens` / `base-price` / `plan --auto-target`

```powershell
pob2 craft omens [--modelled-only]        # 全部预兆：已建模 / 不支持 + 原因 + 价格
pob2 craft base-price --base "Prismatic Ring" --league Standard
pob2 craft plan --base "Prismatic Ring" --ilvl 82 --auto-target --slot "Ring 1"
```

- `craft omens`：未建模的预兆一定带 `reason`（`waystone-only`、`requires-orb-of-chance`、`requires-essence`、`requires-divine`、`requires-desecration`、`not-modelled`），绝不静默省略。
- `craft base-price`：只读 `securable` 白装挂单；没 cookie、没挂单、离线、被限流时返回 `status` + `hint`，**不给估价**（估价会污染后续 `--base-cost` 计算）。
- `plan --auto-target --slot S`：需要已在运行的 daemon（读该槽位的交易权重），把权重最高的过滤项映射回可制作词条，最多取 3 组；没有 daemon 时直接 exit 5，不会用编造的目标算成本。

## 5. `pob2 cookbook draft` —— 实测机制投稿草稿与确认闸门

当玩家在对话中分享一条**经过游戏内实测确认、且 PoB2 算错或未模拟**的机制时，按以下红线整理草稿：

1. **先问后拟、禁擅自提交**：先按 Cookbook v2 固定字段把结构化草稿展示给玩家核对，并询问是否愿意顺手提交；未经玩家明确确认不得生成或提交。
2. **缺项追问、严禁编造**：若玩家未说明 `game_patch`（如 `0.5.5`/`1.0.0`）、具体游戏实体名或 `repro_steps` 复现方法，只追问补齐缺项，**绝不编造版本号、实测步骤或引用二手攻略站**（`fextralife.com` / `mobalytics.gg` / `icy-veins.com` 会被硬拒收）。
3. **本地强校验 + 预填确认链接**：

```powershell
pob2 cookbook draft --draft @draft.json
pob2 cookbook draft --json @draft.json
pob2 cookbook draft --category skill --entity-kind active_skill --entity-name-en "Glacial Bolt" ...
```

- 命令离线校验全部 v2 必填项、反注入规则、二手站黑名单，并对照 `mechanics_cookbook.json.gz` 给出重复/重叠提醒；格式不合直接 `exit 1` 并列出缺项。
- 校验通过后输出 `<POB2_COOKBOOK_URL>/submit?prefill=<base64url>`（默认 `https://cookbook.moulei.win`）只读预览确认链接，玩家打开核对无误后点击「确认提交」即可入库待审。
