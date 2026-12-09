# PoE2 Trade2 (`securable` Lock), Tri-Realm Auth & Map Device Tablets

## 1. Trade2 Commands & Behavioral Rules (`pob2 trade`)
> **Global Iron Law**: ALL PoE2 Trade2 links, live searches, recommendations, and tablet queries hard-lock **Instant Buyout (`query.status.option = "securable"`)**. In-Person whisper listings are permanently disabled; never ask for or expose `--status` overrides.

### `pob2 trade link` (L0 / Anonymous Weight-Sorted Buyout Link)
```powershell
pob2 trade link --slot S [--league L] [--budget N --currency exalted|divine] [--min-weight W] [--no-check]
```
- Computes PoB2 stat weights (all enabled skills if none ticked for Full DPS) and generates a Trade2 `?q=` link sorted by weight with `status.option="securable"` locked.
- Makes no request to the trade site: the league is `--league` or the bundled Trade2 metadata's, and listings are not counted (`--no-check` is accepted and changes nothing). Open the link in a browser logged into `pathofexile.com`.
- **Locking**: weight generation runs in the daemon and blocks other calls on that build slot until complete (seconds; longer on large builds).

### `pob2 trade recommend` (Live Top-N PoB2 Slot Evaluation)
```powershell
pob2 trade recommend --slot S [--league L] [--budget N --currency exalted|divine] [--ehp-weight 0.5] [--fetch 20] [--limit 5]
```
- Requires `POB2_POESESSID` in environment (NEVER pass cookies via CLI argv) for full Authenticated L1 (`weight <= 160`); degrades gracefully when unauthenticated or expired (see Section 2).
- Trade2 sorts by PoB2 weight; the top `--fetch` listings are swapped into `--slot S` and evaluated inside PoB2 in batches of 10 (holding the daemon slot meanwhile) to return upgrades and best listing per base.
- **Scope disclosure**: explicitly tell the user it evaluates only those top `--fetch` listings, not the entire market.
- **Choosing `--ehp-weight` explicitly (NEVER leave default silently)**:
  - Survival-first user priority -> `1` to `2`
  - Damage-first user priority -> `0` to `0.25`
  - Otherwise infer from the build (thin EHP / uncapped resistances -> higher weight). If unsure, run `0.5` and `1` and compare. Always state which `--ehp-weight` was used and why; DPS% and EHP% deltas are reported either way.

### Verified rare ring upgrade

Use `pob2 upgrade ring --slot "Ring 1" --target main --realm intl --budget 30 --json` with a loaded BD. Use `--min-fire-res` / `--min-cold-res` / `--min-lightning-res` / `--min-chaos-res` for floors, `--min-str` / `--min-dex` / `--min-int` for attributes, and `--min-dps-pct` / `--min-ehp-pct` for performance. By default preserve effective resistances and do not lose DPS or EHP. `--query` is only a search override; every recommended ring must be recomputed in PoB.

International `--want "血量至少100，火抗至少30%"` adds explicit minimums on the **ring**, not post-equip character floors. Check resolved IDs and minimums in `market.affixFilters` using `--offline` before live search. Unknown or ambiguous clauses stop the command; do not retry by omitting them. Use either `--want` or `--query`, not both.

Use `best` only on `buy_finished` and explain the budget currency, separate gold fee, and cap based on at least three other comparable sampled sellers' **asking** prices. Treat `wait` or an L0 link as no confirmed deal; never claim a purchase or offer was made. Optional `--craft-base`, `--craft-ilvl` and repeated `--craft-want` preview a route, but cannot establish an equivalent finished ring. Do not judge craft vs. buy on these modeled costs alone.

## 2. Tri-Realm `POB2_*` Auth, Host Allowlists & Graceful Degradation
| Realm | Env Variable (never CLI argv) | Strict Host Allowlist | Without Cookie / On `401`/`403` |
| :--- | :--- | :--- | :--- |
| `intl` / `tw` | `POB2_POESESSID` (compat `POB2_POE_COOKIE`, temporary) | `www.pathofexile.com` / `pathofexile.tw` | Degrades to Guest L1 (`count <= 45` + local 24-dim rerank) + L0 `securable` link |
| `cn` | `POB2_CN_POESESSID` (never legacy `POE2_CN_POESESSID`) | `poe.game.qq.com` | Degrades to L0 `securable` link (`0` live Search calls) |

- Cookies are sent ONLY to their realm's allowlisted host (keep `POB2_PROXY` trusted), scrubbed from process env immediately after load (`delete process.env.*`), and redacted from all logs/errors/JSON.
- **Expired Configured Cookie Notice**: When a user-configured cookie (`POB2_POESESSID`, `POB2_POE_COOKIE`, or `POB2_CN_POESESSID`) returns `401`/`403`/login-required, the CLI emits an explicit one-line warning (both JSON `warnings[]` and Markdown, zero cookie echo) prompting a refresh while degrading cleanly; when no cookie was configured, zero cookie-expiry warning is emitted.
- **Bundled Trade2 Metadata**: Tri-realm `{intl,tw,cn}_{leagues,items,stats}.json` metadata ships bundled under `assets/ssot/trade2_meta` alongside the `pob2` binary (zero extra setup required for `--offline` or fallback mode); set `POB2_META_FIXTURE_DIR` only if you want to override it with a custom snapshot directory.

## 3. Map Device Tablets (`pob2 tablet`) & Sekhema Relics
```powershell
pob2 tablet plan [--strategy breach|ritual|abyss|delirium|expedition|boss|temple|xp|safe] [--slots 1..6] [--budget starter|mid|endgame] [--realm intl|tw|cn] [--build <file> | --target <slot>]
pob2 tablet inspect (--text "<txt>" | --file f) [--realm intl|tw|cn] [--price]
pob2 tablet regex [--realm intl|tw|cn] [filters...]  # Hard-capped <= 50 Unicode runes
pob2 relic plan [--pool <path>] [--realm intl|tw|cn] [--shape <shape>] [--stat <expr>] [--budget N] [--currency exalted|chaos|divine]
pob2 regex waystone [--avoid "<词>" | --list] [--min-quant N] [--min-pack N] [--realm intl|tw|cn] [--max-chars 50]  # Does not use --target; <= 50 chars, decoy-safe
```
- **8 Tri-Realm Tablet Bases** (`INTL: Tablet` / `TW: 碑牌` / `CN: 石板`):
  - `Irradiated Tablet` (`輻照碑牌` / `能量辐照石板`), `Breach Tablet` (`裂痕碑牌` / `裂隙石板`), `Ritual Tablet` (`祭祀碑牌` / `驱灵仪式石板`), `Delirium Tablet` (`譫妄碑牌` / `惊悸迷雾石板`), `Expedition Tablet` (`探險碑牌` / `先祖秘藏石板`), `Abyss Tablet` (`深淵碑牌` / `深渊石板`), `Overseer Tablet` (`總督碑牌` / `霸主石板`), `Temple Tablet` (`神廟碑牌` / `神庙石板`).
- **Elastic Map Device Slots (`--slots 1..6`)**:
  - Do not hardcode 3 tablet slots across patches (`0.5.5+`/`1.0`); pass `--slots <N>` when the player has unlocked a specific number of Map Device slots, or let `--waystone-mods` derive the default. `--unique-map` and `--tower` emit non-blocking contextual hints.
- **Full-Charge Trade Filter Guard (CRITICAL)**:
  - Standard tablets and 6 unique tablets max at `10` uses (`pseudo.pseudo_number_of_uses_remaining min=10`).
  - **4 Unique Tablets are natively 1-use** — NEVER lock `uses >= 10` (returns 0 listings); lock `min=1`:
    - `Mastered Domain` (`主宰領地` / `疆域主宰`), `The Grand Project` (`偉大計劃` / `宏伟计划`), `Visions of Paradise` (`天堂異象` / `乐园幻象`), `Unforeseen Consequences` (`始料未及的後果` / `无常因果`).
- **Reverse-Better Rolls**:
  - `Wraeclast Besieged` (negative `reduced Pack Size` increases pack size), `Clear Skies` (higher positive `reduced Deliriousness` is safer), `Freedom of Faith` (lower Tribute cost increase is better).
- **Anti-Fabrication (`R-10` & Sekhema Relics)**:
  - Tablet/Relic crafting mod weights (`DropChance=1`) are undisclosed; NEVER fabricate roll probabilities.
  - Sekhema Relics (`Urn`, `Amphora`, `Vase`, `Seal`, `Coffer`, `Tapestry`, `Incense`) support mod-pool inspection, 18-cell board planning, and tri-realm `securable` Trade2 shortlinks (`pob2 relic plan --realm intl|tw|cn`); report unmodeled mechanics honestly rather than fabricating values.
