// SPDX-License-Identifier: GPL-3.0-only
import { ownValue } from "@pob4agents/core";
export type Ground10RiskLevel = "HIGH" | "MEDIUM" | "LOW";
export type Ground10Surface = "S1" | "S2" | "S3";
export type GroundVerificationStatus = "verified_0_5_5" | "needs_review_1_0" | "verified_1_0";

export interface Ground10RiskMeta {
  readonly slug: string;
  readonly risk: Ground10RiskLevel;
  readonly surfaces: readonly Ground10Surface[];
  readonly driftReason: string;
  readonly dayOneCheck: string;
  readonly status: GroundVerificationStatus;
}

export type GroundRiskOverrideHook = (
  slug: string,
  base: Ground10RiskMeta | null,
) => Ground10RiskMeta | null;

type CompactRiskEntry = readonly [
  risk: Ground10RiskLevel,
  surfaces: readonly Ground10Surface[],
  driftReason: string,
  dayOneCheck: string,
];

const RAW_RISK_1_0_TABLE: Readonly<Record<string, CompactRiskEntry>> = {
  // HIGH (16)
  uncut_gems_and_jewellers_sockets: [
    "HIGH",
    ["S1"],
    "1.0 dynamic jewel sockets and gem socket/Vaal +1 progression require re-verification.",
    "pob2 skills --json; verify Bases/Gems socket rules",
  ],
  spirit_reservation_and_weapon_sets: [
    "HIGH",
    ["S2", "S3"],
    "Campaign +100 Spirit changes with Acts 5-6; verify WS1/WS2 independent reservation.",
    "pob2 spirit --json on dual weapon-set build",
  ],
  waystone_revives_portal_scaling: [
    "HIGH",
    ["S3"],
    "Waystone portal/revive scaling is core to the 1.0 endgame rework.",
    "Verify ModMap.lua portal scaling across 0/2/4/6-mod waystones",
  ],
  tablets_in_map_device_and_towers: [
    "HIGH",
    ["S3"],
    "Tablet placement (Map Device vs Towers) already flipped 0.3->0.5; highest 1.0 review priority.",
    "Verify 1.0 Map Device UI and AtlasUpgradeItem data",
  ],
  atlas_masters_and_pinnacles_0_5: [
    "HIGH",
    ["S3"],
    "Hardcodes 0.5 Atlas masters (Jado/Hilda/Doryani) and pinnacle lineup.",
    "Scan Data/Bosses.lua + WorldAreas.lua for 1.0 masters/pinnacles",
  ],
  crafting_tiered_basic_orbs_floors: [
    "HIGH",
    ["S3"],
    "Greater/Perfect orb ilvl floors (35/50 and 55/70) are direct targets of 1.0 crafting updates.",
    "pob2 craft odds --base <B> --ilvl 82 --lever 'Perfect Exalted Orb'",
  ],
  crafting_essences_vs_perfect_corrupted_essences: [
    "HIGH",
    ["S3"],
    "Essence tiers and Perfect/Corrupted essence behavior frequently shift across crafting patches.",
    "pob2 craft inspect --base <B>; verify essence & perfect_essence pools",
  ],
  crafting_verisium_alloys_and_runeforging_0_5: [
    "HIGH",
    ["S3"],
    "0.5 Verisium Alloys (13 alloys) and Runeforging recipes may be restructured in 1.0.",
    "Compare Data/ModRunes.lua and runeforge_recipes in 1.0",
  ],
  crafting_omens_sinistral_dextral_whittling_catalysing: [
    "HIGH",
    ["S3"],
    "Ritual Omen roster and Whittling lowest-ilvl target rules may shift in 1.0.",
    "pob2 craft next --file <f> --want <mod>; verify Omen list",
  ],
  crafting_abyssal_desecration_bones_and_well: [
    "HIGH",
    ["S3"],
    "0.5 Abyssal Desecration (Jawbone/Rib/Collarbone) core-game status is decided in 1.0.",
    "Check Data/ModVeiled.lua and base_items in 1.0",
  ],
  crafting_essence_of_the_abyss_mark_loop: [
    "HIGH",
    ["S3"],
    "0.5 league-specific Essence of the Abyss / Mark of the Abyssal Lord loop.",
    "Check desecrated source_pool in 1.0",
  ],
  crafting_liquid_emotions_jewel_crafting: [
    "HIGH",
    ["S1", "S3"],
    "Liquid Emotions on rare jewels interact with 1.0 jewel socket and crafting changes.",
    "Check liquid/Ancient source_pool on rare jewel inspect",
  ],
  druid_shapeshifting_and_talismans_0_4: [
    "HIGH",
    ["S2"],
    "1.0 new classes expand weapon/shapeshift tables; Talisman bases may be revised.",
    "Check Data/Bases for Talisman and new 1.0 weapon classes",
  ],
  classes_released_vs_1_0_upcoming: [
    "HIGH",
    ["S2"],
    "Hardcodes 0.5.5 8 classes / 23 ascendancies; immediately outdated when 1.0 classes ship.",
    "Scan TreeData/1_0/tree.lua classes and ascendancies dynamically",
  ],
  gold_economy_respec_gamble_async_trade: [
    "HIGH",
    ["S2", "S3"],
    "Gold respec curve and async trade fees shift with Acts 5-6 and endgame economy.",
    "Verify Data/Misc.lua goldRespecPrices in 1.0",
  ],
  crafting_single_crafted_mod_cap_0_5: [
    "HIGH",
    ["S3"],
    "0.5.0 max-1 Crafted mod & fractured slot occupation rule is a primary crafting balance lever.",
    "pob2 craft inspect on dual-crafted fixture in 1.0",
  ],
  // MEDIUM (24)
  quality_multiplicative_more: [
    "MEDIUM",
    ["S3"],
    "1% MORE quality structure is stable, though caps (20%/30%) may be tuned.",
    "Verify 20% quality DPS multiplier on weapon",
  ],
  base_crit_damage_bonus_100: [
    "MEDIUM",
    ["S3"],
    "+100% base crit bonus is a balance constant in Data/Misc.lua.",
    "Verify base_critical_hit_damage_bonus in Data/Misc.lua",
  ],
  support_gems_0_3_tiered_freedom: [
    "MEDIUM",
    ["S2", "S3"],
    "Multi-copy support gem and gemFamily rules may adjust in 1.0.",
    "Check gemFamily enforcement in pob2 skills --json",
  ],
  lineage_supports_endgame: [
    "MEDIUM",
    ["S3"],
    "Lineage support drop pools are tied to endgame content.",
    "Verify isLineage flags in Data/Gems.lua",
  ],
  meta_gems_energy_mechanics: [
    "MEDIUM",
    ["S3"],
    "Meta gem energy gain thresholds are frequently tuned.",
    "Check Meta gem Energy fields in pob2 skills",
  ],
  armour_formula_and_before_resistances: [
    "MEDIUM",
    ["S3"],
    "Armour 10x hit coefficient is a tunable formula constant.",
    "Verify Phys Max Hit mitigation curve in CalcDefence.lua",
  ],
  deflection_0_5_formula: [
    "MEDIUM",
    ["S3"],
    "Deflection (40% base / 95% cap) was reworked in 0.5 and may be retuned.",
    "Check BasePercentDamageDeflected in Data/Misc.lua",
  ],
  passive_block_cap_50_and_active_block: [
    "MEDIUM",
    ["S1", "S3"],
    "50% passive block cap and block notables may shift with 1.0 tree expansion.",
    "Check block cap and new tree notables in 1.0",
  ],
  grim_feast_minion_revival_rework: [
    "MEDIUM",
    ["S1", "S3"],
    "Grim Feast underwent repeated reworks since 0.2.",
    "Verify Grim Feast skill effect in 1.0 Data/Skills",
  ],
  keystone_mind_over_matter: [
    "MEDIUM",
    ["S3"],
    "MoM absorption ratio/penalties are balance-sensitive.",
    "Verify Mind Over Matter keystone stats in 1.0 tree",
  ],
  ignite_flammability_system: [
    "MEDIUM",
    ["S3"],
    "0.3+ Ignite Flammability system may receive numeric adjustments.",
    "Verify Flammability scaling in CalcOffence.lua",
  ],
  shock_chill_freeze_electrocute_thresholds: [
    "MEDIUM",
    ["S3"],
    "Ailment baseline magnitudes and thresholds are balance constants.",
    "Verify ailment thresholds in Data/Misc.lua",
  ],
  light_stun_vs_heavy_stun_mechanics: [
    "MEDIUM",
    ["S3"],
    "Light/Heavy stun 15% floor threshold is a tunable constant.",
    "Verify stun thresholds in CalcDefence.lua",
  ],
  charms_replace_utility_flasks: [
    "MEDIUM",
    ["S3"],
    "Charm charge economy and base types may expand in 1.0.",
    "Check Data/Bases/charm.lua in 1.0",
  ],
  crafting_tier_numbering_t1_is_best: [
    "MEDIUM",
    ["S3"],
    "T1-is-best display convention is stable, but family tier counts shift if new tiers are added.",
    "Verify displayTier vs internal rank on 1.0 mod pools",
  ],
  crafting_homogenising_and_recombinators_removed: [
    "MEDIUM",
    ["S3"],
    "Removed mechanics (except Scouring) could return in future patches.",
    "Verify patch notes for Homogenising/Recombinator status",
  ],
  crafting_fracturing_orb_4_mod_rule: [
    "MEDIUM",
    ["S3"],
    "4-mod minimum and Crafted-slot lock could be adjusted in crafting updates.",
    "Verify fracturing eligibility rules in 1.0",
  ],
  crafting_sanctification_and_corruption_finishers: [
    "MEDIUM",
    ["S3"],
    "Sanctification 0.78-1.22x roll range is a numeric balance parameter.",
    "Verify Sanctification multiplier bounds in 1.0",
  ],
  crafting_augment_sockets_overwrite_and_bonded: [
    "MEDIUM",
    ["S1", "S2"],
    "Overwrite behavior and Shaman Bonded gate may interact with 1.0 classes/sockets.",
    "Verify ModRunes.lua overwrite & Bonded rules",
  ],
  culling_strike_rarity_thresholds: [
    "MEDIUM",
    ["S3"],
    "35/20/10/5% rarity culling thresholds are numeric balance constants.",
    "Verify culling thresholds in 1.0",
  ],
  leech_one_second_and_40k_hit_cap: [
    "MEDIUM",
    ["S3"],
    "1s leech duration and 40k per-hit cap are numeric constants.",
    "Verify leech cap constants in CalcOffence.lua",
  ],
  vaal_temple_incursion_currencies_0_4: [
    "MEDIUM",
    ["S3"],
    "Vaal Temple / Incursion crafting orbs may shift drop sources or outcomes in 1.0.",
    "Verify Architect's Orb / Vaal Cultivation entries in 1.0",
  ],
  crafting_desecration_mixed_unveil_pool: [
    "MEDIUM",
    ["S3"],
    "Unomened desecration unveil pool (normal + desecrated) and boss-omen 1-of-3 guarantee may be retuned in 1.0.",
    "pob2 craft odds --base <B> --lever 'Ancient Collarbone' --omen omen_of_dextral_necromancy",
  ],
  crafting_jewellery_catalyst_quality_window: [
    "MEDIUM",
    ["S3"],
    "Catalyst quality caps (+20% Maximum Quality), the 40% ceiling and Catalysing-Omen weight boost/consumption are balance levers.",
    "Verify catalyst/quality rules and Essence of the Breach in 1.0",
  ],
  // LOW (13)
  damage_conversion_two_step: [
    "LOW",
    ["S3"],
    "Core PoE2 two-step post-conversion scaling architecture.",
    "Spot-check CalcOffence.lua conversion pass",
  ],
  gain_as_extra_scaling: [
    "LOW",
    ["S3"],
    "Core PoE2 single-hop gain-as-extra scaling rule.",
    "Spot-check new 1.0 gain-as-extra modifiers",
  ],
  attribute_inherent_bonuses: [
    "LOW",
    ["S2"],
    "Base Str/Dex/Int inherent bonuses are foundational rules.",
    "Verify Str/Dex/Int per-point bonuses in Data/Misc.lua",
  ],
  accuracy_distance_penalty: [
    "LOW",
    ["S3"],
    "20-90 unit ranged accuracy falloff is a core combat design rule.",
    "Check HitChance vs distance curve",
  ],
  evasion_spells_and_acrobatics: [
    "LOW",
    ["S3"],
    "Evasion working against spell projectiles is a core PoE2 rule.",
    "Verify Acrobatics penalty constant",
  ],
  energy_shield_chaos_2x_and_bleed_poison_bypass: [
    "LOW",
    ["S3"],
    "2x Chaos ES damage and bleed/poison bypass are core PoE2 identity rules.",
    "Verify CI vs non-CI chaos damage calculation",
  ],
  keystone_chaos_inoculation: [
    "LOW",
    ["S3"],
    "CI (1 Life + Chaos & Bleed immunity) is a foundational keystone.",
    "Verify CI Life=1 and immunities on diagnose",
  ],
  keystone_eldritch_battery: [
    "LOW",
    ["S3"],
    "EB ES->Mana conversion architecture is stable.",
    "Verify EB conversion ratio in 1.0 tree",
  ],
  keystone_glancing_blows: [
    "LOW",
    ["S3"],
    "Glancing Blows lucky deflection / unlucky evasion design is stable.",
    "Verify Glancing Blows text in 1.0 tree",
  ],
  keystone_avatar_of_fire: [
    "LOW",
    ["S3"],
    "75% conversion rate is a single stable keystone constant.",
    "Verify Avatar of Fire conversion %",
  ],
  crafting_no_scour_no_alteration_no_bench: [
    "LOW",
    ["S3"],
    "No Scouring/Alteration/Bench is core PoE2 crafting identity.",
    "Verify lever catalog contains no Scouring/Alteration",
  ],
  armour_and_shield_movement_speed_penalties: [
    "LOW",
    ["S3"],
    "Inherent body armour & shield move speed penalties are baseline item rules.",
    "Verify move penalty fields on Body Armour / Shield bases",
  ],
  resistances_cap_and_overcap_buffer: [
    "LOW",
    ["S3"],
    "75% cap + overcap buffer (never equalizing) is a stable defensive rule.",
    "Verify resistance audit policy on diagnose/fix-gaps",
  ],
  sorcery_ward_barrier_cap: [
    "MEDIUM",
    ["S3"],
    "GGG reduced Sorcery Ward's maximum barrier from 32,000 to 5,000 in 1.0.0.",
    "Check Sorcery Ward on a Witchhunter whose combined Armour and Evasion exceeds 16,667.",
  ],
  verglas_ice_crystal_extra_cold: [
    "MEDIUM",
    ["S3"],
    "PoB2 may add native Verglas crystal-life extra Cold modeling or GGG may tune the 2,000-life threshold.",
    "Verify Data/Skills/sup_int.lua SupportVerglasPlayer stat handling in PoB2",
  ],
  verisium_manifestations_unsimulated: [
    "MEDIUM",
    ["S3"],
    "PoB2 may add native Verisium Manifestations minion DPS and Runic Ward modeling.",
    "Verify Data/Skills/other.lua Verisium Manifestations simulation status",
  ],
  glacial_bolt_crystal_overlap_and_500ms_penalty: [
    "MEDIUM",
    ["S3"],
    "Ice crystal 500ms non-self penalty or multi-crystal overlap modeling may change in future patches.",
    "Verify Data/Skills/act_str.lua ice_crystals_damage_+%_final_for_first_500_ms_when_not_killed_by_self",
  ],
};

export function getGround10RiskMeta(
  slug: string,
  options: {
    readonly patchVerified?: string | undefined;
    readonly activeEnginePatch?: string | undefined;
    readonly hook?: GroundRiskOverrideHook | undefined;
  } = {},
): Ground10RiskMeta | null {
  const raw = ownValue(RAW_RISK_1_0_TABLE, slug);
  let meta: Ground10RiskMeta | null = null;
  if (raw !== undefined) {
    const [risk, surfaces, driftReason, dayOneCheck] = raw;
    const active = (options.activeEnginePatch ?? "").trim();
    const verified = (options.patchVerified ?? "0.5.5").trim();
    let status: GroundVerificationStatus = "verified_0_5_5";
    if (active.startsWith("1.")) {
      status = verified.startsWith("1.") ? "verified_1_0" : "needs_review_1_0";
    }
    meta = { slug, risk, surfaces, driftReason, dayOneCheck, status };
  }
  return options.hook !== undefined ? options.hook(slug, meta) : meta;
}

export const GROUND_1_0_RISK_SLUGS: readonly string[] = Object.keys(RAW_RISK_1_0_TABLE);

export function getGround10RiskSummary(): {
  readonly total: number;
  readonly high: number;
  readonly medium: number;
  readonly low: number;
} {
  let high = 0;
  let medium = 0;
  let low = 0;
  for (const entry of Object.values(RAW_RISK_1_0_TABLE)) {
    if (entry[0] === "HIGH") {
      high += 1;
    } else if (entry[0] === "MEDIUM") {
      medium += 1;
    } else {
      low += 1;
    }
  }
  return { total: high + medium + low, high, medium, low };
}
