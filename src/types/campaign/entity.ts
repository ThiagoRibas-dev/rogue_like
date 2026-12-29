import { z } from 'zod';
import {
  EntityTemplateLifeCycleSchema,
  EntityTemplateTamingProfileSchema,
  LifeStageStatModifierSchema,
  SpeciesCompatibilityRuleSchema,
  TrapCaptureProfileSchema
} from '../lifecycle.types.ts';
import { FriendlyFireDisposition } from '../../constants/friendly_fire.constants.ts';
import { ResponseCurveKind, UtilityConsiderationKind } from '../../constants/schedule.constants.ts';
import { withEditorMeta, zColor, zRef, zRefArray, zTagArray } from '../editor_metadata.types.ts';
import { EquipmentSlotEnum } from './item.ts';
import {
  ContentSourceOriginSchema,
  CorpseDecayValueSchema,
  ResourcePoolSpecSchema,
  ScheduleBlockSchema
} from './meta.ts';
import { KnowledgeItemSchema, RumorItemSchema, LeverageTypeEnum, DeedReactionRuleSchema } from './social.ts';
import { HusbandryProfileSchema } from './settlement.ts';
import { EquipmentSlotInstanceSpecSchema } from './vocabularies.ts';

/** Zod schema describing entity template configs. */
export const EntityTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  glyph: z.string().length(1),
  fg: zColor(),
  bg: zColor(),
  spriteId: zRef('sprite').optional(),
  sourceOrigin: ContentSourceOriginSchema.optional(),
  isActor: z.boolean(),
  speed: z.number().int().positive().optional(),
  languages: z.array(z.string()).optional(),
  primaryLanguage: z.string().optional(),
  illiterate: z.boolean().optional(),
  immovable: z.boolean().optional(),
  furnitureQuality: z.number().positive().optional(),
  husbandryProfile: HusbandryProfileSchema.optional(),
  fighter: z
    .object({
      maxHp: z.number().int().positive(),
      attack: z.number().int().nonnegative(),
      defense: z.number().int().nonnegative(),
      xpGiven: z.number().int().nonnegative().optional()
    })
    .optional(),
  ai: z
    .object({
      profileId: zRef('ai', { inlineCreateTarget: 'ai', workbenchGroup: 'npc_workbench' }),
      aggroRadius: z.number().int().positive().optional(),
      wanders: z.boolean().optional(),
      friendlyFireDisposition: z.nativeEnum(FriendlyFireDisposition).optional().describe('Friendly Fire Disposition')
    })
    .optional(),
  inventoryConfig: z
    .object({
      baseCapacity: z.number().int().nonnegative()
    })
    .optional(),
  equipmentSlots: z.array(EquipmentSlotEnum).optional(),
  equipmentSlotInstances: z.array(EquipmentSlotInstanceSpecSchema).optional(),
  bodyPlanId: z.string().min(1).optional(),
  resourcePools: z.record(z.string(), ResourcePoolSpecSchema).optional(),
  faction: zRef('faction', { workbenchGroup: 'npc_workbench' }).optional(),
  tags: zTagArray().optional(),
  deedReactionRules: z.array(DeedReactionRuleSchema).optional(),
  traits: zRefArray('trait').optional(),
  persistent: z.boolean().optional(),
  memory: z
    .object({
      factionStandings: z.record(z.string(), z.number().int()).optional(),
      facts: z.array(z.string()).optional(),
      grudges: z.array(z.string()).optional(),
      facets: z.record(z.string(), z.number().int().min(0).max(100)).optional(),
      values: z.record(z.string(), z.number().int().min(-50).max(50)).optional(),
      stress: z.number().int().min(0).max(100).optional(),
      thoughts: z
        .array(
          z.object({
            turn: z.number().int().nonnegative(),
            eventSummary: z.string(),
            stressDelta: z.number().int(),
            relatedEntityId: z.number().int().optional()
          })
        )
        .optional(),
      knowledge: z.record(z.string(), KnowledgeItemSchema).optional(),
      timesTalked: z.number().int().nonnegative().optional(),
      timesTraded: z.number().int().nonnegative().optional(),
      timesIntimidated: z.number().int().nonnegative().optional(),
      timesHelped: z.number().int().nonnegative().optional(),
      timesBetrayed: z.number().int().nonnegative().optional(),
      patienceThreshold: z.number().int().nonnegative().optional(),
      annoyedDuration: z.number().int().nonnegative().optional(),
      gratefulDuration: z.number().int().nonnegative().optional(),
      deflectionLines: z.array(z.string()).optional(),
      rumorPool: z.array(RumorItemSchema).optional()
    })
    .optional(),
  dialogueId: zRef('dialogue', { inlineCreateTarget: 'dialogue', workbenchGroup: 'npc_workbench' }).optional(),
  attitude: z.enum(['hostile', 'unfriendly', 'indifferent', 'neutral', 'friendly', 'helpful']).optional(),
  movementModes: z
    .object({
      land: z.number().int().nonnegative(),
      burrow: z.number().int().nonnegative().optional(),
      climb: z.number().int().nonnegative().optional(),
      fly: z.number().int().nonnegative().optional(),
      swim: z.number().int().nonnegative().optional(),
      maneuverability: z.enum(['clumsy', 'poor', 'average', 'good', 'perfect']).optional()
    })
    .optional(),
  trap: z
    .object({
      triggerId: zRef('trigger', { inlineCreateTarget: 'trigger' }),
      canReset: z.boolean().optional(),
      captureProfile: TrapCaptureProfileSchema.optional()
    })
    .optional(),
  lock: z
    .object({
      difficulty: z.number().int().nonnegative(),
      keyTag: zRef('tag').optional(),
      locked: z.boolean(),
      jammed: z.boolean().optional(),
      breakable: z.boolean().optional()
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
    .optional(),
  renderable: z.boolean().optional(),
  crCost: z.number().int().nonnegative().optional(),
  roleTags: zTagArray().optional(),
  encounterTags: zTagArray().optional(),
  directorHints: z.record(z.string(), z.unknown()).optional(),
  shop: z
    .object({
      inventory: zRefArray('item', { inlineCreateTarget: 'item' }).optional(),
      markupMultiplier: z.number().nonnegative(),
      buyTags: zTagArray().default([]),
      sellTags: zTagArray().default([]),
      supplierHierarchyId: zRef('nemesisHierarchy').optional()
    })
    .optional(),
  services: z
    .array(
      z.object({
        serviceId: z.string(),
        name: z.string(),
        cost: z.number().int().nonnegative(),
        effectId: zRef('effect', { inlineCreateTarget: 'effect' })
      })
    )
    .optional(),
  archetypeId: zRef('archetype').optional(),
  rulesetData: z.record(z.string(), z.unknown()).optional(),
  defaultEquipment: z
    .array(
      z.object({
        itemId: zRef('item', { inlineCreateTarget: 'item' }),
        equipSlot: EquipmentSlotEnum.optional(),
        dropOnDeath: z.boolean().default(true)
      })
    )
    .optional(),
  lootDrops: z
    .array(
      z.object({
        itemId: zRef('item', { inlineCreateTarget: 'item' }),
        chance: z.number().min(0).max(1).default(1),
        minCount: z.number().int().positive().default(1),
        maxCount: z.number().int().positive().default(1)
      })
    )
    .optional(),
  currencyDrop: z
    .object({
      denominationId: zRef('currency').min(1),
      minAmount: z.number().int().nonnegative(),
      maxAmount: z.number().int().nonnegative(),
      chance: z.number().min(0).max(1).default(1)
    })
    .optional(),
  needs: z.record(z.string(), z.number().min(0).max(100)).optional(),
  enablePsychology: z.boolean().optional(),
  laborPriorities: z.record(z.string(), z.number().int().min(0).max(4)).optional(),
  occupationId: zRef('occupation', { inlineCreateTarget: 'occupation', workbenchGroup: 'npc_workbench' })
    .min(1)
    .optional(),
  primaryJobTypeId: zRef('jobType', { inlineCreateTarget: 'jobType', workbenchGroup: 'npc_workbench' })
    .min(1)
    .optional(),
  hobbyId: z.string().min(1).optional(),
  scheduleId: zRef('schedule', { inlineCreateTarget: 'schedule', workbenchGroup: 'npc_workbench' }).min(1).optional(),
  scheduleOverrides: withEditorMeta(z.array(ScheduleBlockSchema), {
    widgetHint: 'schedule_24h_strip',
    workbenchGroup: 'npc_workbench'
  }).optional(),
  preferences: z
    .object({
      tagAffinities: z.record(z.string(), z.number().int().min(-100).max(100)).default({}),
      tabooTags: zTagArray().default([]),
      attractionTags: zTagArray().optional(),
      excludedAttractionTags: zTagArray().optional()
    })
    .optional(),
  preferencePoolId: zRef('preferencePool', {
    inlineCreateTarget: 'preferencePool',
    workbenchGroup: 'npc_workbench'
  })
    .min(1)
    .optional(),
  lifeCycle: EntityTemplateLifeCycleSchema.optional(),
  tamingProfile: EntityTemplateTamingProfileSchema.optional(),
  ambitionIds: zRefArray('ambition', { inlineCreateTarget: 'ambition', workbenchGroup: 'npc_workbench' }).optional(),
  corpseDecayTurns: CorpseDecayValueSchema.optional()
});
/** Inferred type for an entity template definition. */
export type EntityTemplate = z.infer<typeof EntityTemplateSchema>;

/** Zod schema for a declarative saving throw modifier granted by an active status effect. */
export const StatusSaveModifierSchema = z.object({
  saveType: z.enum(['fort', 'ref', 'will', 'all']),
  value: z.number().int(),
  bonusType: z.string(),
  effectTagsAll: z.array(z.string()).optional()
});
/** Inferred type for a status effect saving throw modifier. */
export type StatusSaveModifier = z.infer<typeof StatusSaveModifierSchema>;

/** Canonical declarative stacking modes when re-applying an existing status effect. */
export const StatusStackingModeSchema = z.enum(['refresh_max', 'replace', 'stack_instances', 'extend']);
/** Inferred union of declarative status stacking modes. */
export type StatusStackingMode = z.infer<typeof StatusStackingModeSchema>;

/** Zod schema defining static status effect templates. */
export const StatusEffectDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  color: zColor(),
  /**
   * True when the effect is hostile to the entity carrying it. Drives RTwP
   * auto-pause and lets UIs distinguish buffs from debuffs without inferring
   * intent from damage values (many detrimental effects deal no damage).
   */
  detrimental: z.boolean().default(false),
  /** Optional declarative stacking policy when re-applied to an actor already carrying this status. */
  stackingMode: StatusStackingModeSchema.optional(),
  tags: zTagArray().optional(),
  saveModifiers: z.array(StatusSaveModifierSchema).optional(),
  statModifiers: z
    .object({
      attack: z.number().int().optional(),
      defense: z.number().int().optional(),
      maxHp: z.number().int().optional(),
      speed: z.number().int().optional()
    })
    .optional(),
  /** Optional multiplicative movement speed factor (e.g. `0.5` for half-speed limping, `2` for double speed). */
  movementSpeedMultiplier: z.number().positive().max(10).optional(),
  customStatModifiers: z.array(LifeStageStatModifierSchema).optional(),
  perTurnDamage: z.number().int().nonnegative().optional(),
  perTurnHeal: z.number().int().nonnegative().optional(),
  secondaryTriggerAfterTurns: z.number().int().positive().optional(),
  secondaryDamage: z.number().int().nonnegative().optional(),
  secondaryDamageFormula: z.string().min(1).optional(),
  secondarySaveDc: z.number().int().positive().optional(),
  resistedByStatusIds: zRefArray('status').optional(),
  unsuspendable: z.boolean().optional(),
  conditionFlags: z.array(z.string().min(1)).optional(),
  flags: z
    .object({
      skipTurn: z.boolean().optional(),
      confused: z.boolean().optional()
    })
    .optional(),
  speciesCompatibilityOverrides: z.array(SpeciesCompatibilityRuleSchema).optional()
});
/** Inferred type for a status effect definition. */
export type StatusEffectDefinition = z.infer<typeof StatusEffectDefinitionSchema>;

/** Zod schema for one declarative Utility AI consideration response curve input. */
export const UtilityConsiderationSchema = withEditorMeta(
  z.object({
    kind: z.union([z.nativeEnum(UtilityConsiderationKind), z.string().min(1)]),
    curve: z.nativeEnum(ResponseCurveKind).default(ResponseCurveKind.Linear),
    slope: z.number().optional(),
    exponent: z.number().positive().optional(),
    midpoint: z.number().min(0).max(1).optional(),
    threshold: z.number().min(0).max(1).optional(),
    invert: z.boolean().optional(),
    weight: z.number(),
    needId: zRef('need').min(1).optional(),
    activityId: z.string().min(1).optional(),
    tag: zRef('tag').min(1).optional(),
    facet: z.string().min(1).optional(),
    placeTag: zRef('tag').min(1).optional(),
    radius: z.number().int().positive().optional(),
    poolId: z.string().min(1).optional(),
    statKey: z.string().min(1).optional(),
    maxReference: z.number().positive().optional()
  }),
  { widgetHint: 'utility_curve_svg', workbenchGroup: 'npc_workbench' }
);
/** Inferred type for a declarative Utility AI consideration rule. */
export type UtilityConsideration = z.infer<typeof UtilityConsiderationSchema>;

const SharedUtilityBehaviorFields = {
  utilityWeight: z.number().optional(),
  hysteresisBonus: z.number().nonnegative().optional(),
  considerations: z.array(UtilityConsiderationSchema).optional(),
  weightModifiers: z.record(z.string(), z.number()).optional(),
  friendlyFireDisposition: z.nativeEnum(FriendlyFireDisposition).optional().describe('Friendly Fire Disposition')
};

/** Zod schema for an individual spell ability entry inside a `'spell'` AI behavior. */
export const AISpellAbilityEntrySchema = z.object({
  effectId: zRef('effect', { inlineCreateTarget: 'effect' }),
  abilityName: z.string().optional(),
  range: z.number().int().positive(),
  cooldown: z.number().int().nonnegative(),
  aoeRadiusTiles: z.number().int().nonnegative().optional(),
  skipAlliesInAoE: z.boolean().optional()
});

/** Zod schema defining individual behavior entries for entities. */
export const AIBehaviorEntrySchema = z.union([
  z.object({
    behaviorId: z.literal('hunt'),
    aggroRadius: z.number().int().positive().optional(),
    allowCharge: z.boolean().optional(),
    ...SharedUtilityBehaviorFields
  }),
  z.object({
    behaviorId: z.literal('flee'),
    hpThreshold: z.number().optional(),
    ...SharedUtilityBehaviorFields
  }),
  z.object({
    behaviorId: z.literal('ranged'),
    spellId: z.string().optional(),
    effectId: zRef('effect', { inlineCreateTarget: 'effect' }).optional(),
    abilityName: z.string().optional(),
    range: z.number().int().positive().optional(),
    ...SharedUtilityBehaviorFields
  }),
  z.object({
    behaviorId: z.literal('spell'),
    abilities: z.array(AISpellAbilityEntrySchema),
    ...SharedUtilityBehaviorFields
  }),
  z.object({
    behaviorId: z.literal('follow'),
    followDistance: z.number().int().positive().optional(),
    leashRadius: z.number().int().positive().optional(),
    followsAcrossAreas: z.boolean().optional(),
    ...SharedUtilityBehaviorFields
  }),
  z.object({
    behaviorId: z.literal('wander'),
    ...SharedUtilityBehaviorFields
  }),
  z.object({
    behaviorId: z.literal('labor'),
    searchRadius: z.number().int().positive().optional(),
    ...SharedUtilityBehaviorFields
  }),
  z.object({
    behaviorId: z.literal('routine'),
    searchRadius: z.number().int().positive().optional(),
    ...SharedUtilityBehaviorFields
  }),
  z.object({
    behaviorId: z.string().min(1),
    aggroRadius: z.number().int().positive().optional(),
    allowCharge: z.boolean().optional(),
    hpThreshold: z.number().optional(),
    spellId: z.string().optional(),
    effectId: zRef('effect', { inlineCreateTarget: 'effect' }).optional(),
    abilityName: z.string().optional(),
    range: z.number().int().positive().optional(),
    abilities: z.array(AISpellAbilityEntrySchema).optional(),
    followDistance: z.number().int().positive().optional(),
    leashRadius: z.number().int().positive().optional(),
    followsAcrossAreas: z.boolean().optional(),
    searchRadius: z.number().int().positive().optional(),
    ...SharedUtilityBehaviorFields
  })
]);
/** Inferred type for an AI behavior entry. */
export type AIBehaviorEntry = z.infer<typeof AIBehaviorEntrySchema>;

/** Zod schema for entity AI profiles. */
export const AIProfileSchema = z.object({
  id: z.string(),
  behaviors: z.array(AIBehaviorEntrySchema),
  barks: z.record(z.string(), z.array(z.string())).optional(),
  followsControllerAcrossAreas: z.boolean().optional(),
  friendlyFireDisposition: z.nativeEnum(FriendlyFireDisposition).optional().describe('Friendly Fire Disposition')
});
/** Inferred type for an AI profile. */
export type AIProfile = z.infer<typeof AIProfileSchema>;

/** Zod schema defining encounter director spawn pools. */
export const SpawnPoolDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  conditions: z
    .object({
      areaTags: zTagArray().optional(),
      biomeTags: zTagArray().optional(),
      factionTags: zTagArray().optional(),
      roleTags: zTagArray().optional()
    })
    .optional(),
  entities: z.record(z.string(), z.number().int().positive())
});
/** Inferred type for spawn pool definitions. */
export type SpawnPoolDefinition = z.infer<typeof SpawnPoolDefinitionSchema>;

/** Zod schema defining encounter allocation profiles. */
export const EncounterProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  budgetAllocation: z.object({
    protein: z.number(),
    appetizer: z.number(),
    side: z.number(),
    dessert: z.number()
  })
});
/** Inferred type for encounter profiles. */
export type EncounterProfile = z.infer<typeof EncounterProfileSchema>;

/** Zod schema for scaling traits assigned to entities. */
export const TraitDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  crCostModifier: z.number().optional(),
  crCostMultiplier: z.number().optional(),
  statModifiers: z.record(z.string(), z.number()).optional(),
  tagsAdded: zTagArray().optional(),
  barks: z.record(z.string(), z.array(z.string())).optional()
});
/** Inferred type for a scaling trait definition. */
export type TraitDefinition = z.infer<typeof TraitDefinitionSchema>;

/** Zod schema for identity generator tables. */
export const IdentityGenerationTableSchema = z.object({
  firstNames: z.array(z.string()),
  lastNames: z.array(z.string()).optional(),
  titles: z.array(z.string()),
  mannerisms: z.array(z.string()),
  colors: z.array(zColor()).optional()
});
/** Inferred type for identity generator tables. */
export type IdentityGenerationTable = z.infer<typeof IdentityGenerationTableSchema>;

/** Zod schema for personality generation configurations. */
export const PersonalityGenerationTableSchema = z.object({
  facets: z.array(z.string()).describe('List of personality facets to generate (e.g., cowardice, cruelty)'),
  values: z.array(z.string()).describe('List of personality values to generate (e.g., power, peace)'),
  leverageMappings: z
    .record(LeverageTypeEnum, z.array(z.string()))
    .optional()
    .describe('Maps MICE leverages to the facets that multiply their effectiveness.')
});
/** Inferred type for personality generation tables. */
export type PersonalityGenerationTable = z.infer<typeof PersonalityGenerationTableSchema>;

/** Zod schema representing individual ranks in a nemesis hierarchy. */
export const HierarchyRankSchema = z.object({
  rankId: z.string(),
  displayName: z.string(),
  tier: z.number().int().min(0),
  maxSlots: z.number().int().positive(),
  statMultipliers: z
    .object({
      maxHp: z.number().default(1.0),
      attack: z.number().default(1.0),
      defense: z.number().default(1.0),
      xpGiven: z.number().default(1.0)
    })
    .optional(),
  titlePool: z.array(z.string()).optional()
});
/** Inferred type for hierarchy ranks. */
export type HierarchyRank = z.infer<typeof HierarchyRankSchema>;

/** Zod schema for permanent scars resulting from defeats. */
export const ScarDefinitionSchema = z.object({
  id: z.string(),
  description: z.string(),
  statModifiers: z
    .object({
      maxHp: z.number().int().optional(),
      attack: z.number().int().optional(),
      defense: z.number().int().optional(),
      speed: z.number().int().optional()
    })
    .optional(),
  traitsAdded: zRefArray('trait').optional(),
  traitsRemoved: zRefArray('trait').optional(),
  dialogueModifier: z.string().optional()
});
/** Inferred type for a scar definition. */
export type ScarDefinition = z.infer<typeof ScarDefinitionSchema>;

/** Zod schema for the nemesis faction hierarchy. */
export const NemesisHierarchySchema = z.object({
  id: z.string(),
  factionId: zRef('faction'),
  ranks: z.array(HierarchyRankSchema),
  promotionSources: zRefArray('entity').default([]),
  scarPool: z.array(ScarDefinitionSchema).default([])
});
/** Inferred type for nemesis hierarchies. */
export type NemesisHierarchy = z.infer<typeof NemesisHierarchySchema>;
