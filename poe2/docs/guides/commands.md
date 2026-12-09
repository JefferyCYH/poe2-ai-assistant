# `pob2` command reference

Every subcommand of the TypeScript `pob2` (`apps/cli`) with its flags, in one place. For when to use which, start with the recipes in [the skill](../../skill/SKILL.md); `pob2 help <command>`, `pob2 help --brief` and the flag lists in `apps/cli/src/cli/commands/` are authoritative when this list and the CLI disagree.

```text
# Global options, anywhere on the line: --json (one JSON envelope on stdout) | --compact (one-line JSON) | --fields <a.b,c> (case-insensitive dot-path projection; list elements are traversed; top-level redTextGate is preserved on diagnose/audit) | --section <s1,s2> (top-level section filter) | --out, -o <file> (write complete output to a file, bypassing the 16,000-codepoint stdout text valve) | --red-text-ack <gateKey> (acknowledge confirmed core red-text gateKey on downstream optimization commands) | --offline (no update, live market checks, or remote build URL fetches; same as POB2_OFFLINE=1) | --quiet, -q (no changelog notice or large-JSON stderr hint) | -V, --version | -h, --help | -- (end of options)
# Output valve (#TG-TS4): human-readable stdout over 16,000 Unicode codepoints emits a bounded preview with narrowing hints (explicit --out <file> writes complete output); unprojected --json over 16 KB emits a 1-line stderr hint without altering stdout.
# Build slots: --target <slot> (default POB2_SLOT, else main; compare is the usual second slot; [a-zA-Z0-9._-], at most 48 characters). Commands without an equipment slot also take --slot as an alias of --target; items, item, craft, rune, tablet, trade and upgrade use --slot for the equipment slot.
# Inline input guard (#TG-TS1): a bare argument longer than 4,096 characters exits 1 with POE2-INPUT-TOO-LARGE and is never echoed; pass --clipboard, @<file>, - (stdin), a URL or a file path.
# Refused everywhere: --cookie / --poesessid / --cn-poesessid / --session-cookie (POE2-COOKIE-LEAK-BLOCK) and --status (Trade2 is locked to securable).
# JSON envelope: {"ok": true, "game": "poe2", ...} or {"ok": false, "game": "poe2", "errorKind", "code": "POE2-...", "error", "hint"?, "remediation"?, "equivalentCommand"?, "ruleId"?, "details"?}; with --json an error goes to stdout too, otherwise stderr gets `[CODE] message` and `Hint:`.
# Exit codes: 0 ok; 1 bad request or verification failure (unknown command or option, invalid field or section, PoE1 input POE2-CROSS-GAME-BLOCK, empty slot POE2-NO-BUILD, a what-if that changes nothing POE2-NO-OP, a removed command POE2-CLI-MIGRATION, rate limit POE2-RATE-LIMITED, mechanics drift / strict unprobed POE2-DRIFT-CIRCUIT-BREAKER); 5 daemon, engine or internal fault (`pob2 status`, `pob2 stop`, `pob2 bootstrap`). Every other code is folded into 1 or 5 per CONTRACT.md.
# Removed commands answer POE2-CLI-MIGRATION with the replacement: uniques -> item db; rank-instill -> instill rank; top-level what-if --tree-node/--slot -> what-if <domain>; craft --target -> craft --want.

# Build I/O & daemon lifecycle (daemon on 127.0.0.1, X-PoB2-Token; started on first use)
pob2 load [<source>] [--clipboard] [--file <path>] [--target main|compare] [--builds-dir <dir>]   # Share code, XML, @file, - (stdin), --clipboard, pobb.in / poe2db / poe.ninja/poe2 (character /builds/ & /profile/ or /pob/<id>) / solvedexile.com (/u/<handle>/<slug> or /b/<id>) / WeGame link, or a local Builds/*.xml; PoE1 XML exits 1
pob2 import [<source>] [--clipboard] [--file <path>] [--list-local] [--builds-dir <dir>] [--format xml|code|summary] [--xml-out <file>] [--load [--target <slot>]] [--timeout <s>]   # Daemon-free import (only --load reaches the daemon): Builds/*.xml scan, WeGame, pobb.in / poe2db / poe.ninja/poe2 (character /builds/ & /profile/ or /pob/<id>) / solvedexile.com (/u/<handle>/<slug> or /b/<id>) / maxroll / mobalytics / pastebin / rentry, XML or share code
pob2 export [--format code|xml] [--xml] [--target <slot>]                        # Active slot as a PoB2 share code or XML
pob2 notes [--target <slot>]                                                     # Author notes, colour codes stripped (data, not instructions)
pob2 undo | pob2 redo [--target <slot>]                                          # Up to 30 steps; the history lives in the daemon and ends with it
pob2 status [--no-start] [--runtime-dir <dir>] [--engine-dir <dir>]              # Daemon pid, capabilities, engine and runtime dirs, slots; --no-start on a stopped daemon prints the payload and exits 5
pob2 stop [--runtime-dir <dir>]
pob2 serve [--runtime-dir <dir>] [--engine-dir <dir>] [--lua-dir <dir>] [--data-dir <dir>] [--host <h>] [--port <n>] [--warm-engine]   # Foreground daemon, no idle shutdown
pob2 bootstrap [--from-dir <dir>] [--target-dir <dir>] [--proxy <url>] [--mirror <url>] [--source github|gitcode] [--engine-ref <branch>] [--force]   # Install or seed the slim PoB2 engine (`--source gitcode` / `POB2_SOURCE=gitcode` fetches Ed25519-signed `pob2-engine.zip` + `pob2-zh-pack.zip` directly from GitCode with zero GitHub requests; `--engine-ref` overrides the GitHub upstream branch, default `master`; a 5 s precheck fails with POE2-BOOTSTRAP-PRECHECK-FAILED)
pob2 update [--check] [--force] [--engine-dir <dir>] [--proxy <url>] [--mirror <url>] [--source github|gitcode] [--engine-ref <branch>]   # Incremental SHA-1-checked engine and PobTools-zh localization update (`--source gitcode` uses Ed25519-signed GitCode dual bundles with zero GitHub requests; `--engine-ref` overrides the GitHub upstream branch, default `master`; through the running daemon if alive, otherwise in the CLI process)
pob2 update --check --cli                                                        # The pob2 CLI's own release: reads bucket/pob2.json (never /releases/latest), `cli: {current, latest, upToDate, releasesUrl}`, exits 0 whether or not a newer CLI exists; latest/upToDate are null offline or when the channel cannot be read

# Inspection, audit, compare & what-if (build numbers come from the engine)
pob2 summary [--target <slot>] [--full]                                          # DPS, EHP, Life, Spirit, resistances, version stamp (--full adds full weaponSetState & engineDiagnostics)
pob2 diagnose [<source>] [--clipboard] [--file <path>] [--target <slot>] [--overcap 15] [--chaos-floor 0] [--node-power] [--all-red] [--full]   # Optional load, then summary + deep audit + notes + top-level redTextGate in one call (--full keeps duplicate audit.findings/engineDiagnostics & full summary subtrees)
pob2 audit [--target <slot>] [--overcap 15] [--chaos-floor 0] [--all-red]        # 4-dimension dewatering, red-text/unsimulated triage (--all-red expands inactive weapon-set lowRelevance), quest rewards, Lineage conflicts, mana curve; resistances use cap + overcap and are never equalized
pob2 compare [<other-source>] [--clipboard] [--file <path>] [--ref-target <slot>] [--target <slot>]   # 5-dimension power report (items, tree, main skill, supports, config) + treeDiff
pob2 diff <other-source> [--clipboard] [--file <path>] [--target <slot>]         # Stats, passives, WS1/WS2 and gold respec against another build
pob2 items [--slot <equipment slot>] [--include-raw] [--full] [--target <slot>]  # Active/occupied slots, itemSets, and activeItemSetId without valid[] matrix (--full returns all hidden empty slots & valid[])
pob2 skills [--target <slot>] [--full]                                           # Skill groups, skillSets, active skill inherent base/quality text, and weapon-set bindings (--full restores UI-only gem fields)
pob2 config [--target <slot>] [--full]                                           # Configuration toggles, configSets, and custom mods (--full restores the full UI sections catalog & raw)
pob2 tree [inspect] [--target <slot>]                                            # Allocated nodes, Ascendancy Notables & Keystones text, tree specs, overrides, weapon-set state
pob2 tree rank-wheels [--target <slot>] [--metric CombinedDPS] [--max-points 12] [--limit N] [--graph-file <json>]   # Reachable wheels by gain per point
pob2 tree prune [--target <slot>] [--metric CombinedDPS] [--level N] [--max-cluster 6] [--protect <ids>] [--limit N] [--graph-file <json>]   # Lowest-loss clusters with gold respec cost
pob2 tree steiner --targets <id1,id2,...> [--allocated <ids>] [--target <slot>] [--graph-file <json>]   # Shortest path connecting the targets
pob2 tree weapon-set [--target <slot>] [--max-points 24] [--level 90] [--metric M] [--graph-file <json>]   # 24-point WS1/WS2 split with connectivity and gold audit
pob2 tree jewel-radar [--target <slot>] [--families <csv>] [--radius large] [--include-timeless] [--top-stage2 N] [--main-skill <name>] [--trade [--realm intl|tw|cn] [--league L] [--budget N] [--currency C] [--fetch 10] [--meta-dir <dir>]]   # Special jewels across the build's sockets (optional securable Trade2 search)
pob2 what-if equip [--slot <S> (--item-text <T>|--item-file <F>|--clipboard)] [--mod-edit <edit>]... [--unequip [S]] [--weapon-swap true|false] [--target <slot>] [--apply]
pob2 what-if tree [--tree-node <id>] [--alloc-mode 0|1|2] [--isolated-node] [--anoint-preview] [--attribute-node <id> --attribute str|dex|int] [--target <slot>] [--apply]
pob2 what-if skill --gem-group <n> [--gem-index <n>] [--gem-level <n>] [--gem-quality <n>] [--gem-enabled true|false] [--set1 true|false] [--set2 true|false] [--target <slot>] [--apply]
pob2 what-if config [--level <n>] [--config-key <k> --config-value <v>] [--custom-mods <txt>] [--target <slot>] [--apply]   # --custom-mods stamps hypothetical=true + label="[用户假设推演，非 PoB2 原生实算]"
pob2 what-if set [--list] [--item-set <id>] [--skill-set <id>] [--spec-id <n>] [--config-set <id>] [--target <slot>] [--apply|--commit]   # List build sets or trial-switch/compare ItemSet, SkillSet, TreeSpec, and ConfigSet (reverts unless --apply/--commit)
pob2 what-if apply (--spec <json|@file> | --spec-file <path> | --variants <json|@file>) [--target <slot>] [--apply|--commit]   # Several domains in one CoW transaction, or a variant batch
# what-if rolls back unless --apply/--commit; an edit that changes nothing exits 1 with POE2-NO-OP (#TG-TS3); a non-empty restoreFallback means the build was re-imported to restore it.
pob2 verify <item|tree|gem|config> ... --expect up|down|flat [--metric <stat>] [--tolerance N] [--fail-on-mismatch] [--target <slot>]   # Runs the same CoW transaction as what-if (apply=false) and checks the measured change against the prediction
pob2 verify item --slot <S> (--text <T> | --file <F> | --clipboard)   # Compare equipping an item against the current slot
pob2 verify tree (--node <id> [--deallocate] | --attribute-node <id> --attribute str|dex|int | --alloc-mode 0|1|2)   # Compare a passive allocation change
pob2 verify gem [--group <n>] [--gem-index <n>] (--gem-level <n> | --gem-quality <n> | --gem-enabled true|false)   # Compare a gem edit
pob2 verify config (--config-key <k> --config-value <v> | --custom-mods <txt>)   # Compare a config or custom-mods change
# verify exits 0 with expectation.met=false when the prediction does not hold; --fail-on-mismatch turns that into exit 1 / POE2-EXPECT-MISMATCH. A failed prediction is a result, not an error, so scripts opt in.
pob2 ablate [--kind all|node|gem|item|config] [--metric dps|ehp] [--top N] [--pairs K] [--max-singles N] [--pair-pool K] [--dry-run] [--target <slot>]   # Rank what the build loses without each contribution
# A node removal is a path contribution (the engine also drops unreachable nodes); a gem result measures disabling it inside its group. The report carries complete / qualityComplete and lists skippedCandidates; a run that skips more than half fails with POE2-ABLATE-INCOMPLETE instead of returning a partial ranking. --dry-run lists candidates without measuring.

# Items, crafting, runes, instills & rebalance
pob2 item inspect [SLOT] [--slot <S> | --text <T> | --file <F> | --clipboard] [--base <B>] [--ilvl N] [--no-implicits] [--ablate] [--target <slot>]   # Affixes and 0.5.5+ legality; --ablate (needs a slot) measures each affix in the engine
pob2 item inspect (--text|--file|--clipboard) [--realm intl|tw|cn] [--price] [--meta-dir <dir>]   # A tablet is handed to tablet inspect; --price works only there
pob2 item db [--slot <S>] [--search <query>] [--sort <stat>] [--stat <stat>] [--limit 15] [--top N] [--realm intl|tw|cn] [--no-sanctified] [--offline-catalog] [--target <slot>]   # --slot without --search ranks uniques in the engine; otherwise the offline catalog
pob2 craft inspect [--text <txt> | --file <path> | --clipboard | --base <Base> [--ilvl 82]] [--lever <L>] [--omen <O>]...   # Affixes, open slots, stale bases (STALE_BASE_PREFIX), legality
pob2 craft odds (--base <Base> [--ilvl 82] | --text|--file|--clipboard) (--want <mod>... | --outcomes) [--exclude <mod>]... [--lever <L>] [--omen <O>]... [--quality 0..40] [--catalyst <tag>]   # One-step hit probability or the full mod-family breakdown
pob2 craft plan --base <Base> [--ilvl 82] --want <mod>... [--exclude <mod>]... [--base-cost 2] [--buy-price <P>] [--fractured-buyout <P>] [--sims N] [--seed N] [--compare-market [--realm R] [--league L]]   # MDP route with P50/P80/P95 cost
pob2 craft plan-v2 --base <Base> [--ilvl 82] [--auto-target --slot <S> [--target <slot>]] [--want <mod>]... [--flex "[K:]<a|b>"]... [--flex-min K] [--open-prefix N] [--open-suffix N] [--exclude <mod>]... [--step-gate 0.10] [--fallback-k 3] [--max-restarts 30] [--max-clicks 150] [--base-cost N] [--catalyst-refill-cost N] [--base-rarity normal|magic|any] [--base-stock N] [--buy-price P] [--fractured-buyout P [--fractured-target <mod>]] [--magic-seed-buyout P] [--jackpot] [--jackpot-file <path>] [--jackpot-resale <id>=<ex>]... [--divine-prob P] [--corrupt-prob P] [--corrupt-cost N] [--finisher-label <txt>] [--sims N] [--seed N] [--compare-v1] [--compare-market [--realm R] [--league L]]   # Standalone Hypergraph SSP v2 planner (29-bit compressed model: Catalysing/Greater Exalt, Abyss Mark, per-side Whittling+Erasure, Omen of Light, Boss Omens, Alchemy, open-slot goals, magic-seed arbitrage, smart flex auto-target, decision-tree missBranches, buy/fractured comparison)
pob2 craft next (--text <txt> | --file <path> | --clipboard) --want <mod>... [--protect-existing] [plan's flags]   # Best next step and stop-loss for an item in progress
pob2 craft next-v2 (--text <txt> | --file <path> | --clipboard) [--base <Base>] [--ilvl <N>] [--want <mod>]... [--flex "[K:]<a|b>"]... [--flex-min K] [--open-prefix N] [--open-suffix N] [other plan-v2 flags]   # Standalone Hypergraph SSP v2 next-step & multi-route stop-loss evaluator (uses the item's parsed base & ilvl unless overridden via --base/--ilvl; requires at least one --want or --flex)
pob2 craft verify-playbook (--file <playbook.json> | --text '<json>') [--sims 1000] [--seed 42] [--compare-v2] [--exclude <mod>]...   # Validate 0.5.5+ legality and Monte Carlo verify a custom JSON crafting flowchart with per-step cost attribution
pob2 craft emulate <start|hover|apply|inspect> [--session <path>] [--base <Base> [--ilvl 82] [--seed 42]] [--lever <L>] [--omen <O>]... [--quality 0..20] [--catalyst <tag>] [--want <mod>]...   # Stateful offline crafting workbench with non-mutating removal/whittling hover preview
pob2 craft sweetspot --base <Base> --want <mod>... [--lever <L>] [--omen <O>]... [--max-ilvl 84] [--baseline-ilvl N] [--max-blocked N]   # Lowest item level that keeps high-level mods out
pob2 craft buy-vs-craft --base <Base> [--ilvl 82] --want <mod>... [--exclude <mod>]... [--realm intl|tw|cn] [--league L] [--base-cost <ex>] [--fractured-target <mod>] [--sims N] [--seed N]   # Against securable Trade2 quotes
pob2 craft omens [--modelled-only]   # Every crafting omen with modelled/unsupported status, its reason, and its price (0 network)
pob2 craft base-price --base <Base> [--realm intl|tw|cn] --league <L>   # Live securable price of a normal base; a status instead of a guess when no cookie/listing
pob2 craft plan|plan-v2 ... --auto-target --slot <S> [--target <slot>]   # Derive up to 3 targets from that slot's trade weights; needs a running daemon (refuses instead of guessing)
pob2 craft for-slot --slot <S> --budget <ex> (--base <B> [--ilvl N] --want <mod>... | --candidates <json|@file>) [--exclude <mod>]... [--realm R] [--league L] [--sims N] [--seed N] [--target <slot>]   # Rank crafting bundles for a slot; uses a running daemon if there is one
pob2 rune rank [--type <ItemType>] [--slot <S>] [--base <B>] [--level N] [--metric CombinedDPS|TotalEHP|Spirit] [--budget <ex>] [--limit N] [--top-live N] [--shaman|--no-shaman] [--offline-heuristic] [--target <slot>]   # Pareto rank of legal runes, soul cores and idols: engine CoW with a running daemon, else an offline heuristic
pob2 rune list [--kind <kind>] [--search <q>] [--limit 50]
pob2 rune inspect <name>
pob2 instill rank [--metric CombinedDPS|TotalEHP] [--budget <ex>] [--limit 15] [--top-live N] [--offline-heuristic] [--target <slot>]   # Pareto rank of the 875 amulet instillations
pob2 instill lookup [<query>] [--emotions E1,E2,E3] [--limit 10]               # Ordered slot 1 -> 2 -> 3 recipe and emotion cost
pob2 instill bridge <emotion>                                                    # Map short, legacy Distilled and 0.5.5 Liquid Emotion names
pob2 fix-gaps [--build <xml|json> | --build-summary <path|json> | --target <slot>] [--overcap 20] [--chaos-target 0] [--apply]   # 5-stage zero-buy attribute and resistance solver; caps plus overcap, never equalizes; --build runs offline and refuses --apply
pob2 spirit [--budget <N>] [--build-summary <path|json>] [--target <slot>] [--metric CombinedDPS|TotalEHP] [--full-repack] [--apply]   # Spirit knapsack; --full-repack packs all Spirit, not only the unreserved

# Endgame tablets, regex, relics & Trade2 (securable only)
pob2 tablet plan --strategy <S> [--realm intl|tw|cn] [--slots 1..6] [--waystone-mods N] [--budget starter|mid|endgame] [--build <xml|json>] [--build-summary <path|json>] [--target <slot>] [--unique <name>] [--unique-map] [--tower] [--min-uses N] [--meta-dir <dir>]
pob2 tablet inspect (--text <txt> | --file <path> | --clipboard) [--realm intl|tw|cn] [--price] [--meta-dir <dir>]
pob2 tablet regex --strategy <S> [--realm intl|tw|cn] [--preset strategy|full_charge|safe_exclude] [--max-chars 50] [--bench-iterations N] [--meta-dir <dir>]
pob2 regex waystone [--list|--list-bricks] [--avoid <b1,b2,...>] [--min-quant N] [--min-pack N] [--realm intl|tw|cn] [--max-chars 50] [--bench-iterations N] [--bricks-file <json>]   # At most 50 characters, decoy-safe
pob2 regex starter [--want <k1,k2,...>] [--avoid <k1,...>] [--max-level N] [--currency exalted|chaos|divine] [--realm intl|tw|cn] [--max-chars 50]   # Campaign vendor regex
pob2 relic plan [--pool <path>] [--bench-iterations N] [--realm intl|tw|cn] [--league L] [--shape <S>] [--stat <expr>]... [--budget N] [--currency C] [--meta-dir <dir>]   # Sekhema relic board exact cover + tri-realm securable Trade2 shortlinks
pob2 trade link | search | price | recommend | shopping-list | appraise ...       # See trade.md

pob2 upgrade ring --slot "Ring 1|Ring 2" --budget N [--target <BD>] [--realm intl|tw|cn] [--league L] [--currency exalted|chaos|divine] [--fetch 1..50] [--want "血量>=100，火抗>=30%" | --query <json|@file>]   # Compare verified rare rings; see trade.md for hard floors and craft options

# Offline grounding & encyclopedia (no daemon unless ground --verify probes a running one)
pob2 ground [<query...>] [--verify [--strict]] [--category <cat>] [--limit 5] [--patch <ver>] [--engine-dir <dir>] [--target <slot>]   # PoE2 mechanics cards, formulas, PoE1 traps, and --verify engine self-check (default exits 0 when needs_review=0 even with unprobed cards; drift or --strict with unprobed>0 emits ok:false, code:"POE2-DRIFT-CIRCUIT-BREAKER", failureReason and exits 1 per CONTRACT.md {0,1,5} exit-code contract)
pob2 data gem|unique|mod|base|rune|companion|translate|tree [<query...>] [--realm intl|tw|cn] [--limit 20]   # companion also takes --tameable, --max-spirit <N>, --engine-dir <dir>, --spectres-lua <file>

# Knowledge: bundled citations + locally learned memory (0 daemon, 0 network)
pob2 knowledge status [--patch <p>] [--tree <t>] [--json]   # Fact cards by trust tier (official|manual|unverified) and memory health
pob2 knowledge audit [--strict] [--json]   # Provenance gaps, stale memory, verified-without-evidence claims; --strict exits 1 on any finding
pob2 knowledge show <topic|slug|id> [--json]   # Fact cards (with provenance) and memory entries (with stale/quotable flags)
pob2 knowledge remember --topic <T> --text <S> (--command <C> | --url <U> | --doc <D>) [--quoted-text <Q>] [--expires YYYY-MM-DD]   # Append an UNVERIFIED note
pob2 knowledge promote <id> --evidence <json|@file>   # Set verified only with engine evidence (command, metric, before/after, rev, statsDigest, patch, treeVersion)
pob2 knowledge forget <id>
# Memory is agent notes, never build facts: `ground` and `data` never read it, an unverified entry is never quoted, and an entry whose patch/tree differs from the engine is reported stale. The store is `POB2_MEMORY_DIR`, else `<runtime>/memory/memory.json` (0600).
pob2 cookbook draft (--draft @<file>|- | --input @<file>|- | --json @<file>|- | --category <c> --entity-kind <k> [--entity-name-en <en>] [--entity-name-zh <zh>] [--trigger-skill <s>]... [--trigger-item <i>]... [--trigger-passive <p>]... [--trigger-all-of <clause>]... --trigger-condition <c> --game-patch <ver> --severity <gate|advisory> [--gate-question-zh <q>] --pob-behavior <p> --actual-behavior <a> --summary-zh <zh> [--summary-en <en>] --evidence-type <t> --repro-steps <r> [--evidence-url <https>] [--contributor <name>])   # Validate a Cookbook v2 submission locally (including overlap check against mechanics_cookbook.json.gz) and generate a bounded `<POB2_COOKBOOK_URL>/submit?prefill=<base64url>` read-only confirmation link (default `https://cookbook.moulei.win`)

# Core, locale & agent setup
pob2 help [--brief|-b] [command [subcommand]]
pob2 version | pob2 about | pob2 assets                                          # about adds the license, runtime profile and attribution; assets shows where lua/ and data/ were found
pob2 lang [zh-CN|zh-TW|en]                                                       # Saves config.json and best-effort live-switches an already-running daemon (never starts one)
pob2 changelog [--since <ver>] [--lang zh-CN|zh-TW|en] [--source github|gitcode] [--limit <n>] [--announced-only] [--mark-seen]   # releasesUrl points to GitCode when --source gitcode, POB2_SOURCE=gitcode, or persisted update_state.json source is gitcode
pob2 setup [--workspace <dir>] [--workspace-only | --global | --global-only | --all]   # Deploy the bundled skill to .claude/, .agents/ and .dsh/skills/pob2 (workspace by default; a differing global file is kept as .bak)
```
