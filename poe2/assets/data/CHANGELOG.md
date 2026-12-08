# Changelog (`pob4agents2` / `pob2`)

## v0.1.12

### 中文

- 菜谱（Cookbook）落地：PoE2 机制条目以单一真源随包内置（`assets/data/mechanics_cookbook.json.gz`，首批 9 条实测范例、整包 12 条），`pob2 knowledge` 直接报出条目总数与 active / needs_reverify / stale / upstream_fixed / retired 分布及证据等级，`diagnose`、`ground` 与 MCP 工具一并接入，机制结论不再只靠模型记忆。
- 菜谱投稿收紧到 v2 契约：未知字段与原型污染键、占位实体名、`severity=gate` 缺 gate 问题、`advisory` 反而带 gate 问题、机制类条目缺 `https` 证据链接、导流域名等一律拒绝，并对全字段做注入扫描；`pob2 cookbook draft` 在本地校验草稿并生成预填确认链接，MCP `poe2_submit_cookbook` 只在玩家确认后提交，`submitted_via` 由签名令牌决定，公开侧无法伪造成 `mcp_agent`。
- 新增独立菜谱站点 `@pob4agents/pob2-cookbook`：无登录浏览与投稿，白皮书式排版，中英切换与关键词搜索、分类 / 严重度 / 版本 / 状态筛选在禁用 JS 时仍可用；表单带签名令牌、蜜罐、最小填写时间与限流，`/internal/agent-submissions` 只接受回环地址并拒绝任何代理转发头。
- craft v2 求解器加固：`ssp_v2` 升级为 29-bit 超图，纳入 Catalysing / Greater Exalt、Abyss Mark 与魔法种子套利，输出决策树并可用 `verify-playbook` / `emulate` 复算；新增 `--open-prefix`、`--open-suffix`、`--magic-seed-buyout`、`--catalyst-refill-cost` 与 `plan-v2 --auto-target`。
- Boss 系 omen 现在按基底门控（仅武器与首饰，法杖、箭袋排除），`Omen of Catalysing Exaltation` 的品质权重改为 20% 上限之后按每点品质 0.12 分段，与实机模拟器的命中率一致；任何依赖品质的概率都封顶为 `empirical_estimate`，不再当作确定值报。
- 新增 Solved Exile 的 PoE2 构筑分享链接导入，带重定向与页面脚本扫描加固。
- 显式 `--engine-ref` 现在跨源真正生效：本地状态记录引擎来源，ref 与来源都匹配才复用缓存；旧版 Runic Ward 计算改为三态探针（快路径 → `CalcDefence.lua` 指纹 → fail-closed 未知），给出明确诊断而不是静默算错。

### English

- Cookbook lands: PoE2 mechanics entries ship inside the package as a single source of truth (`assets/data/mechanics_cookbook.json.gz`, 9 measured exemplars out of 12 entries), `pob2 knowledge` reports the entry count plus active / needs_reverify / stale / upstream_fixed / retired breakdown and evidence tiers, and `diagnose`, `ground` and the MCP tools consume the same entries instead of relying on model memory alone.
- Submissions are held to the v2 contract: unknown and prototype-pollution keys, placeholder entity names, a `severity=gate` entry without a gate question, an `advisory` entry carrying one, mechanics entries without an `https` evidence link, and guide-farm domains are all rejected, with anti-injection scanning across every field; `pob2 cookbook draft` validates a draft locally and emits a pre-filled confirmation link, and MCP `poe2_submit_cookbook` submits only after the player confirms, with `submitted_via` taken from the signed token so public clients cannot spoof `mcp_agent`.
- A standalone cookbook site, `@pob4agents/pob2-cookbook`: no-login browsing and submission, editorial white-paper layout, Chinese/English switching, keyword search and category / severity / patch / status filters that still work without JavaScript; the form carries signed one-time tokens, a honeypot, a minimum fill time and rate limits, and `/internal/agent-submissions` accepts loopback peers only and rejects every reverse-proxy forwarding header.
- The craft v2 solver is hardened: `ssp_v2` becomes a 29-bit hypergraph covering Catalysing / Greater Exalt, Abyss Mark and magic-seed arbitrage, emits a decision tree and can be re-checked with `verify-playbook` / `emulate`; new `--open-prefix`, `--open-suffix`, `--magic-seed-buyout`, `--catalyst-refill-cost` and `plan-v2 --auto-target`.
- Boss omens are now gated by base type (weapons and jewellery only; sceptres and quivers excluded), and `Omen of Catalysing Exaltation` weight is a piecewise curve of 0.12 per point of quality past the 20% cap, matching the live emulator hit rates; any quality-dependent odds are floored at `empirical_estimate` instead of being reported as certain.
- New Solved Exile PoE2 build-share import, with hardened redirect and page-script scanning.
- An explicit `--engine-ref` now really takes effect across sources: the local state records the engine source and the cache is reused only when both ref and source match; legacy Runic Ward calculations go through a three-state probe (fast path → `CalcDefence.lua` fingerprint → fail-closed unknown) and report a clear diagnostic instead of silently mis-computing.

## v0.1.11

### 中文

- 远程 MCP 服务端注入防幻觉规则，并新增 `poe2_get_guide` 专题指导（audit / craft / trade / mechanics）；`diagnose` 投影压到 24 KiB 以内，长响应不再被客户端整体截断。
- `inspect` 返回更完整的原文：天赋、技能与套装视图按投影预算分级裁剪，关键原文不再被整段砍掉。
- 红字疑似条目聚合为一条并联动 ConfigOptions 开关：`coreSuspects` 原文与其对应开关一并给出，仍需人工确认后才落盘，不自填 `red_text_ack`。
- 多套装试算：`poe2_what_if(action='switch_set')` 可按 `itemSets` / `skillSets` / `specs` / `configSets` 切换并对比切换前后差异，切换失败按快照回滚并校验恢复后的摘要。
- 导入器 WeGame granted-skill 等级前缀正则改为线性匹配（修掉 CodeQL 多项式回溯告警 97），实际捕获内容不变。
- 依赖升级：TypeScript 组 3 项、GitHub Actions 组 2 项。

### English

- The remote MCP server now injects anti-hallucination rules and a `poe2_get_guide` topic guide (audit / craft / trade / mechanics); `diagnose` projections stay under 24 KiB, so clients no longer truncate long responses wholesale.
- `inspect` returns fuller raw text: tree, skill and set views are trimmed against a projection budget instead of losing whole passages.
- Red-text suspects are aggregated into a single entry linked to its ConfigOptions switches, with the `coreSuspects` raw text listed beside them; nothing is written back until it is explicitly confirmed, and `red_text_ack` is never auto-filled.
- Multi-set trials: `poe2_what_if(action='switch_set')` switches `itemSets` / `skillSets` / `specs` / `configSets` and diffs before and after, rolling back to a snapshot and re-verifying the restored digest when a switch fails.
- The importer's WeGame granted-skill level prefix regex is now linear (resolves CodeQL alert 97, js/polynomial-redos) with unchanged capture behaviour.
- Dependency bumps: the TypeScript group (3) and the GitHub Actions group (2).

## v0.1.10

### 中文

- 远程 MCP 服务端返回 413 时，会先把被拒的请求体读完再结束响应：用 chunked 上传超大 body 的客户端不会再撞上连接被重置，而是稳定读到 413 与 JSON 错误体（此前 Node 在响应结束时拆连接，把对端仍在写的字节变成写侧 ECONNRESET）。
- 这个读空动作带着 8 MiB / 5 秒上限，超限立即断开，不会为恶意请求无限读盘；回归用例覆盖了限速写入的客户端与写侧零错误。

### English

- The remote MCP server now drains a rejected request body before it ends the response: clients that stream an oversized chunked body no longer hit a connection reset and reliably read the 413 with its JSON error body (Node used to tear the socket down on response finish, turning bytes the peer still had queued into a write-side ECONNRESET).
- That drain is bounded at 8 MiB / 5 s and disconnects the moment it is exceeded, so a hostile request cannot keep it reading forever; regression tests cover a paced writer and assert zero write errors.

## v0.1.9

### 中文

- 未翻译中文词缀不再被当成小问题：`pob2 diagnose` 把这类词缀升格为 CORE 级告警，并标注它疑似影响的属性方向（生命 / 抗性 / 回复 / 速度等），同时收紧误报、修掉同名双戒被去重吞行的问题。
- `pob2 item inspect` 对暗金与专属词缀未命中基底工艺池的情况改写提示文案：说明该词缀只是不在基底工艺池里，而不是没参与 PoB2 计算，避免误导。
- WeGame 与精魂链路继续加固：来源切套时给出精魂提示，终局角色主线补上 100 精魂的透明引导（含 `what-if apply --target` 槽位与 `list_config` 读取失败防护），`pob2 spirit` 的辅助宝石精魂保留拆分与 Lua 探针覆盖一并补齐。
- 导入写回 XML 时补全实体转义与非 ASCII / 控制字符防护，PoB2 worker 不再因异常字符解析失败；带语言前缀的 poe2db.tw PoB 链接（如 `/cn/`、`/tw/`）现在也能直接导入。

### English

- Untranslated Chinese modifiers are no longer treated as a minor note: `pob2 diagnose` promotes them to a CORE-level warning, names the stat direction they likely affect (life, resistances, recovery, speed and so on), tightens false positives, and stops a duplicate-name ring pair from swallowing a line.
- `pob2 item inspect` now words unique and exclusive affixes that miss the base craft pool correctly: the modifier simply is not in that pool, it is not excluded from PoB2's calculation.
- The WeGame and Spirit paths are hardened further: source switching explains the Spirit cost, endgame characters get transparent guidance for the 100 Spirit main line (including the `what-if apply --target` slot and a guard for `list_config` read failures), and `pob2 spirit` keeps support-gem Spirit reservation split out with fuller Lua probe coverage.
- XML written back by the importer now escapes entities and guards non-ASCII and control characters, so the PoB2 worker no longer fails to parse them; poe2db.tw PoB links with a language prefix (`/cn/`, `/tw/`) import directly.

## v0.1.8

### 中文

- 国服 Trade2 词典对齐：补齐国服符文/灵核/雕像译名（280/287）、装备基底（1,762/1,768）与符文灌注目录（875/875，含 `闪电风暴`），Issue #220 实测的国服符文与灵核现已全部可识别。
- 新增国服词缀增量补丁 SSOT（`wegame_cn_stat_patch.json.gz`，68.8 KiB）：覆盖 2,562 条 0/1 占位符词缀与 830 条离线国服暗金名，`Against the Darkness` 549 条离线/在线全通；统一 `also grant`、`grant:`、`have`、`bonded:` 的加号归一化，简繁精确键消歧并过滤繁中脏碎片，曝晒元素词保真，`Runic Ward` 保持引擎原样拼写。
- 多行词缀解析加固：支持 3/2 行前向滑窗（`The Adorned`、`无根之源` 拆行零告警、87/88 繁中多行词缀、萨满/非萨满双行 `Bonded:` 与隐式续行合并，防止 PoB2 错吸显式词缀），星团复合前缀递归与魔法基底最长子串后缀回退。
- 装备内嵌珠宝导出：按 PoB2 12 个装备部位 × 6 槽导出独立 `<Item>` 并绑定对应 `Jewel Socket`（覆盖手套、腰带等内嵌珠宝），端到端真 PoB2 联调确认属性准确计入。
- CI 覆盖率门禁：新增离线 SSOT 覆盖率门禁与 `live-engine` 真引擎全量覆盖率作业（`pass=1, fail=0, skipped=0` 强断言）。

### English

- Trade2 CN dictionaries aligned with the official realm: WeGame rune/soul-core/idol names (280/287), equipment bases (1,762/1,768) and the rune instill catalog (875/875, including `Lightning Storm`) are filled in, so every rune and soul core reported in Issue #220 now resolves.
- New lightweight CN stat patch SSOT (`wegame_cn_stat_patch.json.gz`, 68.8 KiB): 2,562 zero/one-placeholder stats and 830 offline CN unique names are covered, `Against the Darkness` passes all 549 offline and online cases, plus-sign normalization for `also grant`, `grant:`, `have` and `bonded:` is unified, simplified and traditional keys disambiguate exactly, traditional-Chinese fragments are filtered out, exposure element words survive, and `Runic Ward` keeps the engine spelling.
- Multiline stat parsing hardened: 3/2-line forward windows cover `The Adorned` and `无根之源` with no warnings, 87 of 88 traditional-Chinese multiline stats, and shaman/non-shaman two-line `Bonded:` plus implicit continuation merging without letting PoB2 absorb explicit stats; cluster compound prefixes recurse and magic bases fall back to longest-substring suffixes.
- Equipment jewel sockets export natively: each of PoB2's 12 equipment slots and 6 sockets becomes its own `<Item>` bound to the matching `Jewel Socket` (gloves, belts and the like), verified end-to-end against a live PoB2 for accurate stat accounting.
- CI coverage gates doubled: an offline SSOT coverage gate plus a `live-engine` full-coverage job with a hard `pass=1, fail=0, skipped=0` assertion.

## v0.1.7

### 中文

- 远程 MCP v2 服务：新增可独立部署的 PoE2 MCP 服务器，兼容 MCP `2026-07-28` 与 `2025-11-25` 两代客户端，内置 OAuth 2.1 多租户、引擎池与只读结果缓存；工具集扩到 8 个，新增 `what-if` 写回与 `poe2_export_build`，握手与工具调用分别限流，Gemini 等无状态客户端可直接接入。
- WeGame 导入继续加固：修好自带技能绑定与任务奖励对齐、复合余项占位符、护符/状态/珠宝元数据与翻译缓存，补齐 TW Ranger / Shadow 起点矛盾、`stats.json` 精确冲突与珠宝半径计分守卫。
- PoE2 1.0 预备：core、analyzer、solvers、importers 全量适配 1.0 数据结构与武器基底名词，新增 1.0 武器类型并解除第二武器栏位的交易槽绑定；缺半径的 From Nothing 珠宝不再让载入崩溃，引擎 Lua 报错会点名文件、行号与函数。
- 汉化与引擎维护：跟进上游 PobTools-zh `v1.8.16` 汉化包，GitHub 更新模式可直接刷新汉化；新增 `--engine-ref` 指定引擎版本；引擎文件被截断时自愈，GitCode 桶地址自动加缓存穿透参数。
- 安装与性能：`install-poe2.ps1` 在 PowerShell 5.1 下不再刷下载进度条；MCP 与 Lua 桥接层加入 LuaJIT GC/RSS 回收、按引擎与天赋树版本隔离缓存，长时间高频调用更稳。

### English

- Remote MCP v2 server: a separately deployable PoE2 MCP server that speaks both the `2026-07-28` and `2025-11-25` protocols, with OAuth 2.1 multi-tenancy, a built-in engine pool and a read-only result cache; the tool set grows to eight, adding `what-if` write-back and `poe2_export_build`, handshakes and tool calls are rate limited separately, and stateless clients such as Gemini work out of the box.
- WeGame imports keep getting harder to break: granted skills bind correctly and stay aligned with quest rewards, composite remainder placeholders, charm/state/jewel metadata and the translator cache all hold, and TW Ranger/Shadow starting-point contradictions, exact `stats.json` conflicts and jewel radius scoring are now guarded.
- PoE2 1.0 preparation: core, analyzer, solvers and importers are adapted to 1.0 data and weapon base nouns, new 1.0 weapon types are supported and weapon 2 is unbound from its trade slot; From Nothing jewels without a radius no longer crash the load, and engine Lua errors name the file, line and function.
- Localization and engine upkeep: the upstream PobTools-zh `v1.8.16` pack is followed and can be refreshed from GitHub update mode, `--engine-ref` pins an engine version, truncated engine files heal themselves, and GitCode bucket URLs are cache-busted.
- Install and performance: `install-poe2.ps1` no longer spams the PowerShell 5.1 download progress bar, and the MCP and Lua bridge layers recycle LuaJIT GC/RSS and scope caches by engine and tree version for steadier long high-frequency use.

## v0.1.6

### 中文

- 做装求解器升级到 CraftSolver v2：新增独立超图 SSP v2 引擎与 jackpot 单一真值源，`pob2 craft plan-v2` / `next-v2` 按阶段编排多步制作路径并接 Trade2 实时查价（含 `securable` 定价），旧版 `craft` 查询行为零回归。
- WeGame 导入修复：自带技能（granted skills）正确绑定 `source` 并与 `questRewards` 对齐，补齐 `customMods` 空集回退、复合余项占位符与多行任务点累计/分层取消，护符禁用与 `what-if` 非派生字段不再丢失，charm/state/jewel 元数据保留。
- 安全与只读加固：清零 65 条历史 TypeScript CodeQL 告警（多项式 ReDoS 改为 O(n) 线性扫描器、读写原型污染守卫），Lua 探针与 CoW 刷新增加守卫，`update --check` 与引擎检查严格零写盘。
- 引擎与 CI：新增 Linux 真实 PoB2 引擎 CI 作业，强化 Spirit RPC 与精简清单路径校验，CI 引擎缓存未命中时强制 bootstrap，窗口/护符状态陷阱修正。
- 发布通道：正式版 `poe2-v*` Release 发布后自动接管仓库 `/releases/latest`（预发布与草稿仍保持 `--latest=false`），PoE1 安装脚本与自更新链路改为读取 `bucket/pob.json`，两轨发布互不干扰。

### English

- CraftSolver v2: a standalone hypergraph SSP v2 engine with a jackpot SSOT now backs `pob2 craft plan-v2` / `next-v2`, which orchestrate multi-step crafting paths by stage and price them live through Trade2 (`securable` included); legacy `craft` queries behave exactly as before.
- WeGame import fixes: granted skills bind their `source` correctly and line up with `questRewards`; empty `customMods` fallbacks, composite remainder placeholders, and multi-line quest point accumulation/cancellation are fixed, charm disabling and non-derived `what-if` fields are preserved, and charm/state/jewel metadata survives the round trip.
- Security and read-only hardening: all 65 historical TypeScript CodeQL alerts are cleared (polynomial ReDoS replaced with O(n) linear scanners, prototype-pollution guards on read and write); Lua probes and CoW flushing gained guards; `update --check` and engine checks are strictly zero-write.
- Engine and CI: a new Linux live PoB2 engine CI job, stricter Spirit RPC and slim-manifest path validation, forced bootstrap when the CI engine cache misses, and window/charm state trap fixes.
- Release channel: stable `poe2-v*` releases now take over the repository's `/releases/latest` after publishing (prereleases and drafts stay `--latest=false`), while the PoE1 installers and self-updater read `bucket/pob.json`, so the two tracks no longer compete.

## v0.1.5

### 中文

- 修复精简引擎缺天赋树数据导致 `pob2 load` 崩溃：`Classes/PassiveTree.lua` 在缺少 `TreeData/<ver>/tree.lua` 且 `main.allowTreeDownload == nil` 时 `page` 为 nil，载入任何含旧 `<Spec>`（缺省 `treeVersion` 取 `0_1`）的构筑即报 `attempt to index local 'page' (a nil value)`。精简引擎清单与上游打包脚本现保留全部 `TreeData/<ver>/(tree|sprites|assets).lua`（继续剔除贴图与 `tree.json`），清单键改用 null-prototype 记录并拦截前导斜杠与 UNC 路径。
- 已有安装自动自愈：`pob2 update` 发现本地精简文件缺失或 `manifest.xml` 缺失/损坏时绕过 `pobManifestEtag` 的 304 缓存重新下载落盘（兼容 flat 与 nested 引擎布局），并补齐 `</PoBVersion>` 闭合标签校验与 TreeData 文件 SHA-1 校验。
- 运行时兜底与可见告警：`poe2_shields.lua` 在 `main:LoadTree` 拦截缺失树版本并回退到最新可用树（文件补齐后清理过时回退缓存），诊断随 `load_build_file` / `tree_data` / `set_active_spec` 返回，默认 `pob2 load` Markdown 会透出 `[engine]` 提示并引导执行 `pob2 update`。
- 稳定化：`updater` 中触发 CodeQL ReDoS 告警的两处多项式正则改为 O(n) 解析；新增精简清单与 ETag 自愈、`parseSlimManifest` 与 `parsePobManifest` 一致性、残缺 slim 真引擎回退等回归测试。

### English

- Fixed the `pob2 load` crash on slim engines whose passive tree data was stripped: `Classes/PassiveTree.lua` left `page` nil when `TreeData/<ver>/tree.lua` was missing and `main.allowTreeDownload == nil`, so loading any build that carries an older `<Spec>` (missing `treeVersion` defaults to `0_1`) failed with `attempt to index local 'page' (a nil value)`. Both the slim engine manifest and the upstream packing script now keep every `TreeData/<ver>/(tree|sprites|assets).lua` (textures and `tree.json` are still stripped), use null-prototype records for manifest lookups, and reject leading-slash and UNC paths.
- Existing installs self-heal on `pob2 update`: when local slim files are missing or `manifest.xml` is missing or corrupt, the cached `pobManifestEtag` 304 is bypassed and the files are downloaded and written again (works for both nested and flat engine layouts), with `</PoBVersion>` closure and TreeData SHA-1 checks.
- Runtime fallback with a visible warning: `poe2_shields.lua` intercepts missing tree versions in `main:LoadTree`, falls back to the newest available tree (clearing the stale fallback cache once files appear), attaches diagnostics to `load_build_file` / `tree_data` / `set_active_spec`, and default `pob2 load` Markdown now prints an `[engine]` hint pointing at `pob2 update`.
- Hardening: the two polynomial regular expressions that tripped the CodeQL ReDoS alert in `updater` were replaced with an O(n) parser; added regression tests for the slim manifest and ETag self-heal, `parseSlimManifest`/`parsePobManifest` parity, and the partial-slim real-engine fallback.

## v0.1.4

### 中文

- 修复 GitCode 冷缓存自投毒：`raw.gitcode.com` 一律不再发 `HEAD`（改 `GET` / 1 字节 `Range` 预检），「HTTP 200 但 0 字节」按瞬态网络错误做三次有界退避重试，冷节点首跑 `pob2 bootstrap --source gitcode` 不再报 `not valid JSON`；空目录 `pob2 update --check --source gitcode` 直接返回 `bootstrap_missing` 不再触发整包下载，`--cli --source gitcode` 的 `releasesUrl` 改指国内 GitCode Releases。
- 引擎真值纠偏与降误报：精魂明细去重、双武器组共用/重复精魂不再虚报超支；`Reverie` 常驻生命药水时豁免 `Herbalism` 并给联动提示；非萨满构筑无 `Fox Idol` 时 `Bonded:` 彻底静默，常规防御护符红字默认静默；`skill/SKILL.md` 增加「不按 PoE1 机制脑补」红线。
- 只读与更新链加固：`deep_audit_probe.lua` 防御空 `mod_db`，`tree_topology_kernel.lua` 跨版本只读并如实暴露半径还原失败，`cow_derived_cache` 拆分与 `direct_calc` 护盾；`pob2 items` 默认保留副手 `valid`，修好 Giant's Blood 双持双手武器副手提示；`pob2 regex waystone --target` 校验相邻参数；`updater` 收敛 GitCode 双归档状态与流式下载上限（防 OOM），并发限流中继与源提示加固，镜像脚本改为先下后删。
- 中文用户默认全中文输出：`zh-CN` / `zh-TW` 下 Markdown 优先渲染已有的 `*Zh` 中文名（`inspect_slim`、`tree_topology`、`items`、`skills`、红字来源等），缺省安全回退英文；`skill/SKILL.md` 要求纯中文汇报。
- CI 提速：收紧 `release-poe2.yml` 的 PR 触发路径，常规 PR 走拆分后的 `ci-ts` 快速门禁，不再跑 SEA/macOS 矩阵。

### English

- Fixed the GitCode cold-cache self-poisoning: `raw.gitcode.com` never gets a `HEAD` request any more (plain `GET` or 1-byte `Range` probe instead), and "HTTP 200 with 0 bytes" is retried as a transient network error with three bounded backoff attempts, so a cold-node first run of `pob2 bootstrap --source gitcode` no longer fails with `not valid JSON`; `pob2 update --check --source gitcode` in an empty directory now returns `bootstrap_missing` instead of downloading the whole engine, and `--cli --source gitcode` points `releasesUrl` at the domestic GitCode Releases page.
- Engine truth fixes and fewer false positives: Spirit breakdowns are de-duplicated and shared or duplicated Spirit across dual weapon sets no longer reports a bogus over-spend; a constant `Reverie` Life Flask exempts `Herbalism` with a linked hint; non-Shaman builds without `Fox Idol` keep `Bonded:` completely silent and ordinary defensive Charms go quiet by default; `skill/SKILL.md` gains a "do not guess PoE1 mechanics" red line.
- Read-only and update-chain hardening: `deep_audit_probe.lua` guards an empty `mod_db`, `tree_topology_kernel.lua` stays read-only across versions and surfaces radius-restore failures, `cow_derived_cache` is split out with a `direct_calc` shield; `pob2 items` keeps the offhand `valid` flag by default, fixing the Giant's Blood two-handed offhand hint; `pob2 regex waystone --target` validates adjacent flags; `updater` tightens GitCode dual-archive state, streaming download limits (OOM guard), limiter relay and source hints, and the release mirror script downloads before it deletes.
- Fully Chinese output for Chinese users: under `zh-CN` / `zh-TW` Markdown renders existing `*Zh` names first (`inspect_slim`, `tree_topology`, `items`, `skills`, red-text sources and more) with a safe English fallback; `skill/SKILL.md` now requires reporting in Chinese.

## v0.1.3

### 中文

- 弱网安装加固：`--mirror` 下先探测 `raw.githubusercontent.com` 直连再决定是否走镜像；`.staging` 按 SHA-1 断点续传并原子落盘；HTTP 429/503 尊重 `Retry-After` 并动态降并发（12→4→2，可用 `POB2_DOWNLOAD_CONCURRENCY` 覆盖）；大包改 25 秒空闲读超时、元数据放宽至 18 秒，超时统一归为网络错误码。
- GitCode 全链路双归档：`pob2-engine.zip` 与 `pob2-zh-pack.zip` 随 `poe2-v*` 发布，纳入 `SHA256SUMS.txt` 与 Ed25519 验签；`pob2 bootstrap` / `pob2 update --source gitcode`（或 `POB2_SOURCE=gitcode`）零 GitHub 请求完成安装与更新，缺件或验签失败即中止。
- `pob2 ground --verify` 在未载入构筑且无冲突（`needs_review=0`、`unprobed>0`）时返回 0 并如实提示未探查数量，新增 `--strict` 恢复严格失败。
- 导入器对瞬时网络错误仅在 GET 上重试一次，不再作用于写操作。
- `pob2 items` Markdown 增加空槽位摘要；`pob2 tree` 的 rank-wheels 与 inspect Markdown 补齐表格行与点数拆解。
- `pob2 regex waystone` 静默忽略 `--target`；`skill/SKILL.md` 补充 5–8 条命令的收敛预算与红字门禁。

### English

- Hardened weak-network installs: `--mirror` probes `raw.githubusercontent.com` directly first; `.staging` resumes by SHA-1 with atomic finalize; HTTP 429/503 honours `Retry-After` and steps concurrency down (12→4→2, override with `POB2_DOWNLOAD_CONCURRENCY`); large payloads use a 25s idle-read timeout, metadata 18s, and timeouts map to network error codes.
- Zero-GitHub GitCode path: `pob2-engine.zip` and `pob2-zh-pack.zip` ship with every `poe2-v*` release, covered by `SHA256SUMS.txt` and Ed25519 signatures; `pob2 bootstrap` / `pob2 update --source gitcode` (or `POB2_SOURCE=gitcode`) install and update without touching GitHub, failing closed on missing files or bad signatures.
- `pob2 ground --verify` exits 0 when no build is loaded and there are no conflicts (`needs_review=0`, `unprobed>0`) while reporting the unprobed count; the new `--strict` restores strict failure.
- The importer retries once on transient socket errors for GET only, never for writes.
- `pob2 items` Markdown gains an empty-slot summary; `pob2 tree` rank-wheels and inspect Markdown render table rows and point breakdowns.
- `pob2 regex waystone` silently ignores `--target`; `skill/SKILL.md` gained a 5–8 command triage budget and red-text gate discipline.

## v0.1.2

<!-- announce -->

### 中文

好的朋友们，这里是@流放降临-某雷，终于是把P4A2掏出来给大家了，这几天真是头疼得不行，最后总算是赶着点把它交到你们的手上
但目前这个版本可能会存在大量的问题，目前已知的：token消耗仍然比较高、pob的核心还没有完全优化好
如果你在使用中发现了任何问题，可以随时向我的b站私信或者是QQ/DC群里@mambot，严重bug出现的话bot会立刻处理，大部分情况下我在都会秒回
功能特性就不展开讲了，太多了实在，请看主页视频介绍，祝大家1.0开荒愉快，好好享受游戏！

- 新增 `pob2 update --check --cli`：不重装也能查到远端最新版本（读 bucket/pob2.json 渠道，不碰 /releases/latest）。
- 补齐 PoE2 三处 Lua 桥接接口（派生缓存清理、direct_calc、天赋树拓扑），并加固红字探针与 HTTP 桥。
- 修复 13 项实测缺陷：instill rank 净收益与 EHP 代价、summary/diagnose 的偏斜/闪避与防御摘要、锁死符文插槽跳过、tree prune 孤岛根、升华红字误报等。
- 默认 `--json` 大幅瘦身（config −99%、items −58%、summary −57%），新增 `--full` 回看完整输出；冷启动 `pob2 load` 并行预热更快。

### English

Hi everyone, this is @流放降临-某雷 — P4A2 is finally out and in your hands. These past few days were rough, but we got it delivered in the nick of time.
This build may still have plenty of rough edges. The ones we already know about: token usage is still on the high side, and the PoB core is not fully optimized yet.
If you run into any problem, DM me on Bilibili any time, or ping @mambot in the QQ/DC group — the bot deals with serious bugs right away, and I usually answer within seconds when I am around.
I will not walk through the feature list here, there is simply too much of it — see the video on the homepage. Happy 1.0 league start, and enjoy the game!

- New `pob2 update --check --cli`: check the latest published version without reinstalling (reads the bucket/pob2.json channel, never /releases/latest).
- Filled in three PoE2 Lua bridge interfaces (derived-cache clearing, direct_calc, tree topology) and hardened the red-text probe and HTTP bridge.
- Fixed 13 field-reported defects: instill rank net gain vs. EHP cost, deflection/evade and defense summary lines in summary/diagnose, socket-bound rune slots, tree prune island roots, ascendancy red-text false positives, and more.
- Much smaller default `--json` payloads (config −99%, items −58%, summary −57%) with a new `--full` for complete output; faster cold start via parallel `pob2 load` prewarm.

## v0.1.0

<!-- announce -->

### 中文

好的朋友们，这里是@流放降临-某雷，终于是把P4A2掏出来给大家了，这几天真是头疼得不行，最后总算是赶着点把它交到你们的手上
但目前这个版本可能会存在大量的问题，目前已知的：token消耗仍然比较高、pob的核心还没有完全优化好
如果你在使用中发现了任何问题，可以随时向我的b站私信或者是QQ/DC群里@mambot，严重bug出现的话bot会立刻处理，大部分情况下我在都会秒回
功能特性就不展开讲了，太多了实在，请看主页视频介绍，祝大家1.0开荒愉快，好好享受游戏！

### English

Hi everyone, this is @流放降临-某雷 — P4A2 is finally out and in your hands. These past few days were rough, but we got it delivered in the nick of time.
This build may still have plenty of rough edges. The ones we already know about: token usage is still on the high side, and the PoB core is not fully optimized yet.
If you run into any problem, DM me on Bilibili any time, or ping @mambot in the QQ/DC group — the bot deals with serious bugs right away, and I usually answer within seconds when I am around.
I will not walk through the feature list here, there is simply too much of it — see the video on the homepage. Happy 1.0 league start, and enjoy the game!
