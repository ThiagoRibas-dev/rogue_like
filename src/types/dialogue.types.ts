import { z } from 'zod';
import { withEditorMeta, zRef } from './editor_metadata.types.ts';
import { ConditionPredicateSchema, ConsequenceActionSchema } from './trigger.types.ts';

/** Zod schema for gating dialogue options/trees based on conditions. */
export const DialogueConditionSchema = ConditionPredicateSchema;
/** Inferred type for a dialogue condition predicate. */
export type DialogueCondition = z.infer<typeof DialogueConditionSchema>;

/** Zod schema representing consequence actions triggered by dialogue choices. */
export const DialogueEffectSchema = ConsequenceActionSchema;

/** Inferred type for dialogue effects/consequences. */
export type DialogueEffect = z.infer<typeof DialogueEffectSchema>;

/** Zod schema defining a single option/response inside a dialogue node. */
export const DialogueOptionSchema = z.object({
  id: z.string(),
  text: z.string(),
  nextNodeId: zRef('dialogueNode').optional(), // If undefined, selecting this ends the conversation
  conditions: z.array(DialogueConditionSchema).optional(),
  consequences: z.array(DialogueEffectSchema).optional(),
  /** Optional declarative social action ID executed when this dialogue option is selected (`§P.1`). */
  socialActionId: zRef('socialAction', { inlineCreateTarget: 'socialAction' }).min(1).optional(),
  /** Optional inventory item entity ID offered as a gift when `socialActionId` consumes a gift item. */
  giftItemId: z.number().int().optional(),
  /** Optional `SecretRecord.secretId` targeted by `confront_secret` / `expose_secret`. */
  secretId: z.string().min(1).optional(),
  /** Optional `HookRecord.hookId` pressed via `call_in_hook` or spent for leverage. */
  useHookId: z.string().min(1).optional(),
  /** When true, this option is non-verbal (e.g. Soothe Beast, Offer Food) and remains selectable across a language barrier. */
  nonVerbal: z.boolean().optional()
});

/** Inferred type representing a choice/option in a dialogue node. */
export type DialogueOption = z.infer<typeof DialogueOptionSchema>;

/** Zod schema outlining dialogue nodes comprising text responses and branching choices. */
export const DialogueNodeSchema = z.object({
  id: z.string(),
  text: z.string(),
  languageId: z.string().optional(),
  dynamicType: z.enum(['ask_about', 'gossip', 'trade', 'inject_rumor']).optional(),
  injectRumorId: zRef('rumor').optional(),
  onKnownNodeId: zRef('dialogueNode').optional(),
  onUnknownNodeId: zRef('dialogueNode').optional(),
  /** When true, suppresses automatic injection of the `[Social & Personal...]` procedural hub option (`§P.1`). */
  suppressProceduralHub: z.boolean().optional(),
  options: z.array(DialogueOptionSchema)
});

/** Inferred type representing an active node in a dialogue tree. */
export type DialogueNode = z.infer<typeof DialogueNodeSchema>;

/** Zod schema defining complete branching dialogue trees. */
export const DialogueTreeSchema = withEditorMeta(
  z.object({
    id: z.string(),
    startNodeId: zRef('dialogueNode'),
    languageId: z.string().optional(),
    nodes: z.record(z.string(), DialogueNodeSchema)
  }),
  { widgetHint: 'dialogue_graph', workbenchGroup: 'narrative_workbench' }
);

/** Inferred type for a dialogue tree. */
export type DialogueTree = z.infer<typeof DialogueTreeSchema>;
