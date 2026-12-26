/**
 * @file Zod schemas for D&D 3.5e Tome of Battle Martial Maneuvers, Stances, and Initiator Class Profiles.
 */

import { z } from 'zod';
import { ContentSourceOriginSchema } from './base_system.types.ts';
import {
  DnD35DeclarativeModifierSchema,
  DnD35ModifierTagConditionSchema,
  DnD35PassiveAuraSchema,
  DnD35RuleOverrideEntrySchema,
  DnD35WeaponStrikeRiderSchema,
  PrerequisiteNodeSchema
} from './effect_system.types.ts';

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
  bypassesAllDrAndHardness: z.boolean().default(false),
  allowStructuralTarget: z.boolean().default(false),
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
  preAttackSkillCheck: z
    .object({
      skillId: z.string(),
      dcMode: z.enum(['target_ac']).default('target_ac'),
      onSuccessFlatFooted: z.boolean().default(true),
      onSuccessExtraDamageDice: z.string().optional(),
      onFailureAttackPenalty: z.number().int().default(0)
    })
    .optional(),
  dualWeaponStrike: z
    .object({
      requireTwoWeapons: z.boolean().default(true),
      attackPenaltyAll: z.number().int().default(-2)
    })
    .optional(),
  onHitHeal: z
    .object({
      dice: z.string().optional(),
      flatBonus: z.number().int().default(0),
      initiatorLevelBonusCap: z.number().int().nonnegative().optional(),
      rangeFt: z.number().int().nonnegative().default(10),
      targetScope: z.enum(['self', 'self_or_ally']).default('self_or_ally'),
      blockInanimateTargets: z.boolean().default(true)
    })
    .optional()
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
      targetScope: z.enum(['self', 'self_or_ally']).default('self_or_ally')
    })
    .optional()
});
export type DnD35ManeuverStanceProfile = z.infer<typeof DnD35ManeuverStanceProfileSchema>;

/** Zod schema for a declarative Tome of Battle maneuver or stance (`maneuvers/<id>.json`). */
export const DnD35ManeuverDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceOrigin: ContentSourceOriginSchema.default('non_srd'),
  discipline: DnD35MartialDisciplineSchema,
  level: z.number().int().min(1).max(9),
  maneuverType: z.enum(['strike', 'boost', 'counter', 'stance']),
  classification: z.enum(['ex', 'su']).default('ex'),
  actionCost: z.enum(['standard', 'full_round', 'swift', 'immediate']).default('standard'),
  range: z.enum(['melee_attack', 'personal', 'close', 'touch']).default('melee_attack'),
  description: z.string(),
  prerequisites: PrerequisiteNodeSchema.optional(),
  initiationCondition: DnD35ModifierTagConditionSchema.optional(),
  strikeProfile: DnD35ManeuverStrikeProfileSchema.optional(),
  stanceProfile: DnD35ManeuverStanceProfileSchema.optional()
});
export type DnD35ManeuverDefinition = z.infer<typeof DnD35ManeuverDefinitionSchema>;

/** Declarative Initiator class configuration hosted on `DnD35ClassDefinitionSchema`. */
export const DnD35ClassInitiatorProfileSchema = z.object({
  deckId: z.string(),
  disciplines: z.array(DnD35MartialDisciplineSchema).min(1),
  refreshPolicy: z.enum(['random_draw_auto_refresh', 'action_recovery']),
  fullInitiatorProgression: z.boolean().default(true),
  maneuversKnownByLevel: z.record(z.string(), z.number().int().nonnegative()),
  maneuversReadiedByLevel: z.record(z.string(), z.number().int().nonnegative()),
  maneuversGrantedByLevel: z.record(z.string(), z.number().int().nonnegative()).optional(),
  stancesKnownByLevel: z.record(z.string(), z.number().int().nonnegative()),
  swapManeuverAtLevels: z.array(z.number().int().positive()).default([])
});
export type DnD35ClassInitiatorProfile = z.infer<typeof DnD35ClassInitiatorProfileSchema>;
