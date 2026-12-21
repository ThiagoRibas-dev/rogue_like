import { z } from 'zod';
import { zRef, zRefArray, zTagArray } from '../../../../types/editor_metadata.types.ts';
import {
  DnD35AlignmentSchema,
  DnD35DamageReductionSchema,
  DnD35MovementModesSchema,
  DnD35SensoryProfileSchema,
  NaturalWeaponDescriptorSchema,
  RawAbilityScoresSchema,
  SizeCategorySchema
} from './base_system.types.ts';

/**
 * Authoring shorthand specifying class/level tracks on an entity template's `rulesetData`
 * (consumed by `onDnD35eEntitySpawned` to build progression tracks dynamically).
 */
export const DnD35EntityClassLevelAuthoringSchema = z.object({
  classId: zRef('class').describe('Class'),
  levels: z.number().int().positive().describe('Levels')
});
/** Inferred type for an authored D&D 3.5e class/level entry. */
export type DnD35EntityClassLevelAuthoring = z.infer<typeof DnD35EntityClassLevelAuthoringSchema>;

/**
 * Canonical Zod schema for D&D 3.5e entity template overrides stored under `EntityTemplate.rulesetData`.
 *
 * Models BOTH spawn-hydrator authoring shorthands (`classLevels`, `templates`, `targetHitDice`)
 * and direct partial `DnD35EntityData` overrides (all optional), with `.passthrough()` so custom
 * mod or runtime-only properties are never stripped during validation or editing.
 */
export const DnD35EntityTemplateRulesetDataSchema = z
  .object({
    // Authoring shorthands processed by `onDnD35eEntitySpawned`
    classLevels: z.array(DnD35EntityClassLevelAuthoringSchema).optional().describe('Class Levels (Authoring)'),
    templates: zRefArray('template').optional().describe('Applied Templates (Authoring)'),
    targetHitDice: z.number().int().positive().optional().describe('Target Hit Dice (Advancement)'),

    // Identity, Physiology & Cosmology
    raceId: zRef('race').optional().describe('Race'),
    deityId: zRef('deity').optional().describe('Patron Deity'),
    alignment: DnD35AlignmentSchema.optional().describe('Alignment'),
    sizeCategory: SizeCategorySchema.optional().describe('Size Category'),
    creatureType: zRef('creatureType').optional().describe('Creature Type'),
    subtypes: zRefArray('subtype').optional().describe('Subtypes'),
    appliedTemplateIds: zRefArray('template').optional().describe('Applied Template IDs'),
    ageCategoryId: z.string().min(1).optional().describe('Age Category'),
    anatomyBodyPlan: zRef('anatomyBodyPlan').optional().describe('Anatomy Body Plan'),
    languages: zRefArray('language').optional().describe('Languages'),

    // Abilities, CR & Armor
    abilityScores: RawAbilityScoresSchema.partial().optional().describe('Ability Scores (null = Nonability)'),
    cr: z.number().nonnegative().optional().describe('Challenge Rating (CR)'),
    levelAdjustment: z.number().int().nonnegative().optional().describe('Level Adjustment (LA)'),
    naturalArmorBonus: z.number().int().nonnegative().optional().describe('Natural Armor Bonus'),

    // Feats, Skills & Cleric Domains
    feats: zRefArray('feat').optional().describe('Feats'),
    skillRanks: z.record(z.string(), z.number().nonnegative()).optional().describe('Skill Ranks'),
    domains: zRefArray('domain').optional().describe('Cleric Domains'),

    // Spells, Maneuvers, Psionics & Incarnum
    knownSpells: z.record(z.string(), zRefArray('spell')).optional().describe('Known Spells by Class'),
    preparedSpells: z.record(z.string(), zRefArray('spell')).optional().describe('Prepared Spells by Class'),
    knownManeuvers: zRefArray('maneuver').optional().describe('Known Martial Maneuvers'),
    knownStances: zRefArray('maneuver').optional().describe('Known Martial Stances'),
    readiedManeuvers: zRefArray('maneuver').optional().describe('Readied Martial Maneuvers'),
    knownPsionicPowersByClass: z
      .record(z.string(), zRefArray('psionicPower'))
      .optional()
      .describe('Known Psionic Powers by Class'),
    shapedSoulmelds: zRefArray('soulmeld').optional().describe('Shaped Soulmelds'),

    // Defenses, Natural Attacks, Senses & Movement
    spellResistance: z.number().int().nonnegative().optional().describe('Spell Resistance (SR)'),
    powerResistance: z.number().int().nonnegative().optional().describe('Power Resistance (PR)'),
    damageReduction: z.array(DnD35DamageReductionSchema).optional().describe('Damage Reduction'),
    energyResistance: z.record(z.string(), z.number().int().nonnegative()).optional().describe('Energy Resistance'),
    immunities: zTagArray().optional().describe('Immunities'),
    vulnerabilities: zTagArray().optional().describe('Vulnerabilities'),
    naturalWeapons: z.array(NaturalWeaponDescriptorSchema).optional().describe('Natural Weapons'),
    senses: DnD35SensoryProfileSchema.partial().optional().describe('Senses'),
    movementModes: DnD35MovementModesSchema.partial().optional().describe('Movement Modes')
  })
  .passthrough()
  .describe('D&D 3.5e Entity Ruleset Data');

/** Inferred type for authored D&D 3.5e entity template `rulesetData` overrides. */
export type DnD35EntityTemplateRulesetData = z.infer<typeof DnD35EntityTemplateRulesetDataSchema>;
