import { z } from 'zod';
import { DND35E_POISON_QUALITY_VALUES } from '../constants/protocol_keys.constants.ts';
import { AbilityIdSchema, DnD35ConditionIdSchema } from '../types/system/base_system.types.ts';

/** Supported canonical D&D 3.5e affliction families. */
export const DnD35AfflictionKindSchema = z.enum(['disease', 'poison', 'ravage', 'affliction', 'positoxin']);
export type DnD35AfflictionKind = z.infer<typeof DnD35AfflictionKindSchema>;

/** Classification determining whether nonmagical immunities (e.g. Purity of Body) block the affliction. */
export const DnD35AfflictionMagicClassSchema = z.enum(['ex', 'su', 'sp']);
export type DnD35AfflictionMagicClass = z.infer<typeof DnD35AfflictionMagicClassSchema>;

/** Canonical exposure/delivery vectors aligned with `DELIVERY_VECTOR_TAG_MAP`. */
export const DnD35AfflictionVectorSchema = z.enum([
  'injury',
  'contact',
  'inhaled',
  'ingested',
  'spell',
  'swarm',
  'environmental',
  'aura'
]);
export type DnD35AfflictionVector = z.infer<typeof DnD35AfflictionVectorSchema>;

/** Single ability score loss term applied during an initial or periodic affliction stage. */
export const DnD35AfflictionAbilityDeltaSchema = z.object({
  ability: AbilityIdSchema,
  dice: z.string().min(1),
  mode: z.enum(['damage', 'drain']).default('damage')
});
export type DnD35AfflictionAbilityDelta = z.infer<typeof DnD35AfflictionAbilityDeltaSchema>;

/** Optional condition applied by an affliction stage. */
export const DnD35AfflictionStageConditionSchema = z.object({
  conditionId: DnD35ConditionIdSchema,
  durationDice: z.string().optional(),
  durationUnit: z.enum(['round', 'minute', 'hour', 'day']).default('round'),
  onlyOnCollapse: z.boolean().optional()
});
export type DnD35AfflictionStageCondition = z.infer<typeof DnD35AfflictionStageConditionSchema>;

/** Mechanical payload resolved when an affliction inflicts its initial, onset, or periodic effect. */
export const DnD35AfflictionStagePayloadSchema = z.object({
  abilityDeltas: z.array(DnD35AfflictionAbilityDeltaSchema).default([]),
  hpDamageDice: z.string().optional(),
  hpDamageType: z.string().optional(),
  conditions: z.array(DnD35AfflictionStageConditionSchema).default([]),
  drainEscalationSave: z
    .object({
      saveType: z.enum(['fort', 'ref', 'will']).default('fort'),
      dcOffset: z.number().int().default(0)
    })
    .optional(),
  thresholdCheck: z
    .object({
      triggerAbility: AbilityIdSchema,
      minSingleRollDamage: z.number().int().positive(),
      saveType: z.enum(['fort', 'ref', 'will']).default('fort'),
      onFailConditionId: DnD35ConditionIdSchema,
      permanent: z.boolean().default(true)
    })
    .optional(),
  preventNaturalAbilityHealing: z.boolean().default(false),
  preventMagicalAbilityHealing: z.boolean().default(false),
  specialHookTag: z.string().optional()
});
export type DnD35AfflictionStagePayload = z.infer<typeof DnD35AfflictionStagePayloadSchema>;

/**
 * Declarative D&D 3.5e Disease, Poison, Ravage, Affliction, or Positoxin registry definition
 * stored in `public/data/rulesets/dnd35e/{diseases,poisons}/*.json`.
 */
export const DnD35AfflictionDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: DnD35AfflictionKindSchema,
  magicClass: DnD35AfflictionMagicClassSchema.default('ex'),
  deliveryVectors: z.array(DnD35AfflictionVectorSchema).min(1),
  saveType: z.enum(['fort', 'will', 'ref']).default('fort'),
  defaultDc: z.number().int().min(1),
  incubation: z
    .object({
      mode: z.enum(['immediate', 'dice', 'fixed']).default('immediate'),
      dice: z.string().optional(),
      turns: z.number().int().nonnegative().optional(),
      unit: z.enum(['round', 'minute', 'hour', 'day']).default('day')
    })
    .default({ mode: 'immediate', turns: 0, unit: 'round' }),
  initialEffects: DnD35AfflictionStagePayloadSchema.optional(),
  periodicEffects: z.object({
    saveOnTrigger: z.boolean().default(true),
    intervalDiceOrFixed: z.string().default('1 day'),
    intervalTurns: z.number().int().positive().optional(),
    maxStages: z.number().int().positive().optional(),
    payload: DnD35AfflictionStagePayloadSchema
  }),
  recovery: z.object({
    mode: z.enum(['consecutive_saves', 'total_saves', 'magic_only', 'single_stage']).default('single_stage'),
    savesRequired: z.number().int().nonnegative().default(1)
  }),
  cureRequirements: z
    .object({
      requiredLockTagsFirst: z.array(z.string()).default([]),
      casterLevelCheckDc: z.number().int().positive().optional(),
      healingCasterLevelCheckDc: z.number().int().positive().optional(),
      neutralizeCountsAsSaves: z.number().int().nonnegative().optional(),
      spellResistanceFromDc: z.boolean().default(false)
    })
    .default({ requiredLockTagsFirst: [], spellResistanceFromDc: false }),
  targetingAndBypass: z
    .object({
      requiredTargetTagsAny: z.array(z.string()).optional(),
      bypassImmunityTags: z.array(z.string()).optional(),
      addSourceCharismaToDamage: z.boolean().default(false),
      extraEvilTierBonusDamage: z.number().int().nonnegative().default(0),
      antimagic: z.boolean().default(false)
    })
    .default({ addSourceCharismaToDamage: false, extraEvilTierBonusDamage: 0, antimagic: false }),
  qualities: z.array(z.enum(DND35E_POISON_QUALITY_VALUES)).default([]),
  contagious: z
    .object({
      enabled: z.boolean().default(false),
      vectors: z.array(DnD35AfflictionVectorSchema).default([])
    })
    .optional(),
  onZeroScoreOrDeath: z
    .object({
      spawnRaceId: z.string().optional(),
      applyTemplateId: z.string().optional(),
      permanentConditionId: DnD35ConditionIdSchema.optional()
    })
    .optional(),
  marketPriceGp: z.number().nonnegative().optional(),
  craftDc: z.number().int().positive().optional(),
  description: z.string().default('')
});
export type DnD35AfflictionDefinition = z.infer<typeof DnD35AfflictionDefinitionSchema>;
