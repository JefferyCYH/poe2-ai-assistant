# PoE2 Frozen CLI & JSON Schema Contract (Phase 2 TypeScript CLI & Golden Oracle Snapshots)

This document is the normative contract for the **TypeScript CLI (`apps/cli`)**, verified against committed **Golden Oracle Snapshots (`tools/golden-parity/fixtures/oracle_snapshots.json`)** captured from the retired Phase 1 Python baseline. Every command, flag, environment variable, error code, JSON envelope, and algorithm invariant below is normative.

---

## 1. Environment Variables (`POB2_*` ONLY — NEVER `POB_*`)

| Variable | Purpose | Default / Security Rule |
|---|---|---|
| `POB2_ENGINE_DIR` | Engine root containing `PoE2/lua51.dll` and `Data/bridge/bridge.lua` | `%LOCALAPPDATA%/pob4agents2/engine` |
| `POB2_ASSETS_DIR` | Sole env override for directory containing PoE2 SSOT `lua/` and `data/` assets | `<execDir>/assets/ssot` (SEA) or `<repo>/assets` (dev checkout) |
| `POB2_DATA_DIR` | Engine `Data/` directory (same meaning in every released `pob2`); never the asset data directory | `<POB2_ENGINE_DIR>/Data` |
| `POB2_RUNTIME_DIR` | Daemon state/log directory | `<repo>/.runtime/<track>` or `%LOCALAPPDATA%/pob4agents2` |
| `POB2_META_FIXTURE_DIR` | Offline Trade2 meta directory (`{intl,tw,cn}_{leagues,items,stats}.json`) | `<repo>/tools/data-pipeline/fixtures/trade2_meta` |
| `POB2_POESESSID` | Optional **temporary & removable** INTL/TW Trade2 session cookie for weighted search/pricing (`pob2 trade recommend`, L1 pricing) until an official GGG replacement is approved | Sent **ONLY** to `https://www.pathofexile.com` (`intl`) or `https://pathofexile.tw` (`tw`). **NEVER** accepted via CLI argv, **NEVER** logged/printed/returned in JSON, and purged from `process.env` immediately after read |
| `POB2_POE_COOKIE` | Optional **temporary & removable** full Cookie header compatibility alias for `POB2_POESESSID` (`intl`/`tw` only) | Same host whitelist (`www.pathofexile.com` / `pathofexile.tw`), zero-leak, and post-read env-purge rules as `POB2_POESESSID` |
| `POB2_CN_POESESSID` | Optional CN Trade2 session cookie for long-term tiered CN L1 lookup (`inspect --price --realm cn`, Trade2 L1) | Sent **ONLY** to `https://poe.game.qq.com` (or loopback `POB2_CN_TRADE_BASE_URL`). **NEVER** accepted via CLI argv, **NEVER** logged/printed/returned in JSON, and purged from `process.env` immediately after read |
| `POB2_CN_TRADE_BASE_URL` | Optional loopback-only (`http://127.0.0.1:<port>`) CN Trade2 base URL for deterministic HTTP 401 -> L0 offline tests | Reject non-loopback overrides when `POB2_CN_POESESSID` is set |
| `POB2_COOKBOOK_URL` | Optional base URL override for `pob2 cookbook draft` prefill confirmation links | Default `https://cookbook.moulei.win`; accepts `https://` or loopback `http://` only without credentials, query, or hash |

---

## 2. Global Flags, JSON Envelope, `--fields`, Exit Codes

### 2.1 Global Flags
- `--json`: emit single JSON object to stdout.
- `--fields <a.b,c.d>`: case-insensitive dot-path projection preserving top-level `"ok"`, `"game"`, and (when present on `diagnose`/`audit`) `"redTextGate"`, supporting list element traversal (`items.name` projects `name` across list elements). Unknown path exits `1` with `code: "POE2-INVALID-FIELD"`.
- `--red-text-ack <gateKey>`: optional global confirmation token matching `redTextGate.gateKey` to silence passive `[RED-TEXT-GATE]` warnings on downstream optimization commands (`trade recommend`, `tree prune`, `what-if`, `craft for-slot`, `rune rank`).
- `--version`: prints `<name> <version> (poe2)` (or `{"ok":true,"game":"poe2","name":"<name>","version":"<version>"}` with `--json`), exits `0`.
- `--help`: prints usage summary, exits `0`.

### 2.2 JSON Envelope & Exit Codes
Success:
```json
{ "ok": true, "game": "poe2", "...": "..." }
```
Error (emitted to stdout when `--json` is passed):
```json
{
  "ok": false,
  "game": "poe2",
  "errorKind": "InvalidField | CrossGameBlock | LegacyPatchTrap | InvalidArgs | InputTooLarge | InvalidClipboard | PermissionError | BootstrapPrecheckFailed | NoOp | UnknownBase | RateLimited | OfflineBlocked | DriftCircuitBreaker | DaemonError | InternalError",
  "code": "POE2-...",
  "error": "Human-readable description"
}
```
Normative contract error codes (`@pob4agents/schema` `ERROR_CODES`):
- Core & guardrails: `POE2-CROSS-GAME-BLOCK`, `POE2-LEGACY-PATCH-BLOCK`, `POE2-INVALID-FIELD`, `POE2-INVALID-SECTION`, `POE2-INVALID-SLOT`, `POE2-NO-BUILD`, `POE2-CLI-MIGRATION`, `POE2-UNKNOWN-BASE`, `POE2-UNKNOWN-TARGET`, `POE2-CRAFTED-SLOT-LIMIT`, `POE2-REMOVED-LEVER`, `POE2-RATE-LIMITED`, `POE2-OFFLINE-BLOCKED`, `POE2-DRIFT-CIRCUIT-BREAKER`.
- Token-Guard (`#TG-TS1 ~ #TG-TS4`): `POE2-INPUT-TOO-LARGE`, `POE2-INVALID-CLIPBOARD`, `POE2-RUNTIME-DIR-PERMISSION`, `POE2-BOOTSTRAP-PRECHECK-FAILED`, `POE2-NO-OP`.
- Security & protocol poison: `POE2-UNAUTHORIZED`, `POE2-CROSS-GAME-HEADER`, `POE2-COOKIE-LEAK-BLOCK`, `POE2-ZIP-BOMB`, `POE2-PROTOCOL-NUL-BYTE`, `POE2-PROTOCOL-MAX-DEPTH`.

Exit codes: `0` success; `1` usage / validation / field / cross-game / token-guard / no-op error; `5` daemon / host / internal error.

---

## 3. Gate 1 — Windows `lua51.dll` Host & Hidden Persistent Daemon

### 3.1 `_lua-host [--dll <path>] <runner_lua> <game_dir> <bridge_lua>`
- Preload sibling CRT DLLs (`vcruntime140.dll`, `vcruntime140_1.dll`, `msvcp140.dll`) and `SetDllDirectoryW(<engine>/PoE2)` before loading `lua51.dll`.
- Bind 15 C symbols: `luaL_newstate`, `luaL_openlibs`, `lua_close`, `luaL_loadbuffer`, `lua_pcall`, `lua_getfield`, `lua_setfield`, `lua_createtable`, `lua_rawseti`, `lua_pushlstring`, `lua_pushboolean`, `lua_type` (`4`=string, `5`=table), `lua_tolstring`, `lua_gettop`, `lua_settop` (`LUA_GLOBALSINDEX = -10002`).
- Set globals before running `headless_runner.lua`: `arg = {[0]=runner_lua, [1]=game_dir, [2]=bridge_lua}`, `__POB2_WIN_LUA_HOST = true`, `__POB_WIN_LUA_HOST = true`, `__POB_LUA_DIR = <posix_path>`.

### 3.2 `_daemon --runtime-dir <dir> --engine-dir <dir> --lua-dir <dir>`
- Spawn flags: `CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB` (`0x08000000 | 0x01000000`) + `SW_HIDE`. On `ERROR_ACCESS_DENIED (5)` retry without `CREATE_BREAKAWAY_FROM_JOB`. **NEVER** use `DETACHED_PROCESS` (`0x00000008`).
- Bind `127.0.0.1:0`, authenticate `POST /rpc` via `X-PoB2-Token`, persist `<runtime-dir>/daemon_poe2.json`:
  `{"game":"poe2","pid":1234,"host":"127.0.0.1","port":54321,"token":"...","started_at":"...","pob_dir":"..."}`.
  The TS daemon adds `"protocol":3,"cli_version":"..."` (`DAEMON_PROTOCOL_VERSION = 3`); a TS CLI that would start a daemon sends `stop` to, and replaces, a live daemon whose pair differs from its own (an oracle daemon has neither, so it is replaced too); a look-only call (`status --no-start`) leaves it running and reports `compatible: false`.

### 3.3 Core Daemon Subcommands
- `status [--no-start] --json`:
  `{ok, game:"poe2", pid, alive, winLuaHost:true, stateFile, engineDir, main:{alive, hasLoadedBuild, buildInfo, hello}}`. When `--no-start` is passed and the daemon is stopped (`alive: false`), emit the status payload AND exit with code `5` (`ENGINE_UNAVAILABLE` / `DAEMON_ERROR`, matching Python Oracle).
- `load <xml-file-or-code> [--target main] --json`:
  Reject PoE1 `<PathOfBuilding>` XML with exit `1` and `code: "POE2-CROSS-GAME-BLOCK"`. Accept `<PathOfBuilding2>` XML or share code; return `{ok, game:"poe2", loaded:true, target, sourceLabel, buildInfo, warnings}`.
- `summary [--target main] [--full] [--fields ...] --json`:
  Reading an unloaded build slot (e.g. `summary --target nosuchslot`) MUST fail-fast with exit `1` and `code: "POE2-NO-BUILD"` without creating a phantom slot or returning a Lv1 default Ranger. For loaded slots, emit `{ok, game:"poe2", build:{level,classId,className,ascendClassName,treeVersion,points:{used,total,ascendancyUsed,ascUsed,...}}, primaryDpsKey, primaryDps, totalEhp, life, spirit, offence, defence, warnings}`.
  Golden reference values on sample build XML: `level=92`, `classId=9`, `className="Mercenary"`, `ascendClassName="Gemling Legionnaire"`, `treeVersion="0_5"`, `primaryDpsKey="CombinedDPS"`, `primaryDps≈123729.47` (`<= 0.1%` tolerance), `totalEhp≈10702.30`, `life=2409`, `spirit=160`, `FireResist=-10`, `ColdResist=4`, `LightningResist=-50`, `ChaosResist=75`.
  Runic Ward hit-model detection (`poe2_shields.lua` / `poe2_ward_probe.lua`, guarded by `pcall` inside `get_diagnostics()`) runs only when the loaded build has `mainOutput.Ward > 0` (`active: false, method: "inactive"` otherwise, without invoking `reducePoolsByDamage`) and classifies three states in strict order: (1) fast-path isolated probe calling `calcs.reducePoolsByDamage(nil, { Physical = 1 }, actor)` with `Life=3, Ward=2` (`Life==3 && Ward==0` -> `legacy`; `Life==2 && Ward==2` -> `current`); (2) read-only `CalcDefence.lua` source fingerprint fallback via `debug.getinfo(reduce, "S").source` (stripping leading `@` inside `pcall`, matching only `*CalcDefence.lua`) checking whether Ward reduction precedes `damageRemaindersBeforeES` (`legacy`) or runs inside `if life > 0` after `life - 1` (`current`); (3) fail-closed `unknown` diagnostic (`runicWardModel: { active, status: "unknown", method: "inconclusive" }` plus `engineWarnings` entry `code: "runic_ward_model_unknown"`) when both paths are inconclusive or an unexpected probe error occurs. A `current` (#2146) engine emits zero warnings and stays omitted in slim default output; `legacy` (`code: "legacy_runic_ward"`) and `unknown` (`code: "runic_ward_model_unknown"`) surface in `summary.engineDiagnostics.{runicWardModel,engineWarnings}` (and CLI Markdown output for `summary` / `diagnose`) without duplicating the warning sentence into `summary.warnings`. Both reports retain the selected engine's numerical results.
- `diagnose [--target main] [--overcap 15] [--chaos-floor 0] [--all-red] [--full] --json`:
  `{ok, game:"poe2", redTextGate, summary, audit:{ok, game:"poe2", redTextGate, resistances:{policy:"cap_plus_overcap_buffer_no_equalization", overcapTargetPct, elements, allElementalCapped, issues}, dehydration, unsupportedMods}, cookbookNotes, findings}`. Never equalize Fire/Cold/Lightning resists.
  - **Single-Source Red-Text, Cookbook & Unsimulated Convergence**: `audit.unsupportedMods` (triaged from `red_text_probe.lua` plus compiled `assets/data/mechanics_cookbook.json.gz` with `filteredByRule: { qol, comment, zero, duplicate }`, 3-tier `coreSuspects` capped at 3 / `impactful` / `lowRelevanceCount`, with `lowRelevance` expanded only under `--all-red`) is the sole full payload; top-level `redTextGate` (`{ required, coreCount, gateKey }`, `< 60 B`) appears as the 3rd JSON key right after `ok`/`game` (immune to `head` truncation) and penetrates `--fields`/`--section`; non-stale Cookbook `severity: "gate"` matches merge into `coreSuspects` (`kind: "cookbook_gate"`, carrying `cookbookSlug`, `gateQuestion`, `gateQuestionZh`) and `redTextGate`; `severity: "advisory"` matches and cross-major.minor stale `gate` entries (auto-downgraded with `stale: true` and `downgradedFromGate: true`) emit into compact top-level `cookbookNotes` (capped at 5 entries, omitted from slim `audit` to avoid duplication) without triggering `RED-TEXT-GATE`; `confirmPrompts` are purely user-facing and never embed `--red-text-ack`; `findings` emits at most 1 summary entry (`category: "red_text_summary"`, `code: "POE2-UNSIMULATED-R06"` when unsimulated mechanics or cookbook gates are present). Intentional deviation on `customMods`: lines beginning with `#` or `//` are classified as `filteredByRule.comment` rather than `invalid_custom_mod`.
  - **Downstream Passive Gate & Hypothetical Stamp**: While a slot holds an unconfirmed `redTextGate.required === true`, `trade recommend`, `tree prune`, `what-if`, `craft for-slot`, and `rune rank` passively append `[RED-TEXT-GATE] <N> core red-text lines unconfirmed (gateKey=<key>; see pob2 audit; pass --red-text-ack <gateKey> ONLY after explicit user reply, never self-fill)` to `warnings[]` (exit code `0`; silenced by `--red-text-ack <gateKey>` until `gateKey` changes). `what-if` specs touching custom modifiers (`customMods`, `configKey`/`configVars` matching `customMods`/`custom_mods`, or custom-mod `modEdits`, including nested `ops` and `--variants`) stamp `hypothetical: true` and `label: "[用户假设推演，非 PoB2 原生实算]"`.
- **Default Slim Inspection (`--full` Opt-In) & Stderr `[pob2-hint]`**:
  - `summary`, `diagnose`, `items`, `skills`, and `config` emit token-slim JSON by default: `summary` omits healthy `engineDiagnostics` (preserving it whenever warnings, shield triggers, unmounted shields, or non-healthy status occur) and `weaponSetState.{hashOverrides,nodeModes}`; `diagnose` omits duplicated `audit.{findings,engineDiagnostics}`; `items` keeps only occupied or `shown: true` slots without `slots[].valid` arrays (preserving a lightweight boolean `valid` on offhand weapon slots `Weapon 2` / `Weapon 2 Swap` so 2H offhand occupancy avoids false positives under Giant's Blood / Instruments of Power / Lord of the Wilds); `skills` omits UI-only gem flags and identical `nameZh`; `config` omits `sections`/`raw`. Passing `--full` restores the complete un-slimmed payload on each command.
  - When unprojected `--json` output written directly to stdout (without `--fields`, `--section`, `--out`, or `--quiet`) exceeds `16,384` UTF-8 bytes, CLI emits a single non-blocking stderr line `[pob2-hint] Unprojected JSON output is <N>KB; use --fields <paths> or --section <names> to reduce tokens.` without altering stdout JSON (`#TG-TS4` invariant #2).
- `stop --json`:
  `{ok, game:"poe2", stopped:true|false}`.

---

## 4. Gate 2 — Map Device Tablet (`tablet plan | inspect`)

### 4.1 Three-Layer Anti-`1.0`-Rot Dynamic Metadata
1. **Layer 1 (3-Realm Metadata Store)**:
   - Realms: `intl` (`https://www.pathofexile.com`), `tw` (`https://pathofexile.tw`), `cn` (`https://poe.game.qq.com`).
   - Offline fixture layout (`POB2_META_FIXTURE_DIR`): `{realm}_leagues.json`, `{realm}_items.json`, `{realm}_stats.json` (bundled in `tools/data-pipeline/fixtures/trade2_meta/`).
   - Auto-discover normal tablet bases (`!entry.flags?.unique` matching `Tablet|碑牌|石板`) and unique tablets (`entry.flags?.unique === true`) from `{realm}_items.json`.
   - Canonical base order: `Irradiated Tablet`, `Breach Tablet`, `Ritual Tablet`, `Delirium Tablet`, `Expedition Tablet`, `Abyss Tablet`, `Overseer Tablet`, `Temple Tablet`.
   - Default league = first entry in `{realm}_leagues.json` (`result[0].id`).
2. **Layer 2 (Cross-Realm `stat_id` Identity)**:
   - Always resolve semantic intent regexes against `intl_stats.json` `explicit` entries (plus `pseudo.pseudo_number_of_uses_remaining`) to obtain `stat_id`, then look up localized text in `{realm}_stats.json` by identical `stat_id`. Deduplicate duplicate `stat_id` rows (`in Area` vs `in Map`).
   - Normative semantic intent regexes (case-insensitive against `intl` `explicit` text):
     - `monster_effectiveness`: `^monsters have #% increased effectiveness$`
     - `pack_size`: `#% increased pack size in map`
     - `extra_random_mods`: `map has # additional random modifier`
     - `unique_extra_mod`: `unique monsters have # additional rare modifier`
     - `experience`: `#% increased experience gain`
     - `magic_monsters`: `map has #% increased magic monsters`
     - `rare_monsters`: `map has #% increased number of rare monsters`
     - `waystone_quantity`: `#% increased quantity of waystones found in map`
     - `breach_wombgifts`: `#% increased quantity of wombgifts found in map`
     - `breach_hiveblood`: `#% increased quantity of hiveblood found in map`
     - `breach_density`: `breaches.*increased (monster density|pack size)`
     - `breach_rare_eff`: `#% increased effectiveness of rare breach monsters`
     - `ritual_extra_reroll`: `ritual altars.*allow rerolling favours an additional time`
     - `ritual_omen`: `ritual favours.*increased chance to be omens`
     - `ritual_zero_reroll`: `favours rerolled.*cost no tribute`
     - `ritual_tribute`: `monsters sacrificed at ritual altars.*increased tribute`
     - `abyss_extra`: `area contains # additional abysses|area contains an additional abyss`
     - `abyss_desecrated`: `#% increased chance for desecrated currency from abysses`
     - `abyss_double_rewards`: `abyss pits.*twice as likely to have rewards`
     - `abyss_depths`: `abysses.*increased chance to lead to an abyssal depths`
     - `delirium_pause`: `slaying rare monsters.*pauses the delirium mirror timer`
     - `delirium_splinters`: `#% increased stack size of simulacrum splinters`
     - `delirium_duration`: `delirium fog.*lasts # additional seconds`
     - `expedition_duplicate_runic`: `duplicate runic monsters`
     - `expedition_logbooks`: `#% increased quantity of expedition logbooks`
     - `expedition_verisium`: `additional verisium remnant`
     - `boss_rarity`: `#% increased rarity of items dropped by map bosses`
     - `boss_quantity`: `#% increased quantity of items dropped by map bosses`
     - `boss_waystones`: `#% increased quantity of waystones dropped by map bosses`
     - `temple_crystal`: `#% chance to gain an additional crystal from vaal beacons`
     - `temple_pack_size`: `#% increased pack size for monsters around vaal beacons`
     - `temple_rare_chests`: `#% increased chance vaal beacon chests are rare`
     - `safe_shrine`: `contains an additional shrine`
     - `safe_strongbox`: `contains an additional strongbox`
3. **Layer 3 (`1.0` Zero-Match Drift Circuit Breaker)**:
   - If any required tablet base is absent from `{realm}_items.json` OR any strategy semantic stat resolves to 0 matches in `intl_stats.json`:
     - Set `fallbackApplied: true`.
     - Append descriptive warning(s) to `driftWarnings` (non-empty array).
     - Populate `candidateStats` with up to 10 remaining explicit map/tablet stats as safe candidates.
     - **NEVER** emit unresolved or fabricated `stat_id` filters into `queryPayload`. If the primary base vanished, drop `type` filter and keep `category: { option: "map.tablet" }`.

### 4.2 `tablet plan`
```text
tablet plan --strategy <breach|ritual|abyss|delirium|expedition|boss|temple|xp|safe>
            [--realm intl|tw|cn] [--waystone-mods N] [--slots N] [--budget starter|mid|endgame]
            [--build-summary <path-or-json>] [--unique <name>] [--min-uses N]
            [--offline] [--json] [--fields ...]
```
- **Elastic Slot Rule (`1.0`-ready)**: optional `--slots <N>` (`1..6`) overrides slot count directly; when omitted, derives from configurable `waystoneMods` thresholds (`<= 2 -> 1`, `3..5 -> 2`, `>= 6 -> 3`, default `waystoneMods = 6`). Optional non-blocking contextual hints are emitted in `mapHints[]` (never hard-throwing on unique/tower flags).
- **Full-Charge Protection (`pseudo.pseudo_number_of_uses_remaining`)**:
  - Default `minUsesApplied = 10` for normal bases and 6 normal uniques (`Clear Skies`, `Cruel Hegemony`, `Forgotten By Time`, `Freedom of Faith`, `Season of the Hunt`, `Wraeclast Besieged`).
  - **4 1-use full-charge uniques** (`Mastered Domain`, `The Grand Project`, `Visions of Paradise`, `Unforeseen Consequences`) auto-lock `minUsesApplied = 1` (unless `--min-uses` explicitly overrides).
- **Trade2 Query & URL**:
  - `queryPayload.query.status.option = "securable"`.
  - `queryPayload.query.stats` ALWAYS includes `{"type":"and","filters":[{"id":"pseudo.pseudo_number_of_uses_remaining","value":{"min":minUsesApplied}}]}` plus resolved strategy stat filters.
  - `tradeUrl`: `<realmBase>/trade2/search/poe2/<urlEncode(league)>?q=<urlEncode(compactJSON(queryPayload))>`.
- **Deterministic Build Conflict Warnings (`--build-summary`)**:
  - `RANDOM_MODS_BRICK_RISK`, `CI_MECHANICAL_CONFLICT`, `EXPEDITION_IMMUNITY_RISK`, `BOSS_DOUBLE_MOD_COMBO`, `XP_UNSAFE_AMPLIFIERS` (pure deterministic mechanical conflicts; zero invented numeric `%` cutoffs).

### 4.3 `tablet inspect`
```text
tablet inspect (--text "<ctrl+c>" | --file <path>)
               [--realm intl|tw|cn]
               [--price] [--offline] [--json] [--fields ...]
```
- **Ctrl+C Parsing (EN / TW / CN + Legacy `* Precursor Tablet`)**: normalize `* Precursor Tablet` -> `* Tablet` and map localized TW/CN base names.
- **Reverse-Roll Audit (`reverseRollAudit`)**: `Wraeclast Besieged`, `Clear Skies`, `Freedom of Faith`.
- **Verdict Enum**: `KEEP_OR_SELL` | `UPGRADE_CANDIDATE` | `LOW_VALUE` | `RUN_TO_DRAIN` (tablet 3-to-1 reforge `--reforge-uses` / `reforgeAudit` was intentionally removed by owner ruling).
- **R-10 Weight Disclosure**: `weightDisclosure` MUST explicitly note `DropChance=1` weights are undisclosed and zero crafting probabilities are fabricated whenever `verdict == "UPGRADE_CANDIDATE"`.
- **CN L1 Pricing (`--price`)**: on HTTP `401`/`403` or `error.code === 8`, auto-degrade to `{tier:"L0", authFallback:true, httpStatus:401, degradedReason:"cn_session_expired", tradeUrl, note:"..."}` and NEVER echo `POB2_CN_POESESSID` in logs, errors, or JSON.

### 4.4 Trade2 Instant Buyout (`securable`), Tri-Realm `POB2_*` Auth & `auth_guard.ts` Exit Boundary

Applies to all Trade2 surfaces (`pob2 trade link|recommend|shopping-list|appraise|search|price`, special jewel searches, and `pob2 tablet plan|inspect --price`):

1. **In-Person Permanently Banned (`securable` Hard Lock)**:
   - Every Trade2 query body, L0 shortlink, L1 search, `trade recommend`, pricing call, special jewel query, and tablet query MUST hard-lock `query.status.option = "securable"` (enforced in `@pob4agents/schema` as Zod `z.literal("securable")` and in the Python Oracle via `lock_securable_query()`).
   - CLI parsers MUST NEVER expose `--status` and MUST NEVER fall back to `available`, `online`, `onlineleague`, or `any` on empty results or rate limits.
2. **Unified `POB2_*` Tri-Realm Auth & Host Whitelist** (zero `POE2_CN_POESESSID`):
   - **INTL / TW (temporary & removable until GGG approves an official replacement)**: `POB2_POESESSID` (compat `POB2_POE_COOKIE`) or restricted local secrets config (`~/.config/pob4agents2/secrets.json`); host whitelist hard-locked to `www.pathofexile.com` (`intl`) / `pathofexile.tw` (`tw`).
   - **CN (long-term tiered support)**: `POB2_CN_POESESSID` or restricted local secrets config; host whitelist hard-locked to `poe.game.qq.com` (`cn`; offline unit tests may use loopback-only `POB2_CN_TRADE_BASE_URL = http://127.0.0.1:<port>`, rejecting non-loopback hosts).
   - Cross-realm or off-whitelist cookie injection MUST be rejected.
   - **International OAuth character import (`#32`) is paused** while GGG pauses new OAuth app approvals (users import via `poe.ninja` links, share codes, or CN WeGame links; local PoB2 `Builds/*.xml` zero-auth scan is unaffected).
3. **Three-Tier Degradation & Dual-Mode L1 Complexity Budgets**:
   - **Authenticated L1** (valid local cookie): `weight` group allowed, static complexity budget `<= 160`.
   - **Guest L1** (INTL/TW default without cookie): `count` group only, complexity budget `<= 45` (zero `weight` group) + local 24-dim rerank + full L0 `securable` shortlink.
   - **L0 Shortlink** (CN default without cookie, or auth/rate-limit/offline fallback): `0` Search API calls, hard-locked `securable`.
   - **Graceful Degradation (never crash)**:
     - INTL/TW missing cookie or `HTTP 401`/`403` or `code === 2` containing `"logging in"` -> degrade to Guest L1 / L0 shortlink with `degradedReason: "intl_session_expired"`.
     - CN missing cookie or `HTTP 401`/`403` or `error.code === 8` -> degrade to L0 shortlink with `degradedReason: "cn_session_expired"`.
4. **Security Lifecycle Invariants**:
   - CLI parsers MUST forbid `--cookie` / `--poesessid` argv flags.
   - Immediately after reading cookies into memory, purge process environment (`delete process.env.POB2_POESESSID`, `POB2_POE_COOKIE`, `POB2_CN_POESESSID`, matching Python `drop_session_env()`) so spawned LuaJIT workers and background daemons cannot inherit them.
   - Logs, exceptions, and JSON serializers MUST redact cookie patterns (`POESESSID=[A-Za-z0-9]+` -> `POESESSID=<REDACTED>`), with zero plaintext leaks.
5. **Pluggable Single-File Exit Boundary (`auth_guard.ts`)**:
   - All cookie loading, per-realm host whitelist enforcement, env purging, and header injection MUST live exclusively in `@pob4agents/importers/src/trade/live/auth_guard.ts` behind a `Trade2AuthProvider` interface.
   - Upper layers (`trade2_client`, `single_pricer`, `apps/cli`, etc.) MUST NOT read `POB2_POESESSID` directly and MUST only observe `authTier: "auth" | "guest" | "none"`, guaranteeing that future removal of temporary INTL `POB2_POESESSID` is a single-file edit with zero ripple into query building, rate limiting, or valuation.

---

## 5. Gate 3 — Three-Realm `<=50`-Char Regex Compressor

### 5.1 Commands
```text
tablet regex --strategy <S> [--realm intl|tw|cn] [--bench-iterations N] [--offline] [--json] [--fields ...]
regex waystone (--avoid <b1,b2,...> | --list) [--min-quant N] [--min-pack N] [--realm intl|tw|cn] [--bench-iterations N] [--offline] [--json] [--fields ...]
```
- `regex waystone --avoid` accepts case-insensitive English brick IDs, CN/TW/EN aliases (e.g. `最大抗性`, `无法回复`, `怪物晕眩积累`, `深渊无伤`), and unique localized text substrings against the expanded PoE2 `0.5.5` brick catalog. `--list` / `--list-bricks` prints all supported keys, localized strings, and aliases.
- Negation block syntax MUST remain `"!a|b"` (`!` inside quotes), matching official PoE1/PoE2 stash search and `poe.re`.

### 5.2 Shared Greedy Set-Cover & `gteIntRegex(N)` Invariants
1. **Universe**:
   - `regex waystone`: loaded from `tools/golden-parity/fixtures/builds/waystone_bricks.json` (`bricks` + `decoys` per `realm`).
   - `tablet regex`: target explicit stats for `strategy` in `{realm}_stats.json` vs all other map/tablet explicit stats as `decoys`.
2. **Candidate Substrings**: lowercase literal segments matching `[a-z\u4e00-\u9fff ]+` appearing in **zero** `decoys`.
3. **Greedy Set-Cover**: maximize `newlyCoveredCount / (runeLen(s) + 1)` (tie-break: smaller `runeLen`, earliest uncovered target index, lexicographical `s`).
4. **Integer Range Regex `gteIntRegex(N)`**: exact match for every decimal integer `>= N`.
5. **Hard `<= 50`-Rune Budget**: `charCount = runeCount(regex)` MUST satisfy `charCount <= 50`. Omit lowest-priority items into `omittedTargets` with `truncated: true` rather than exceeding `50` runes.

---

## 6. Parity Harness Targets (Phase 2 Python-Free Golden Parity)

- **Golden Oracle Snapshots**: committed deterministic outputs at `tools/golden-parity/fixtures/oracle_snapshots.json` (captured from the retired Phase 1 Python implementation). Re-recording requires explicitly passing `--record-oracle --oracle-dir <absolute path to a runnable oracle>` (or `POB2_EXTERNAL_ORACLE_DIR`), such as the frozen `poe2/deprecated/oracle/`; normal runs require **zero** Python runtime.
- **TypeScript Candidate**: `apps/cli` (`node apps/cli/dist/src/cli/index.js` or packaged SEA binary)
- Verified against `tools/golden-parity/fixtures/oracle_snapshots.json`, `tools/golden-parity/fixtures/tablets/manifest.json`, `tools/data-pipeline/fixtures/trade2_meta/drifted_1_0/`, `tools/golden-parity/fixtures/builds/sample_summary_risky.json`, `tools/golden-parity/fixtures/builds/waystone_bricks.json`, and `tools/golden-parity/fixtures/workloads/chaos_payloads.json`.

---

## 7. Intentional Tightening vs the Frozen Python Oracle (`#TG-TS1 ~ #TG-TS11`)

The Python oracle was frozen during Phase 1, its outputs were recorded into `tools/golden-parity/fixtures/oracle_snapshots.json`, and Phase 2 retired it to `poe2/deprecated/oracle/` (not shipped or run). The TypeScript track intentionally tightens these behaviors (`#TG-TS1 ~ #TG-TS10`) to prevent agent context blowups, Windows argv overflow (`WinError 206`), silent no-op regressions and malformed-URL redaction crashes, to keep PoE1 refusals from naming PoE1 commands, and to install only third-party engine files their publisher signed. Parity checks against these cases MUST supply an `IntentionalTighteningRule` in `tools/golden-parity` (`CompareOptions.intentionalTightening`) so intentional TS `exit 1` rejections pass parity instead of triggering false `exit_code_mismatch` failures.

| ID | Scope | Intentional Tightening vs Frozen Python Oracle | Normative TS Contract |
|---|---|---|---|
| **`#TG-TS1`** | `packages/core`, `packages/schema`, `apps/cli` | Python accepts arbitrarily long bare inline CLI strings until OS argv limits fail. TS rejects bare inline inputs `> 4,096` Unicode codepoints with `exit 1`. | `checkInlineInputGuard(raw)` rejects `> 4,096`-char bare strings (excluding `@file`, `http(s)://`, `-`, or existing local file paths) with `POE2-INPUT-TOO-LARGE` (`exit 1`) and **ZERO echo** of input text. Cross-platform zero-`.node` `--clipboard` lives **exclusively in `apps/cli`** (Windows `CREATE_NO_WINDOW`, macOS/Linux distinguishes empty clipboard vs sandbox permission denial, validates PoB2 share code / XML / WeGame / official URL in memory, **zero echo** of clipboard contents on any error or log). |
| **`#TG-TS2`** | `packages/core`, `packages/updater`, `packages/schema` | Python may raise unhandled permission/URL parse errors or stall on dead mirrors. TS enforces structured fail-fast diagnostics and crash-proof redaction. | 1) Catch `EACCES`/`EPERM`/`WinError 5` on `%LOCALAPPDATA%` / POSIX data dir and emit `POE2-RUNTIME-DIR-PERMISSION` directing `POB2_RUNTIME_DIR=<workspace-writable-dir>`.<br>2) `pob2 bootstrap` runs a `<= 5s` connectivity precheck before manifest fetches; failures emit `POE2-BOOTSTRAP-PRECHECK-FAILED` directing `POB2_PROXY`, `POB2_SOURCE=gitcode`, `POB2_GITHUB_MIRROR`, or `--from-dir`, explicitly forbidding agent-written downloaders or forged SHA-1.<br>3) `redactSecrets(text)` / `redactUrlCredentials(text)` uses `try/catch` + regex (`://[^/@\s]+@` -> `://***@`, `POESESSID=[A-Za-z0-9]+` -> `POESESSID=<REDACTED>`) and **NEVER calls bare `new URL()`**, so malformed ports (`:notaport`, `:99999`) never throw `TypeError`. |
| **`#TG-TS3`** | `packages/analyzer`, `packages/core`, `packages/schema` | Frozen Python still returns `rc=0` on some no-op `what-if` paths (e.g. `set_skill_weapon_set` with `noOp: true`). TS intentionally tightens ALL silent no-op mutations to `exit 1`. | `what-if` empty `ops`, empty `variants`, 0-match mod edits, duplicate `equip` of an already-equipped item (normalized text / canonical `BuildRaw()` equality), duplicate `tree` allocation of already-allocated nodes (never silently toggling into a deallocation cascade unless explicit remove was requested) or removal of unallocated nodes, same-state `skill` / `config` / `customMods` / `weaponSwap` / `allocMode` edits, and any `noOp: true` bridge result MUST fail-fast with `exit 1` and `code: "POE2-NO-OP"`. Valid read-only baseline queries (`inspectBaseline`) remain `exit 0`. |
| **`#TG-TS4`** | `packages/core`, `apps/cli` | Frozen Python prints unbounded human-readable text. TS adds a stateless text output safety valve. | Human-readable stdout `> 16,000` Unicode codepoints (`<= 16,000` passes through) emits a bounded preview + guidance to narrow with `--fields`/`--section`/`--slot`/`--limit` or write full text via `--out <file>`. Explicit `--out <file>` writes complete redacted output without applying the valve. **Three absolute invariants**: (1) count and slice Unicode codepoints strictly (never split UTF-8 bytes or UTF-16 surrogates); (2) **NEVER alter `--json` output**; (3) **NEVER write automatic spill files to disk or `%LOCALAPPDATA%`**. |
| **`#TG-TS5`** | `apps/cli`, `tools/arch-lint` | Phase 2 SEA bundling & `pob2 setup` (not in frozen Python). | `apps/cli/scripts/build-sea.mjs` bundles `poe2/skill/` (`SKILL.md` + `references/*.md`) plus all 4 SSOT asset groups under `assets/ssot/`, verified by `tools/arch-lint` `asset-ssot`. Default `pob2 setup [--workspace <dir>]` deploys workspace-only to 3 targets (`<workspace>/.claude/skills/pob2`, `<workspace>/.dsh/skills/pob2`, `<workspace>/.agents/skills/pob2`), leaving `HOME`/`USERPROFILE` untouched; passing `--all` deploys all 6 workspace + global paths (backing up differing existing global files to `.bak`). |
| **`#TG-TS6`** | `packages/core`, `apps/cli` | Frozen Python refusals of PoE1 input suggest `pob ...` commands (`equivalentCommand`) and PoE1 runtime dirs. | A refusal of PoE1 input (`details.detectedGame: "poe1"`) never names a `pob` command or a `POB_*` variable and carries no `equivalentCommand`; it adds `details.otherProduct` `{name: "pob4agents", installUrl}` and, in human output, `poe1Redirect()` in the display language. `apps/cli/test/cross_game_redirect.test.ts` scans the sources. Exit code and `code` (`POE2-CROSS-GAME-BLOCK`) are unchanged. |
| **`#TG-TS7`** | `packages/schema`, `packages/solvers`, `apps/cli`, `tools/golden-parity` | Earlier tablet prototypes exposed 3-to-1 charge reforge math (`--reforge-uses` / `reforgeAudit` / `REFORGE_FODDER`) and hardcoded 0.x slot/tower caps. | By owner decision, tablet 3-to-1 reforge (`--reforge-uses` / `reforgeAudit`) is permanently removed (verdict enum uses `LOW_VALUE`), `tablet plan` accepts elastic `--slots <N>` (`1..6`) with non-blocking `mapHints[]`, and Scenario C build warnings report only deterministic mechanical conflicts (`RANDOM_MODS_BRICK_RISK`, `CI_MECHANICAL_CONFLICT`, `EXPEDITION_IMMUNITY_RISK`, `BOSS_DOUBLE_MOD_COMBO`, `XP_UNSAFE_AMPLIFIERS`). |
| **`#TG-TS8`** | `packages/updater` | Python downloads the PobTools-zh manifests and zips without checking any signature. | The PobTools-zh app and data manifests must carry a valid `.sig` sidecar made with one of PobTools-zh's own pinned ECDSA P-256 keys (`POBTOOLS_UPDATE_PUBLIC_KEYS`, the keys its own client trusts), and each manifest's own `tag` and `line` (`app` / `data`) must match the release requested, so a mirror cannot swap in another signed manifest. A missing (HTTP 404 or empty) or invalid signature fails engine bootstrap, including `update` falling back to it, with `SignatureVerificationError` (`missing_pobtools_signature` / `invalid_pobtools_signature`); a `.sig` that cannot be fetched (network error or another HTTP status) and a tag or line mismatch fail with `POE2-UPDATE-ERROR`. The zips are trusted through the SHA-256 values in those signed manifests; our Ed25519 release keys are never applied to PobTools-zh files. A data manifest that answers anything but HTTP 200 or 404 (no data release) fails the bootstrap with `POE2-UPDATE-ERROR`; Python skips the zh data on any non-200. |
| **`#TG-TS9`** | `packages/updater`, `packages/importers` | Python routes `POB2_PROXY` / `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` through httpx, socks5 included (`httpx[socks]`). | TS supports `http://` and `https://` proxies only and routes every updater and importer request through them (loopback and `NO_PROXY` hosts go direct). A `socks*://` URL in `--proxy` or `POB2_PROXY` fails with `POE2-INVALID-ARGS` (`exit 1`) naming the supported schemes, instead of silently going direct (a bootstrap reports it as `POE2-BOOTSTRAP-PRECHECK-FAILED`); a socks value in the shared `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` is meant for other tools and is skipped. Offline clients resolve no proxy. |
| **`#TG-TS10`** | `packages/importers`, `apps/cli` | Python reads the input build XML with ElementTree in a few steps, and ElementTree rejects a character reference to a character XML forbids (NUL and other controls, surrogates, `U+FFFE`/`U+FFFF`, beyond `U+10FFFF`): the active-spec node ids and the bridge class check fall back to a regex, `compare` reports every dimension as an error, and the tree diff comes back empty. The engine drops every numeric reference, so the XML it exports, which the post-load fixups read, parses. | Such a reference is left as written text and those steps run; every other named or numeric reference decodes once (`decodeXmlEntities`, `importers/src/build_import/xml_text.ts`). |
| **`#TG-TS11a`** | `packages/craft`, `apps/cli` | Standalone opt-in crafting solver alternative (`craft plan-v2`, `craft next-v2`, engine=`ssp_v2`); legacy `craft plan` / `craft next` (`mdp/*`) and all Workload S1 golden parity snapshots remain strictly untouched. | `plan-v2`/`next-v2` accept `--want`, `--flex`, or both (rejecting `>8` tracked bits, `>3` same-side prefixes/suffixes, `minCount > candidates`, duplicate families, `UNIQUE`/`corrupted`/`sanctified`/`Mirrored`/`Unidentified` items, and PoE1 item text with `POE2-INVALID-ARGS` or `POE2-CROSS-GAME-BLOCK` `exit 1`). Graph-level unreachability returns `feasible: false`, `recommendedProfile: null`, and exits `1` with `POE2-CRAFT-UNREACHABLE` (zero `1e12` sentinel leak); cyclic probabilistic playbooks report `playbookComplete: false`. |
| **`#TG-TS11b`** | `packages/craft`, `apps/cli` | Classification-only byproduct SSOT (`assets/data/craft_jackpot_whitelist.json`) staged in SEA bundles without breaking legacy `POB2_ASSETS_DIR` during `setup`/`bootstrap`. | `craft_jackpot_whitelist.json` (`schemaVersion: 2`) contains zero hardcoded market prices; resale offsets require explicit user `--jackpot-resale` or custom `--jackpot-file` with strict patch/base/family validation and are strictly excluded from `verdict` and `buyVsCraft`. |
| **`#TG-TS11c`** | `packages/analyzer`, `apps/cli` | Trade2 v2 stat-filtered market pricing strictly isolated from legacy v1 query shape. | Legacy v1 `quoteFinishedItem`/`quoteFracturedBase`/`quoteNormalBase` (`requireStatFilters !== true`) preserve the exact `ilvl`-only query shape without adding `rarity`/`corrupted`/`mirrored` filters. v2 (`requireStatFilters === true`) enforces Trade2 explicit stat filters + `rarity: "nonunique"` + `corrupted: false` + `mirrored: false` on single-line finished quotes, skips automatic finished quotes on corruption or Divine finishers, treats `--base-rarity magic\|any` as reference-only, and uses verified `totalListings` on NORMAL base stock. |
| **`#TG-TS11`** | `packages/core`, `packages/analyzer`, `packages/craft`, `apps/cli` | The frozen Python has no `knowledge`, `verify`, `ablate`, `craft omens` or `craft base-price`, and it has no notion of a learned memory store or Mechanics Cookbook. | `verify --expect up\|down\|flat` exits **0** with `expectation.met:false` when a prediction fails (a wrong prediction is a result, not an error) and only `--fail-on-mismatch` turns it into exit 1 / `POE2-EXPECT-MISMATCH`; `ablate` fails with exit 5 / `POE2-ABLATE-INCOMPLETE` when it skips more than half its candidates rather than returning a partial ranking; `knowledge audit --strict` exits 1 on any provenance gap or stale Cookbook entry; `knowledge status`/`audit` report Cookbook coverage (`empirical_verified`, `engine_verified`, `wiki_cross_checked`, active/stale/`needs_reverify`/`upstream_fixed`/`retired`); `isCookbookPatchStale` conservatively returns `false` when `enginePatch` is unknown or unparseable (keeping `gate` active rather than silently downgrading); `ground` / `poe2_ground` preserve `cards` + `count` parity while adding `cookbookCount` + `cookbookEntries`; memory entries are never a source of build numbers (`ground`/`data` never read them) and a `verified` entry requires engine evidence; `craft omens` always names a reason for an unmodelled omen; `craft base-price` reports a status instead of an estimated price when no listing could be read. |

GitHub `bootstrap --engine-ref <ref>` switches an existing installation when the requested ref differs, including when the two manifests advertise the same PoB version. Repeating bootstrap for the installed ref performs no download. A failed probe restores the previous engine and keeps its ref.

---

### TS-only extension: `upgrade ring`

There is no oracle case for this command; do not change the recorded snapshots. The read-only `ring_upgrade` daemon action (protocol 4) pins the search to a loaded build revision and committed-code hash. It uses `trade_eval_items` with opt-in constraint output; the legacy non-opt-in payload is unchanged. The CLI never returns `buy_finished` without matching the revision stamp, checking the actual listing in PoB and establishing a same-currency cap from three other independent comparable sellers. L0-only or unverifiable results are `wait`; optional craft modeling is explicitly not equivalent to a verified finished item. See [the trade guide](../../docs/guides/trade.md#pob2-upgrade-ring).

International `--want` parses explicit ring-affix minimums in English or supported Chinese names/aliases and adds a separate Trade2 `and` group without replacing PoB weights or character floors. Report resolved IDs and thresholds in `market.affixFilters`, including L0/offline. Bad, duplicate or ambiguous clauses and `--want` with `--query` fail before search. Exact Chinese crafting shortcuts (e.g. `T1 血量`) share the alias resolver; market parsing never uses the crafting solver’s fuzzy fallback.

## 8. Empirical Pitfalls & Regression Contracts (`#34-B1 ~ #34-B6`)

Six empirical defects/boundaries exposed by tri-realm real-build & clipboard fixtures MUST be enforced natively in TypeScript (never reproducing Python bugs):

| ID | Priority | Owners | Normative Requirement |
|---|---|---|---|
| **`#34-B1`** | P1 | `@pob4agents/craft`, `tools/golden-parity` | Simplified Chinese clipboard modifier parsing MUST extract numeric values and match actual tier ranges (`44%` / `97%` / `174%` increased Physical Damage MUST resolve to distinct `displayTier` / `modId`, never collapsing to T1). |
| **`#34-B2`** | P1 | `@pob4agents/core`, `@pob4agents/craft` | Chinese clipboard normalization MUST strip Tencent CN and TW local modifier prefixes (`该装备的`, `此物品的`, `此装备的`, `該裝備的`, `此裝備的`) before template matching (e.g. `该装备的物理伤害提高 145%` must not fall into `Unresolved_0`). |
| **`#34-B3`** | P2 | `@pob4agents/core`, `@pob4agents/craft`, `@pob4agents/schema` | Legacy PoE2 `0.1` `Expert` / `Advanced` item base prefixes (e.g. `Expert Hexer's Robe`) MUST emit a stale-base warning rather than silently mapping to `baseSlug`: `data base` emits the core guardrail's `staleBaseWarning` (`code: "POE2-STALE-BASE"`) and copies its message into `warnings`, and `craft inspect`, `craft next`, `craft odds` and `craft plan` emit `staleBaseWarning.code: "STALE_BASE_PREFIX"` (`odds` and `plan` only when the base is stale). |
| **`#34-B4`** | P2 | `@pob4agents/lua-bridge`, `@pob4agents/analyzer`, `tools/golden-parity` | CoW snapshot transactions (`what-if config --level`) MUST restore cleanly with zero state drift (specifically isolating derived stats like `Tribute`); if fallback re-import occurs, transparently pass through `restoreFallback`. |
| **`#34-B5`** | P2 | `@pob4agents/craft`, `@pob4agents/solvers`, `@pob4agents/schema` | Before full `#25` Tablet / `#24` Relic modeling lands, emit an explicit unmodeled-boundary declaration (`affixPoolSupported: true`, `chargesModeled: false`, `reforgeSynthesisModeled: false`), never fabricating missing charge/synthesis rules or hardcoding `uses >= 10` over the 4 single-use full-charge uniques. |
| **`#34-B6`** | P1 | `@pob4agents/craft`, `@pob4agents/importers`, `tools/data-pipeline` | Base item catalogs MUST include all 8 official Tablet bases and Relics across all 3 realms switched by `realm` (`intl`: `Tablet`, `tw`: `碑牌`, `cn`: `石板`, e.g. `驱灵仪式石板` -> `Ritual Tablet`), never returning `POE2-UNKNOWN-BASE`. |
