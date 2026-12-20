import { z } from 'zod';
import { zRef, zRefArray, zTagArray } from './editor_metadata.types.ts';
import type { GameState } from './game-state.types.ts';
import type { GameEvent } from './events.types.ts';
import type * as ROT from 'rot-js';

/** Zod schema for declarative condition predicates evaluated by the trigger system. */
export const ConditionPredicateSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('is_player') }),
  z.object({
    type: z.literal('has_agreement')
  }),
  z.object({
    type: z.literal('faction_standing'),
    target: zRef('faction'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number()
  }),
  z.object({
    type: z.literal('has_fact'),
    target: z.string()
  }),
  z.object({
    type: z.literal('not_has_fact'),
    target: z.string()
  }),
  z.object({
    type: z.literal('quest_status'),
    target: zRef('quest'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number()
  }),
  z.object({
    type: z.literal('has_item'),
    itemId: zRef('item', { inlineCreateTarget: 'item' }),
    amount: z.number().int().positive().default(1)
  }),
  z.object({
    type: z.literal('personality_facet'),
    facet: z.string(),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number()
  }),
  z.object({
    type: z.literal('stress_threshold'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number()
  }),
  z.object({
    type: z.literal('has_memory'),
    target: z.string()
  }),
  z.object({
    type: z.literal('has_grudge'),
    targetId: z.string()
  }),
  z.object({
    type: z.literal('pis'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number()
  }),
  z.object({
    type: z.literal('has_knowledge'),
    knowledgeId: z.string()
  }),
  z.object({
    type: z.literal('interaction_count'),
    interactionType: z.enum(['talk', 'trade', 'barter', 'intimidate', 'persuade', 'help', 'betray']),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number()
  }),
  z.object({
    type: z.literal('patience_below'),
    value: z.number()
  }),
  z.object({
    type: z.literal('is_annoyed')
  }),
  z.object({
    type: z.literal('is_grateful')
  }),
  z.object({
    type: z.literal('relationship_axis'),
    target: z.string().optional(),
    axis: z.string(),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().int()
  }),
  z.object({
    type: z.literal('has_currency'),
    amount: z.number().int().nonnegative(),
    denominationId: zRef('currency').optional()
  }),
  z.object({
    type: z.literal('attitude_tier'),
    operator: z.enum(['>=', '<=', '==']),
    attitude: z.enum(['hostile', 'unfriendly', 'indifferent', 'neutral', 'friendly', 'helpful'])
  }),
  z.object({
    type: z.literal('skill_modifier'),
    skillId: zRef('skill').min(1),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().int()
  }),
  z.object({
    type: z.literal('homestead_rank'),
    areaId: zRef('area').min(1).optional(),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().int().nonnegative()
  }),
  z.object({
    type: z.literal('household_members_count'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().int().nonnegative()
  }),
  z.object({
    type: z.literal('has_social_bond'),
    bondKind: zRef('bondType').min(1),
    minCount: z.number().int().positive().default(1)
  }),
  z.object({
    type: z.literal('renown_threshold'),
    axis: z.enum(['fame', 'infamy', 'wanted']).default('fame'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().int().nonnegative()
  }),
  z.object({
    type: z.literal('deity_favor_threshold'),
    deityId: zRef('deity').min(1).optional(),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().int()
  }),
  z.object({
    type: z.literal('world_years_elapsed'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().nonnegative()
  }),
  z.object({
    type: z.literal('ambition_completed'),
    ambitionId: zRef('ambition').min(1)
  }),
  z.object({
    type: z.literal('actor_level'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().int().positive()
  }),
  z.object({
    type: z.literal('has_legacy_item'),
    isHeirloom: z.boolean().optional(),
    minGeneration: z.number().int().positive().optional(),
    minFame: z.number().int().nonnegative().optional(),
    tierId: z.string().min(1).optional(),
    trackId: z.string().min(1).optional()
  }),
  z.object({
    type: z.literal('lineage_generation'),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().int().positive()
  }),
  z.object({
    type: z.literal('custom_predicate'),
    predicateId: z.string().min(1),
    params: z.record(z.string(), z.unknown()).optional()
  })
]);

import type { EntityId } from './game-state.types.ts';

type InjectedContext = {
  _npcEntityId?: EntityId | undefined;
  _playerEntityId?: EntityId | undefined;
  entityId?: EntityId | undefined;
};

/** Inferred type representing an evaluated condition predicate with potential runtime contexts. */
export type ConditionPredicate = z.infer<typeof ConditionPredicateSchema> & InjectedContext;

/** Zod schema for consequence actions executed when triggers resolve successfully. */
export const ConsequenceActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('damage_area'),
    radius: z.number().int().nonnegative().optional(),
    amount: z.number().int().optional(),
    tags: zTagArray().optional(),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('spawn_entity'),
    entityTemplateId: zRef('entity', { inlineCreateTarget: 'entity' }),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('apply_status'),
    statusId: zRef('status', { inlineCreateTarget: 'status' }),
    duration: z.number().int().positive().optional(),
    targetId: z.string().optional(),
    target: z.string().optional()
  }),
  z.object({
    type: z.literal('remove_entity'),
    targetId: z.string().optional()
  }),
  z.object({ type: z.literal('run_script'), scriptCode: z.string() }),
  z.object({
    type: z.literal('damage'),
    targetId: z.string().optional(),
    target: z.string().optional(),
    amount: z.number(),
    damageType: z.string().optional()
  }),
  z.object({ type: z.literal('spawn_clue'), message: z.string().optional() }),
  z.object({
    type: z.literal('grant_quest'),
    targetId: z.string().optional(),
    questId: zRef('quest', { inlineCreateTarget: 'quest' }).optional()
  }),
  z.object({ type: z.literal('complete_quest'), targetId: z.string().optional(), questId: zRef('quest').optional() }),
  z.object({ type: z.literal('fail_quest'), targetId: z.string().optional(), questId: zRef('quest').optional() }),
  z.object({ type: z.literal('generate_procedural_quest'), templateId: zRef('questTemplate') }),
  z.object({ type: z.literal('modify_standing'), factionId: zRef('faction'), amount: z.number() }),
  z.object({ type: z.literal('open_barter'), targetId: z.string().optional() }),
  z.object({ type: z.literal('trigger_service'), serviceId: z.string(), targetId: z.string().optional() }),
  z.object({
    type: z.literal('emit_event'),
    eventType: zRef('eventType'),
    payload: z.record(z.string(), z.unknown()).optional()
  }),
  z.object({
    type: z.literal('change_area'),
    targetAreaId: zRef('area', { inlineCreateTarget: 'area' }).optional(),
    targetX: z.number().int().nonnegative().optional(),
    targetY: z.number().int().nonnegative().optional()
  }),
  z.object({
    type: z.literal('apply_item_effect'),
    targetId: z.string().optional() // "target" means who receives the effect. If omitted, applies to source
  }),
  z.object({
    type: z.literal('consume_item'),
    targetId: z.string().optional() // "target" is the item to consume
  }),
  z.object({
    type: z.literal('give_item'),
    itemId: zRef('item', { inlineCreateTarget: 'item' }).min(1),
    quantity: z.number().int().positive().default(1),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('spill_inventory'),
    targetId: z.string().optional() // Optional target entity. If omitted, applies to the reaction target.
  }),
  z.object({
    type: z.literal('modify_tags'),
    add: zTagArray().optional(),
    remove: zTagArray().optional(),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('change_glyph'),
    glyph: z.string(),
    spriteId: zRef('sprite').optional(),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('set_lock_state'),
    locked: z.boolean(),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('change_intents'),
    intents: z.array(z.string()),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('apply_coating'),
    statusId: zRef('status', { inlineCreateTarget: 'status' }),
    charges: z.number().int().positive(),
    duration: z.number().int().positive().default(10),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('set_fact'),
    target: z.string()
  }),
  z.object({
    type: z.literal('change_faction'),
    targetId: z.string().optional(),
    factionId: zRef('faction')
  }),
  z.object({
    type: z.literal('force_say'),
    message: z.string(),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('record_interaction'),
    interactionType: z.enum(['talk', 'trade', 'barter', 'intimidate', 'persuade', 'help', 'betray'])
  }),
  z.object({
    type: z.literal('set_patience'),
    value: z.number().int().nonnegative()
  }),
  z.object({
    type: z.literal('modify_knowledge'),
    action: z.enum(['add', 'remove']),
    knowledgeId: z.string(),
    knowledgeType: z.enum(['rumor', 'location', 'weakness', 'secret']).optional(),
    description: z.string().optional(),
    tags: zTagArray().optional()
  }),
  z.object({
    type: z.literal('set_social_state'),
    state: z.enum(['annoyed', 'grateful']),
    duration: z.number().int().nonnegative()
  }),
  z.object({
    type: z.literal('transfer_knowledge'),
    knowledgeId: z.string(),
    addToInvestigationBoard: z.boolean().default(false)
  }),
  z.object({
    type: z.literal('random_choice'),
    choices: z.array(z.array(z.record(z.string(), z.unknown()))),
    weights: z.array(z.number()).optional()
  }),
  z.object({
    type: z.literal('modify_relationship_axis'),
    axis: z.string(),
    amount: z.number().int(),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('compile_scheme'),
    recipeId: z.string(),
    targetRef: z.string()
  }),
  z.object({
    type: z.literal('set_companion_stance'),
    stance: z.enum(['aggressive', 'defensive', 'passive', 'hold']),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('order_companion_target'),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('modify_currency'),
    amount: z.number().int(),
    denominationId: zRef('currency').optional(),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('set_attitude'),
    attitude: z.enum(['hostile', 'unfriendly', 'indifferent', 'neutral', 'friendly', 'helpful']),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('modify_session_markup'),
    delta: z.number(),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('skill_check'),
    skillId: zRef('skill').min(1),
    dc: z.number().int(),
    onSuccessNodeId: zRef('dialogueNode').optional(),
    onFailureNodeId: zRef('dialogueNode').optional(),
    successConsequences: z.array(z.record(z.string(), z.unknown())).optional(),
    failureConsequences: z.array(z.record(z.string(), z.unknown())).optional()
  }),
  z.object({
    type: z.literal('execute_social_action'),
    actionId: zRef('socialAction').min(1),
    targetId: z.string().optional(),
    giftItemId: z.number().int().optional(),
    secretId: z.string().min(1).optional(),
    useHookId: z.string().min(1).optional()
  }),
  z.object({
    type: z.literal('evaluate_deed'),
    deedTags: zTagArray().min(1),
    severity: z.number().int().min(1).max(100),
    polarity: z.enum(['negative', 'positive', 'neutral']).optional(),
    targetId: z.string().optional(),
    summary: z.string().optional(),
    requireLoSWitnesses: z.boolean().optional(),
    createSecretIfUnexposed: z.boolean().optional()
  }),
  z.object({
    type: z.literal('resolve_bounty'),
    mode: z.enum(['pay_fine', 'bribe', 'serve_jail']),
    jurisdictionId: zRef('lawProfile').optional()
  }),
  z.object({
    type: z.literal('inspect_contraband'),
    jurisdictionId: zRef('lawProfile').optional(),
    confiscate: z.boolean().default(true),
    allowConcealmentCheck: z.boolean().default(true),
    onCleanNodeId: z.string().optional(),
    onCaughtNodeId: z.string().optional()
  }),
  z.object({
    type: z.literal('heal'),
    targetId: z.string().optional(),
    target: z.string().optional(),
    amount: z.number().int().nonnegative().optional(),
    ratio: z.number().min(0).max(1).optional(),
    cureStatusIds: zRefArray('status').optional()
  }),
  z.object({
    type: z.literal('perform_atonement'),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('open_dialogue'),
    dialogueId: zRef('dialogue', { inlineCreateTarget: 'dialogue' }).min(1),
    targetId: z.string().optional()
  }),
  z.object({
    type: z.literal('toggle_settlement_policy'),
    policyId: zRef('policy').min(1),
    areaId: zRef('area').optional()
  }),
  z.object({
    type: z.literal('assign_settlement_role'),
    role: z.string().min(1),
    actorEntityId: z.number().int(),
    assign: z.boolean().default(true),
    areaId: zRef('area').optional()
  }),
  z.object({
    type: z.literal('claim_settlement_treasury'),
    areaId: zRef('area').optional()
  }),
  z.object({
    type: z.literal('complete_civic_shift'),
    questId: zRef('quest').min(1)
  }),
  z.object({
    type: z.literal('open_ui_modal'),
    modalMode: z.enum(['homestead', 'factions', 'ledger', 'quests'])
  }),
  z.object({
    type: z.literal('unlock_ambition'),
    ambitionId: zRef('ambition', { inlineCreateTarget: 'ambition' }).min(1),
    targetId: z.string().optional(),
    autoActivate: z.boolean().default(false)
  }),
  z.object({
    type: z.literal('consecrate_legacy_item'),
    itemId: zRef('item').min(1).optional(),
    isHeirloom: z.boolean().default(true),
    deedSummary: z.string().min(1).optional(),
    omenText: z.string().min(1).optional()
  }),
  z.object({
    type: z.literal('ask_deceased_corpse_question'),
    questionId: z.string().min(1)
  }),
  z.object({
    type: z.literal('negotiate_deceased_resurrection'),
    approach: z.enum(['diplomacy', 'shared_faith', 'unfinished_business', 'atonement_plea'])
  }),
  z.object({
    type: z.literal('custom_consequence'),
    consequenceId: z.string().min(1),
    params: z.record(z.string(), z.unknown()).optional()
  })
]);

/** Inferred type representing an executable consequence action with potential runtime contexts. */
export type ConsequenceAction = z.infer<typeof ConsequenceActionSchema> & InjectedContext;

/** Zod schema for pacing rules on narrative events. */
export const PacingSchema = z.object({
  dramaCost: z.number().int().nonnegative().optional(),
  domain: z.string().optional(),
  cooldownId: z.string().optional(),
  cooldownTurns: z.number().int().positive().optional(),
  requiresSafeContext: z.boolean().default(false),
  isMajorEvent: z.boolean().optional(),
  minTurnsSinceMajor: z.number().int().nonnegative().optional()
});

/** Inferred type for trigger pacing settings. */
export type PacingSettings = z.infer<typeof PacingSchema>;

/** Zod schema for foreshadowing prerequisite rules. */
export const ForeshadowingSchema = z.object({
  requiredKnowledgeTags: zTagArray().optional()
});

/** Inferred type for trigger foreshadowing settings. */
export type ForeshadowingSettings = z.infer<typeof ForeshadowingSchema>;

/** Zod schema defining when-if-then event trigger rules. */
export const TriggerDefinitionSchema = z.object({
  id: z.string(),
  eventType: zRef('eventType'),
  priority: z.number().int().optional(),
  dependsOnTriggerIds: z.array(z.string().min(1)).optional(),
  conditions: z.array(ConditionPredicateSchema),
  consequences: z.array(ConsequenceActionSchema),
  pacing: PacingSchema.optional(),
  foreshadowing: ForeshadowingSchema.optional(),
  fallbackConsequences: z.array(ConsequenceActionSchema).optional()
});

/** Inferred type for a trigger rule definition. */
export type TriggerDefinition = z.infer<typeof TriggerDefinitionSchema>;

/**
 * The signature for the scripting sandbox used by the "run_script" consequence.
 * Scripts cannot directly mutate GameState; they return pure ConsequenceActions.
 */
export type RunScriptConsequenceFn = (
  scriptCode: string,
  context: { event: GameEvent; state: Readonly<GameState>; rng: typeof ROT.RNG }
) => ConsequenceAction[];

/** Zod schema for dynamic trigger templates */
export const TriggerTemplateSchema = z.object({
  id: z.string(),
  eventType: z.string(),
  conditions: z.array(z.union([z.string(), z.record(z.string(), z.unknown())])), // Allows strings (placeholders) + objects
  consequences: z.array(z.union([z.string(), z.record(z.string(), z.unknown())])), // Allows strings (placeholders) + objects
  expectedVariables: z.array(z.string()).optional(),
  pacing: PacingSchema.optional(),
  foreshadowing: ForeshadowingSchema.optional(),
  fallbackConsequences: z.array(z.union([z.string(), z.record(z.string(), z.unknown())])).optional()
});

/** Inferred type for a trigger template definition */
export type TriggerTemplate = z.infer<typeof TriggerTemplateSchema>;
