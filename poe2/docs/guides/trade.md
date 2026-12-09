# Trade2 (`pob2 trade`)

`pob2 trade` searches and prices the official Path of Exile 2 trade site (Trade2) for the TypeScript `pob2`, read-only.

- **Read-only.** It never whispers, buys or sends game input.
- **Instant Buyout only.** Every query, link and price is locked to `query.status.option = "securable"` (`lockSecurableQuery`, `packages/importers/src/trade/securable.ts`, checked against `z.literal("securable")` in `packages/schema`). A `--query` body with any other status is rewritten to `securable`. `--status` is refused with exit `1`.
- **Cookies only from the environment.** `--cookie`, `--poesessid`, `--cn-poesessid` and `--session-cookie` are refused with `POE2-COOKIE-LEAK-BLOCK`.
- **Degrades, never crashes.** Without a session, on an expired session, a rate limit or `--offline`, a command falls back to a guest search or to a link that makes no request (L0), and says why in `degradedReason`.

---

## Quick start

```bash
pob2 load <build>
pob2 trade link --slot gloves                     # L0: a weighted securable link, no request to the trade site
pob2 trade search --slot gloves --budget 50
pob2 trade price --clipboard                      # one Search + one Fetch for the copied item
pob2 trade recommend --slot gloves --limit 5      # PoB2-evaluated upgrades when the daemon is running
pob2 trade shopping-list                          # links for every equipped item, no Search request
```

---

## Realms, leagues and currency

| `--realm` | Host | Session variable |
|---|---|---|
| `intl` (default) | `https://www.pathofexile.com` | `POB2_POESESSID`, or a full Cookie header in `POB2_POE_COOKIE` |
| `tw` | `https://pathofexile.tw` | `POB2_POESESSID` / `POB2_POE_COOKIE` |
| `cn` | `https://poe.game.qq.com` | `POB2_CN_POESESSID` |

- `--league` defaults to the current challenge league in the bundled Trade2 metadata for that realm (permanent, HC and SSF leagues are skipped), or `Standard` when the metadata cannot be read. `--meta-dir` reads the metadata from another directory.
- `--currency exalted|chaos|divine` (default `exalted`) sets the budget's currency. Listing and craft currency valuations resolve in priority order: 1st GGG official CDN CX (`web.poecdn.com/api/currency-exchange/poe2/{hour_ts}`) -> 2nd `poe.ninja/poe2` -> 3rd `poe2scout.com` -> 4th `offline_baseline` (`packages/importers/src/market/cx_valuation.ts`), cached hourly as `.json.gz` under `<cache>/cx/`. `--offline` or `POB2_OFFLINE=1` (and any network error) falls back cleanly to `offline_baseline` without throwing.

## Sessions and tiers

All cookie handling is in one file, `packages/importers/src/trade/live/auth_guard.ts`; nothing else reads the variables.

- **Sources.** The environment variables above, or `~/.config/pob4agents2/secrets.json` (`poesessid`, `intlPoesessid`, `twPoesessid`, `cnPoesessid`), which is ignored on macOS and Linux when its group or others can read it.
- **Lifetime.** The variables are deleted from the process environment as soon as they are read, so the daemon and the engine never inherit them. A cookie is sent only over https to the realm's official host, and is redacted from every message, warning and JSON answer.
- **Tiers** (`authTier`):
  - `auth`: a session is set. Stage 1 pseudo-stat consolidation (`pseudo_total_elemental_resistance`, `pseudo_total_attributes`) runs ahead of the query complexity budget of 160 (`weight`).
  - `guest`: intl and tw without a session. Stage 1 pseudo-stat consolidation runs ahead of the guest complexity budget of 45 (top six weights become a `count` group), and results are re-ranked locally on all 24 dimensions.
  - `none`: cn without a session. Only an L0 link.
- **Degradation & Expired Cookie Notice** (`degradedReason`): `intl_session_expired` (HTTP 401/403 or error code 2 "logging in" on intl/tw; retried as guest), `cn_session_expired` (401/403 or error code 8 on cn), `missing_cookie`, `rate_limited`, `offline_blocked`, `host_rejected`, `http_error`. Each falls back to an L0 link. When a user-configured cookie (`POB2_POESESSID`, `POB2_POE_COOKIE`, or `POB2_CN_POESESSID`) expires, an explicit one-line warning is emitted in both `--json` `warnings[]` and Markdown (zero cookie echo); when no cookie was configured, zero cookie-expiry warning is emitted.
- **Tests.** `POB2_CN_TRADE_BASE_URL` may point cn at `http://127.0.0.1:<port>` only. Any other value while a cn session is set blocks the request (`host_rejected`).

## Commands

### `pob2 trade link`

```text
pob2 trade link (--slot <S> | --type <B> | --name <U> | --query <json|@file>) [--stat <s>] [--ehp-weight 0.5] [--budget N] [--currency C] [--max-filters 20] [--min-weight W] [--max-level N] [--realm R] [--league L] [--target <slot>] [--no-check]
```

A Trade2 link (L0, no request to the trade site, so listings are never counted; `--no-check` is accepted and changes nothing). With `--slot` alone and a running daemon, the engine builds the weighted query from the equipped item (`trade_generate_query`); without a daemon, or when that fails, it is a plain category link with a warning. `--max-filters` is 1..35.

### `pob2 trade search`

```text
pob2 trade search (--query <json|@file> | --type <B> | --name <U> | --slot <S>) [--budget N] [--currency C] [--max-level N] [--fetch 10] [--realm R] [--league L]
```

One live Search, then Fetch in batches of 10 ids (`--fetch` 0..50). A weighted query the site calls too complex is retried with fewer filters (12, then 6). The answer lists listings with sellers deduplicated (`distinctAccounts`), the query, and both the site and API URLs.

### `pob2 trade price`

```text
pob2 trade price (<text> | --text <T> | --file <F> | --clipboard | --query <json> | --type <B> | --name <U>) [--fetch 10] [--realm R] [--league L]
```

One Search and one Fetch of at most 10 listings. Item text is reduced to its name and base; tablet text goes through the tablet inspector. Each seller counts once, a listing far below the third cheapest is flagged as bait, and the answer gives `minPrice` (mean of the two cheapest), `medianPrice`, `sampleCount` and a band, in Exalted.

### `pob2 trade recommend`

```text
pob2 trade recommend --slot <S> [--stat <s>] [--ehp-weight 0.5] [--budget N] [--currency C] [--fetch 20] [--limit 5] [--query <json>] [--target <slot>] [--realm R] [--league L]
```

Searches like `search`, then evaluates the candidates in PoB2 (`trade_eval_items`) when the daemon is already running (it does not start one) and has the build. Otherwise, or with `--query`, nothing is PoB2-verified: `dpsPct` and `ehpPct` are `null` and the rows are ranked by the local score. A `--target` naming an empty slot exits `1` (`POE2-NO-BUILD`).

### `pob2 upgrade ring`

```powershell
pob2 load --file build.xml --target main
pob2 upgrade ring --slot "Ring 1" --realm intl --budget 30 --want "血量至少100，火抗至少30%" --min-fire-res 75 --offline --json
```

Read-only upgrade check for **one** rare ring in the loaded PoB2 build's active equipment set and calculation configuration. Pass `--slot "Ring 1"` or `"Ring 2"`, a required `--budget N`, and optionally `--target <BD>` (else `POB2_SLOT`/`main`), `--realm intl|tw|cn` (default `intl`), `--league L` (as for `trade`), `--currency exalted|chaos|divine` (default `exalted`), and `--fetch 1..50` (default `20`). Gold fees are shown separately, not converted or capped by this budget.

- The initial search uses PoB's weighted query when available, or a basic rare-ring query. `--query <json|@file>` replaces the search but **never** skips evaluation. The tool fixes the search to rare rings and `securable`, sets the price currency/cap from the flags, and keeps the character-level cap (or a stricter supplied maximum).
- On the international realm, `--want` adds hard **explicit affix** minimums on the ring itself, in addition to PoB's weighted search. Use `词条至少数字`, `词条>=数字`, `词条≥数字` or `词条不低于数字`; separate up to six conditions by comma/semicolon (including Chinese punctuation) or repeat the flag. Supports English and common simplified/traditional Chinese names and aliases for flat life/mana, fire/cold/lightning/chaos resistance, all elemental resistances, and Strength/Dexterity/Intelligence. `全元素抗性` means the single all-elemental-resistances affix, not a sum of resistances; other sources (e.g. the ring's implicit) don't count toward these explicit affix minimums. Unsupported, ambiguous, duplicate or invalid clauses fail without searching; use a manual `--query` instead for other Trade2 IDs, not both flags together. Use `--offline` as above to check `market.affixFilters` (or the Markdown list) and the generated link before any market request, then remove `--offline` to search. `--min-fire-res 75` is separate: it checks the **character's** fire resistance after PoB equips the ring.
- Each reconstructable listing is tested as a temporary swap in PoB, not equipped on the build. The default floors are the current **effective** fire/cold/lightning/chaos resistances (not overcaps) and no DPS or EHP loss. To override them use `--min-fire-res`, `--min-cold-res`, `--min-lightning-res`, `--min-chaos-res`, `--min-dps-pct` or `--min-ehp-pct`; set optional post-swap attribute floors with `--min-str`, `--min-dex` and `--min-int`. The ring's level requirement and PoB's post-swap attribute requirements still apply. At least one of DPS/EHP must improve and the PoB score must increase. Missing/invalid PoB values are not interpreted as zero. Configurations and loadouts other than the one evaluated are not verified.
- `buy_finished` is advice, **not a transaction**. The cap is the lesser of the budget and 90% of the median comparable asking price. Comparables must also pass verification and be in budget, in the same currency, on the same base and with the same corruption state, with a PoB score gain between 0.8 and 1.25 times that of the candidate. At least three other identifiable sellers are required; only the lowest comparable ask per seller counts. This is a bounded search sample, not fair-market or completed-sale data. `wait` can mean insufficient price evidence even if some rings pass the build checks.
- Without a running daemon/verified build, if the build changes mid-search, or when live data is unavailable (`--offline`, region auth, market errors), there is no purchase verdict. Inspect `reason`, `warnings` or `market.url` and check the item in-game before manually acting. This command never whispers, submits offers, or purchases.
- Optional `--craft-base "Ruby Ring" --craft-ilvl 82` models a route (default item level 82). Repeat `--craft-want "<affix goal>"` one goal per flag for explicit targets (e.g. `--craft-base "红玉戒指" --craft-want "T1 血量"`); otherwise PoB's build-guided planner supplies targets when available. The preview can show a white-base price and modeled EV/P80/P95, in Exalted. It is always `not_comparable` when available: affix goals do not prove that a random finished ring satisfies the same post-equip constraints, so the preview is never a competing buy/craft verdict.

### `pob2 trade shopping-list` / `pob2 trade appraise`

```text
pob2 trade shopping-list [--budget N] [--max-level N] [--focus dps|balanced|ehp] [--build-file <json|@file>] [--target <slot>] [--currency C] [--realm R] [--league L]
pob2 trade appraise      [same options]
```

No Search request (`searchApiCalls: 0`). The build comes from the daemon (`items`, `skills`, `summary`, `audit`, `compute_grad_build`, `agent_probe_build`, `get_stats`) — populating full `loadBearing`, `currentEquipmentDefences`, `damageShares`, `overcapSlack` and `skillTags` context — or from `--build-file`. Uniques get an exact link, rares a weighted link from the build's stat gradients (`--focus` sets the EHP weight to 0, 0.5 or 1). Runes, soul cores and anoints are split off as consumables: socket-bound runes stay, other runes are removed, and an `Allocates <Notable>` anoint on an item that can still change is turned into its emotions. `appraise` totals the consumables and the uniques that `--build-file` prices; other uniques are listed as `unpriced_use_l0_link`. On tw and cn, names without a translation stay English and are listed in `missingTranslations`.

### Trade in other commands

- `pob2 tablet inspect --price` and `pob2 item inspect --price` (tablets only) price the item like `trade price`.
- `pob2 craft buy-vs-craft` and `pob2 craft plan|next --compare-market` quote the base (item level and fractured filters) and return `medianEx`, `lowEx` and `sampleCount`.
- `pob2 tree jewel-radar --trade` searches special jewel candidates on Trade2 (`securable` locked, Auth L1 / Guest L1 / L0 fallback, `1.0` stat-drift fallback).
- `pob2 relic plan --realm intl|tw|cn [--shape <S>] [--stat <expr>] [--budget N] [--currency C]` generates tri-realm `securable` `sanctum.relic` Trade2 shortlinks.

---

## Rate limits

- Limits are read from GGG's `X-Rate-Limit-*` and `Retry-After` headers, with defaults until the first answer, and shared between processes through `<cache>/trade2_ratelimit_<realm>.json` (`packages/importers/src/http/rate_limiter.ts`; the cache is `POB2_CACHE_DIR` or `<runtime>/cache`).
- A request waits up to 30 s for its window. A longer wait or an active penalty fails with `POE2-RATE-LIMITED`; for a Search, that and HTTP 429 fall back to an L0 link (`rate_limited`).
- Each request times out after 20 s. Searches and fetches are never cached.

## Exit codes

`0` ok, including a degraded answer. `1` bad request: invalid option (`POE2-INVALID-ARGS`), a cookie flag (`POE2-COOKIE-LEAK-BLOCK`), a query that is not an object or fails the schema (`POE2-SCHEMA-TYPE`, `POE2-SCHEMA-INVARIANT`), a rate limit outside a Search (`POE2-RATE-LIMITED`), a transport failure (`POE2-IMPORT-ERROR`). `5` daemon fault (`POE2-DAEMON-ERROR`).
