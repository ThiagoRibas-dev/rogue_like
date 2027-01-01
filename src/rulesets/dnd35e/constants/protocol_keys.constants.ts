/**
 * @file Canonical Tier 2 D&D 3.5e Cartridge protocol key registries (`as const`), DR bypass normalization,
 * and typed tag builders. Never stores Tier 3 content IDs (Rule #21).
 */

/** Canonical bare Damage Reduction, hardness, and incorporeal bypass keys (SRD). */
export const DR_BYPASS_KEY = {
  Magic: 'magic',
  Silver: 'silver',
  ColdIron: 'cold_iron',
  Adamantine: 'adamantine',
  Good: 'good',
  Evil: 'evil',
  Lawful: 'lawful',
  Chaotic: 'chaotic',
  Epic: 'epic',
  Incorporeal: 'incorporeal',
  BrilliantEnergy: 'brilliant_energy',
  Hardness20: 'hardness_20',
  All: 'all',
  None: '-',
  Bludgeoning: 'bludgeoning',
  Piercing: 'piercing',
  Slashing: 'slashing'
} as const;

/** Union of canonical DR / hardness / incorporeal bypass keys. */
export type DrBypassKey = (typeof DR_BYPASS_KEY)[keyof typeof DR_BYPASS_KEY];

/** Immutable Set of every valid canonical `DrBypassKey` value for validator parity checks. */
export const VALID_DR_BYPASS_KEYS: ReadonlySet<string> = new Set<string>(Object.values(DR_BYPASS_KEY));

/** Canonical namespace prefix for item-level bypass tags (`bypass:magic`, `bypass:adamantine`, etc.). */
export const BYPASS_TAG_PREFIX = 'bypass:';

/** Canonical namespace prefix for special material tags (`material:silver`, etc.). */
export const MATERIAL_TAG_PREFIX = 'material:';

/**
 * Builds an item-namespaced bypass tag (e.g. `bypass:magic`, `bypass:adamantine`).
 * @param key Canonical bypass key.
 * @returns Namespaced `bypass:<key>` tag string.
 */
export function buildBypassTag(key: DrBypassKey): string {
  return `${BYPASS_TAG_PREFIX}${key}`;
}

/**
 * Normalizes any DR/material bypass tag (`'bypass:magic'`, `'material:adamantine'`,
 * `'alchemical_silver'`, or bare `'magic'`) to its canonical bare `DrBypassKey` string.
 * @param rawTag Raw tag or bypass key string.
 * @returns Normalized bare lowercase key string.
 */
export function normalizeBypassTag(rawTag: string): string {
  let normalized = rawTag.trim().toLowerCase();
  if (normalized.startsWith(BYPASS_TAG_PREFIX)) {
    normalized = normalized.slice(BYPASS_TAG_PREFIX.length);
  } else if (normalized.startsWith(MATERIAL_TAG_PREFIX)) {
    normalized = normalized.slice(MATERIAL_TAG_PREFIX.length);
  }
  if (normalized === 'alchemical_silver') return DR_BYPASS_KEY.Silver;
  return normalized;
}

/**
 * Checks whether `tags` satisfies `key` under canonical normalization (handling both bare and `bypass:` forms).
 * @param tags Attack or item bypass tags.
 * @param key Target `DrBypassKey` requirement.
 * @returns True if any entry in `tags` normalizes to `key`.
 */
export function hasBypassTag(tags: ReadonlyArray<string>, key: DrBypassKey): boolean {
  const target = normalizeBypassTag(key);
  for (const tag of tags) {
    if (normalizeBypassTag(tag) === target) return true;
  }
  return false;
}

/** Canonical D&D 3.5e semantic tag & hierarchical `sourcePath` namespace prefixes. */
export const DND35E_TAG_PREFIX = {
  Size: 'size:',
  Type: 'type:',
  Subtype: 'subtype:',
  Alignment: 'alignment:',
  Deity: 'deity:',
  DeityOffersDomain: 'deity_offers_domain:',
  DeityFavoredWeapon: 'deity_favored_weapon:',
  Armor: 'armor:',
  Load: 'load:',
  Feature: 'feature:',
  Domain: 'domain:',
  Feat: 'feat:',
  Weapon: 'weapon:',
  Wielding: 'wielding:',
  NaturalLimb: 'natural_limb:',
  NaturalLimbMagic: 'natural_limb_magic:',
  PoolActive: 'pool_active:',
  Pool: 'pool:',
  Effect: 'effect:',
  Ability: 'ability:',
  UnarmedDamageType: 'unarmed_damage_type:',
  Tradition: 'tradition:',
  Companion: 'companion:',
  CompanionAbility: 'companion_ability:',
  Relation: 'relation:',
  WeaponBypassPrefix: 'weapon_bypass:',
  UnarmedBypassPrefix: 'unarmed_bypass:',
  Form: 'form:',
  CritBypassImmunePrefix: 'crit_bypass_immune:',
  SneakBypassCritImmunePrefix: 'sneak_bypass_crit_immune:',
  AgeCategory: 'age_category:',
  AgeCategoryRank: 'age_category_rank:',
  SourceSpell: 'spell:',
  SourceItem: 'item:',
  SourceStatus: 'status:',
  School: 'school:',
  Immune: 'immune:'
} as const;

/** Canonical D&D 3.5e equipped armor weight category semantic tags. */
export const DND35E_ARMOR_TAG = {
  None: 'armor:none',
  Light: 'armor:light',
  Medium: 'armor:medium',
  Heavy: 'armor:heavy'
} as const;

/** Union of canonical D&D 3.5e armor category tags. */
export type DnD35ArmorTag = (typeof DND35E_ARMOR_TAG)[keyof typeof DND35E_ARMOR_TAG];

/** Canonical D&D 3.5e encumbrance load category semantic tags. */
export const DND35E_LOAD_TAG = {
  Light: 'load:light',
  Medium: 'load:medium',
  Heavy: 'load:heavy',
  Overloaded: 'load:overloaded'
} as const;

/** Union of canonical D&D 3.5e encumbrance load tags. */
export type DnD35LoadTag = (typeof DND35E_LOAD_TAG)[keyof typeof DND35E_LOAD_TAG];

/** Canonical D&D 3.5e creature type semantic tags (`type:*`). */
export const DND35E_CREATURE_TYPE_TAG = {
  Undead: 'type:undead',
  Construct: 'type:construct',
  Elemental: 'type:elemental',
  Outsider: 'type:outsider'
} as const;

/** Union of canonical D&D 3.5e creature type tags. */
export type DnD35CreatureTypeTag = (typeof DND35E_CREATURE_TYPE_TAG)[keyof typeof DND35E_CREATURE_TYPE_TAG];

/** Canonical D&D 3.5e creature subtype semantic tags (`subtype:*`). */
export const DND35E_SUBTYPE_TAG = {
  Incorporeal: 'subtype:incorporeal',
  Psionic: 'subtype:psionic',
  Native: 'subtype:native',
  Augmented: 'subtype:augmented',
  Good: 'subtype:good',
  Evil: 'subtype:evil',
  Lawful: 'subtype:lawful',
  Chaotic: 'subtype:chaotic',
  Cold: 'subtype:cold',
  Fire: 'subtype:fire',
  Shapechanger: 'subtype:shapechanger',
  Swarm: 'subtype:swarm'
} as const;

/** Union of canonical D&D 3.5e creature subtype tags. */
export type DnD35SubtypeTag = (typeof DND35E_SUBTYPE_TAG)[keyof typeof DND35E_SUBTYPE_TAG];

/** Canonical D&D 3.5e engine-evaluated class feature semantic tags (`feature:*`). */
export const DND35E_FEATURE_TAG = {
  Prefix: 'feature:',
  ClassSelectionPrefix: 'class_selection:',
  ClassFeatureChoicePrefix: 'class_feature_choice:',
  FreeSkillUsePrefix: 'free_skill:',
  OpportunistUseKey: 'opportunist',
  OpportunistActionTag: 'action:opportunist_aoo',
  PoisonUse: 'feature:poison_use',
  Evasion: 'feature:evasion',
  ImprovedEvasion: 'feature:improved_evasion',
  UncannyDodge: 'feature:uncanny_dodge',
  ImprovedUncannyDodge: 'feature:improved_uncanny_dodge',
  DungeonCrasher: 'feature:dungeon_crasher',
  ChargingSmite: 'feature:charging_smite',
  PenetratingStrike: 'feature:penetrating_strike',
  DistractingAttack: 'feature:distracting_attack',
  SneakAttackPrefix: 'feature:sneak_attack_',
  FavoredEnemy: 'feature:favored_enemy',
  DivineGrace: 'feature:divine_grace'
} as const;

/** Union of canonical D&D 3.5e class feature tags. */
export type DnD35FeatureTag = (typeof DND35E_FEATURE_TAG)[keyof typeof DND35E_FEATURE_TAG];

/** Canonical D&D 3.5e active combat status semantic tags (`status:*`). */
export const DND35E_STATUS_TAG = {
  RageActive: 'status:rage_active',
  WhirlingFrenzyActive: 'status:whirling_frenzy_active',
  PoolWhirlingFrenzyActive: 'status:pool_whirling_frenzy_active',
  DecisiveStrikeAooActive: 'status:decisive_strike_aoo_active',
  DistractedFlanked: 'status:distracted_flanked',
  Undispellable: 'effect:undispellable',
  CurseUndispellable: 'curse:undispellable',
  Curse: 'curse',
  EtherealWallPassage: 'ethereal_wall_passage',
  SenseSeeInvisibility: 'senses:see_invisibility',
  SenseTrueSeeing: 'senses:true_seeing',
  IncomingDamageRiderTag: 'incoming_damage_rider',
  ConditionBlinded: 'condition:blinded',
  ConditionInvisible: 'condition:invisible',
  Invisible: 'invisible',
  ConditionIncorporeal: 'condition:incorporeal',
  EffectMentalControl: 'effect:mental_control',
  EffectPossession: 'effect:possession',
  ShieldOtherSplitDamageTag: 'shield_other_split',
  OriginSummoned: 'origin:summoned'
} as const;

/** Union of canonical D&D 3.5e combat status tags. */
export type DnD35StatusTag = (typeof DND35E_STATUS_TAG)[keyof typeof DND35E_STATUS_TAG];

/** Canonical D&D 3.5e alignment axis semantic tags. */
/** Canonical `proficiency:*` semantic tags granted by proficiency feats/classes (legacy aliases kept for old saves). */
export const DND35E_PROFICIENCY_TAG = {
  Prefix: 'proficiency:',
  WeaponPrefix: 'proficiency:weapon:',
  Simple: 'proficiency:simple',
  Martial: 'proficiency:martial',
  Exotic: 'proficiency:exotic',
  WeaponSimple: 'proficiency:weapon:simple',
  WeaponMartial: 'proficiency:weapon:martial',
  WeaponExotic: 'proficiency:weapon:exotic',
  ArmorLight: 'proficiency:armor:light',
  ArmorMedium: 'proficiency:armor:medium',
  ArmorHeavy: 'proficiency:armor:heavy',
  LegacyArmorLight: 'proficiency:armor_light',
  LegacyArmorMedium: 'proficiency:armor_medium',
  LegacyArmorHeavy: 'proficiency:armor_heavy',
  ShieldAny: 'proficiency:shield:any',
  ShieldTower: 'proficiency:shield:tower',
  LegacyShield: 'proficiency:shield',
  LegacyShields: 'proficiency:shields',
  LegacyTowerShield: 'proficiency:tower_shield'
} as const;

export const DND35E_ALIGNMENT_TAG = {
  Lawful: 'alignment:lawful',
  Chaotic: 'alignment:chaotic',
  Good: 'alignment:good',
  Evil: 'alignment:evil',
  Neutral: 'alignment:neutral',
  LawfulGood: 'alignment:LG',
  NeutralGood: 'alignment:NG',
  ChaoticGood: 'alignment:CG',
  LawfulNeutral: 'alignment:LN',
  TrueNeutral: 'alignment:N',
  ChaoticNeutral: 'alignment:CN',
  LawfulEvil: 'alignment:LE',
  NeutralEvil: 'alignment:NE',
  ChaoticEvil: 'alignment:CE'
} as const;

/** Union of canonical D&D 3.5e alignment axis tags. */
export type DnD35AlignmentTag = (typeof DND35E_ALIGNMENT_TAG)[keyof typeof DND35E_ALIGNMENT_TAG];

/** Canonical D&D 3.5e wielding-state semantic tags. */
export const DND35E_WIELDING_TAG = {
  TwoWeapons: 'wielding:two_weapons',
  DeityFavoredWeapon: 'wielding:deity_favored_weapon',
  WieldingMonkWeapon: 'wielding:monk_weapon',
  MagicWeapon: 'weapon:magic'
} as const;

/** Canonical natural weapon limb constants for Magic Fang & per-limb overlays. */
export const DND35E_NATURAL_LIMB_KEY = {
  All: 'all',
  UnarmedStrike: 'unarmed_strike',
  TagAll: 'natural_limb:all',
  MagicAll: 'natural_limb_magic:all'
} as const;

/** Canonical engine-evaluated D&D 3.5e mechanical trait tags (`trait:*`). */
export const DND35E_TRAIT_TAG = {
  Literate: 'trait:literate',
  Sleep2hFullRest: 'trait:sleep_2h_full_rest',
  SleepWithoutArmorFatigue: 'trait:sleep_without_armor_fatigue',
  UnencumberedSpeed: 'trait:unencumbered_speed',
  SingleActionsOnly: 'trait:single_actions_only',
  Pounce: 'trait:pounce',
  Stability: 'trait:stability',
  Invisible: 'trait:invisible',
  Blurred: 'trait:blurred',
  LowLightVision: 'trait:low_light_vision',
  Darkvision: 'trait:darkvision',
  SeeInDarkness: 'trait:see_in_darkness',
  NoBreathe: 'trait:no_breathe',
  Tremorsense: 'trait:tremorsense',
  Scent: 'trait:scent',
  HideInPlainSight: 'trait:hide_in_plain_sight',
  HideInPlainSightNatural: 'trait:hide_in_plain_sight_natural',
  AllAroundVision: 'trait:all_around_vision',
  ImmuneFlanking: 'trait:immune_flanking',
  ImprovedUncannyDodge: 'trait:improved_uncanny_dodge',
  FlankAlone: 'trait:flank_alone',
  OffsetFlanking: 'trait:offset_flanking',
  IslandOfBlades: 'trait:island_of_blades',
  AdaptableFlanker: 'trait:adaptable_flanker',
  Incorporeal: 'trait:incorporeal',
  FillsSpace: 'trait:fills_space',
  LightBlindness: 'trait:light_blindness',
  BalanceUncannyFlatFooted: 'trait:balance_uncanny_flat_footed',
  ChargeIgnoresDifficultTerrain: 'trait:charge_ignores_difficult_terrain',
  SpecialAttack: 'trait:special_attack',
  MightyRage: 'trait:mighty_rage',
  GreaterRage: 'trait:greater_rage',
  MightyWhirlingFrenzy: 'trait:mighty_whirling_frenzy',
  GreaterWhirlingFrenzy: 'trait:greater_whirling_frenzy',
  ChargingSmite: 'trait:charging_smite',
  PenetratingStrike: 'trait:penetrating_strike',
  DistractingAttack: 'trait:distracting_attack',
  DungeonCrasher1: 'trait:dungeon_crasher_1',
  DungeonCrasher2: 'trait:dungeon_crasher_2',
  NoProvokeMovementAoo: 'trait:no_provoke_movement_aoo',
  NonCombatant: 'trait:non_combatant',
  ShifterShifted: 'trait:shifter_shifted',
  WaterBreathing: 'trait:water_breathing',
  Cloudwalking: 'trait:cloudwalking',
  Icewalking: 'trait:icewalking',
  Immovable: 'trait:immovable',
  AuraOfCalm: 'trait:aura_of_calm',
  TumbleAcrobaticDefense: 'trait:tumble_acrobatic_defense',
  LightSensitivity: 'trait:light_sensitivity',
  MetamagicSpecialist: 'trait:metamagic_specialist',
  ImprovedCounterspell: 'trait:improved_counterspell',
  NaturallyPsionic: 'trait:naturally_psionic',
  ConstructBonusHp: 'trait:construct_bonus_hp',
  BardicKnack: 'trait:bardic_knack',
  BreathWeapon: 'trait:breath_weapon',
  CastInWildShape: 'trait:cast_in_wild_shape',
  DruidicAvenger: 'trait:druidic_avenger',
  EndureElements: 'trait:endure_elements',
  FastMovement: 'trait:fast_movement',
  FeatherFall: 'trait:feather_fall',
  FraternalOath: 'trait:fraternal_oath',
  FreedomOfMovement: 'trait:freedom_of_movement',
  GreaterSustenance: 'trait:greater_sustenance',
  HealingHymn: 'trait:healing_hymn',
  Illiterate: 'trait:illiterate',
  MagicCircleAgainstEvil: 'trait:magic_circle_against_evil',
  Metalsense: 'trait:metalsense',
  MindShielding: 'trait:mind_shielding',
  NightFlier: 'trait:night_flier',
  NimbusOfLight: 'trait:nimbus_of_light',
  NoFoodOrWaterNeeded: 'trait:no_food_or_water_needed',
  RegenerationVop: 'trait:regeneration_vop',
  RetrieveMoveNoAoo: 'trait:retrieve_move_no_aoo',
  Sanctified: 'trait:sanctified',
  Shapeshift: 'trait:shapeshift',
  ShapeshiftActive: 'trait:shapeshift_active',
  Sightless: 'trait:sightless',
  SpeakWithRavens: 'trait:speak_with_ravens',
  SunlightVulnerability: 'trait:sunlight_vulnerability',
  Sustenance: 'trait:sustenance',
  Tongues: 'trait:tongues',
  Track: 'trait:track',
  TrueSeeing: 'trait:true_seeing',
  WalkOnAir: 'trait:walk_on_air',
  UnarmedStrikeArmed: 'trait:unarmed_strike_armed',
  PoisonUse: 'trait:poison_use',
  Trapfinding: 'trait:trapfinding',
  ImprovedEvasion: 'trait:improved_evasion',
  SlipperyMind: 'trait:slippery_mind',
  EatAnyOrganicMatter: 'trait:eat_any_organic_matter',
  SavvyRogueCrippling: 'trait:savvy_rogue_crippling',
  TaintImmunity: 'trait:taint_immunity',
  TaintUseChaThresholds: 'trait:taint_use_cha_thresholds',
  SleepInMediumArmorNoFatigue: 'trait:sleep_in_medium_armor_no_fatigue',
  DoubleNaturalHealing: 'trait:double_natural_healing',
  NegateBleed: 'trait:negate_bleed',
  ReadMagic: 'trait:read_magic',
  ProtectedFromGasAndVacuum: 'trait:protected_from_gas_and_vacuum',
  HeatEnduranceLevel3: 'trait:heat_endurance_level_3',
  TracklessSoftStep: 'trait:trackless_soft_step',
  IgnoreRapidShotPenalty: 'trait:ignore_rapid_shot_penalty',
  Breathless: 'trait:breathless',
  ImprovedStonecunning: 'trait:improved_stonecunning',
  NaturalSwimmer: 'trait:natural_swimmer',
  HoldBreath: 'trait:hold_breath',
  ColdEndurance: 'trait:cold_endurance',
  Icecunning: 'trait:icecunning',
  HeatEndurance: 'trait:heat_endurance',
  NaturalClimber: 'trait:natural_climber',
  DexToClimb: 'trait:dex_to_climb',
  AltitudeAdaptation: 'trait:altitude_adaptation',
  TirelessRage: 'trait:tireless_rage',
  CamouflageNatural: 'trait:camouflage_natural',
  TracklessStep: 'trait:trackless_step',
  SwiftTracker: 'trait:swift_tracker',
  BardicKnowledge: 'trait:bardic_knowledge',
  Telepathy: 'trait:telepathy',
  Speech: 'trait:speech',
  ManipulativeHands: 'trait:manipulative_hands',
  EnvironmentalAdapted: 'trait:environmental_adapted',
  ChangeSizeEligible: 'trait:change_size_eligible',
  AdjacentAlly: 'adjacent:ally',
  EvasionBreathWeapons: 'trait:evasion_breath_weapons'
} as const;

/** Union of canonical engine-evaluated D&D 3.5e mechanical trait tags. */
export type DnD35TraitTag = (typeof DND35E_TRAIT_TAG)[keyof typeof DND35E_TRAIT_TAG];

/** Canonical D&D 3.5e contextual combat, stance, and casting tradition effect tags. */
export const DND35E_COMBAT_EFFECT_TAG = {
  AooMovement: 'aoo:movement',
  AttackAoo: 'attack:aoo',
  Ranged: 'ranged',
  AttackRanged: 'attack:ranged',
  WeaponRanged: 'weapon:ranged',
  StanceRapidShot: 'stance:rapid_shot',
  BucklerOffhandSuppressed: 'buckler_offhand_suppressed',
  ShieldBashAcSuppressed: 'shield_bash_ac_suppressed',
  HasteActive: 'haste_active',
  TraditionArcane: 'tradition:arcane',
  TraditionDivine: 'tradition:divine',
  SelfBalancing: 'self:balancing',
  AttackerIsStatusSource: 'attacker:is_status_source'
} as const;

/** Union of canonical D&D 3.5e combat/tradition effect tags. */
export type DnD35CombatEffectTag = (typeof DND35E_COMBAT_EFFECT_TAG)[keyof typeof DND35E_COMBAT_EFFECT_TAG];

/** Immutable Set of every valid canonical armor category tag for validator parity checks. */
export const VALID_DND35E_ARMOR_TAGS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_ARMOR_TAG));

/** Immutable Set of every valid canonical encumbrance load tag for validator parity checks. */
export const VALID_DND35E_LOAD_TAGS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_LOAD_TAG));

/** Immutable Set of every valid canonical alignment tag for validator parity checks. */
export const VALID_DND35E_ALIGNMENT_TAGS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_ALIGNMENT_TAG));

/** Immutable Set of every valid canonical mechanical trait tag for validator parity checks. */
export const VALID_DND35E_TRAIT_TAGS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_TRAIT_TAG));

/** Canonical D&D 3.5e cross-class scaling pool identifiers (`scalingPools`). */
export const DND35E_SCALING_POOL_KEY = {
  TurnUndeadEffectiveLevel: 'turn_undead_effective_level',
  LegacyTurnUndeadLevel: 'turn_undead_level',
  SmiteEvilDamageLevel: 'smite_evil_damage_level',
  SneakAttackDice: 'sneak_attack_dice',
  WildShapeLevel: 'wild_shape_level',
  AnimalCompanionEffectiveLevel: 'animal_companion_effective_level',
  FamiliarMasterEffectiveLevel: 'familiar_master_effective_level',
  HarrierEffectiveLevel: 'harrier_effective_level',
  WildEmpathyEffectiveLevel: 'wild_empathy_effective_level',
  StunningFistFullLevel: 'stunning_fist_full_progression_level'
} as const;

/** Union of canonical D&D 3.5e scaling pool keys. */
export type DnD35ScalingPoolKey = (typeof DND35E_SCALING_POOL_KEY)[keyof typeof DND35E_SCALING_POOL_KEY];

/** Canonical D&D 3.5e resource-pool capability tags (`pool:*`). */
export const DND35E_POOL_TAG = {
  TurnUndeadEquivalent: 'pool:turn_undead_equivalent',
  WildShape: 'pool:wild_shape',
  BardicMusic: 'pool:bardic_music',
  LuckReroll: 'pool:luck_reroll',
  SpellLikeAbility: 'pool:spell_like_ability',
  PoolActionTurning: 'pool_action:turning'
} as const;

/** Canonical D&D 3.5e semantic ability family and companion-ability tags. */
export const DND35E_ABILITY_TAG = {
  EffectSmite: 'effect:smite',
  AbilitySmite: 'ability:smite',
  EffectChannelSpell: 'effect:channel_spell',
  AbilityChannelSpell: 'ability:channel_spell',
  EffectRemoveNegativeLevel: 'effect:remove_negative_level',
  CompanionHarry: 'companion_ability:harry',
  CompanionBaffle: 'companion_ability:baffle',
  CompanionFalter: 'companion_ability:falter',
  CompanionChannelSpell: 'companion_ability:channel_spell',
  CompanionSightLink: 'companion_ability:sight_link'
} as const;

/** Canonical D&D 3.5e declarative `RuleOverride` keys (`ruleKey`). */
export const DND35E_RULE_KEY = {
  AddShieldBonusToTouchAc: 'add_shield_bonus_to_touch_ac',
  NegativeLevelGraceMinutesPerCon: 'negative_level_grace_minutes_per_con',
  NoProvokeMovementAoo: 'no_provoke_movement_aoo',
  RapidSpontaneousDomainCasting: 'rapid_spontaneous_domain_casting',
  AttackAbilityOverride: 'attack_ability_override',
  DamageAbilityOverride: 'damage_ability_override',
  LightIlluminationMultiplier: 'light_illumination_multiplier',
  MettleFortWillNegate: 'mettle_fort_will_negate',
  SplitChakra: 'split_chakra',
  SuppressHpDeathThreshold: 'suppress_hp_death_threshold',
  ActWhileNegativeHp: 'act_while_negative_hp',
  AutoStabilizeNegativeHp: 'auto_stabilize_negative_hp',
  HalvesWeaponDamage: 'halves_weapon_damage',
  ReflectsTargetedSpells: 'reflects_targeted_spells',
  IgnoreSnowIceDifficultTerrain: 'ignore_difficult_terrain:snow_ice',
  FreezeAgingPenalties: 'freeze_aging_penalties',
  ImmuneMagicalAging: 'immune_magical_aging',
  NegateBleed: 'negate_bleed',
  IgnoreMaterialCostGpThreshold: 'ignore_material_cost_gp_threshold',
  ImmuneConcentrationLoss: 'immune_concentration_loss',
  ImmediateVoluntarySrToggle: 'immediate_voluntary_sr_toggle',
  WandExtraChargeClBonus: 'wand_extra_charge_cl_bonus',
  ResidualMagicClCarry: 'residual_magic_cl_carry',
  QuickenedPlanarTransit: 'quickened_planar_transit',
  DenyHealingSubschool: 'deny_healing_subschool',
  BonusAooFromDex: 'bonus_aoo_from_dex',
  AooWhileFlatFooted: 'aoo_while_flat_footed',
  UnarmedStrikeArmed: 'unarmed_strike_armed',
  CounterspellSameSchoolHigherLevel: 'counterspell_same_school_higher_level',
  SpontaneousMetamagicNoTimeIncrease: 'spontaneous_metamagic_no_time_increase',
  SafePoisonApplication: 'safe_poison_application',
  Trapfinding: 'trapfinding',
  AllowTake10UnderStress: 'allow_take10_under_stress',
  DefensiveRollInterception: 'defensive_roll_interception',
  OpportunityStrikeOnAllyHit: 'opportunist_aoo_on_ally_hit',
  IgnoreSkillSizePenaltyHide: 'ignore_skill_size_penalty:hide',
  WeaponDamageAbilityDex: 'weapon_damage_ability_dex',
  TaintImmunity: 'taint_immunity',
  TaintUseChaThresholds: 'taint_use_cha_thresholds',
  TwoBladedMindBlade: 'two_bladed_mind_blade',
  FreeDrawManifestedWeapon: 'free_draw_manifested_weapon',
  AllowTake10ManifesterLevelCheck: 'allow_take10_manifester_level_check',
  BabEqualsCharacterLevel: 'bab_equals_character_level',
  SaveAbilityOverrideFort: 'save_ability_override:fort',
  SaveAbilityOverrideRef: 'save_ability_override:ref',
  SaveAbilityOverrideWill: 'save_ability_override:will',
  RetainBucklerShieldAcOnOffhand: 'retain_buckler_shield_ac_on_offhand',
  IgnoreRapidShotPenalty: 'ignore_rapid_shot_penalty',
  ProvokePostStrikeAoo: 'provoke_post_strike_aoo',
  SubstituteWillForPsionicSaves: 'substitute_will_for_psionic_saves',
  FlyInMediumArmorOrLoad: 'fly_in_medium_armor_or_load',
  SwimSpeedStepUp: 'swim_speed_step_up',
  IgnoreAsfLightArmor: 'ignore_asf_light_armor',
  IgnoreAsfMediumArmor: 'ignore_asf_medium_armor',
  IgnoreAsfHeavyArmor: 'ignore_asf_heavy_armor',
  IgnoreAsfLightShield: 'ignore_asf_light_shield',
  IgnoreAsfHeavyShield: 'ignore_asf_heavy_shield',
  IgnoreMediumArmorSpeedPenalty: 'ignore_medium_armor_speed_penalty',
  NoRangedAoo: 'no_provoke_ranged_aoo',
  HalveCoverAcBonus: 'halve_cover_ac_bonus',
  RangedPrecisionRangeFt: 'ranged_precision_range_ft',
  ImmuneToSingleTargetSpells: 'immune_to_single_target_spells',
  PreventNaturalAbilityHealing: 'prevent_natural_ability_healing',
  PreventMagicalAbilityHealing: 'prevent_magical_ability_healing',
  AutoSucceedMoveSilently: 'auto_succeed_move_silently',
  MagicItemEffectiveCasterClass: 'magic_item_effective_caster_class',
  AutoEscapeGrappleAndPins: 'auto_escape_grapple_and_pins',
  DomainLevelUsesCharacterLevel: 'domain_level_uses_character_level',
  IgnoreNaturalUndergrowthDifficultTerrain: 'ignore_difficult_terrain:natural_undergrowth',
  IgnoreAllDifficultTerrain: 'ignore_difficult_terrain:all',
  MovementSpeedFromLandPrefix: 'movement_speed_from_land:',
  MovementSpeedFixedPrefix: 'movement_speed_fixed:',
  FlySpeedFromLandMultiplier: 'movement_speed_from_land:fly',
  SwimSpeedFromLandMultiplier: 'movement_speed_from_land:swim',
  ClimbSpeedFromLandMultiplier: 'movement_speed_from_land:climb',
  BurrowSpeedFromLandMultiplier: 'movement_speed_from_land:burrow',
  LandSpeedFixed: 'movement_speed_fixed:land',
  FlySpeedFixed: 'movement_speed_fixed:fly',
  SwimSpeedFixed: 'movement_speed_fixed:swim',
  ClimbSpeedFixed: 'movement_speed_fixed:climb',
  BurrowSpeedFixed: 'movement_speed_fixed:burrow',
  ImmuneEnvironmentalHeatCold: 'immune_environmental_heat_cold',
  UnlimitedAoO: 'unlimited_aoo',
  FarShotRangeMultiplier: 'far_shot_range_multiplier',
  DeflectRangedOncePerRound: 'deflect_ranged_once_per_round',
  RetainShieldAcOnBash: 'retain_shield_ac_on_bash',
  UnarmedStrikeLethal: 'unarmed_strike_lethal',
  DisarmNoAoo: 'disarm_no_aoo',
  DisarmNoCounter: 'disarm_no_counter',
  FeintAsMoveAction: 'feint_as_move_action',
  OverrunTargetCannotAvoid: 'overrun_target_cannot_avoid',
  SunderNoAoo: 'sunder_no_aoo',
  TripNoAoo: 'trip_no_aoo',
  TripFollowupMeleeAttack: 'trip_followup_melee_attack',
  AwesomeBlowManeuver: 'awesome_blow_maneuver',
  FlyHoverInPlace: 'fly_hover_in_place',
  FlybySplitMoveStandard: 'flyby_split_move_standard',
  BullRushNoAoo: 'bull_rush_no_aoo',
  GrappleNoAoo: 'grapple_no_aoo',
  AllowCastingInWildShape: 'allow_casting_in_wild_shape',
  MountedArcheryHalvePenalty: 'mounted_archery_halve_penalty',
  RideByAttackCharge: 'ride_by_attack_charge',
  SpiritedChargeMultiplier: 'spirited_charge_multiplier',
  MountedTrampleOverrun: 'mounted_trample_overrun',
  ManyshotStandardVolley: 'manyshot_standard_volley',
  RapidReloadCrossbow: 'rapid_reload_crossbow',
  ShotOnTheRunSplitMove: 'shot_on_the_run_split_move',
  SnatchDeflectedArrow: 'snatch_deflected_arrow',
  DrawWeaponFreeAction: 'draw_weapon_free_action',
  RunSpeedMultiplier: 'run_speed_multiplier',
  SpringAttackSplitMove: 'spring_attack_split_move',
  WhirlwindFullAttack: 'whirlwind_full_attack',
  StunningFistAttack: 'stunning_fist_attack',
  SnatchImprovedGrab: 'snatch_improved_grab',
  FlyWingoverTurn: 'fly_wingover_turn',
  CanAttack: 'can_attack',
  CanMove: 'can_move',
  ConfusedBehavior: 'confused_behavior',
  MindControlled: 'mind_controlled',
  StaggeredToSingleAction: 'staggered_to_single_action',
  HalveMovementSpeed: 'halve_movement_speed',
  /** @deprecated Prefer directional `SuppressTargetInvisibility` or observer `SeeInvisibilityActive`. */
  NegateInvisibilityConcealment: 'negate_invisibility_concealment',
  SeeInvisibilityActive: 'see_invisibility_active',
  PierceMagicalConcealment: 'pierce_magical_concealment',
  PierceNaturalConcealment: 'pierce_natural_concealment',
  SuppressTargetInvisibility: 'suppress_target_invisibility',
  SuppressTargetMagicalConcealment: 'suppress_target_magical_concealment',
  SuppressTargetDarknessConcealment: 'suppress_target_darkness_concealment',
  Invisible: 'invisible',
  PhaseDoorActive: 'phase_door_active',
  NeverFlatFooted: 'never_flat_footed',
  SplitDamageWithCaster: 'split_damage_with_caster',
  FiveFootStepProvokesAoo: 'five_foot_step_provokes_aoo',
  ExplodingMaxDamageDice: 'exploding_max_damage_dice',
  LethalSaveSurviveAt1Hp: 'lethal_save_survive_at_1hp',
  SuppressFullAttack: 'suppress_full_attack',
  PsionicZeroPpCost: 'psionic_zero_pp_cost',
  CannotRun: 'cannot_run',
  IgnoreStealthSpeedPenalty: 'ignore_stealth_speed_penalty',
  SuppressMoveAction: 'suppress_move_action',
  SuppressStandardAction: 'suppress_standard_action',
  AlwaysRunningJump: 'always_running_jump',
  KnownPersonalTruename: 'known_personal_truename',
  SpeakUntoTheMasses: 'speak_unto_the_masses',
  IgnoreGrappledAttackPenalty: 'ignore_grappled_attack_penalty',
  GrappleAllowOneHandedWeapon: 'grapple_allow_one_handed_weapon',
  ProvokesAooOnAttackOtherThanSource: 'provokes_aoo_on_attack_other_than_source',
  OffhandFullStrDamage: 'offhand_full_str_damage',
  TwfPenaltyReduction: 'twf_penalty_reduction',
  IgnoreAllDr: 'ignore_all_dr',
  SelfBlindCounterBlind: 'self_blind_counter_blind',
  ThrowMeleeWeaponsAsThrown: 'throw_melee_weapons_as_thrown',
  TreatThrownAsMelee: 'treat_thrown_as_melee',
  ImmediateThrownReturn: 'immediate_thrown_return',
  AllowThrownDisciplineStrikes: 'allow_thrown_discipline_strikes',
  IgnoreArmorForUncannyDodge: 'ignore_armor_for_uncanny_dodge',
  IgnoreAcpSkills: 'ignore_acp_skills',
  AllowUntrainedSkillPrefixes: 'allow_untrained_skill_prefixes',
  SkillFloorByClassLevel: 'skill_floor_by_class_level',
  ExploitVestigeBonusSlot: 'exploit_vestige_bonus_slot',
  InnateCounterspellAnySlot: 'innate_counterspell_any_slot',
  CounterspellRetainHalfSlot: 'counterspell_retain_half_slot',
  DispelCaptureClBonus: 'dispel_capture_cl_bonus',
  CounterspellGrantSpellImmunity: 'counterspell_grant_spell_immunity',
  AutoSucceedPatronBinding: 'auto_succeed_patron_binding',
  RapidPactMaking: 'rapid_pact_making',
  EternalBondage: 'eternal_bondage',
  PerfectMeldshaperMaxEssentia: 'perfect_meldshaper_max_essentia',
  TotemChakraBindUnlocked: 'totem_chakra_bind_unlocked'
} as const;

/** Canonical D&D 3.5e actor ground/terrain occupation semantic tags (`terrain:*`). */
export const DND35E_TERRAIN_TAG = {
  SolidGround: 'terrain:solid_ground',
  Airborne: 'terrain:airborne',
  Swimming: 'terrain:swimming',
  Difficult: 'terrain:difficult'
} as const;

/** Canonical D&D 3.5e Tome of Battle stance, deck, and combat status constants. */
export const DND35E_MANEUVER_KEY = {
  StanceGroupMartial: 'martial_stance',
  StanceGroupSteelyResolveHeal: 'steely_resolve_heal_priority',
  HealPriorityHpFirst: 'hp_first',
  HealPriorityBufferFirst: 'buffer_first',
  EffectPrefixManeuver: 'maneuver:',
  EffectPrefixRecoverDeck: 'recover_deck:',
  EffectPrefixRecoverManeuver: 'recover_maneuver:',
  CounterStanceTargetSetting: 'counter_stance_target_id',
  StandaloneStudyDeckId: 'martial_study_standalone',
  DamageTagDelayedDrain: 'delayed_drain',
  StatusSuppressAoO: 'doused_no_aoo',
  StatusFlatFootedUntilTurnStart: 'flat_footed_until_turn_start',
  MaxConcurrentMartialStancesStat: 'max_concurrent_martial_stances',
  RuleDualBoostExtraSwiftBoost: 'dual_boost_extra_swift_boost',
  RuleDualStanceRequireDistinctDisciplines: 'dual_stance_require_distinct_disciplines',
  RuleCounterAllowsFreeStanceChange: 'counter_allows_free_stance_change',
  RuleAdaptiveStyleRefreshAll: 'adaptive_style_full_round_refresh_all',
  StatusDualBoostActive: 'dual_boost_active',
  StatusDualStanceActive: 'dual_stance_active',
  FreeCounterReactionKey: 'stance_free_counter',
  RollSubstitutionReactionPrefix: 'roll_sub:',
  ReactiveStackPrefix: 'maneuver_stack:'
} as const;

/** Canonical D&D 3.5e Magic of Incarnum pool, overlay, effect-prefix, and targeting constants. */
export const DND35E_INCARNUM_KEY = {
  EssentiaPoolId: 'essentia',
  EssentiaPoolStat: 'essentia_pool',
  OverlayPrefixChakra: 'chakra:',
  EffectPrefixSoulmeld: 'soulmeld:',
  VerbSoulmeldTeleport: 'soulmeld_teleport',
  FeatReceptaclePrefix: 'feat:',
  ClassReceptaclePrefix: 'class:',
  EssentiaCapacityStat: 'essentia_capacity',
  EssentiaCapacityPrefix: 'essentia_capacity:',
  EssentiaCapacityListPrefix: 'essentia_capacity:list:',
  MindBladeReceptacleId: 'class:mind_blade',
  MindBladeWeaponTag: 'weapon:mind_blade',
  PsychicStrikeStatusId: 'psychic_strike_charged'
} as const;

/** Canonical D&D 3.5e Taint (Heroes of Horror) semantic tags (`Gap 10`). */
export const DND35E_TAINT_TAG = {
  Tainted: 'tainted',
  CorruptionPrefix: 'taint:corruption:',
  DepravityPrefix: 'taint:depravity:',
  SeverityNone: 'none',
  SeverityMild: 'mild',
  SeverityModerate: 'moderate',
  SeveritySevere: 'severe',
  Immune: DND35E_TRAIT_TAG.TaintImmunity,
  UseChaThresholds: DND35E_TRAIT_TAG.TaintUseChaThresholds
} as const;

/** Canonical D&D 3.5e Spellthief Steal Arcana status/tag constants (`Gap 13`). */
export const DND35E_STEAL_ARCANA_TAG = {
  HasStolenSpell: 'arcana:has_stolen_spell',
  HasStolenPower: 'arcana:has_stolen_power',
  HasStolenEffect: 'arcana:has_stolen_effect',
  HasStolenEnergyRes: 'arcana:has_stolen_energy_resistance'
} as const;

/** Canonical D&D 3.5e Ritual & Sanctified Relic protocol keys (`Gap 14`). */
export const DND35E_RITUAL_TAG = {
  BloodBondPrefix: 'ritual:blood_bond:',
  BloodBondVengeanceStatusId: 'ritual_blood_bond_vengeance',
  SanctifiedRelicPrefix: 'relic:deity:'
} as const;

/** Canonical D&D 3.5e XPH Psionics & Psi-Like Ability constants. */
export const DND35E_PSIONICS_KEY = {
  PowerPointsPoolId: 'power_points',
  ManifesterLevelPoolId: 'manifester_level',
  EffectPrefixPsionic: 'psionic:',
  EffectPrefixPla: 'pla:',
  PsiLikeAbilityPoolPrefix: 'pla:',
  VerbManifestPower: 'manifest_power',
  VerbActivatePla: 'activate_pla',
  TagNaturallyPsionic: 'trait:naturally_psionic',
  TagPsionicSubtype: 'subtype:psionic',
  PoolTagPsionic: 'psionic',
  PoolTagPsiLikeAbility: 'psi_like_ability',
  ReactivePrStatusPrefix: 'reactive_pr:',
  ReactiveSrStatusPrefix: 'reactive_sr:',
  HalfMagicPsionicDamageStatusId: 'half_magic_psionic_damage',
  PsionicFocusPoolId: 'psionic_focus',
  PsionicFocusMaxStat: 'psionic_focus_max',
  PsionicFocusStatusId: 'psionically_focused',
  TagPsionicallyFocused: 'status:psionically_focused',
  InboundPpSurchargeStat: 'inbound_psionic_pp_surcharge',
  MetapsionicTagTransdimensional: 'metapsionic:transdimensional',
  EffectMetaDelimiter: '|meta=',
  WildSurgeMaxBoostStat: 'wild_surge_max_boost',
  WildSurgeEffectiveLevelBonusStat: 'wild_surge_effective_level',
  OverchannelMaxMlBoostStat: 'overchannel_max_ml_boost',
  OverchannelDamageNegatedStat: 'overchannel_damage_negated',
  EnervationDamageReductionStat: 'enervation_damage_reduction',
  PostponeEnervationRoundsStat: 'postpone_enervation_rounds',
  MetapsionicTagBurrowing: 'metapsionic:burrowing',
  StanceGroupPsychicAura: 'psychic_aura',
  MaxConcurrentPsychicAurasStat: 'max_concurrent_psychic_auras',
  StatusSurgingEuphoria: 'surging_euphoria',
  StatusPostponedEnervation: 'postponed_enervation',
  StatusDazed: 'dazed',
  PowerDamageStat: 'power_damage'
} as const;

/** Canonical D&D 3.5e Spell-Like Ability (SLA) pool & action constants (`Wave 221B`). */
export const DND35E_SLA_KEY = {
  PoolPrefix: 'sla:',
  EffectPrefix: 'sla:',
  VerbActivateSla: 'activate_sla',
  PoolTag: 'spell_like_ability'
} as const;

/** Canonical D&D 3.5e declarative immediate-reaction targeting & status keys. */
export const DND35E_REACTION_KEY = {
  VerbImmediateEvadeTeleport: 'immediate_evade_teleport'
} as const;

/** Canonical D&D 3.5e breath weapon & meta-breath protocol keys. */
export const DND35E_BREATH_KEY = {
  MetaBreathBurnPrefix: 'meta_breath_ongoing_burn:',
  RacialBreathSuppressedToken: 'racial_breath_weapons'
} as const;

/** Canonical D&D 3.5e active spell-ability & spell-ray targeting protocol keys. */
export const DND35E_SPELL_KEY = {
  EffectPrefixSpellAbility: 'spell_ability:',
  VerbSpellRayAttack: 'spell_ray_attack',
  TagSpellHostile: 'spell:hostile',
  TagSpellHarmless: 'spell:harmless'
} as const;

/** Canonical D&D 3.5e attack/spell delivery semantic tags (`delivery:*`) (`B3.7`). */
export const DND35E_DELIVERY_TAG = {
  Ray: 'delivery:ray',
  FirstRay: 'delivery:first_ray',
  SubsequentRay: 'delivery:subsequent_ray',
  RangedTouch: 'delivery:ranged_touch',
  MeleeTouch: 'delivery:melee_touch',
  Area: 'delivery:area'
} as const;

/** Canonical D&D 3.5e temporal combat-round semantic tags (`temporal:*`) (`B3.7`). */
export const DND35E_TEMPORAL_TAG = {
  FirstRoundOfCombat: 'temporal:first_round_of_combat',
  CombatRoundPrefix: 'temporal:combat_round:'
} as const;

/** Canonical D&D 3.5e planar phase & transit lock semantic tags (`B3.15`). */
export const DND35E_TRANSIT_LOCK_TAG = {
  LockPrefix: 'transit_lock:',
  LockAll: 'transit_lock:all',
  DimensionalAnchor: 'transit_lock:dimensional_anchor',
  DimensionalLock: 'transit_lock:dimensional_lock',
  BlockedPrefix: 'transit_blocked:',
  PlanarPhaseEthereal: 'planar_phase:ethereal',
  PlanarPhaseBlinking: 'planar_phase:blinking',
  PlanarPhaseAstral: 'planar_phase:astral',
  PlanarPhaseDream: 'planar_phase:dream',
  PlanarPhaseDemiplane: 'planar_phase:demiplane'
} as const;

/** Canonical D&D 3.5e energy resistance/immunity bypass tags (e.g. *Searing Spell*) (`B3.5`). */
export const DND35E_ENERGY_BYPASS_TAG = {
  EnergyResistance: 'bypass:energy_resistance',
  EnergyImmunityHalf: 'bypass:energy_immunity_half'
} as const;

/** Builds a `temporal:combat_round:<round>` semantic effect tag. */
export function buildCombatRoundTag(round: number): string {
  return `${DND35E_TEMPORAL_TAG.CombatRoundPrefix}${Math.max(1, Math.floor(round))}`;
}

/** Canonical D&D 3.5e caster-vs-target relational semantic tags (`relation:*`). */
export const DND35E_RELATION_TAG = {
  SameDeity: 'relation:same_deity',
  DifferentDeity: 'relation:different_deity',
  WearsCasterHolySymbol: 'relation:wears_caster_holy_symbol',
  AlignmentDiffers: 'relation:alignment_differs',
  AlignmentSame: 'relation:alignment_same'
} as const;

/** Canonical D&D 3.5e hazard/attack delivery-vector tags (`vector:*`) (`Gap 8`). */
export const DND35E_VECTOR_TAG = {
  Ingested: 'vector:ingested',
  Inhaled: 'vector:inhaled',
  Injury: 'vector:injury',
  Contact: 'vector:contact'
} as const;

/** Canonical D&D 3.5e martial stance & preferred-discipline tags (`Gap 9`). */
export const DND35E_MARTIAL_STANCE_TAG = {
  Active: 'martial_stance:active',
  DisciplinePrefix: 'martial_stance:discipline:',
  WieldingDisciplinePrefix: 'wielding:discipline_weapon:',
  StanceGroupId: 'martial_stance'
} as const;

/** Canonical D&D 3.5e sensory range & scent-modifier StatModifier target keys (`Gap 5`). */
export const DND35E_SENSE_STAT_KEY = {
  Darkvision: 'sense_range:darkvision',
  Blindsense: 'sense_range:blindsense',
  Blindsight: 'sense_range:blindsight',
  Tremorsense: 'sense_range:tremorsense',
  Scent: 'sense_range:scent',
  IncomingScentDelta: 'incoming_scent_range_delta',
  IncomingScentMultiplier: 'incoming_scent_range_multiplier'
} as const;

/** Canonical prefix for `StatModifier.targetStat` energy resistance targets (`energy_resistance:<element>`). */
export const DND35E_ENERGY_RESISTANCE_STAT_PREFIX = 'energy_resistance:';

/** Canonical D&D 3.5e Aura & Substance Detection keys (`Gap 23`). */
export const DND35E_DETECT_KEY = {
  SenseDetectMagic: 'senses:detect_magic',
  SenseDetectEvil: 'senses:detect_evil',
  SenseDetectGood: 'senses:detect_good',
  SenseDetectLaw: 'senses:detect_law',
  SenseDetectChaos: 'senses:detect_chaos',
  RuleDetectMagicActive: 'detect_magic_active',
  VerbDetectAuras: 'detect_auras',
  SubstanceTagPrefix: 'substance:',
  ConcentrationRoundKey: 'aura_detect_round'
} as const;

/** Canonical D&D 3.5e Effect Lifecycle & Planar Transit keys (`Gaps 25-26`). */
export const DND35E_LIFECYCLE_KEY = {
  TagPermanentEffect: 'effect:permanent',
  TagDismissibleEffect: 'effect:dismissible',
  PhaseDream: 'dream',
  PhaseDemiplane: 'demiplane',
  VerbDismissEffect: 'dismiss_effect'
} as const;

/** Canonical D&D 3.5e Pact Magic & Vestige Binding keys (`Gap 28`). */
export const DND35E_PACT_KEY = {
  EblPoolId: 'effective_binder_level',
  PactCooldownStat: 'vestige_cooldown_rounds',
  PactBindingCheckStat: 'pact_binding_check',
  SuppressSignRule: 'suppress_vestige_sign',
  IgnoreSpecialRequirementsRule: 'ignore_vestige_special_requirements',
  TagBoundVestige: 'pact:bound_vestige',
  TagPoorPactPrefix: 'pact:poor_pact:',
  SourcePathPrefix: 'pact:vestige:',
  CompanionCastPrefix: 'pact_vestige:',
  AugmentationSourcePrefix: 'pact:augmentation:',
  VerbBindVestige: 'bind_vestige',
  VerbSuppressSign: 'suppress_vestige_sign',
  VerbUseVestigeAbility: 'use_vestige_ability',
  VerbDisobeyVestige: 'disobey_vestige'
} as const;

/** Canonical D&D 3.5e `StatModifier.targetStat`, spatial field, component, and condition IDs (`Wave 221C`). */
export const DND35E_STAT_TARGET = {
  SkillConcentration: 'skill:concentration',
  SkillAll: 'skill_all',
  SkillCheck: 'skill_check',
  SaveAll: 'save_all',
  MaxHp: 'max_hp',
  DrAmount: 'dr_amount',
  Attack: 'attack',
  Damage: 'damage',
  Ac: 'ac',
  Initiative: 'initiative',
  CasterLevel: 'caster_level',
  AbilityDamageHealingPerRound: 'ability_damage_healing_per_round',
  AbilityDrainHealingPerHour: 'ability_drain_healing_per_hour',
  TargetGrantsAttackerAttackBonus: 'target_grants_attacker_attack_bonus',
  TargetGrantsAttackerDamageBonus: 'target_grants_attacker_damage_bonus',
  TargetGrantsAttackerCritConfirmBonus: 'target_grants_attacker_crit_confirm_bonus',
  ExtraPerWeaponFullBabAttacks: 'extra_per_weapon_full_bab_attacks',
  SpeedAll: 'speed_all',
  MagicalConcealment: 'magical_concealment',
  NaturalConcealment: 'natural_concealment',
  NonVisualMissChance: 'non_visual_miss_chance',
  OutgoingMissChance: 'outgoing_miss_chance',
  WeaponDamageSizeStep: 'weapon_damage_size_step',
  CraftingPrereqSubstituteMaxLevel: 'crafting_prereq_substitute_max_level',
  DivinationWardDc: 'divination_ward_dc',
  ExtraFiveFootStepsPerRound: 'extra_five_foot_steps_per_round',
  FreeCountersPerRound: 'free_counters_per_round',
  MeleeReachFt: 'melee_reach_ft'
} as const;

/** Canonical D&D 3.5e spatial suppression field tags (`FieldComponent.fieldId` / effect IDs). */
export const DND35E_FIELD_TAG = {
  Silence: 'field_silence'
} as const;

/** Canonical D&D 3.5e tile tags for wall passage blocking and natural physical obscurement. */
export const DND35E_TILE_TAG = {
  WallPassageBlocked: ['force', 'lead', 'indestructible'] as ReadonlyArray<string>,
  WallPassageNonSolidHazards: ['chasm', 'pit', 'liquid', 'water', 'lava', 'acid'] as ReadonlyArray<string>,
  WallSolidIndicators: ['wall', 'solid'] as ReadonlyArray<string>,
  LightObscurementFoliage: [
    'foliage',
    'undergrowth',
    'brush',
    'tall_grass',
    'light_foliage',
    'smoke'
  ] as ReadonlyArray<string>,
  DenseObscurementFoliage: ['dense_foliage', 'heavy_undergrowth', 'dense_smoke', 'thick_fog'] as ReadonlyArray<string>
} as const;

/** Canonical D&D 3.5e spell/utterance/ritual component tags. */
export const DND35E_COMPONENT_TAG = {
  Verbal: 'component:verbal',
  Somatic: 'component:somatic'
} as const;

/** Canonical D&D 3.5e condition IDs referenced across lifecycle/psionics resolvers. */
export const DND35E_CONDITION_ID = {
  Unconscious: 'unconscious',
  Asleep: 'asleep',
  Fatigued: 'fatigued',
  Cursed: 'cursed'
} as const;

/** Canonical D&D 3.5e Shadow Magic & Mysteries keys (`Gap 29`, Tome of Magic RAW). */
export const DND35E_SHADOW_MAGIC_KEY = {
  TagShadowcaster: 'magic:shadowcaster',
  TagFundamentalPrefix: 'shadow:fundamental:',
  TagMysteryPrefix: 'shadow:mystery:',
  PoolPrefix: 'shadow_mystery:',
  SourcePathPrefix: 'shadow:mystery:',
  VerbCastMystery: 'cast_shadow_mystery'
} as const;

/** Canonical D&D 3.5e Truename Magic & Utterances keys (`Gap 30`). */
export const DND35E_TRUENAME_KEY = {
  SkillTruespeak: 'truespeak',
  TagTruenamer: 'magic:truenamer',
  UtteranceStatusPrefix: 'truename:utterance:',
  SourcePathPrefix: 'truename:utterance:',
  LawOfSequenceBlockReason: 'law_of_sequence_active',
  VerbReciteUtterance: 'recite_truename_utterance'
} as const;

/** Union of canonical D&D 3.5e rule keys. */
export type DnD35RuleKey = (typeof DND35E_RULE_KEY)[keyof typeof DND35E_RULE_KEY];

/** Canonical D&D 3.5e immunity keys checked across rest, combat, and condition resolvers. */
export const DND35E_IMMUNITY_KEY = {
  Fatigue: 'fatigue',
  Exhaustion: 'exhaustion',
  Poison: 'poison',
  PoisonNonmagical: 'poison:nonmagical',
  Disease: 'disease',
  DiseaseNonmagical: 'disease:nonmagical',
  CriticalHits: 'critical_hits',
  SneakAttack: 'sneak_attack',
  MindAffecting: 'mind_affecting',
  Sleep: 'sleep',
  Paralysis: 'paralysis',
  Stunning: 'stunning',
  DeathEffects: 'death_effects',
  EnergyDrain: 'energy_drain',
  AbilityDrain: 'ability_drain',
  AbilityDamage: 'ability_damage',
  Fear: 'fear',
  Negative: 'negative',
  Nonlethal: 'nonlethal',
  Polymorph: 'polymorph',
  GazeAttacks: 'gaze_attacks',
  VisualIllusions: 'visual_illusions',
  Phantasm: 'phantasm',
  Suffocation: 'suffocation',
  Drowning: 'drowning',
  Blindness: 'blindness',
  Deafness: 'deafness',
  Prone: 'prone'
} as const;

/** Union of canonical D&D 3.5e immunity keys. */
export type DnD35ImmunityKey = (typeof DND35E_IMMUNITY_KEY)[keyof typeof DND35E_IMMUNITY_KEY];

/** Canonical D&D 3.5e attack/spell damage mode semantic tags (`damage_mode:*`). */
export const DND35E_DAMAGE_MODE_TAG = {
  Nonlethal: 'damage_mode:nonlethal'
} as const;

/** Canonical D&D 3.5e living-world skill verb keys dispatched via `skill_verbs.ts`. */
export const DND35E_LIVING_SKILL_VERB = {
  DecipherScript: 'decipher_script',
  Forgery: 'forgery',
  GatherInformation: 'gather_information',
  ProfessionWork: 'work_profession',
  SleightOfHand: 'sleight_of_hand',
  SurvivalForage: 'forage_survival'
} as const;

/**
 * Builds a `weapon:<weaponId>` semantic effect tag.
 * @param weaponId Weapon base ID or variant ID.
 * @returns Canonical `weapon:<weaponId>` tag.
 */
export function buildWeaponTag(weaponId: string): string {
  return `${DND35E_TAG_PREFIX.Weapon}${weaponId}`;
}

/**
 * Builds a `natural_limb:<limbKey>` semantic effect tag.
 * @param limbKey Canonical natural limb key (e.g. `claw#0`, `claw`, `all`).
 * @returns Canonical `natural_limb:<limbKey>` tag.
 */
export function buildNaturalLimbTag(limbKey: string): string {
  return `${DND35E_TAG_PREFIX.NaturalLimb}${limbKey}`;
}

/**
 * Builds a `natural_limb_magic:<limbKey>` magic-bypass tag.
 * @param limbKey Canonical natural limb key (e.g. `claw#0`, `claw`, `all`).
 * @returns Canonical `natural_limb_magic:<limbKey>` tag.
 */
export function buildNaturalLimbMagicTag(limbKey: string): string {
  return `${DND35E_TAG_PREFIX.NaturalLimbMagic}${limbKey}`;
}

/** Canonical Tier 2 D&D 3.5e poison harvesting/crafting metadata keys and tag prefixes. */
export const DND35E_POISON_METADATA_KEY = {
  Kind: 'kind',
  PoisonId: 'poisonId',
  MarketPriceGp: 'marketPriceGp',
  CraftDc: 'craftDc',
  RawVenomReagent: 'raw_venom_reagent',
  CraftedPoisonVial: 'crafted_poison_vial',
  BrewedMagicPoison: 'brewed_magic_poison',
  PoisonSourceTagPrefix: 'poison_source:'
} as const;

/** Canonical finite tokens for composable Dragon #322 magic poison qualities. */
export const DND35E_POISON_QUALITY = {
  Concentrated: 'concentrated',
  Potent: 'potent',
  Gripping1: 'gripping:1',
  Gripping2: 'gripping:2',
  Gripping3: 'gripping:3',
  Gripping4: 'gripping:4',
  Gripping5: 'gripping:5',
  Mounting: 'mounting',
  Repeating: 'repeating',
  Destructive: 'destructive',
  Contagious: 'contagious',
  SpellResistant: 'spell_resistant'
} as const;

/** Union of canonical finite magic poison quality tokens. */
export type DnD35PoisonQualityToken = (typeof DND35E_POISON_QUALITY)[keyof typeof DND35E_POISON_QUALITY];

/** Ordered readonly tuple of all valid magic poison quality tokens for Zod `z.enum`. */
export const DND35E_POISON_QUALITY_VALUES: readonly [DnD35PoisonQualityToken, ...DnD35PoisonQualityToken[]] = [
  DND35E_POISON_QUALITY.Concentrated,
  DND35E_POISON_QUALITY.Potent,
  DND35E_POISON_QUALITY.Gripping1,
  DND35E_POISON_QUALITY.Gripping2,
  DND35E_POISON_QUALITY.Gripping3,
  DND35E_POISON_QUALITY.Gripping4,
  DND35E_POISON_QUALITY.Gripping5,
  DND35E_POISON_QUALITY.Mounting,
  DND35E_POISON_QUALITY.Repeating,
  DND35E_POISON_QUALITY.Destructive,
  DND35E_POISON_QUALITY.Contagious,
  DND35E_POISON_QUALITY.SpellResistant
];

/** Canonical Tier 2 D&D 3.5e consumable/item taint and reactive-ward metadata keys. */
export const DND35E_TAINT_METADATA_KEY = {
  AfflictionId: 'taintedAfflictionId',
  Vector: 'taintedVector',
  DcOverride: 'taintedDcOverride',
  Qualities: 'taintedQualities',
  SourceEntityId: 'taintedSourceEntityId',
  ReactiveAfflictionId: 'reactiveAfflictionId',
  ReactiveDcOverride: 'reactiveDcOverride'
} as const;

/** Canonical D&D 3.5e Heal check DC required to diagnose a hidden incubating disease or asymptomatic carrier. */
export const DND35E_DIAGNOSIS_HEAL_DC = 20;

/** Canonical D&D 3.5e vision / gaze-defense tactical stance group and tag keys (M241). */
export const DND35E_GAZE_DEFENSE_KEY = {
  StanceGroup: 'gaze_defense',
  Normal: 'normal_gaze',
  AvertEyes: 'avert_eyes',
  CloseEyes: 'close_eyes',
  TagAvertingEyes: 'trait:averting_eyes',
  TagEyesClosed: 'trait:eyes_closed',
  TagGazeAttack: 'trait:gaze_attack'
} as const;

/** Canonical D&D 3.5e Survival tracking effect tags (M241). */
export const DND35E_TRACKING_TAG = {
  Scent: 'tracking:scent'
} as const;

/** Canonical D&D 3.5e racial/bundle Special Attack `UseAbility` prefix and targeting verb keys (M241). */
export const DND35E_SPECIAL_ATTACK_KEY = {
  EffectPrefix: 'special_attack:',
  VerbSpecialAttack: 'special_attack'
} as const;
