# PoE2 Item Inspection & Crafting Solver (`pob2 item` / `pob2 craft`)

## 1. Equipment & Unique Database (`pob2 item`)
```powershell
# Inspect mod pool, open prefix/suffix slots, and PoE2 0.5.5+ legality
pob2 item inspect [--slot S | --text "<txt>" | --file f] [--base B] [--ilvl 82]

# Rank unique items for a slot (JSON output key: `results`)
pob2 item db --slot S [--sort CombinedDPS|TotalEHP] [--limit 15] [--no-sanctified]
```

## 2. PoE2 `0.5.5+` Crafting Solver (`pob2 craft`)
> **Flag Contract**: Crafting target mods use repeatable `--want` (v2 `plan-v2`/`next-v2` accept `--want`, `--flex`, or both; NEVER `--target`, which selects the daemon build slot `main`/`ref`).

```powershell
# Standalone base summary works via `--base` without clipboard text
pob2 craft inspect [--text "<txt>" | --file f | --base B [--ilvl 82]]

# Single-step hit probability or full outcome breakdown (supports --quality <0..40> --catalyst <tag> for Omen of Catalysing Exaltation)
pob2 craft odds --base "<Base>" --ilvl 82 (--want "T1 Spell Damage" [--want ...] | --outcomes) [--lever L] [--omen O] [--quality 20 --catalyst caster]

# Multi-step MDP crafting route from a base item (supports Buy-vs-Craft `--buy-price`)
pob2 craft plan --base "<Base>" --ilvl 82 --want "<mod>" [--want ...] [--base-cost 2] [--buy-price P] [--exclude X]

# Optimal next action on an existing rare/magic item (`--protect-existing` guards current keeper mods)
pob2 craft next (--text "<txt>" | --file f) --want "<mod>" [--want ...] [--protect-existing] [--buy-price P]

# Standalone Hypergraph SSP v2 solver (recommended default: 29-bit model with Catalysing/Greater Exalt, Abyss Mark isolation, per-side Whittling+Erasure, Omen of Light, Boss Omens, --open-prefix/--open-suffix, --magic-seed-buyout, smart flex --auto-target, and decision-tree missBranches)
pob2 craft plan-v2 --base "<Base>" --ilvl 82 [--auto-target --slot "<Slot>" [--target main]] [--want "<mod>"]... [--flex "[K:]<a|b>"]... [--open-prefix N] [--open-suffix N] [--base-cost N] [--compare-market [--base-rarity normal|magic|any]] [--buy-price P] [--fractured-buyout P [--fractured-target "<mod>"]] [--magic-seed-buyout P] [--jackpot] [--jackpot-resale <id>=<ex>] [--compare-v1]
pob2 craft plan-v2 --base "<Base>" --ilvl 82 --want "T2 maximum Life" --flex "2:T1 Fire Resistance|T1 Cold Resistance|T1 Lightning Resistance"
pob2 craft next-v2 (--text "<txt>" | --file f | --clipboard) [--want "<mod>"]... [--flex "[K:]<a|b>"]... [--open-prefix N] [--open-suffix N] [--base-cost N] [--compare-market [--base-rarity normal|magic|any]] [--buy-price P] [--fractured-buyout P [--fractured-target "<mod>"]] [--magic-seed-buyout P] [--jackpot] [--compare-v1]

# Custom playbook Monte Carlo verifier & stateful offline workbench emulator
pob2 craft verify-playbook (--file playbook.json | --text '<json>') [--sims 1000] [--seed 42] [--compare-v2]
pob2 craft emulate <start|hover|apply|inspect> [--session path] [--base "<Base>" --ilvl 82] [--lever L] [--omen O]... [--quality 20 --catalyst tag]
```

## 3. PoE2 `0.5.5+` Crafting Legality & Clipboard Guardrails
- **Tier Order & Currency Floors (`0.2.1+`)**:
  - `T1` is the **strongest** tier (`0.2.1+` convention).
  - Greater / Perfect orb minimum mod-level floors: Transmutation & Augmentation `55 / 70`; Regal, Exalted & Chaos `35 / 50`.
  - Orb of Alchemy accepts **Normal (white) items only** and upgrades directly to a 4-mod Rare.
- **Mod Slot Limits**:
  - Maximum **1 `Crafted` mod slot** per item; a **Fractured** mod still occupies that `Crafted` lock slot.
  - **`Desecrated`** mod is tracked independently (max 1).
- **Removed / Non-Existent PoE1 & Legacy Tools**:
  - Orb of Scouring, Orb of Alteration, Homogenising Omens, and Recombinator do **not** exist in PoE2 `0.5.5+`.
  - Respect `0.5.5+` resistance override lines and **`Sanctified` (`0.78x-1.22x`)** roll bounds.
- **Legacy `0.1` `stale-base` Warning**:
  - Bases carrying removed `0.1` prefixes (`Expert ...`, `Advanced ...`, e.g., `Expert Hexer's Robe`) emit a structured `stale-base` warning and must not be treated as live `0.5.5+`/`1.0` bases.
- **Tri-Realm Clipboard Parsing (`intl` / `tw` / `cn`)**:
  - CN/TW localized prefixes (`该装备的`, `此物品的`, `該裝備的`, `此裝備的`, `此物品的`) are normalized before tier matching, and numeric values determine exact `displayTier` / `modId`.
  - Localized Map Device Tablet bases (`INTL: Tablet` / `TW: 碑牌` / `CN: 石板`, e.g., `驱灵仪式石板`) and Sekhema Relic bases are supported natively; inspect tablet charge boundaries and strategies in `references/trade-and-tablets.md`.

## 4. Crafting Order & Reversibility (read `references/craft-playbook.md`)

> 做装先定序再动手：**先锁后做、先独占后共享、先可撤销后不可撤销**；50/50、神圣石、圣化/瓦永远放最后。

- **Desecration unveil pool**: without a boss omen (`Liege` / `Blackblooded` / `Sovereign`) the Well of Souls unveils 3 choices from **normal + desecrated mods** (`Omen of Abyssal Echoes` rerolls once and stacks with `Sinistral/Dextral Necromancy`); boss omens guarantee **1 of the 3 choices** comes from that boss's desecrated pool while the other 2 draw from the combined pool. `Omen of Light` + `Orb of Annulment` deterministically removes a missed desecrated mod (`100%`), making the bone loop reversible.
- **Quality window**: 40% jewellery quality needs `Essence of the Breach` (`+20% to Maximum Quality`) on the item while catalysts are applied; `Omen of Catalysing Exaltation` consumes all quality per use (`x(1 + 0.20 * quality)` weight boost for matching tags; use `--quality`/`--catalyst` on `craft odds`), so refill before each boosted attempt and apply the final quality tag last.
- **Whittling vs Erasure**: `Omen of Whittling` removes the **lowest required_level** mod (safe only while that mod is junk). It **stacks with** `Sinistral/Dextral Erasure` on the same Chaos Orb: Craft of Exile PoE 2 0.5.5.5 consumes both (`OmenOnChaosLowestLevelMod` is not mutually exclusive with `OmenOnChaosPrefix`/`Suffix`), skips fractured and off-side affixes, then removes the side's lowest required_level mod (equal levels are uniform), so the side choice is deterministic. Plain `Sinistral/Dextral Erasure` + Chaos also protects a completed opposite side (deterministic when the target side has only 1 removable mod).
- **Essence/Alloy vs crafted slot**: one `Crafted` mod per item — apply the guaranteed keeper (e.g. `Perfect Essence of the Mind`) last; incompatible or conflicting omens are rejected with `POE2-INVALID-ARGS`.
