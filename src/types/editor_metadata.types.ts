import { z } from 'zod';

/**
 * Exhaustive Tier-1 Console foreign-key reference target kinds backed by core campaign registries
 * and resolved through the exhaustive switch in `ui_utils.ts`.
 */
export type CoreEditorReferenceKind =
  | 'tile'
  | 'entity'
  | 'item'
  | 'entity_or_item'
  | 'area'
  | 'status'
  | 'effect'
  | 'field'
  | 'material'
  | 'thought'
  | 'currency'
  | 'need'
  | 'jobType'
  | 'occupation'
  | 'schedule'
  | 'preferencePool'
  | 'faction'
  | 'ai'
  | 'dialogue'
  | 'dialogueNode'
  | 'quest'
  | 'questTemplate'
  | 'trigger'
  | 'triggerTemplate'
  | 'spawnPool'
  | 'encounterProfile'
  | 'villain'
  | 'schemeRecipe'
  | 'phaseBlock'
  | 'agreement'
  | 'nemesisHierarchy'
  | 'rumor'
  | 'tag'
  | 'trait'
  | 'sprite'
  | 'archetype'
  | 'eventType'
  | 'bondType'
  | 'lawProfile'
  | 'deity'
  | 'socialAction'
  | 'dialoguePool'
  | 'policy'
  | 'crop'
  | 'stageTable'
  | 'speciesCompatibility'
  | 'gender'
  | 'ambition'
  | 'endCondition'
  | 'settlementCategory'
  | 'demographicProfile'
  | 'skill'
  | 'identityTable'
  | 'personalityTable'
  | 'triggerPredicate'
  | 'triggerConsequence'
  | 'commandDomain'
  | 'farmingVerb'
  | 'husbandryVerb'
  | 'settlementRole'
  | 'stanceGroup'
  | 'anatomyBodyPlan'
  | 'slotAlias'
  | 'slotOverlayOwner'
  | 'needRecoveryDriver'
  | 'language'
  | 'scheduleActivityKind'
  | 'utilityConsideration'
  | 'conditionFlag'
  | 'aiBehavior'
  | 'mentalBreakKind'
  | 'inspirationKind'
  | 'investigationRule';

/**
 * Open Cartridge / `systemContent` reference target kind (e.g. `'spell'`, `'feat'`, `'race'`,
 * `'class'`, `'domain'`, `'maneuver'`, `'psionicPower'`, `'soulmeld'`, `'template'`, `'creatureType'`,
 * `'subtype'`, `'itemEnhancement'`). Resolved dynamically by `ruleset_editor_bridge.ts`.
 */
export type CartridgeEditorReferenceKind = string & NonNullable<unknown>;

/**
 * Canonical foreign-key reference target kind recognized across the Campaign Editor,
 * AST schema metadata indexer, reverse-reference `<WhereUsedDrawer />`, and `+ New` drawers.
 */
export type EditorReferenceKind = CoreEditorReferenceKind | CartridgeEditorReferenceKind;

/** Runtime set of all exhaustive Tier-1 `CoreEditorReferenceKind` identifiers. */
export const CORE_EDITOR_REFERENCE_KINDS: ReadonlySet<string> = new Set<CoreEditorReferenceKind>([
  'tile',
  'entity',
  'item',
  'entity_or_item',
  'area',
  'status',
  'effect',
  'field',
  'material',
  'thought',
  'currency',
  'need',
  'jobType',
  'occupation',
  'schedule',
  'preferencePool',
  'faction',
  'ai',
  'dialogue',
  'dialogueNode',
  'quest',
  'questTemplate',
  'trigger',
  'triggerTemplate',
  'spawnPool',
  'encounterProfile',
  'villain',
  'schemeRecipe',
  'phaseBlock',
  'agreement',
  'nemesisHierarchy',
  'rumor',
  'tag',
  'trait',
  'sprite',
  'archetype',
  'eventType',
  'bondType',
  'lawProfile',
  'deity',
  'socialAction',
  'dialoguePool',
  'policy',
  'crop',
  'stageTable',
  'speciesCompatibility',
  'gender',
  'ambition',
  'endCondition',
  'settlementCategory',
  'demographicProfile',
  'skill',
  'identityTable',
  'personalityTable',
  'triggerPredicate',
  'triggerConsequence',
  'commandDomain',
  'farmingVerb',
  'husbandryVerb',
  'settlementRole',
  'stanceGroup',
  'anatomyBodyPlan',
  'slotAlias',
  'slotOverlayOwner',
  'needRecoveryDriver',
  'language',
  'scheduleActivityKind',
  'utilityConsideration',
  'conditionFlag',
  'aiBehavior',
  'mentalBreakKind',
  'inspirationKind',
  'investigationRule'
]);

/**
 * Type guard narrowing an open `EditorReferenceKind` to the exhaustive Tier-1 `CoreEditorReferenceKind` union.
 *
 * @param kind Candidate reference target kind.
 * @returns `true` if `kind` is handled by the core Console resolver switch.
 */
export function isCoreEditorReferenceKind(kind: string): kind is CoreEditorReferenceKind {
  return CORE_EDITOR_REFERENCE_KINDS.has(kind);
}

/**
 * Specialized UI widget hints rendered inline inside `ZodFormRenderer` / `ZodPrimitiveField`.
 */
export type EditorWidgetHint =
  | 'default'
  | 'color_picker'
  | 'tag_chips'
  | 'schedule_24h_strip'
  | 'utility_curve_svg'
  | 'dialogue_graph'
  | 'quest_graph'
  | 'scheme_graph'
  | 'static_map_painter';

/**
 * Compound Task Workbench group affinities used by M217+ editor views.
 */
export type EditorWorkbenchGroup =
  'npc_workbench' | 'settlement_workbench' | 'deity_law_workbench' | 'narrative_workbench';

/**
 * Declarative editor UI & cross-reference metadata attached directly to Zod schema nodes (`_def.editorMeta`).
 */
export interface EditorFieldMeta {
  readonly referenceLookup?: EditorReferenceKind | undefined;
  readonly inlineCreateTarget?: EditorReferenceKind | undefined;
  readonly widgetHint?: EditorWidgetHint | undefined;
  readonly workbenchGroup?: EditorWorkbenchGroup | undefined;
}

interface ZodDefWithEditorMeta extends z.ZodTypeDef {
  editorMeta?: EditorFieldMeta;
}

/**
 * Maps every canonical top-level `CampaignData` collection key (that hosts referenceable records)
 * to its corresponding `EditorReferenceKind`.
 */
export const CATEGORY_TO_EDITOR_REFERENCE: Readonly<Record<string, CoreEditorReferenceKind>> = {
  areas: 'area',
  items: 'item',
  effects: 'effect',
  entities: 'entity',
  status: 'status',
  tiles: 'tile',
  factions: 'faction',
  ai: 'ai',
  dialogues: 'dialogue',
  quests: 'quest',
  questTemplates: 'questTemplate',
  triggers: 'trigger',
  triggerTemplates: 'triggerTemplate',
  villains: 'villain',
  schemeRecipes: 'schemeRecipe',
  phaseBlocks: 'phaseBlock',
  agreements: 'agreement',
  tagRegistry: 'tag',
  fields: 'field',
  spawnPools: 'spawnPool',
  encounterProfiles: 'encounterProfile',
  traitRegistry: 'trait',
  identityGeneration: 'identityTable',
  personalityGeneration: 'personalityTable',
  needDefinitions: 'need',
  jobTypes: 'jobType',
  occupations: 'occupation',
  schedules: 'schedule',
  preferencePools: 'preferencePool',
  socialActions: 'socialAction',
  dialoguePools: 'dialoguePool',
  bondTypes: 'bondType',
  lawProfiles: 'lawProfile',
  deities: 'deity',
  policies: 'policy',
  settlementCategories: 'settlementCategory',
  demographicProfiles: 'demographicProfile',
  crops: 'crop',
  stageTables: 'stageTable',
  speciesCompatibility: 'speciesCompatibility',
  genders: 'gender',
  ambitions: 'ambition',
  endConditions: 'endCondition',
  nemesisHierarchies: 'nemesisHierarchy',
  rumorPropagation: 'rumor',
  triggerPredicates: 'triggerPredicate',
  triggerConsequences: 'triggerConsequence',
  commandDomains: 'commandDomain',
  farmingVerbs: 'farmingVerb',
  husbandryVerbs: 'husbandryVerb',
  settlementRoles: 'settlementRole',
  stanceGroups: 'stanceGroup',
  anatomyBodyPlans: 'anatomyBodyPlan',
  slotAliases: 'slotAlias',
  slotOverlayOwners: 'slotOverlayOwner',
  needRecoveryDrivers: 'needRecoveryDriver',
  languages: 'language',
  scheduleActivityKinds: 'scheduleActivityKind',
  utilityConsiderations: 'utilityConsideration',
  conditionFlags: 'conditionFlag',
  aiBehaviors: 'aiBehavior',
  mentalBreakKinds: 'mentalBreakKind',
  inspirationKinds: 'inspirationKind',
  investigationRules: 'investigationRule'
} as const;

/**
 * Inverse map from `EditorReferenceKind` back to its canonical top-level `CampaignData` key
 * (for kinds backed by a top-level campaign dictionary or array).
 */
export const EDITOR_REFERENCE_TO_CATEGORY: Readonly<Partial<Record<string, string>>> = {
  tile: 'tiles',
  entity: 'entities',
  item: 'items',
  area: 'areas',
  status: 'status',
  effect: 'effects',
  field: 'fields',
  need: 'needDefinitions',
  jobType: 'jobTypes',
  occupation: 'occupations',
  schedule: 'schedules',
  preferencePool: 'preferencePools',
  faction: 'factions',
  ai: 'ai',
  dialogue: 'dialogues',
  dialogueNode: 'dialogues',
  quest: 'quests',
  questTemplate: 'questTemplates',
  trigger: 'triggers',
  triggerTemplate: 'triggerTemplates',
  spawnPool: 'spawnPools',
  encounterProfile: 'encounterProfiles',
  villain: 'villains',
  schemeRecipe: 'schemeRecipes',
  phaseBlock: 'phaseBlocks',
  agreement: 'agreements',
  nemesisHierarchy: 'nemesisHierarchies',
  rumor: 'rumorPropagation',
  tag: 'tagRegistry',
  trait: 'traitRegistry',
  bondType: 'bondTypes',
  lawProfile: 'lawProfiles',
  deity: 'deities',
  socialAction: 'socialActions',
  dialoguePool: 'dialoguePools',
  policy: 'policies',
  crop: 'crops',
  stageTable: 'stageTables',
  speciesCompatibility: 'speciesCompatibility',
  gender: 'genders',
  ambition: 'ambitions',
  endCondition: 'endConditions',
  settlementCategory: 'settlementCategories',
  demographicProfile: 'demographicProfiles',
  identityTable: 'identityGeneration',
  personalityTable: 'personalityGeneration',
  triggerPredicate: 'triggerPredicates',
  triggerConsequence: 'triggerConsequences',
  commandDomain: 'commandDomains',
  farmingVerb: 'farmingVerbs',
  husbandryVerb: 'husbandryVerbs',
  settlementRole: 'settlementRoles',
  stanceGroup: 'stanceGroups',
  anatomyBodyPlan: 'anatomyBodyPlans',
  slotAlias: 'slotAliases',
  slotOverlayOwner: 'slotOverlayOwners',
  needRecoveryDriver: 'needRecoveryDrivers',
  language: 'languages',
  scheduleActivityKind: 'scheduleActivityKinds',
  utilityConsideration: 'utilityConsiderations',
  conditionFlag: 'conditionFlags',
  aiBehavior: 'aiBehaviors',
  mentalBreakKind: 'mentalBreakKinds',
  inspirationKind: 'inspirationKinds',
  investigationRule: 'investigationRules'
} as const;

/**
 * Merges two optional `EditorFieldMeta` layers cleanly (outer layer takes precedence on defined keys)
 * without emitting explicit `undefined` properties under `exactOptionalPropertyTypes`.
 *
 * @param outer Higher-precedence outer metadata layer.
 * @param inner Lower-precedence inner metadata layer.
 * @returns Merged metadata object, or `undefined` when empty.
 */
export function mergeEditorMeta(
  outer: EditorFieldMeta | undefined,
  inner: EditorFieldMeta | undefined
): EditorFieldMeta | undefined {
  const referenceLookup = outer?.referenceLookup ?? inner?.referenceLookup;
  const inlineCreateTarget = outer?.inlineCreateTarget ?? inner?.inlineCreateTarget;
  const widgetHint = outer?.widgetHint ?? inner?.widgetHint;
  const workbenchGroup = outer?.workbenchGroup ?? inner?.workbenchGroup;
  if (!referenceLookup && !inlineCreateTarget && !widgetHint && !workbenchGroup) {
    return undefined;
  }
  return {
    ...(referenceLookup ? { referenceLookup } : {}),
    ...(inlineCreateTarget ? { inlineCreateTarget } : {}),
    ...(widgetHint ? { widgetHint } : {}),
    ...(workbenchGroup ? { workbenchGroup } : {})
  };
}

/**
 * Reads `editorMeta` attached directly on a single Zod schema instance (`schema._def.editorMeta`),
 * without unwrapping wrapper nodes.
 *
 * @param schema Zod schema node.
 * @returns Direct `EditorFieldMeta` if present.
 */
export function readDirectEditorMeta(schema: z.ZodTypeAny): EditorFieldMeta | undefined {
  const def = schema._def as ZodDefWithEditorMeta | undefined;
  return def?.editorMeta;
}

/**
 * Unwraps `ZodOptional`, `ZodNullable`, `ZodDefault`, and `ZodEffects` wrappers around a Zod schema
 * and merges all `editorMeta` annotations outer-over-inner across the wrapper chain.
 *
 * @param schema Root or field Zod schema node.
 * @returns Merged `EditorFieldMeta` if any node in the wrapper chain carries metadata.
 */
export function readMergedZodEditorMeta(schema: z.ZodTypeAny): EditorFieldMeta | undefined {
  let curr: z.ZodTypeAny = schema;
  let merged: EditorFieldMeta | undefined = readDirectEditorMeta(curr);

  while (
    curr instanceof z.ZodOptional ||
    curr instanceof z.ZodNullable ||
    curr instanceof z.ZodDefault ||
    curr instanceof z.ZodEffects
  ) {
    if (curr instanceof z.ZodDefault) {
      curr = curr.removeDefault();
    } else if (curr instanceof z.ZodEffects) {
      curr = curr.innerType();
    } else {
      curr = (curr as z.ZodOptional<z.ZodTypeAny>).unwrap();
    }
    merged = mergeEditorMeta(merged, readDirectEditorMeta(curr));
  }

  return merged;
}

/**
 * Clones a Zod schema node with merged declarative `editorMeta` stored on `_def.editorMeta`,
 * leaving the input schema instance unmutated and preserving validations, defaults, and `.describe()` labels.
 *
 * @param schema Input Zod schema node.
 * @param meta Declarative editor metadata to attach.
 * @returns New cloned Zod schema node carrying the combined metadata.
 */
export function withEditorMeta<T extends z.ZodTypeAny>(schema: T, meta: EditorFieldMeta): T {
  const prev = readDirectEditorMeta(schema);
  const nextMeta = mergeEditorMeta(meta, prev);
  const Ctor = schema.constructor as new (def: z.ZodTypeDef) => T;
  const nextDef: ZodDefWithEditorMeta = {
    ...(schema._def as ZodDefWithEditorMeta),
    ...(nextMeta ? { editorMeta: nextMeta } : {})
  };
  return new Ctor(nextDef);
}

/**
 * Constructs a `z.ZodString` annotated with `referenceLookup` metadata (and optional `inlineCreateTarget` /
 * `widgetHint` / `workbenchGroup`).
 *
 * @param kind Canonical referenced entity/registry kind.
 * @param extra Optional additional editor metadata.
 * @returns Annotated `z.ZodString` schema.
 */
export function zRef(kind: EditorReferenceKind, extra?: Omit<EditorFieldMeta, 'referenceLookup'>): z.ZodString {
  return withEditorMeta(z.string(), {
    referenceLookup: kind,
    ...(extra ?? {})
  });
}

/**
 * Constructs a `z.ZodArray<z.ZodString>` whose array wrapper and string elements both carry
 * `referenceLookup` metadata for AST indexing, `<ZodArrayField />`, and `<Select />` / drag-drop controls.
 *
 * @param kind Canonical referenced entity/registry kind.
 * @param extra Optional additional editor metadata.
 * @returns Annotated `z.ZodArray<z.ZodString>` schema.
 */
export function zRefArray(
  kind: EditorReferenceKind,
  extra?: Omit<EditorFieldMeta, 'referenceLookup'>
): z.ZodArray<z.ZodString> {
  const elem = withEditorMeta(z.string(), {
    referenceLookup: kind,
    ...(extra?.inlineCreateTarget ? { inlineCreateTarget: extra.inlineCreateTarget } : {})
  });
  return withEditorMeta(z.array(elem), {
    referenceLookup: kind,
    ...(extra ?? {})
  });
}

/**
 * Constructs a `z.ZodArray<z.ZodString>` annotated with `referenceLookup: 'tag'` and `widgetHint: 'tag_chips'`.
 *
 * @param extra Optional extra workbench/inline metadata.
 * @returns Annotated tag-chip `z.ZodArray<z.ZodString>` schema.
 */
export function zTagArray(extra?: Omit<EditorFieldMeta, 'referenceLookup' | 'widgetHint'>): z.ZodArray<z.ZodString> {
  const elem = withEditorMeta(z.string(), { referenceLookup: 'tag' });
  return withEditorMeta(z.array(elem), {
    referenceLookup: 'tag',
    widgetHint: 'tag_chips',
    ...(extra ?? {})
  });
}

/**
 * Constructs a `z.ZodString` annotated with `widgetHint: 'color_picker'`.
 *
 * @param extra Optional extra editor metadata.
 * @returns Annotated color-picker `z.ZodString` schema.
 */
export function zColor(extra?: Omit<EditorFieldMeta, 'widgetHint'>): z.ZodString {
  return withEditorMeta(z.string(), {
    widgetHint: 'color_picker',
    ...(extra ?? {})
  });
}
