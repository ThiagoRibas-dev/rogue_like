/**
 * @file Zod schemas for D&D 3.5e Tome of Battle Martial Maneuvers, Stances, and Initiator Class Profiles.
 */

import { z } from 'zod';
import {
  ContentSourceOriginSchema,
  DnD35DamageTypeSchema,
  type DnD35InitiatorRecoveryMode,
  DnD35InitiatorRecoveryModeSchema,
  DnD35SaveTypeSchema,
  SizeCategorySchema
} from './base_system.types.ts';
import {
  DnD35ChargeProfileSchema,
  DnD35DeclarativeModifierSchema,
  DnD35EffectBundleSchema,
  DnD35ModifierTagConditionSchema,
  DnD35PassiveAuraSchema,
  DnD35ReactiveCombatTriggerSchema,
  DnD35RuleOverrideEntrySchema,
  DnD35WeaponStrikeRiderSchema,
  PrerequisiteNodeSchema
} from './effect_system.types.ts';
import { DnD35SpellEffectUnitSchema } from './spell_system.types.ts';

/** Canonical D&D 3.5e Tome of Battle nine martial disciplines. */
export const DnD35MartialDisciplineSchema = z.enum([
  'desert_wind',
  'devoted_spirit',
  'diamond_mind',
  'iron_heart',
  'setting_sun',
  'shadow_hand',
  'stone_dragon',
  'tiger_claw',
  'white_raven'
]);
export type DnD35MartialDiscipline = z.infer<typeof DnD35MartialDisciplineSchema>;

/** Declarative Strike maneuver resolution descriptor. */
export const DnD35ManeuverStrikeProfileSchema = z.object({
  extraDamageDice: z.string().optional(),
  extraFlatDamage: z.number().int().optional(),
  damageMultiplier: z.number().positive().optional(),
  bypassesAllDrAndHardness: z.boolean().default(false),
  allowStructuralTarget: z.boolean().default(false),
  attackRoutineMode: z
    .enum(['single', 'dual_weapon', 'full_attack', 'double_full_attack', 'two_highest_bab', 'iterative_avalanche'])
    .default('single'),
  attackPenaltyAll: z.number().int().optional(),
  attackBonusAll: z.number().int().optional(),
  multiTargetMode: z.enum(['single', 'up_to_two_in_reach', 'all_in_reach']).default('single'),
  adjacentOnly: z.boolean().default(false),
  chargeProfile: DnD35ChargeProfileSchema.optional(),
  onHitTargetStatus: z
    .discriminatedUnion('kind', [
      z.object({
        kind: z.literal('suppress_aoo'),
        durationRounds: z.number().int().positive().default(1)
      }),
      z.object({
        kind: z.literal('apply_condition_until_target_turn_start'),
        conditionId: z.enum(['flat_footed', 'dazed', 'stunned', 'shaken'])
      })
    ])
    .optional(),
  touchAttackOnly: z.boolean().default(false),
  dealsNoHpDamage: z.boolean().default(false),
  weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([]),
  skillReplacesDamage: z
    .object({
      skillId: z.string(),
      multiplier: z.number().positive().default(1),
      flatBonus: z.number().int().default(0),
      damageType: DnD35DamageTypeSchema.optional()
    })
    .optional(),
  woundedTargetBonusDice: z
    .object({
      woundedDice: z.string(),
      belowHalfHpDice: z.string().optional(),
      belowQuarterHpDice: z.string().optional()
    })
    .optional(),
  preAttackSkillCheck: z
    .object({
      skillId: z.string(),
      dcMode: z.enum(['target_ac', 'fixed']).default('target_ac'),
      fixedDc: z.number().int().optional(),
      onSuccessFlatFooted: z.boolean().default(true),
      onSuccessExtraDamageDice: z.string().optional(),
      onSuccessAttackBonus: z.number().int().optional(),
      onSuccessCritConfirmBonus: z.number().int().optional(),
      onSuccessDamageMultiplier: z.number().positive().optional(),
      onSuccessLandAdjacentToTargetMaxFt: z.number().int().positive().optional(),
      jumpOverTarget: z.boolean().optional(),
      onFailureAttackPenalty: z.number().int().default(0),
      onFailureNegatesAttack: z.boolean().optional()
    })
    .optional(),
  dualWeaponStrike: z
    .object({
      requireTwoWeapons: z.boolean().default(true),
      attackPenaltyAll: z.number().int().default(-2),
      allowOffHandUnarmed: z.boolean().default(false)
    })
    .optional(),
  onHitHeal: z
    .object({
      dice: z.string().optional(),
      flatBonus: z.number().int().default(0),
      initiatorLevelBonusCap: z.number().int().nonnegative().optional(),
      rangeFt: z.number().int().nonnegative().default(10),
      targetScope: z.enum(['self', 'self_or_ally', 'all_allies']).default('self_or_ally'),
      blockInanimateTargets: z.boolean().default(true),
      targetCondition: DnD35ModifierTagConditionSchema.optional(),
      fullHealSpellRestoration: z
        .object({
          hpPerCharacterLevel: z.number().int().default(10),
          maxHealCap: z.number().int().default(150),
          cureConditionIds: z
            .array(z.string())
            .default([
              'blinded',
              'confused',
              'dazed',
              'dazzled',
              'deafened',
              'diseased',
              'exhausted',
              'fatigued',
              'feebleminded',
              'insane',
              'nauseated',
              'sickened',
              'stunned',
              'poisoned'
            ]),
          cureAbilityDamage: z.boolean().default(true)
        })
        .optional()
    })
    .optional(),
  postHitAoe: z
    .object({
      shape: z.enum(['burst', 'spread', 'cone', 'line', 'cylinder', 'emanation']),
      centerOn: z.enum(['target', 'attacker']).default('target'),
      radiusFt: z.number().int().positive(),
      damageDice: z.string().optional(),
      damageType: DnD35DamageTypeSchema.optional(),
      saveType: DnD35SaveTypeSchema.optional(),
      saveEffect: z.enum(['negates', 'half', 'partial', 'none']).default('half'),
      excludeSelf: z.boolean().default(true),
      excludeAllies: z.boolean().default(true),
      radiusFtByTargetSize: z.record(SizeCategorySchema, z.number().int().positive()).optional(),
      effectUnits: z.array(DnD35SpellEffectUnitSchema).default([])
    })
    .optional(),
  aoeDamageDice: z.string().optional(),
  aoeDamageType: DnD35DamageTypeSchema.optional(),
  aoeSaveType: DnD35SaveTypeSchema.optional(),
  aoeSaveEffect: z.enum(['negates', 'half', 'partial', 'none']).optional(),
  aoeSaveDcBonus: z.number().int().optional(),
  aoeExcludeAllyTags: z.boolean().optional(),
  aoeUseMeleeAttackRollAsReflexDc: z.boolean().optional(),
  aoeIncludeFullWeaponDamage: z.boolean().optional(),
  targetManufacturedWeaponOnly: z.boolean().optional(),
  willHalfPenaltyBundle: z
    .object({
      statusId: z.string(),
      displayName: z.string(),
      durationRounds: z.number().int().positive().default(10),
      failedSaveModifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
      passedSaveModifiers: z.array(DnD35DeclarativeModifierSchema).default([])
    })
    .optional(),
  rangedTouchAttack: z.boolean().optional(),
  targetFlatFooted: z.boolean().default(false),
  targetCondition: DnD35ModifierTagConditionSchema.optional(),
  extraFullBabAttacks: z.number().int().nonnegative().optional(),
  dualD20ChoiceBonus: z
    .object({
      bonusDice: z.string(),
      damageType: DnD35DamageTypeSchema
    })
    .optional(),
  multiMoveThrow: z
    .object({
      maxSpeedMultiplier: z.number().positive().default(2),
      stepIntervalFt: z.number().int().positive().default(10),
      tripBonusPer5FtMoved: z.number().int().default(2)
    })
    .optional(),
  pathMoveStrike: z
    .object({
      maxSpeedMultiplier: z.number().positive().default(1),
      strikeAdjacentOnExit: z.boolean().default(false),
      preserveStealth: z.boolean().default(false),
      singleStrikeDuringMove: z.boolean().default(false)
    })
    .optional(),
  bendableGroundPath: z.boolean().optional(),
  enclosingTrailBurst: z.boolean().optional(),
  aoeIgnoreWalls: z.boolean().default(false),
  aoeIncludeAllies: z.boolean().default(false),
  aoeTargetCondition: DnD35ModifierTagConditionSchema.optional(),
  conditionalTargetBonuses: z
    .array(
      z.object({
        targetCondition: DnD35ModifierTagConditionSchema,
        attackBonus: z.number().int().default(0),
        extraDamageDice: z.string().optional(),
        damageType: DnD35DamageTypeSchema.optional()
      })
    )
    .optional(),
  onInitiateSelfStatusBundle: DnD35WeaponStrikeRiderSchema.optional(),
  voluntaryConSacrifice: z
    .object({
      settingKey: z.string(),
      maxByInitiatorLevel: z.boolean().default(true),
      attackBonusPerPoint: z.number().int().default(1),
      extraDamageDicePerPoint: z.string().default('2d8')
    })
    .optional(),
  trampleMoveStrike: z
    .object({
      maxSpeedMultiplier: z.number().positive().default(2),
      damageDice: z.string(),
      strMultiplier: z.number().nonnegative().default(1.5),
      damageType: DnD35DamageTypeSchema.default('bludgeoning'),
      saveType: DnD35SaveTypeSchema.default('ref'),
      saveDcAbility: z.enum(['str', 'dex']).default('str'),
      maxTargetSizeRelative: z.enum(['same_or_smaller', 'smaller']).default('same_or_smaller')
    })
    .optional(),
  occupyLargerTargetSquare: z.boolean().default(false),
  convertsAllWeaponDamageType: DnD35DamageTypeSchema.optional(),
  saveType: DnD35SaveTypeSchema.optional(),
  saveEffect: z.enum(['negates', 'half', 'partial']).optional(),
  bypassDamageReductionTypes: z.array(z.string()).optional(),
  noStrengthBonus: z.boolean().optional(),
  reactiveTriggers: z.array(DnD35ReactiveCombatTriggerSchema).default([])
});
export type DnD35ManeuverStrikeProfile = z.infer<typeof DnD35ManeuverStrikeProfileSchema>;

/** Conditional semantic tag grant evaluated against actor skill ranks or tag conditions. */
export const DnD35ConditionalGrantedTagSchema = z.object({
  tag: z.string(),
  minSkillRanks: z
    .object({
      skillId: z.string(),
      ranks: z.number().int().nonnegative()
    })
    .optional(),
  condition: DnD35ModifierTagConditionSchema.optional()
});
export type DnD35ConditionalGrantedTag = z.infer<typeof DnD35ConditionalGrantedTagSchema>;

/** Declarative Stance maneuver passive/triggered effects descriptor. */
export const DnD35ManeuverStanceProfileSchema = z.object({
  modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
  ruleOverrides: z.array(DnD35RuleOverrideEntrySchema).default([]),
  grantedTags: z.array(z.string()).default([]),
  conditionalGrantedTags: z.array(DnD35ConditionalGrantedTagSchema).default([]),
  weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([]),
  passiveAura: DnD35PassiveAuraSchema.optional(),
  onMeleeHitHeal: z
    .object({
      flatBonus: z.number().int().positive(),
      rangeFt: z.number().int().nonnegative().default(30),
      targetScope: z.enum(['self', 'self_or_ally']).default('self_or_ally'),
      targetCondition: DnD35ModifierTagConditionSchema.optional(),
      sharedWithAlliesWithinFt: z.number().int().positive().optional()
    })
    .optional(),
  maxMoveFtBeforeEnd: z.number().int().nonnegative().optional(),
  endOfTurnAllyDrain: z
    .object({
      radiusFt: z.number().int().positive(),
      damagePerAlly: z.number().int().positive(),
      healPerAlly: z.number().int().positive(),
      damageType: DnD35DamageTypeSchema.default('untyped')
    })
    .optional(),
  lethalSaveSurviveConfig: z
    .object({
      triggerAtHpOrBelow: z.number().int().default(0),
      dcMode: z.enum(['damage', 'negative_hp']).default('negative_hp'),
      maxAttemptsBeforeEndStance: z.number().int().positive().optional()
    })
    .optional(),
  constrictProfile: z
    .object({
      damageDice: z.string(),
      strMultiplier: z.number().nonnegative().default(1.5),
      damageType: DnD35DamageTypeSchema.default('bludgeoning')
    })
    .optional(),
  effectBundle: DnD35EffectBundleSchema.optional()
});
export type DnD35ManeuverStanceProfile = z.infer<typeof DnD35ManeuverStanceProfileSchema>;

/** Declarative Boost maneuver duration, weapon riders, and self-buff descriptor. */
export const DnD35ManeuverBoostProfileSchema = z.object({
  duration: z.enum(['end_of_turn', '1_round', 'encounter']).default('end_of_turn'),
  weaponStrikeRiders: z.array(DnD35WeaponStrikeRiderSchema).default([]),
  reactiveTriggers: z.array(DnD35ReactiveCombatTriggerSchema).default([]),
  effectBundle: DnD35EffectBundleSchema.optional(),
  grantedTags: z.array(z.string()).default([]),
  convertsAllWeaponDamageType: DnD35DamageTypeSchema.optional(),
  statusSummary: z.string().optional(),
  targetScope: z.enum(['self', 'ally', 'allies_in_radius', 'tile']).default('self'),
  rangeFt: z.number().int().nonnegative().optional(),
  overrunBoostProfile: z
    .object({
      strCheckBonus: z.number().int().default(4),
      provokesNoAoo: z.boolean().default(true),
      cannotBeKnockedProneOnFailure: z.boolean().default(true)
    })
    .optional(),
  jumpBoostMove: z
    .object({
      provokesAoo: z.boolean().default(true)
    })
    .optional(),
  dropBurstEffect: z
    .object({
      extraDamageToDroppedFoeDice: z.string().default('1d6'),
      radiusFt: z.number().int().positive().default(30),
      saveType: DnD35SaveTypeSchema.default('will'),
      dcBase: z.number().int().default(10),
      dcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('str'),
      conditionId: z.string().default('shaken'),
      durationRounds: z.number().int().positive().default(10)
    })
    .optional()
});
export type DnD35ManeuverBoostProfile = z.infer<typeof DnD35ManeuverBoostProfileSchema>;

/** Declarative non-boost, non-strike utility maneuver descriptor (e.g. White Raven Tactics, Iron Heart Surge, Shadow Blink). */
export const DnD35ManeuverUtilityProfileSchema = z.object({
  targetScope: z.enum(['self', 'ally', 'allies_in_radius', 'enemy', 'tile']).default('self'),
  rangeFt: z.number().int().nonnegative().optional(),
  duration: z.string().default('instantaneous'),
  effectBundle: DnD35EffectBundleSchema.optional(),
  statusSummary: z.string().optional()
});
export type DnD35ManeuverUtilityProfile = z.infer<typeof DnD35ManeuverUtilityProfileSchema>;

/** Supported trigger windows for reactive Tome of Battle Counter maneuvers. */
export const DnD35CounterTriggerWindowSchema = z.enum([
  'on_will_save',
  'on_fort_save',
  'on_ref_save',
  'on_any_save',
  'before_melee_attack',
  'after_melee_hit',
  'before_any_attack',
  'after_any_attack',
  'on_enemy_charge_attack',
  'before_incoming_aoo',
  'on_enemy_adjacent_move',
  'on_enemy_provokes_aoo',
  'on_enemy_spell_cast',
  'on_skill_check'
]);
export type DnD35CounterTriggerWindow = z.infer<typeof DnD35CounterTriggerWindowSchema>;

/** Polymorphic execution families dispatched via `MARTIAL_COUNTER_UNITS`. */
export const DnD35CounterKindSchema = z.enum([
  'skill_replaces_save',
  'attack_replaces_ac',
  'skill_replaces_ac',
  'evade_step_or_teleport',
  'immediate_buff_or_effect',
  'counter_melee_strike',
  'reroll_attack_or_save',
  'deflect_or_redirect_attack',
  'opposed_ability_push',
  'aoo_provoke_counter'
]);
export type DnD35CounterKind = z.infer<typeof DnD35CounterKindSchema>;

/** Declarative Counter maneuver reaction descriptor. */
export const DnD35ManeuverCounterProfileSchema = z.object({
  counterKind: DnD35CounterKindSchema,
  triggerWindows: z.array(DnD35CounterTriggerWindowSchema).min(1),
  skillId: z.string().optional(),
  replacesSaveType: DnD35SaveTypeSchema.optional(),
  allowAutoFailOnOne: z.boolean().default(true),
  flatBonus: z.number().int().default(0),
  flatBonusScalesWithIl: z.boolean().default(false),
  extraStepFt: z.number().int().nonnegative().default(0),
  useActorSpeed: z.boolean().default(false),
  evadeMode: z.enum(['step_away', 'adjacent_to_attacker', 'into_vacated_square', 'teleport']).optional(),
  selfAcBonus: z.number().int().optional(),
  reflectDamageToAttacker: z.boolean().default(false),
  touchDamageDice: z.string().optional(),
  touchDamageType: DnD35DamageTypeSchema.optional(),
  rerollRollKind: z.enum(['attack', 'save', 'both']).optional(),
  rerollResolutionMode: z.enum(['replace', 'take_higher']).optional(),
  allyRangeFt: z.number().int().nonnegative().optional(),
  allyAcBonusMode: z.enum(['flat', 'shield_plus_flat', 'attack_roll']).optional(),
  requireArmedMeleeAttack: z.boolean().default(false),
  requireShieldEquipped: z.boolean().default(false),
  attackPenalty: z.number().int().default(0),
  negatesTriggeringAttackOnHit: z.boolean().default(false),
  opposedAttackRoll: z.boolean().default(false),
  redirectToAdjacentTarget: z.boolean().default(false),
  statusDurationRounds: z.number().int().positive().default(1),
  effectBundle: DnD35EffectBundleSchema.optional(),
  effectUnits: z.array(DnD35SpellEffectUnitSchema).default([])
});
export type DnD35ManeuverCounterProfile = z.infer<typeof DnD35ManeuverCounterProfileSchema>;

/** Zod schema for a declarative Tome of Battle maneuver or stance (`maneuvers/<id>.json`). */
export const DnD35ManeuverDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  discipline: DnD35MartialDisciplineSchema,
  level: z.number().int().min(1).max(9),
  maneuverType: z.enum(['strike', 'boost', 'counter', 'stance', 'utility']),
  classification: z.enum(['ex', 'su']).default('ex'),
  actionCost: z.enum(['standard', 'full_round', 'move', 'swift', 'immediate']).default('standard'),
  range: z.enum(['melee_attack', 'personal', 'close', 'touch', 'fixed', 'ranged_attack']).default('melee_attack'),
  rangeFt: z.number().int().nonnegative().optional(),
  aoeShape: z.enum(['single', 'burst', 'spread', 'cone', 'line', 'cylinder', 'emanation', 'wall']).optional(),
  aoeRadiusFt: z.number().int().nonnegative().optional(),
  descriptors: z.array(z.string()).optional(),
  saveType: DnD35SaveTypeSchema.optional(),
  saveEffect: z.enum(['negates', 'half', 'partial', 'none']).optional(),
  saveDcAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha', 'highest_str_dex']).optional(),
  description: z.string(),
  prerequisites: PrerequisiteNodeSchema.optional(),
  initiationCondition: DnD35ModifierTagConditionSchema.optional(),
  strikeProfile: DnD35ManeuverStrikeProfileSchema.optional(),
  stanceProfile: DnD35ManeuverStanceProfileSchema.optional(),
  boostProfile: DnD35ManeuverBoostProfileSchema.optional(),
  counterProfile: DnD35ManeuverCounterProfileSchema.optional(),
  utilityProfile: DnD35ManeuverUtilityProfileSchema.optional(),
  effectUnits: z.array(DnD35SpellEffectUnitSchema).optional(),
  tags: z.array(z.string()).optional()
});
export type DnD35ManeuverDefinition = z.infer<typeof DnD35ManeuverDefinitionSchema>;

export { type DnD35InitiatorRecoveryMode, DnD35InitiatorRecoveryModeSchema };

/** Declarative Initiator class configuration hosted on `DnD35ClassDefinitionSchema`. */
export const DnD35ClassInitiatorProfileSchema = z.object({
  deckId: z.string(),
  disciplines: z.array(DnD35MartialDisciplineSchema).min(1),
  refreshPolicy: DnD35InitiatorRecoveryModeSchema.optional(),
  fullInitiatorProgression: z.boolean().default(true),
  initiatorLevelMode: z.enum(['base_class', 'full_prestige']).default('base_class'),
  deckMode: z.enum(['standalone', 'attaches_to_existing']).default('standalone'),
  maneuversKnownByLevel: z.record(z.string(), z.number().int().nonnegative()),
  maneuversReadiedByLevel: z.record(z.string(), z.number().int().nonnegative()),
  maneuversGrantedByLevel: z.record(z.string(), z.number().int().nonnegative()).optional(),
  stancesKnownByLevel: z.record(z.string(), z.number().int().nonnegative()),
  swapManeuverAtLevels: z.array(z.number().int().positive()).default([])
});
export type DnD35ClassInitiatorProfile = z.infer<typeof DnD35ClassInitiatorProfileSchema>;
