/**
 * @file Single canonical manifest of every top-level `CampaignData` category, its disk filename,
 * optionality, storage tier, and Campaign Editor visibility.
 */

import type { CampaignData } from '../types/campaign.types.ts';

/** How a top-level `CampaignData` field is persisted and populated. */
export type CampaignCategoryStorage = 'file' | 'transient' | 'ruleset_hydrated';

/** Authoring prominence tier used to separate primary content registries from low-level vocabularies. */
export type CampaignCategoryTier = 'primary' | 'vocabulary';

/** Visibility of a top-level `CampaignData` field inside the Campaign Editor sidebar & palette. */
export type CampaignCategoryVisibility = 'editable' | 'readonly' | 'hidden';

/** Canonical Activity Bar group identifiers for the Campaign Editor. */
export type CampaignEditorGroupId =
  'workbenches' | 'core' | 'actors' | 'narrative' | 'world' | 'adversary' | 'vocabularies' | 'tools';

/** Compile-time exhaustive metadata descriptor for one top-level `CampaignData` key. */
export interface CampaignCategoryDescriptor {
  readonly storage: CampaignCategoryStorage;
  readonly filename?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly emptyFallback?: 'object' | 'array' | undefined;
  readonly groupId: CampaignEditorGroupId;
  readonly tier: CampaignCategoryTier;
  readonly label: string;
  readonly customPanel?: boolean | undefined;
  readonly editorVisibility: CampaignCategoryVisibility;
}

/** Resolved descriptor for any disk-backed `CampaignData` JSON file. */
export interface CampaignFileDescriptor {
  readonly key: keyof CampaignData;
  readonly filename: string;
  readonly optional: boolean;
  readonly emptyFallback: 'object' | 'array';
}

/** Auxiliary non-`CampaignData` JSON files allowed inside campaign directories (e.g., settings keybinds). */
export const CAMPAIGN_AUXILIARY_FILES = ['keybinds.json'] as const;

interface FileEntryOptions {
  readonly optional?: boolean;
  readonly emptyFallback?: 'object' | 'array';
  readonly tier?: CampaignCategoryTier;
  readonly customPanel?: boolean;
}

function fileEntry(
  filename: string,
  groupId: CampaignEditorGroupId,
  label: string,
  opts?: FileEntryOptions
): CampaignCategoryDescriptor {
  return {
    storage: 'file',
    filename,
    groupId,
    tier: opts?.tier ?? 'primary',
    label,
    editorVisibility: 'editable',
    ...(opts?.optional ? { optional: true, emptyFallback: opts.emptyFallback ?? 'object' } : {}),
    ...(!opts?.optional && opts?.emptyFallback ? { emptyFallback: opts.emptyFallback } : {}),
    ...(opts?.customPanel ? { customPanel: true } : {})
  };
}

const OPT: FileEntryOptions = { optional: true };
const OPT_ARR: FileEntryOptions = { optional: true, emptyFallback: 'array' };
const OPT_VOCAB: FileEntryOptions = { optional: true, tier: 'vocabulary' };
const OPT_VOCAB_ARR: FileEntryOptions = { optional: true, emptyFallback: 'array', tier: 'vocabulary' };

/**
 * Exhaustive manifest of every `keyof CampaignData`.
 * Adding a new field to `CampaignDataSchema` requires registering it here at compile time.
 */
export const CAMPAIGN_SCHEMA_REGISTRY: Readonly<Record<keyof CampaignData, CampaignCategoryDescriptor>> = {
  // Core Config
  manifest: fileEntry('manifest.json', 'core', 'Manifest'),
  rules: fileEntry('rules.json', 'core', 'Rules & Simulation'),
  theme: fileEntry('theme.json', 'core', 'Theme & Sprites'),
  advancement: fileEntry('advancement.json', 'core', 'Advancement', { emptyFallback: 'array' }),
  tagRegistry: fileEntry('tag_registry.json', 'core', 'Tag Registry', { tier: 'vocabulary' }),
  worldEvents: fileEntry('world_events.json', 'core', 'World Events', OPT),
  systemContent: {
    storage: 'ruleset_hydrated',
    groupId: 'core',
    tier: 'vocabulary',
    label: 'Ruleset Reference',
    editorVisibility: 'readonly'
  },

  // Actors & Inventory
  status: fileEntry('status.json', 'actors', 'Status Effects'),
  effects: fileEntry('effects.json', 'actors', 'Item Effects'),
  items: fileEntry('items.json', 'actors', 'Items & Equip'),
  traitRegistry: fileEntry('trait_registry.json', 'actors', 'Traits'),
  entities: fileEntry('entities.json', 'actors', 'Entities'),
  ai: fileEntry('ai.json', 'actors', 'AI Profiles'),
  identityGeneration: fileEntry('identity_generation.json', 'actors', 'Identity Tables'),
  personalityGeneration: fileEntry('personality_generation.json', 'actors', 'Personality Tables', OPT),
  needDefinitions: fileEntry('need_definitions.json', 'actors', 'Need Definitions', OPT),
  jobTypes: fileEntry('job_types.json', 'actors', 'Job Types', OPT),
  occupations: fileEntry('occupations.json', 'actors', 'Occupations', OPT),
  schedules: fileEntry('schedules.json', 'actors', 'Schedules', OPT),
  preferencePools: fileEntry('preference_pools.json', 'actors', 'Preference Pools', OPT),
  bondTypes: fileEntry('bond_types.json', 'actors', 'Bond Types', OPT),
  lawProfiles: fileEntry('law_profiles.json', 'actors', 'Law Profiles', OPT),
  deities: fileEntry('deities.json', 'actors', 'Deities & Patrons', OPT),
  socialActions: fileEntry('social_actions.json', 'actors', 'Social Actions', OPT),
  relationshipThresholds: fileEntry('relationship_thresholds.json', 'actors', 'Relation Thresholds', OPT_ARR),
  stageTables: fileEntry('stage_tables.json', 'actors', 'Life Stage Tables', OPT),
  speciesCompatibility: fileEntry('species_compatibility.json', 'actors', 'Species Crossbreeding', OPT),
  genders: fileEntry('genders.json', 'actors', 'Gender Definitions', OPT),
  commandDomains: fileEntry('command_domains.json', 'actors', 'Command Domains', OPT_VOCAB),
  commandAuthorityRules: fileEntry('command_authority_rules.json', 'actors', 'Command Authority Rules', OPT_VOCAB_ARR),
  gambitVocabulary: fileEntry('gambit_vocabulary.json', 'actors', 'Gambit Vocabulary', OPT_VOCAB),
  stanceGroups: fileEntry('stance_groups.json', 'actors', 'Stance Groups', OPT_VOCAB),
  anatomyBodyPlans: fileEntry('anatomy_body_plans.json', 'actors', 'Anatomy Body Plans', OPT_VOCAB),
  slotAliases: fileEntry('slot_aliases.json', 'actors', 'Slot Aliases', OPT_VOCAB),
  slotOverlayOwners: fileEntry('slot_overlay_owners.json', 'actors', 'Slot Overlay Owners', OPT_VOCAB),
  needRecoveryDrivers: fileEntry('need_recovery_drivers.json', 'actors', 'Need Recovery Drivers', OPT_VOCAB),
  languages: fileEntry('languages.json', 'actors', 'Languages', OPT_VOCAB),
  scheduleActivityKinds: fileEntry('schedule_activity_kinds.json', 'actors', 'Schedule Activities', OPT_VOCAB),
  utilityConsiderations: fileEntry('utility_considerations.json', 'actors', 'Utility Considerations', OPT_VOCAB),
  conditionFlags: fileEntry('condition_flags.json', 'actors', 'Condition Flags', OPT_VOCAB),
  aiBehaviors: fileEntry('ai_behaviors.json', 'actors', 'AI Behaviors', OPT_VOCAB),
  mentalBreakKinds: fileEntry('mental_break_kinds.json', 'actors', 'Mental Break Kinds', OPT_VOCAB),
  inspirationKinds: fileEntry('inspiration_kinds.json', 'actors', 'Inspiration Kinds', OPT_VOCAB),
  factions: fileEntry('factions.json', 'actors', 'Faction Matrix', { customPanel: true }),

  // Narrative Engine
  dialogues: fileEntry('dialogues.json', 'narrative', 'Dialogues'),
  dialoguePools: fileEntry('dialogue_pools.json', 'narrative', 'Dialogue Pools', OPT),
  quests: fileEntry('quests.json', 'narrative', 'Quests'),
  questTemplates: fileEntry('quest_templates.json', 'narrative', 'Quest Templates'),
  knowledgePropagation: fileEntry('knowledge_propagation.json', 'narrative', 'Knowledge Rules', OPT_ARR),
  rumorPropagation: fileEntry('rumor_propagation.json', 'narrative', 'Rumor Rules', OPT_ARR),
  investigationRules: fileEntry('investigation_rules.json', 'narrative', 'Investigation Rules', OPT_VOCAB),
  triggers: fileEntry('triggers.json', 'narrative', 'Triggers'),
  triggerTemplates: fileEntry('trigger_templates.json', 'narrative', 'Trigger Templates', OPT),
  triggerBuckets: {
    storage: 'transient',
    groupId: 'narrative',
    tier: 'vocabulary',
    label: 'Trigger Buckets',
    editorVisibility: 'hidden'
  },
  triggerPredicates: fileEntry('trigger_predicates.json', 'narrative', 'Trigger Predicates', OPT_VOCAB),
  triggerConsequences: fileEntry('trigger_consequences.json', 'narrative', 'Trigger Consequences', OPT_VOCAB),
  ambitions: fileEntry('ambitions.json', 'narrative', 'Personal Ambitions', OPT),
  endConditions: fileEntry('end_conditions.json', 'narrative', 'End Conditions & Epilogues', OPT),

  // World & Encounters
  tiles: fileEntry('tiles.json', 'world', 'Tiles'),
  fields: fileEntry('fields.json', 'world', 'Fields'),
  reactions: fileEntry('reactions.json', 'world', 'Field Reactions', { emptyFallback: 'array' }),
  spawnPools: fileEntry('spawn_pools.json', 'world', 'Spawn Pools'),
  encounterProfiles: fileEntry('encounter_profiles.json', 'world', 'Encounter Profiles'),
  policies: fileEntry('policies.json', 'world', 'Settlement Policies', OPT),
  crops: fileEntry('crops.json', 'world', 'Crops', OPT),
  farmingVerbs: fileEntry('farming_verbs.json', 'world', 'Farming Verbs', OPT_VOCAB),
  husbandryVerbs: fileEntry('husbandry_verbs.json', 'world', 'Husbandry Verbs', OPT_VOCAB),
  settlementRoles: fileEntry('settlement_roles.json', 'world', 'Settlement Roles', OPT_VOCAB),
  settlementCategories: fileEntry('settlement_categories.json', 'world', 'Settlement Categories', OPT),
  demographicProfiles: fileEntry('demographic_profiles.json', 'world', 'Demographic Profiles', OPT),
  areas: fileEntry('areas.json', 'world', 'Areas (Maps)'),

  // Adversary Director
  villains: fileEntry('villains.json', 'adversary', 'Villains'),
  schemeRecipes: fileEntry('schemes.json', 'adversary', 'Schemes'),
  phaseBlocks: fileEntry('phase_blocks.json', 'adversary', 'Phase Blocks'),
  agreements: fileEntry('agreements.json', 'adversary', 'Agreements'),
  nemesisHierarchies: fileEntry('nemesis_hierarchies.json', 'adversary', 'Nemesis Hierarchies', OPT)
};

/**
 * Returns every disk-backed `CampaignData` file descriptor derived from `CAMPAIGN_SCHEMA_REGISTRY`.
 *
 * @returns Ordered list of file descriptors (`key`, `filename`, `optional`, `emptyFallback`).
 */
export function getCampaignFileDescriptors(): ReadonlyArray<CampaignFileDescriptor> {
  const descriptors: CampaignFileDescriptor[] = [];
  for (const key of Object.keys(CAMPAIGN_SCHEMA_REGISTRY) as Array<keyof CampaignData>) {
    const desc = CAMPAIGN_SCHEMA_REGISTRY[key];
    if (desc.storage !== 'file' || !desc.filename) continue;
    descriptors.push({
      key,
      filename: desc.filename,
      optional: desc.optional === true,
      emptyFallback: desc.emptyFallback ?? 'object'
    });
  }
  return descriptors;
}

/**
 * Returns required disk-backed `CampaignData` file descriptors (excluding `manifest.json` when requested).
 *
 * @param includeManifest When `false`, excludes `manifest.json` (used after manifest pre-fetch).
 * @returns List of required file descriptors.
 */
export function getRequiredCampaignFileDescriptors(includeManifest = true): ReadonlyArray<CampaignFileDescriptor> {
  return getCampaignFileDescriptors().filter((desc) => !desc.optional && (includeManifest || desc.key !== 'manifest'));
}

/**
 * Returns optional disk-backed `CampaignData` file descriptors.
 *
 * @returns List of optional file descriptors.
 */
export function getOptionalCampaignFileDescriptors(): ReadonlyArray<CampaignFileDescriptor> {
  return getCampaignFileDescriptors().filter((desc) => desc.optional);
}
