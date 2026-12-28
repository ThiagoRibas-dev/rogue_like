import { z } from 'zod';
import { zColor, zRef, zTagArray } from '../editor_metadata.types.ts';
import { SpeciesCompatibilityRuleSchema } from '../lifecycle.types.ts';
import { ContentSourceOriginSchema, ResourcePoolSpecSchema } from './meta.ts';
import { FactionRelationEnum } from './world.ts';

/** Zod enum for categories of items. */
export const ItemCategoryEnum = z.enum(['consumable', 'weapon', 'armor', 'tool', 'misc', 'equipment']);
/** Inferred type representing an item category. */
export type ItemCategory = z.infer<typeof ItemCategoryEnum>;

/** Zod enum for available equipment slots. */
export const EquipmentSlotEnum = z.enum([
  'head',
  'neck',
  'torso',
  'back',
  'arm',
  'hand',
  'finger',
  'leg',
  'foot',
  'eyes',
  'shoulders',
  'body',
  'waist',
  'ring',
  'held',
  'main_hand',
  'off_hand',
  'two_handed',
  'ranged'
]);
/** Inferred type representing an equipment slot. */
export type EquipmentSlot = z.infer<typeof EquipmentSlotEnum>;

/** Declarative activation budget schema for multi-period item/ability charge limits (`M219`). */
export const ActivationBudgetDefinitionSchema = z.object({
  period: z.enum(['turn', 'day', 'week', 'custom_turns']),
  maxUses: z.number().int().positive(),
  periodTurns: z.number().int().positive().optional(),
  customPeriodTurns: z.number().int().positive().optional(),
  budgetId: z.string().min(1).optional()
});
/** Inferred type for an activation budget definition. */
export type ActivationBudgetDefinition = z.infer<typeof ActivationBudgetDefinitionSchema>;

/** Declarative actor-spawning & controller-link configuration for item effects (`M219`). */
export const SpawnActorLinkConfigSchema = z.object({
  entityTemplateId: zRef('entity', { inlineCreateTarget: 'entity' }).optional(),
  candidateTemplateIds: z.array(zRef('entity')).optional(),
  linkKind: z.enum(['summon', 'companion', 'controlled_target']).default('summon'),
  linkRole: z.enum(['companion', 'livestock', 'resident', 'retainer', 'mount', 'guard', 'laborer', 'pet']).optional(),
  durationTurns: z.number().int().positive().optional(),
  oneAtATime: z.boolean().optional(),
  exclusiveGroupId: z.string().min(1).optional(),
  requiresControlContest: z.boolean().optional(),
  controlDifficulty: z.number().int().optional()
});
/** Inferred type for an item spawn-actor-link configuration. */
export type SpawnActorLinkConfig = z.infer<typeof SpawnActorLinkConfigSchema>;

/** Declarative vitality / natural-healing / bleed-negation modifiers on an item (`M219`). */
export const VitalityModifiersSchema = z.object({
  naturalHealingBonus: z.number().optional(),
  naturalHealingMultiplier: z.number().positive().optional(),
  negateBleed: z.boolean().optional()
});
/** Inferred type for item vitality modifiers. */
export type VitalityModifiers = z.infer<typeof VitalityModifiersSchema>;

/** Zod schema defining an item registry template. */
export const ItemDefinitionSchema = z.object({
  id: z.string(),
  baseItemId: zRef('item').optional(),
  name: z.string(),
  unidentifiedName: z.string().default('Unidentified Item'),
  description: z.string().default(''),
  glyph: z.string().length(1).default('?'),
  fg: zColor().default('#ffffff'),
  bg: zColor().default('#000000'),
  char: z.string().length(1).optional(),
  color: zColor().optional(),
  spriteId: zRef('sprite').optional(),
  sourceOrigin: ContentSourceOriginSchema.optional(),
  category: ItemCategoryEnum.default('misc'),
  tags: zTagArray().default([]),
  weight: z.number().nonnegative().default(0),
  baseValue: z.number().nonnegative().default(0),
  furnitureQuality: z.number().positive().optional(),
  currencyUnit: zRef('currency').optional(),
  currencyGrant: z
    .object({
      denominationId: zRef('currency').min(1),
      amount: z.number().int().positive()
    })
    .optional(),
  isArtifact: z.boolean().optional(),
  fixedLoadedWeightLbs: z.number().nonnegative().optional(),
  attunementDaysRequired: z.number().int().positive().optional(),
  casterLevel: z.number().int().positive().optional(),
  maxSockets: z.number().int().nonnegative().optional(),
  weaponStats: z.unknown().optional(),
  armorStats: z.unknown().optional(),
  specialMaterial: z.unknown().optional(),
  magicalProperties: z.unknown().optional(),
  enhancements: z.array(z.string()).optional(),
  effectBundle: z.unknown().optional(),
  activationBudget: ActivationBudgetDefinitionSchema.optional(),
  vitalityModifiers: VitalityModifiersSchema.optional(),
  handsRequired: z.number().int().nonnegative().optional(),
  resourcePools: z.array(ResourcePoolSpecSchema).optional(),
  speciesCompatibilityOverrides: z.array(SpeciesCompatibilityRuleSchema).optional(),
  freshnessTurns: z.number().int().positive().optional(),
  spoiled: z.boolean().optional(),
  consumable: z
    .object({
      effectId: zRef('effect', { inlineCreateTarget: 'effect' }),
      charges: z.number().int().positive().optional()
    })
    .optional(),
  equippable: z
    .object({
      slot: EquipmentSlotEnum,
      attackBonus: z.number().int().default(0),
      defenseBonus: z.number().int().default(0),
      maxHpBonus: z.number().int().default(0),
      carryBonus: z.number().int().default(0),
      carryWeightBonusLbs: z.number().nonnegative().optional(),
      onHit: z
        .object({
          statusId: zRef('status', { inlineCreateTarget: 'status' }),
          duration: z.number().int().positive()
        })
        .optional()
    })
    .optional(),
  throwable: z
    .object({
      range: z.number().int().positive(),
      damage: z.number().int().nonnegative().optional(),
      damageDice: z.string().optional(),
      damageType: z.string().optional(),
      splashRadiusFt: z.number().nonnegative().optional(),
      splashDamage: z.number().int().nonnegative().optional(),
      targetTagsAny: z.array(z.string()).optional(),
      secondaryBurn: z
        .object({
          statusId: zRef('status', { inlineCreateTarget: 'status' }).optional(),
          damageDice: z.string(),
          damageType: z.string(),
          durationTurns: z.number().int().positive()
        })
        .optional(),
      areaStatusEffect: z
        .object({
          statusId: zRef('status', { inlineCreateTarget: 'status' }),
          radiusFt: z.number().nonnegative(),
          durationTurns: z.number().int().positive(),
          durationDice: z.string().optional(),
          saveType: z.enum(['fort', 'ref', 'will']).optional(),
          saveDc: z.number().int().positive().optional(),
          directHitAlsoAppliesStatusId: zRef('status', { inlineCreateTarget: 'status' }).optional(),
          acousticDb: z.number().nonnegative().optional(),
          revealsStealth: z.boolean().optional()
        })
        .optional(),
      deployFieldOnImpact: z.boolean().optional(),
      destroyOnImpact: z.boolean().optional()
    })
    .optional(),
  probeReachFt: z.number().int().positive().optional(),
  matterShaping: z
    .object({
      checkAbility: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('wis'),
      checkDc: z.number().int().positive(),
      maxWeightLbs: z.number().nonnegative(),
      forbidMagical: z.boolean().default(true)
    })
    .optional(),
  zappable: z
    .object({
      range: z.number().int().positive(),
      pattern: z.enum(['beam', 'bolt', 'cone']),
      effectId: zRef('effect', { inlineCreateTarget: 'effect' }),
      charges: z.number().int().positive().optional(),
      maxCharges: z.number().int().positive().optional(),
      currentCharges: z.number().int().nonnegative().optional(),
      spellId: z.string().optional()
    })
    .optional(),
  lightSource: z
    .object({
      radiusFt: z.number().nonnegative(),
      shadowyRadiusFt: z.number().nonnegative().optional(),
      coneAngleDeg: z.number().min(1).max(360).optional(),
      fuelTurns: z.number().int().nonnegative().optional(),
      requiresIgnition: z.boolean().optional(),
      defaultLit: z.boolean().optional()
    })
    .optional(),
  coating: z
    .object({
      statusId: zRef('status', { inlineCreateTarget: 'status' }),
      charges: z.number().int().positive(),
      duration: z.number().int().positive(),
      bonusDamageDice: z.string().optional(),
      bonusDamageType: z.string().optional(),
      targetConditionTag: zRef('tag').optional(),
      isPoison: z.boolean().optional(),
      poisonId: zRef('poison').optional(),
      dcOverride: z.number().int().min(1).optional(),
      qualities: z.array(z.string()).optional()
    })
    .optional(),
  deployment: z
    .object({
      fieldId: zRef('field', { inlineCreateTarget: 'field' }),
      duration: z.number().int().positive()
    })
    .optional(),
  crossingRecipe: z
    .object({
      crossingKind: z.enum(['bridge', 'rope_line', 'ladder_span', 'frozen_surface']),
      requiredPartnerTags: zTagArray().default([]),
      requiredSkill: zRef('skill').optional(),
      skillDc: z.number().int().nonnegative().optional(),
      consumesItems: z.boolean().default(true),
      maxRangeTiles: z.number().int().positive().default(4)
    })
    .optional(),
  structural: z
    .object({
      materialId: zRef('material'),
      thicknessInches: z.number().positive(),
      hp: z.number().int().nonnegative().optional(),
      maxHp: z.number().int().positive().optional(),
      hardnessOverride: z.number().int().nonnegative().optional(),
      isDoor: z.boolean().optional(),
      isOpen: z.boolean().optional(),
      isLocked: z.boolean().optional(),
      openLockDc: z.number().int().nonnegative().optional(),
      isStuck: z.boolean().optional(),
      isSpiked: z.boolean().optional(),
      breakDc: z.number().int().nonnegative().optional(),
      isRuined: z.boolean().optional()
    })
    .optional()
});
/** Inferred type for an item definition. */
export type ItemDefinition = z.infer<typeof ItemDefinitionSchema>;

/** Zod enum for item usability side effects. */
export const ItemEffectTypeEnum = z.enum([
  'heal',
  'damage',
  'damage_nearest',
  'damage_area',
  'apply_status',
  'identify',
  'satiate',
  'spawn_actor_link'
]);
/** Inferred type representing an item effect type. */
export type ItemEffectType = z.infer<typeof ItemEffectTypeEnum>;

/** Zod schema describing an item effect template. */
export const ItemEffectDefinitionSchema = z.object({
  id: z.string(),
  type: ItemEffectTypeEnum,
  value: z.number(),
  range: z.number().int().positive().optional(),
  radius: z.number().int().positive().optional(),
  statusId: zRef('status', { inlineCreateTarget: 'status' }).optional(),
  duration: z.number().int().positive().optional(),
  message: z.string(),
  tags: zTagArray().optional(),
  activationBudget: ActivationBudgetDefinitionSchema.optional(),
  spawnActorLink: SpawnActorLinkConfigSchema.optional(),
  targetFilters: z
    .object({
      requireTags: zTagArray().optional(),
      excludeTags: zTagArray().optional(),
      factions: z.array(FactionRelationEnum).optional()
    })
    .optional()
});
/** Inferred type for an item effect definition. */
export type ItemEffectDefinition = z.infer<typeof ItemEffectDefinitionSchema>;
