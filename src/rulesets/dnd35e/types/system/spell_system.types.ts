import { z } from 'zod';
import { ContentSourceOriginSchema, DnD35DamageTypeSchema, DnD35SaveTypeSchema } from './base_system.types.ts';
import {
  DnD35DeclarativeModifierSchema,
  DnD35EffectBundleSchema,
  DnD35EffectLifecycleDescriptorSchema,
  DnD35IllusionMaskProfileSchema,
  DnD35InteractionWardSchema,
  DnD35InvariantConditionRuleSchema,
  DnD35ModifierTagConditionSchema,
  DnD35SpellStrikeDescriptorSchema,
  DnD35TargetCategorySchema,
  DnD35WishLikeDescriptorSchema
} from './effect_system.types.ts';

/**
 * Declarative Caster Level scaling formula (`DnD35SpellScalingRuleSchema`).
 * Supports linear scaling (`1/CL`), stepped intervals (`+1 per 3 CL`), delayed start thresholds
 * (`startAboveCL: 9` for *Battletide* Quicken scaling or `startAboveCL: 3` for *Barkskin*), and min/max caps.
 */
export const DnD35SpellScalingRuleSchema = z.object({
  baseValue: z.number().default(0),
  perCL: z.number().default(0),
  clStepInterval: z.number().int().positive().default(1),
  startAboveCL: z.number().int().nonnegative().default(0),
  selfTargetBonus: z.number().optional(),
  minCap: z.number().optional(),
  maxCap: z.number().optional()
});
export type DnD35SpellScalingRule = z.infer<typeof DnD35SpellScalingRuleSchema>;

/** Cost paid by the caster upon casting or at spell expiration (GP material, Focus, XP, Sacrifice, Corrupt). */
export const DnD35SpellCasterCostSchema = z.discriminatedUnion('costType', [
  z.object({
    costType: z.literal('material_gp'),
    amountGp: z.number().nonnegative(),
    consumedItemTag: z.string().optional(),
    description: z.string().optional()
  }),
  z.object({
    costType: z.literal('focus_gp'),
    minimumValueGp: z.number().nonnegative(),
    requiredItemTag: z.string().optional(),
    description: z.string().optional()
  }),
  z.object({
    costType: z.literal('xp'),
    xpAmount: z.number().int().nonnegative(),
    description: z.string().optional()
  }),
  z.object({
    costType: z.literal('ability_sacrifice'),
    ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
    harmKind: z.enum(['damage', 'drain', 'penalty']).default('drain'),
    diceFormula: z.string(),
    timing: z.enum(['on_cast', 'on_expiration']).default('on_cast'),
    description: z.string().optional()
  }),
  z.object({
    costType: z.literal('hp_sacrifice'),
    diceFormula: z.string(),
    description: z.string().optional()
  })
]);
export type DnD35SpellCasterCost = z.infer<typeof DnD35SpellCasterCostSchema>;

/** Spell component flags and exotic caster costs. */
export const DnD35SpellComponentsSchema = z.object({
  verbal: z.boolean().default(false),
  somatic: z.boolean().default(false),
  material: z.boolean().default(false),
  focus: z.boolean().default(false),
  divineFocus: z.boolean().default(false),
  sacrifice: z.boolean().default(false),
  corrupt: z.boolean().default(false),
  xpCost: z.number().int().nonnegative().optional(),
  materialCostGp: z.number().nonnegative().optional(),
  focusCostGp: z.number().nonnegative().optional(),
  requiredComponentTag: z.string().optional(),
  casterCosts: z.array(DnD35SpellCasterCostSchema).default([])
});
export type DnD35SpellComponents = z.infer<typeof DnD35SpellComponentsSchema>;

/** Saving throw descriptor for a spell or individual spell effect unit. */
export const DnD35SpellSavingThrowSchema = z.object({
  saveType: z.enum(['fort', 'ref', 'will', 'none']),
  effect: z.enum(['negates', 'half', 'partial', 'disbelief', 'harmless', 'none']).default('negates'),
  saveModifier: z.number().int().optional()
});
export type DnD35SpellSavingThrow = z.infer<typeof DnD35SpellSavingThrowSchema>;

/** Multi-role targeting and cluster distance constraints. */
export const DnD35SpellTargetingSchema = z.object({
  mode: z
    .enum([
      'personal',
      'single_creature',
      'multi_creature',
      'caster_and_multi_creature',
      'ray',
      'area',
      'object_or_creature',
      'spatial_zone'
    ])
    .default('single_creature'),
  maxTargetsScaling: DnD35SpellScalingRuleSchema.optional(),
  maxClusterSpanFt: z.number().int().positive().optional(),
  maxTargetHitDice: z.number().int().positive().optional(),
  totalHitDicePool: z.number().int().positive().optional(),
  validTargetCategories: z.array(DnD35TargetCategorySchema).optional()
});
export type DnD35SpellTargeting = z.infer<typeof DnD35SpellTargetingSchema>;

/** Illumination override descriptor for `[Light]` and `[Darkness]` spatial fields. */
export const DnD35FieldIlluminationOverrideSchema = z.object({
  level: z.enum(['bright', 'shadowy', 'darkness']),
  spellLevel: z.number().int().min(0).max(9).default(0),
  descriptors: z.array(z.string()).default([]),
  yieldsToDescriptors: z.array(z.string()).default([])
});
export type DnD35FieldIlluminationOverride = z.infer<typeof DnD35FieldIlluminationOverrideSchema>;

/** Common tag-conditioned envelope shared by all `DnD35SpellEffectUnit` variants. */
const SpellEffectUnitBaseSchema = z.object({
  unitId: z.string(),
  targetRole: z
    .enum(['primary_target', 'secondary_enemy', 'secondary_ally', 'caster', 'area_occupant'])
    .default('primary_target'),
  validTargetCategories: z.array(DnD35TargetCategorySchema).optional(),
  condition: DnD35ModifierTagConditionSchema.optional(),
  savingThrow: DnD35SpellSavingThrowSchema.optional(),
  allowsSpellResistance: z.boolean().optional(),
  /** Upper HD bound relative to effective Caster Level (`targetHitDice <= casterLevel + maxHdRelativeToCl`), e.g. for Holy Word / Blasphemy. */
  maxHdRelativeToCl: z.number().int().optional(),
  /** When true on a `targetRole: 'caster'` unit, only applies if >= 1 non-caster target fails its saving throw (e.g., Death Knell). */
  requiresPrimaryTargetFail: z.boolean().optional(),
  /** When this unit is active on >= 1 target, projects this tag onto the caster's selfTags (e.g. tether:battletide:enemy_affected). */
  emitsTetherTagToCaster: z.string().optional()
});

/** Filter classifying which sub-targets (items and/or natural weapon limbs) a spell overlay can target. */
export const DnD35SubTargetFilterSchema = z.enum([
  'item',
  'weapon',
  'armor_or_shield',
  'armor',
  'shield',
  'natural_weapon',
  'weapon_or_natural',
  'any'
]);
export type DnD35SubTargetFilter = z.infer<typeof DnD35SubTargetFilterSchema>;

/** Optional bulk/all-matching mode for any sub-targeted overlay effect (e.g. Greater Magic Fang +1 to all natural weapons). */
export const DnD35AllMatchingSubTargetOptionSchema = z.object({
  label: z.string().optional(),
  fixedBonusMagnitude: z.number().int().nonnegative().optional(),
  filterOverride: DnD35SubTargetFilterSchema.optional(),
  exclusive: z.boolean().optional()
});
export type DnD35AllMatchingSubTargetOption = z.infer<typeof DnD35AllMatchingSubTargetOptionSchema>;

/** Sub-unit union allowed inside `random_effect_table` entries (`unit` and `extraUnits`). */
const RandomEffectTableSubUnitSchema = z.discriminatedUnion('type', [
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('damage'),
    dice: z.string(),
    partialSaveDamageDice: z.string().optional(),
    diceCountScaling: DnD35SpellScalingRuleSchema.optional(),
    flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
    damageType: DnD35DamageTypeSchema.default('untyped'),
    isNonlethal: z.boolean().default(false),
    metamagicScalable: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('condition'),
    conditionId: z.string(),
    afflictionId: z.string().optional(),
    immediateOnset: z.boolean().optional(),
    duration: z.string().optional(),
    durationRoundsScaling: DnD35SpellScalingRuleSchema.optional(),
    eachRoundSaveRetry: z.boolean().default(false),
    maxTargetHitDice: z.number().int().positive().optional(),
    curesConditions: z.array(z.string()).default([])
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('save_or_die'),
    onFailOutcome: z.enum(['dead', 'blinded', 'stunned', 'petrified', 'banished']).default('dead'),
    minTargetCurrentHp: z.number().int().optional(),
    maxTargetCurrentHp: z.number().int().optional(),
    minTargetHitDice: z.number().int().positive().optional(),
    maxTargetHitDice: z.number().int().positive().optional(),
    durationFormula: z.string().optional(),
    onSavePartialDamageDice: z.string().optional(),
    onSavePartialFlatScaling: DnD35SpellScalingRuleSchema.optional(),
    onSaveDamageType: DnD35DamageTypeSchema.optional(),
    onSavePartialAbilityHarm: z
      .object({
        ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
        harmKind: z.enum(['penalty', 'damage', 'drain']).default('damage'),
        dice: z.string()
      })
      .optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('ability_harm'),
    ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
    harmKind: z.enum(['penalty', 'damage', 'drain']).default('penalty'),
    dice: z.string(),
    flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
    minimumScore: z.number().int().nonnegative().default(1),
    metamagicScalable: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('planar_transit'),
    transitKind: z.enum([
      'short_range_teleport',
      'long_range_teleport',
      'ethereal_jaunt',
      'blink',
      'astral_projection',
      'plane_shift'
    ]),
    maxRangeFt: z.number().int().nonnegative().optional(),
    endsCasterTurnAfterTransit: z.boolean().default(false),
    durationRoundsScaling: DnD35SpellScalingRuleSchema.optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('stat_bundle'),
    modifiers: z.array(DnD35DeclarativeModifierSchema).default([]),
    grantedTags: z.array(z.string()).default([]),
    durationRounds: z.number().int().positive().optional(),
    durationDice: z.string().optional()
  })
]);

/** Discriminated union of modular spell effect units (`DnD35SpellEffectUnitSchema`). */
export const DnD35SpellEffectUnitSchema = z.discriminatedUnion('type', [
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('damage'),
    dice: z.string(),
    partialSaveDamageDice: z.string().optional(),
    diceCountScaling: DnD35SpellScalingRuleSchema.optional(),
    flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
    projectileCountScaling: DnD35SpellScalingRuleSchema.optional(),
    damageType: DnD35DamageTypeSchema.default('untyped'),
    isNonlethal: z.boolean().default(false),
    metamagicScalable: z.boolean().default(true),
    ongoingBurnOnFailedSave: z
      .object({
        damageDice: z.string(),
        damageType: DnD35DamageTypeSchema.default('fire'),
        durationRounds: z.number().int().positive().default(10),
        statusId: z.string().default('burning'),
        displayName: z.string().optional()
      })
      .optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('healing'),
    dice: z.string(),
    flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
    projectileCountScaling: DnD35SpellScalingRuleSchema.optional(),
    requiresRangedTouchForHostile: z.boolean().default(false),
    invertsForUndead: z.boolean().default(true),
    isTemporaryHp: z.boolean().default(false),
    metamagicScalable: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('ability_harm'),
    ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
    harmKind: z.enum(['penalty', 'damage', 'drain']).default('penalty'),
    dice: z.string(),
    flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
    minimumScore: z.number().int().nonnegative().default(1),
    metamagicScalable: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('condition'),
    conditionId: z.string(),
    afflictionId: z.string().optional(),
    immediateOnset: z.boolean().optional(),
    duration: z.string().optional(),
    durationRoundsScaling: DnD35SpellScalingRuleSchema.optional(),
    eachRoundSaveRetry: z.boolean().default(false),
    maxTargetHitDice: z.number().int().positive().optional(),
    curesConditions: z.array(z.string()).default([])
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('stat_bundle'),
    effectBundle: DnD35EffectBundleSchema,
    /** Optional CL-based dynamic scaling overrides keyed by modifier.targetStat. */
    statScalingRules: z.record(z.string(), DnD35SpellScalingRuleSchema).optional(),
    chosenEnergyResistance: z
      .object({
        scaling: DnD35SpellScalingRuleSchema.optional(),
        tiers: z
          .array(
            z.object({
              minCl: z.number().int().positive(),
              value: z.number().int().nonnegative()
            })
          )
          .optional(),
        mode: z.enum(['resistance', 'absorption']).default('resistance'),
        defaultElement: DnD35DamageTypeSchema.default('fire'),
        allowedElements: z.array(DnD35DamageTypeSchema).default(['fire', 'cold', 'electricity', 'acid', 'sonic'])
      })
      .optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('spatial_field'),
    fieldType: z.string(),
    radiusFt: z.number().int().positive().default(10),
    anchorToCaster: z.boolean().default(false),
    blocksLoS: z.boolean().default(false),
    blocksLoE: z.boolean().default(false),
    movementCostMultiplier: z.number().positive().optional(),
    slipperyBalanceDc: z.number().int().positive().optional(),
    triggerSlipOnTurnStart: z.boolean().default(false),
    suppressedTags: z.array(z.string()).default([]),
    illuminationOverride: DnD35FieldIlluminationOverrideSchema.optional(),
    coverGeometry: z
      .object({
        coverTier: z.enum(['none', 'partial', 'standard', 'improved', 'total']).default('standard'),
        blocksLoS: z.boolean().default(false),
        blocksLoE: z.boolean().default(false)
      })
      .optional(),
    obscurementProfile: z
      .object({
        kind: z.enum(['natural_physical', 'magical_visual']).default('natural_physical'),
        closeRangeFt: z.number().int().nonnegative().optional(),
        closeRangeConcealmentPercent: z.number().min(0).max(100),
        distantConcealmentPercent: z.number().min(0).max(100)
      })
      .optional(),
    interactionWards: z.array(DnD35InteractionWardSchema).default([]),
    hazardDamage: z
      .object({
        dice: z.string().min(1),
        flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
        damageType: DnD35DamageTypeSchema.default('fire'),
        saveType: DnD35SaveTypeSchema.optional(),
        saveEffect: z.enum(['half', 'negates']).optional(),
        triggerOn: z
          .array(z.enum(['enter', 'turn_start']))
          .min(1)
          .default(['enter', 'turn_start'])
      })
      .optional(),
    illusionMaskProfile: DnD35IllusionMaskProfileSchema.optional(),
    inboundResourceSurcharge: z
      .object({
        poolId: z.string().min(1),
        surchargeAmount: z.number().int().positive(),
        excludeSource: z.boolean().optional()
      })
      .optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('retaliation_rider'),
    triggerCondition: z
      .enum(['melee_adjacent', 'melee_or_spell_adjacent', 'any_hit'])
      .default('melee_or_spell_adjacent'),
    dice: z.string().default('1d8'),
    flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
    damageType: DnD35DamageTypeSchema.default('force'),
    bypassesDr: z.boolean().default(true),
    maxUsesPerRound: z.number().int().positive().default(1),
    /** Optional bearer self-tag gate (e.g. `stance:fire_shield_mode:warm`) activating this retaliation rider. */
    requiredStanceTag: z.string().optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('spell_strike'),
    spellStrike: DnD35SpellStrikeDescriptorSchema
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('dispel'),
    maxCasterLevelBonus: z.number().int().positive().default(10),
    revokesPathPrefix: z.string().default('spell:'),
    ignoresUndispellable: z.boolean().default(false)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('quicken_cast_grant'),
    maxSpellLevelScaling: DnD35SpellScalingRuleSchema
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('energy_drain'),
    dice: z.string().default('1d4'),
    durationHoursScaling: DnD35SpellScalingRuleSchema.optional(),
    tempHpPerLevelToCaster: z.number().int().nonnegative().optional(),
    isPermanent: z.boolean().default(false)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('save_or_die'),
    onFailOutcome: z.enum(['dead', 'blinded', 'stunned', 'petrified', 'banished']).default('dead'),
    minTargetCurrentHp: z.number().int().optional(),
    maxTargetCurrentHp: z.number().int().optional(),
    minTargetHitDice: z.number().int().positive().optional(),
    maxTargetHitDice: z.number().int().positive().optional(),
    durationFormula: z.string().optional(),
    onSavePartialDamageDice: z.string().optional(),
    onSavePartialFlatScaling: DnD35SpellScalingRuleSchema.optional(),
    onSaveDamageType: DnD35DamageTypeSchema.optional(),
    onSavePartialAbilityHarm: z
      .object({
        ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']),
        harmKind: z.enum(['penalty', 'damage', 'drain']).default('damage'),
        dice: z.string()
      })
      .optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('summon'),
    summonPool: z
      .array(
        z.object({
          raceId: z.string(),
          templateId: z.string().optional(),
          templateIds: z.array(z.string()).optional(),
          countDice: z.string().default('1'),
          minCasterLevel: z.number().int().positive().default(1)
        })
      )
      .min(1),
    durationRoundsScaling: DnD35SpellScalingRuleSchema.optional(),
    ephemeralFlankerOnly: z.boolean().default(false),
    controlBudget: z
      .object({
        poolKey: z.string(),
        maxHdPerCl: z.number().nonnegative().optional(),
        maxFlatHd: z.number().int().nonnegative().optional(),
        commandRangeFt: z.number().int().positive().default(60),
        overflowPolicy: z.enum(['release_oldest', 'block']).default('release_oldest'),
        onControlLost: z.enum(['turn_hostile', 'unsummon', 'become_uncontrolled']).default('turn_hostile')
      })
      .optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('form_overlay'),
    overlayMode: z.enum(['baleful_polymorph', 'polymorph', 'shapechange']).default('polymorph'),
    allowedCreatureTypes: z.array(z.string()).default([]),
    maxHitDiceScaling: z.number().int().positive().or(DnD35SpellScalingRuleSchema).optional(),
    grantsExAbilities: z.boolean().default(false),
    grantsSuAbilities: z.boolean().default(false),
    freeActionFormShift: z.boolean().default(false)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('terrain_sculpt'),
    sculptMode: z.enum(['carve', 'shape', 'transmute', 'fill']).default('carve'),
    requiredSourceTags: z.array(z.string()).default([]),
    targetTileId: z.string(),
    fallbackTileTags: z.array(z.string()).default([]),
    radiusTiles: z.number().int().nonnegative().default(0),
    durationTurnsScaling: DnD35SpellScalingRuleSchema.optional(),
    revertTileId: z.string().optional(),
    spawnFluidKind: z.enum(['none', 'water', 'magma', 'oil', 'mud']).optional(),
    spawnFluidDepth: z.number().int().min(1).max(7).optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('fluid_spawn'),
    fluidKind: z.enum(['water', 'magma', 'oil', 'mud']).default('water'),
    depth: z.number().int().min(1).max(7).default(4),
    radiusTiles: z.number().int().nonnegative().default(1),
    depthScaling: DnD35SpellScalingRuleSchema.optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('item_overlay'),
    targetItemFilter: DnD35SubTargetFilterSchema.default('any'),
    allowCreatureTarget: z.boolean().optional(),
    enhancementScaling: DnD35SpellScalingRuleSchema.optional(),
    allMatchingOption: DnD35AllMatchingSubTargetOptionSchema.optional(),
    effectBundle: DnD35EffectBundleSchema.optional(),
    emitsTargetItemTag: z.string().optional(),
    triggerDescriptor: z
      .object({
        triggerType: z.literal('touch_or_hit').default('touch_or_hit'),
        targetTagsAny: z.array(z.string()).default([]),
        targetCondition: DnD35ModifierTagConditionSchema.optional(),
        charges: z.number().int().positive().default(1),
        damageDice: z.string().default('1d4'),
        damageDiceCountScaling: DnD35SpellScalingRuleSchema.optional(),
        damageType: DnD35DamageTypeSchema.default('positive'),
        saveType: DnD35SaveTypeSchema.optional(),
        onFailedSaveConditionId: z.string().optional(),
        onFailedSaveDurationFormula: z.string().optional(),
        onSavedConditionId: z.string().optional(),
        onSavedDurationFormula: z.string().optional(),
        revertsShapechanger: z.boolean().optional()
      })
      .optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('contingency'),
    trigger: z.enum(['on_lethal_hp_threshold']).default('on_lethal_hp_threshold'),
    healPerCl: z.number().int().nonnegative().optional(),
    healCap: z.number().int().nonnegative().optional(),
    flatHeal: z.number().int().nonnegative().optional(),
    cureConditionIds: z.array(z.string()).default([]),
    consumesStatus: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('discharge_buff'),
    triggerWindows: z
      .array(
        z.enum([
          'before_melee_attack',
          'before_any_attack',
          'on_enemy_adjacent_move',
          'on_enemy_spell_cast',
          'on_will_save',
          'on_fort_save',
          'on_ref_save',
          'on_any_save',
          'on_incoming_psionic_or_spell',
          'on_lethal_hp_threshold',
          'on_skill_check'
        ])
      )
      .default([]),
    durationRoundsAfterDischarge: z.number().int().nonnegative().default(1),
    actionCost: z.enum(['immediate', 'free']).default('immediate'),
    effectBundle: DnD35EffectBundleSchema,
    statScalingRules: z.record(z.string(), DnD35SpellScalingRuleSchema).optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('spell_turning_pool'),
    turnLevelsDice: z.string().default('1d4+6'),
    expireWhenDepleted: z.boolean().default(true),
    modalRequiredStanceTag: z.string().optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('spell_slot_multiply'),
    maxSpellLevel: z.number().int().min(1).max(9).default(3),
    multiplier: z.number().int().min(2).max(5).default(3),
    requirePrepared: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('swap_positions'),
    requireWillingAlly: z.boolean().default(true),
    provokesAoO: z.boolean().default(false)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('grant_breath_weapon'),
    defaultModeId: z.string(),
    diceCountScaling: DnD35SpellScalingRuleSchema.optional(),
    modes: z.array(
      z.object({
        modeId: z.string(),
        name: z.string(),
        shape: z.enum(['cone', 'line']).default('cone'),
        baseRangeFt: z.number().int().positive().default(15),
        damageTypes: z.array(DnD35DamageTypeSchema).default([]),
        dieType: z.enum(['d4', 'd6', 'd8', 'd10', 'd12']).default('d8'),
        diceCountOverride: z.number().int().nonnegative().optional(),
        saveType: DnD35SaveTypeSchema.default('ref'),
        saveEffect: z.enum(['half', 'negates']).default('half'),
        rechargeDice: z.string().default('1d4'),
        applyConditionId: z.string().optional(),
        conditionDurationDice: z.string().optional()
      })
    )
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('penance_assignment'),
    trackId: z.string().default('atonement_penance'),
    label: z.string().default('Penance'),
    durationDays: z.number().int().positive().default(7),
    completionDeedTags: z.array(z.string()).default([]),
    watchedRules: z.array(DnD35InvariantConditionRuleSchema).default([]),
    clearsViolatedTrackIds: z.array(z.string()).default([]),
    atonesAllViolatedTracks: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('planar_transit'),
    transitKind: z.enum([
      'short_range_teleport',
      'long_range_teleport',
      'ethereal_jaunt',
      'blink',
      'astral_projection',
      'plane_shift'
    ]),
    maxRangeFt: z.number().int().nonnegative().optional(),
    endsCasterTurnAfterTransit: z.boolean().default(false),
    durationRoundsScaling: DnD35SpellScalingRuleSchema.optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('resurrection'),
    maxDeadTurnsBase: z.number().int().nonnegative().optional(),
    maxDeadDaysPerCl: z.number().int().nonnegative().optional(),
    maxDeadDaysFlat: z.number().int().nonnegative().optional(),
    maxDeadYearsPerCl: z.number().int().nonnegative().optional(),
    requiresIntactCorpse: z.boolean().default(true),
    requiresAnyRemains: z.boolean().default(true),
    levelLoss: z.number().int().nonnegative().default(1),
    level1ConLoss: z.number().int().nonnegative().default(2),
    restoredHpPolicy: z.enum(['minus_one_stable', 'one_per_hd', 'full']).default('full'),
    excludedCreatureTypes: z.array(z.string()).default([]),
    excludedCausesOfDeath: z.array(z.string()).default([]),
    allowNonNativeOutsiders: z.boolean().default(false),
    reincarnateTableId: z.string().optional(),
    bypassWillingnessCheck: z.boolean().default(false)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('corpse_commune'),
    questionsPerTwoCl: z.number().int().positive().default(1),
    cooldownDays: z.number().int().positive().default(7),
    saveType: DnD35SaveTypeSchema.default('will')
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('modify_taint'),
    mode: z.enum(['inflict', 'dispel', 'detect']).default('detect'),
    axis: z.enum(['corruption', 'depravity', 'both']).default('both'),
    delta: z.number().int().optional(),
    removeDice: z.string().optional(),
    saveType: DnD35SaveTypeSchema.optional(),
    rangeFt: z.number().int().positive().default(60)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('diagnose_afflictions'),
    rangeFt: z.number().int().positive().default(60),
    detectTaintedConsumables: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('purify_consumables'),
    rangeFt: z.number().int().positive().default(10)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('apply_reactive_affliction_ward'),
    afflictionId: z.string().min(1),
    durationTurnsPerLevel: z.number().int().positive().optional(),
    dcOverride: z.number().int().positive().optional()
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('information_query'),
    queryKind: z.enum([
      'identify_items',
      'detect_hidden',
      'creature_lore',
      'quest_omen',
      'surface_thoughts',
      'locate_target',
      'route_guidance',
      'wilderness_survey',
      'remote_perception'
    ]),
    rangeFt: z.number().int().positive().optional(),
    maxItems: z.number().int().positive().optional(),
    revealTargetLore: z.boolean().default(false)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('decoy_pool'),
    countDice: z.string().default('1d4'),
    countScaling: DnD35SpellScalingRuleSchema.optional(),
    maxCount: z.number().int().positive().default(8),
    piercedByVisualSight: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('grant_temporary_sla'),
    maxSpellLevel: z.number().int().min(0).max(9).default(2),
    usesPerSpell: z.number().int().positive().default(1),
    casterLevelFormula: z.enum(['caster', 'fixed']).default('caster'),
    fixedCasterLevel: z.number().int().positive().optional(),
    defaultSpellIds: z.array(z.string().min(1)).default([]),
    hdTiers: z
      .array(
        z.object({
          minHd: z.number().int().nonnegative(),
          spellIds: z.array(z.string().min(1)).min(1)
        })
      )
      .default([])
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('random_effect_table'),
    rollDice: z.string().default('1d8'),
    doubleRollOnValue: z.number().int().positive().optional(),
    entries: z
      .array(
        z.object({
          rollValues: z.array(z.number().int().positive()).min(1),
          label: z.string().optional(),
          unit: RandomEffectTableSubUnitSchema,
          extraUnits: z.array(RandomEffectTableSubUnitSchema).optional()
        })
      )
      .min(1)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('initiative_shift'),
    bonus: z.number().int().optional(),
    setToCasterInitiativeMinusOne: z.boolean().default(false),
    grantImmediateTurnRefresh: z.boolean().default(false)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('grant_ally_action'),
    actionKind: z.enum(['move', 'standard', 'full_round', 'five_foot_step']),
    excludeSelf: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('cleanse_conditions'),
    maxCount: z.number().int().positive().default(1),
    includeConditions: z.boolean().default(true),
    includeDebuffStatuses: z.boolean().default(true),
    excludeInstantaneousOrPermanent: z.boolean().default(true)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('ally_immediate_attack_or_move'),
    excludeSelf: z.boolean().default(true),
    maxAllies: z.number().int().positive().default(8)
  }),
  SpellEffectUnitBaseSchema.extend({
    type: z.literal('resource_pool_delta'),
    poolId: z.string().min(1).default('power_points'),
    mode: z.enum(['drain', 'restore', 'transfer_to_caster', 'give_from_caster']).default('drain'),
    dice: z.string().default('0'),
    flatBonusScaling: DnD35SpellScalingRuleSchema.optional(),
    transferRatio: z.number().min(0).max(2).default(1),
    recipientPoolId: z.string().min(1).optional(),
    allowExceedMax: z.boolean().default(false),
    saveHalf: z.boolean().default(false)
  })
]);
export type DnD35SpellEffectUnit = z.infer<typeof DnD35SpellEffectUnitSchema>;

/** Declarative immediate-cast reaction metadata authored on reactive spells (e.g. Delay Death). */
export const DnD35ImmediateSpellReactionSchema = z.object({
  triggerWindows: z
    .array(
      z.enum([
        'on_lethal_hp_threshold',
        'on_any_save',
        'on_will_save',
        'on_fort_save',
        'on_ref_save',
        'before_melee_attack',
        'before_any_attack',
        'on_incoming_psionic_or_spell',
        'on_enemy_spell_cast',
        'on_skill_check'
      ])
    )
    .default([]),
  allowProtectAlly: z.boolean().default(true),
  maxRangeFtOverride: z.number().int().nonnegative().optional()
});
export type DnD35ImmediateSpellReaction = z.infer<typeof DnD35ImmediateSpellReactionSchema>;

/** Zod schema for a declarative, tag-driven D&D 3.5e spell definition (`spells/<id>.json`). */
export const DnD35SpellDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('srd'),
  description: z.string().default(''),
  level: z.number().int().min(0).max(9),
  levelByClass: z.record(z.string(), z.number().int().min(0).max(9)).default({}),
  levelByDomain: z.record(z.string(), z.number().int().min(1).max(9)).default({}),
  /** Tag-generalized access map (e.g. "feat:initiate_of_bane": 5, "special:sanctified": 8). */
  levelByAccessTag: z.record(z.string(), z.number().int().min(0).max(9)).default({}),
  school: z.string(),
  subschool: z.string().optional(),
  descriptors: z.array(z.string()).default([]),
  classification: z.enum(['spell', 'ex', 'sp', 'su']).default('spell'),
  castingTime: z
    .enum(['standard', 'full_round', '1_round', 'swift', 'immediate', '1_minute', '10_minutes', '1_hour'])
    .default('standard'),
  range: z.enum(['personal', 'touch', 'close', 'medium', 'long', 'fixed', 'unlimited']).default('close'),
  duration: z.string().default('instantaneous'),
  components: DnD35SpellComponentsSchema,
  allowsSpellResistance: z.boolean().default(true),
  savingThrow: DnD35SpellSavingThrowSchema.optional(),
  targeting: DnD35SpellTargetingSchema.optional(),
  aoeShape: z.enum(['single', 'burst', 'spread', 'cone', 'line', 'cylinder', 'emanation', 'wall']).default('single'),
  aoeRadiusFt: z.number().int().nonnegative().default(0),
  damageDice: z.string().optional(),
  damageType: DnD35DamageTypeSchema.optional(),
  effectBundle: DnD35EffectBundleSchema.optional(),
  effectUnits: z.array(DnD35SpellEffectUnitSchema).default([]),
  immediateReaction: DnD35ImmediateSpellReactionSchema.optional(),
  castCondition: DnD35ModifierTagConditionSchema.optional(),
  minSettlementCategoryId: z.string().optional(),
  effectLifecycle: DnD35EffectLifecycleDescriptorSchema.optional(),
  wishDescriptor: DnD35WishLikeDescriptorSchema.optional(),
  tags: z.array(z.string()).default([])
});
export type DnD35SpellDefinition = z.infer<typeof DnD35SpellDefinitionSchema>;
