import type { CampaignData } from '../types/campaign.types.ts';

/** Current schema version of the CampaignData structure. Bump on breaking changes. */
export const CURRENT_SCHEMA_VERSION = 1 as const;

/** The IndexedDB database name for campaign storage. */
export const CAMPAIGN_DB_NAME = 'roguelike_campaigns' as const;

/** The IndexedDB database version (bump when adding/removing object stores). */
export const CAMPAIGN_DB_VERSION = 1 as const;

/** Object store name for campaigns installed from ZIP by the player. */
export const INSTALLED_CAMPAIGNS_STORE = 'installed_campaigns' as const;

/** Object store name for editor workspace drafts. */
export const EDITOR_WORKSPACES_STORE = 'editor_workspaces' as const;

/** Mapping of campaign category keys to their default authoring level. */
export const AUTHORING_LEVELS: Readonly<Record<keyof CampaignData, 'Static' | 'Blueprint' | 'Dynamic'>> = {
  manifest: 'Static',
  rules: 'Static',
  theme: 'Static',
  advancement: 'Static',
  areas: 'Static',
  items: 'Static',
  effects: 'Static',
  entities: 'Static',
  status: 'Static',
  tiles: 'Static',
  factions: 'Static',
  ai: 'Blueprint',
  dialogues: 'Static',
  quests: 'Static',
  questTemplates: 'Blueprint',
  triggers: 'Static',
  triggerTemplates: 'Blueprint',
  triggerBuckets: 'Dynamic',
  triggerPredicates: 'Blueprint',
  triggerConsequences: 'Blueprint',
  villains: 'Static',
  schemeRecipes: 'Blueprint',
  phaseBlocks: 'Dynamic',
  agreements: 'Static',
  tagRegistry: 'Dynamic',
  reactions: 'Dynamic',
  fields: 'Static',
  spawnPools: 'Blueprint',
  encounterProfiles: 'Blueprint',
  traitRegistry: 'Dynamic',
  identityGeneration: 'Blueprint',
  personalityGeneration: 'Blueprint',
  needDefinitions: 'Static',
  jobTypes: 'Static',
  occupations: 'Blueprint',
  schedules: 'Blueprint',
  preferencePools: 'Blueprint',
  socialActions: 'Blueprint',
  dialoguePools: 'Blueprint',
  bondTypes: 'Static',
  lawProfiles: 'Blueprint',
  deities: 'Blueprint',
  policies: 'Blueprint',
  crops: 'Static',
  commandDomains: 'Static',
  commandAuthorityRules: 'Blueprint',
  gambitVocabulary: 'Static',
  farmingVerbs: 'Static',
  husbandryVerbs: 'Static',
  settlementRoles: 'Static',
  stanceGroups: 'Static',
  anatomyBodyPlans: 'Static',
  slotAliases: 'Static',
  slotOverlayOwners: 'Static',
  needRecoveryDrivers: 'Static',
  languages: 'Static',
  scheduleActivityKinds: 'Static',
  utilityConsiderations: 'Blueprint',
  conditionFlags: 'Static',
  aiBehaviors: 'Blueprint',
  mentalBreakKinds: 'Static',
  inspirationKinds: 'Static',
  investigationRules: 'Blueprint',
  nemesisHierarchies: 'Blueprint',
  knowledgePropagation: 'Blueprint',
  rumorPropagation: 'Blueprint',
  relationshipThresholds: 'Dynamic',
  worldEvents: 'Blueprint',
  stageTables: 'Static',
  speciesCompatibility: 'Static',
  settlementCategories: 'Static',
  demographicProfiles: 'Blueprint',
  genders: 'Static',
  ambitions: 'Blueprint',
  endConditions: 'Blueprint',
  systemContent: 'Static'
};
