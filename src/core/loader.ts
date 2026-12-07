import { applyCampaignModLayer, isPlainObject, MAX_MOD_LAYER_DEPTH } from '../utils/campaign_mod_merge.ts';
import type { TriggerDefinition } from '../types/trigger.types.ts';
import { CURRENT_SCHEMA_VERSION } from '../constants/campaign.constants.ts';
import { type CampaignData, CampaignDataSchema } from '../types/campaign.types.ts';
import { getInstalledCampaign } from './campaign_store.ts';
import type { RulesetId } from '../types/ruleset.types.ts';
import {
  loadCampaignRegistry,
  loadRulesetSystemContent,
  loadRulesetBaseContent
} from './loader/system_content_loader.ts';
import { hydrateCampaignSpritePacks } from './loader/sprite_pack_loader.ts';

export { loadCampaignRegistry, loadRulesetSystemContent, loadRulesetBaseContent };

const REQUIRED_BASE_CAMPAIGN_KEYS: ReadonlyArray<keyof CampaignData> = [
  'rules',
  'theme',
  'advancement',
  'areas',
  'items',
  'effects',
  'entities',
  'status',
  'tiles',
  'factions',
  'ai',
  'dialogues',
  'quests',
  'triggers'
];

const MOD_OPTIONAL_CAMPAIGN_FILES: ReadonlyArray<readonly [keyof CampaignData, string]> = [
  ['rules', 'rules.json'],
  ['theme', 'theme.json'],
  ['advancement', 'advancement.json'],
  ['items', 'items.json'],
  ['effects', 'effects.json'],
  ['entities', 'entities.json'],
  ['status', 'status.json'],
  ['tiles', 'tiles.json'],
  ['factions', 'factions.json'],
  ['ai', 'ai.json'],
  ['areas', 'areas.json'],
  ['dialogues', 'dialogues.json'],
  ['quests', 'quests.json'],
  ['questTemplates', 'quest_templates.json'],
  ['villains', 'villains.json'],
  ['schemeRecipes', 'schemes.json'],
  ['phaseBlocks', 'phase_blocks.json'],
  ['agreements', 'agreements.json'],
  ['triggers', 'triggers.json'],
  ['tagRegistry', 'tag_registry.json'],
  ['reactions', 'reactions.json'],
  ['fields', 'fields.json'],
  ['spawnPools', 'spawn_pools.json'],
  ['encounterProfiles', 'encounter_profiles.json'],
  ['traitRegistry', 'trait_registry.json'],
  ['identityGeneration', 'identity_generation.json'],
  ['knowledgePropagation', 'knowledge_propagation.json'],
  ['rumorPropagation', 'rumor_propagation.json'],
  ['nemesisHierarchies', 'nemesis_hierarchies.json'],
  ['relationshipThresholds', 'relationship_thresholds.json'],
  ['triggerTemplates', 'trigger_templates.json'],
  ['personalityGeneration', 'personality_generation.json'],
  ['needDefinitions', 'need_definitions.json'],
  ['jobTypes', 'job_types.json'],
  ['occupations', 'occupations.json'],
  ['preferencePools', 'preference_pools.json'],
  ['schedules', 'schedules.json'],
  ['socialActions', 'social_actions.json'],
  ['dialoguePools', 'dialogue_pools.json'],
  ['bondTypes', 'bond_types.json'],
  ['lawProfiles', 'law_profiles.json'],
  ['deities', 'deities.json'],
  ['policies', 'policies.json'],
  ['crops', 'crops.json'],
  ['stageTables', 'stage_tables.json'],
  ['speciesCompatibility', 'species_compatibility.json'],
  ['genders', 'genders.json'],
  ['ambitions', 'ambitions.json'],
  ['endConditions', 'end_conditions.json'],
  ['settlementCategories', 'settlement_categories.json'],
  ['demographicProfiles', 'demographic_profiles.json'],
  ['worldEvents', 'world_events.json'],
  ['triggerPredicates', 'trigger_predicates.json'],
  ['triggerConsequences', 'trigger_consequences.json'],
  ['commandDomains', 'command_domains.json'],
  ['commandAuthorityRules', 'command_authority_rules.json'],
  ['gambitVocabulary', 'gambit_vocabulary.json'],
  ['farmingVerbs', 'farming_verbs.json'],
  ['husbandryVerbs', 'husbandry_verbs.json'],
  ['settlementRoles', 'settlement_roles.json'],
  ['stanceGroups', 'stance_groups.json'],
  ['anatomyBodyPlans', 'anatomy_body_plans.json'],
  ['slotAliases', 'slot_aliases.json'],
  ['slotOverlayOwners', 'slot_overlay_owners.json'],
  ['needRecoveryDrivers', 'need_recovery_drivers.json'],
  ['languages', 'languages.json'],
  ['scheduleActivityKinds', 'schedule_activity_kinds.json'],
  ['utilityConsiderations', 'utility_considerations.json'],
  ['conditionFlags', 'condition_flags.json'],
  ['aiBehaviors', 'ai_behaviors.json'],
  ['mentalBreakKinds', 'mental_break_kinds.json'],
  ['inspirationKinds', 'inspiration_kinds.json'],
  ['investigationRules', 'investigation_rules.json']
];

/**
 * Builds O(1) trigger routing buckets from the trigger dictionary.
 */
function buildTriggerBuckets(triggers: Record<string, TriggerDefinition>): Record<string, TriggerDefinition[]> {
  const triggerBuckets: Record<string, TriggerDefinition[]> = {};
  for (const trigger of Object.values(triggers)) {
    if (!triggerBuckets[trigger.eventType]) {
      triggerBuckets[trigger.eventType] = [];
    }
    triggerBuckets[trigger.eventType]!.push(trigger);
  }
  return triggerBuckets;
}

/**
 * Parses an optional JSON response, returning the fallback value if not ok or invalid JSON.
 */
async function parseOptionalResponse<T>(res: Response, filename: string, fallback: T): Promise<T> {
  if (!res.ok) return fallback;
  try {
    return (await res.json()) as T;
  } catch (err) {
    console.warn(`Failed to parse ${filename}`, err);
    return fallback;
  }
}

/**
 * Normalizes a legacy or installed `CampaignData` record by backfilling optional M201/M202 registries
 * and rebuilding `triggerBuckets`, then validates it through `CampaignDataSchema`.
 *
 * @param installedCampaign Raw campaign record retrieved from IndexedDB or sessionStorage.
 * @returns Schema-validated (or defensively normalized) `CampaignData`.
 */
export function normalizeInstalledCampaignData(installedCampaign: CampaignData): CampaignData {
  const normalizedInput = {
    ...installedCampaign,
    personalityGeneration: installedCampaign.personalityGeneration ?? {},
    needDefinitions: installedCampaign.needDefinitions ?? {},
    jobTypes: installedCampaign.jobTypes ?? {},
    occupations: installedCampaign.occupations ?? {},
    preferencePools: installedCampaign.preferencePools ?? {},
    schedules: installedCampaign.schedules ?? {},
    socialActions: installedCampaign.socialActions ?? {},
    dialoguePools: installedCampaign.dialoguePools ?? {},
    bondTypes: installedCampaign.bondTypes ?? {},
    lawProfiles: installedCampaign.lawProfiles ?? {},
    deities: installedCampaign.deities ?? {},
    policies: installedCampaign.policies ?? {},
    crops: installedCampaign.crops ?? {},
    stageTables: installedCampaign.stageTables ?? {},
    speciesCompatibility: installedCampaign.speciesCompatibility ?? {},
    settlementCategories: installedCampaign.settlementCategories ?? {},
    demographicProfiles: installedCampaign.demographicProfiles ?? {},
    genders: installedCampaign.genders ?? {},
    ambitions: installedCampaign.ambitions ?? {},
    endConditions: installedCampaign.endConditions ?? {},
    triggerBuckets: buildTriggerBuckets(installedCampaign.triggers ?? {})
  };
  const parsedInstalled = CampaignDataSchema.safeParse(normalizedInput);
  if (parsedInstalled.success) {
    return parsedInstalled.data;
  }
  const campaignLabel = installedCampaign.manifest?.id ?? installedCampaign.manifest?.name ?? 'unknown';
  throw new Error(`Failed to validate installed campaign "${campaignLabel}": ${parsedInstalled.error.message}`);
}

async function loadSparseDiskMod(
  campaignId: string,
  basePath: string,
  rawManifest: Record<string, unknown>,
  baseCampaignId: string,
  visitedChain: Set<string>,
  depth: number
): Promise<CampaignData> {
  const baseCampaign = await loadCampaignWithChain(baseCampaignId, visitedChain, depth + 1);
  const sparsePatch: Partial<CampaignData> = {
    manifest: rawManifest as CampaignData['manifest']
  };

  const responses = await Promise.all(
    MOD_OPTIONAL_CAMPAIGN_FILES.map(async ([key, filename]) => {
      const res = await fetch(`${basePath}/${filename}`);
      if (!res.ok) return [key, undefined] as const;
      const contentType = res.headers?.get('content-type') ?? '';
      if (contentType.includes('html')) return [key, undefined] as const;
      try {
        const parsed = (await res.json()) as unknown;
        return [key, parsed] as const;
      } catch {
        return [key, undefined] as const;
      }
    })
  );

  for (const [key, val] of responses) {
    if (val !== undefined) {
      (sparsePatch as Record<string, unknown>)[key] = val;
    }
  }

  const merged = applyCampaignModLayer(baseCampaign, sparsePatch);
  const result = CampaignDataSchema.safeParse(merged);
  if (!result.success) {
    throw new Error(`Failed to validate layered mod campaign ${campaignId}: ${result.error.message}`);
  }
  const campaignData = result.data;
  campaignData.triggerBuckets = buildTriggerBuckets(campaignData.triggers);
  return hydrateCampaignSpritePacks(campaignData);
}

async function loadCampaignWithChain(
  campaignId: string,
  visitedChain: Set<string>,
  depth: number
): Promise<CampaignData> {
  if (visitedChain.has(campaignId)) {
    const cyclePath = [...visitedChain, campaignId].join(' -> ');
    throw new Error(`Cyclic baseCampaignId inheritance detected: ${cyclePath}`);
  }
  if (depth > MAX_MOD_LAYER_DEPTH) {
    throw new Error(`Mod inheritance chain for "${campaignId}" exceeds MAX_MOD_LAYER_DEPTH (${MAX_MOD_LAYER_DEPTH}).`);
  }

  const nextVisited = new Set(visitedChain);
  nextVisited.add(campaignId);

  if (depth === 0 && typeof sessionStorage !== 'undefined') {
    const editorDoc = sessionStorage.getItem('editor_active_document');
    if (editorDoc) {
      try {
        const parsed = JSON.parse(editorDoc) as CampaignData;
        const normalizedEditor = normalizeInstalledCampaignData(parsed);
        const result = CampaignDataSchema.safeParse(normalizedEditor);
        if (result.success) {
          return hydrateCampaignSpritePacks(result.data);
        }
        console.warn('Invalid editor document in sessionStorage, falling back to disk fetch', result.error);
      } catch (e) {
        console.warn('Failed to parse editor document from sessionStorage', e);
      }
    }
  }

  const installedCampaign = await getInstalledCampaign(campaignId);
  if (installedCampaign) {
    const rawInstalled = installedCampaign as unknown as Record<string, unknown>;
    const installedManifest = isPlainObject(rawInstalled['manifest']) ? rawInstalled['manifest'] : undefined;
    const baseCampaignId =
      installedManifest && typeof installedManifest['baseCampaignId'] === 'string'
        ? installedManifest['baseCampaignId']
        : undefined;
    const isSparseInstalledMod =
      baseCampaignId !== undefined && REQUIRED_BASE_CAMPAIGN_KEYS.some((k) => rawInstalled[k] === undefined);
    if (baseCampaignId && isSparseInstalledMod) {
      const baseCampaign = await loadCampaignWithChain(baseCampaignId, nextVisited, depth + 1);
      const merged = applyCampaignModLayer(baseCampaign, installedCampaign as Partial<CampaignData>);
      const parsedMod = CampaignDataSchema.safeParse(merged);
      if (!parsedMod.success) {
        throw new Error(`Failed to validate installed mod "${campaignId}": ${parsedMod.error.message}`);
      }
      parsedMod.data.triggerBuckets = buildTriggerBuckets(parsedMod.data.triggers);
      return hydrateCampaignSpritePacks(parsedMod.data);
    }

    if (installedCampaign.manifest.schemaVersion !== CURRENT_SCHEMA_VERSION) {
      console.warn(
        `Campaign "${installedCampaign.manifest.name}" was built with schema v${installedCampaign.manifest.schemaVersion}, ` +
          `but the engine expects v${CURRENT_SCHEMA_VERSION}. It loaded successfully, but some features may not work.`
      );
    }
    return hydrateCampaignSpritePacks(normalizeInstalledCampaignData(installedCampaign));
  }

  const basePath = `${import.meta.env.BASE_URL}data/campaigns/${campaignId}`;
  const manifestRes = await fetch(`${basePath}/manifest.json`);
  if (!manifestRes.ok) {
    throw new Error(`Failed to fetch ${manifestRes.url}: ${manifestRes.status} ${manifestRes.statusText}`);
  }
  const manifest = (await manifestRes.json()) as Record<string, unknown>;
  const baseCampaignId =
    typeof manifest['baseCampaignId'] === 'string' && manifest['baseCampaignId'].length > 0
      ? manifest['baseCampaignId']
      : undefined;

  if (baseCampaignId) {
    return loadSparseDiskMod(campaignId, basePath, manifest, baseCampaignId, nextVisited, depth);
  }

  const requiredFilenames = [
    'rules.json',
    'theme.json',
    'advancement.json',
    'items.json',
    'effects.json',
    'entities.json',
    'status.json',
    'tiles.json',
    'factions.json',
    'ai.json',
    'areas.json',
    'dialogues.json',
    'quests.json',
    'quest_templates.json',
    'villains.json',
    'schemes.json',
    'phase_blocks.json',
    'agreements.json',
    'triggers.json',
    'tag_registry.json',
    'reactions.json',
    'fields.json',
    'spawn_pools.json',
    'encounter_profiles.json',
    'trait_registry.json',
    'identity_generation.json'
  ] as const;

  const optionalFilenames = [
    'knowledge_propagation.json',
    'rumor_propagation.json',
    'nemesis_hierarchies.json',
    'relationship_thresholds.json',
    'trigger_templates.json',
    'personality_generation.json',
    'need_definitions.json',
    'job_types.json',
    'occupations.json',
    'preference_pools.json',
    'schedules.json',
    'social_actions.json',
    'dialogue_pools.json',
    'bond_types.json',
    'law_profiles.json',
    'deities.json',
    'policies.json',
    'crops.json',
    'stage_tables.json',
    'species_compatibility.json',
    'genders.json',
    'ambitions.json',
    'end_conditions.json',
    'settlement_categories.json',
    'demographic_profiles.json'
  ] as const;

  try {
    const [requiredResponses, optionalResponses] = await Promise.all([
      Promise.all(requiredFilenames.map((file) => fetch(`${basePath}/${file}`))),
      Promise.all(optionalFilenames.map((file) => fetch(`${basePath}/${file}`)))
    ]);

    for (const res of requiredResponses) {
      if (!res.ok) {
        throw new Error(`Failed to fetch ${res.url}: ${res.status} ${res.statusText}`);
      }
    }

    const [
      rules,
      theme,
      advancement,
      items,
      effects,
      entities,
      status,
      tiles,
      factions,
      ai,
      areas,
      dialogues,
      quests,
      questTemplates,
      villains,
      schemes,
      phaseBlocks,
      agreements,
      triggers,
      tagRegistry,
      reactions,
      fields,
      spawnPools,
      encounterProfiles,
      traitRegistry,
      identityGeneration
    ] = await Promise.all(requiredResponses.map((res) => res.json()));

    const [
      knowledgePropagation,
      rumorPropagation,
      nemesisHierarchies,
      relationshipThresholds,
      triggerTemplates,
      personalityGeneration,
      needDefinitions,
      jobTypes,
      occupations,
      preferencePools,
      schedules,
      socialActions,
      dialoguePools,
      bondTypes,
      lawProfiles,
      deities,
      policies,
      crops,
      stageTables,
      speciesCompatibility,
      genders,
      ambitions,
      endConditions,
      settlementCategories,
      demographicProfiles
    ] = await Promise.all([
      parseOptionalResponse(optionalResponses[0]!, 'knowledge_propagation.json', []),
      parseOptionalResponse(optionalResponses[1]!, 'rumor_propagation.json', []),
      parseOptionalResponse(optionalResponses[2]!, 'nemesis_hierarchies.json', {}),
      parseOptionalResponse(optionalResponses[3]!, 'relationship_thresholds.json', []),
      parseOptionalResponse(optionalResponses[4]!, 'trigger_templates.json', {}),
      parseOptionalResponse(optionalResponses[5]!, 'personality_generation.json', {}),
      parseOptionalResponse(optionalResponses[6]!, 'need_definitions.json', {}),
      parseOptionalResponse(optionalResponses[7]!, 'job_types.json', {}),
      parseOptionalResponse(optionalResponses[8]!, 'occupations.json', {}),
      parseOptionalResponse(optionalResponses[9]!, 'preference_pools.json', {}),
      parseOptionalResponse(optionalResponses[10]!, 'schedules.json', {}),
      parseOptionalResponse(optionalResponses[11]!, 'social_actions.json', {}),
      parseOptionalResponse(optionalResponses[12]!, 'dialogue_pools.json', {}),
      parseOptionalResponse(optionalResponses[13]!, 'bond_types.json', {}),
      parseOptionalResponse(optionalResponses[14]!, 'law_profiles.json', {}),
      parseOptionalResponse(optionalResponses[15]!, 'deities.json', {}),
      parseOptionalResponse(optionalResponses[16]!, 'policies.json', {}),
      parseOptionalResponse(optionalResponses[17]!, 'crops.json', {}),
      parseOptionalResponse(optionalResponses[18]!, 'stage_tables.json', {}),
      parseOptionalResponse(optionalResponses[19]!, 'species_compatibility.json', {}),
      parseOptionalResponse(optionalResponses[20]!, 'genders.json', {}),
      parseOptionalResponse(optionalResponses[21]!, 'ambitions.json', {}),
      parseOptionalResponse(optionalResponses[22]!, 'end_conditions.json', {}),
      parseOptionalResponse(optionalResponses[23]!, 'settlement_categories.json', {}),
      parseOptionalResponse(optionalResponses[24]!, 'demographic_profiles.json', {})
    ]);

    const rulesetId = typeof manifest['rulesetId'] === 'string' ? (manifest['rulesetId'] as RulesetId) : 'classic';
    const [rulesetBase, parsedSystemContent] = await Promise.all([
      loadRulesetBaseContent(rulesetId),
      loadRulesetSystemContent(rulesetId)
    ]);

    const data = {
      manifest,
      rules,
      theme,
      advancement,
      areas,
      items: {
        ...rulesetBase.items,
        ...((parsedSystemContent['items'] as Record<string, unknown> | undefined) ?? {}),
        ...(items as Record<string, unknown>)
      },
      effects: { ...rulesetBase.effects, ...(effects as Record<string, unknown>) },
      entities: { ...rulesetBase.entities, ...(entities as Record<string, unknown>) },
      status: { ...rulesetBase.status, ...(status as Record<string, unknown>) },
      tiles,
      factions,
      ai,
      dialogues,
      quests,
      questTemplates,
      villains,
      schemeRecipes: schemes,
      phaseBlocks,
      agreements,
      triggers,
      tagRegistry,
      reactions,
      fields,
      spawnPools,
      encounterProfiles,
      traitRegistry,
      identityGeneration,
      personalityGeneration,
      needDefinitions,
      jobTypes,
      occupations,
      preferencePools,
      schedules,
      socialActions,
      dialoguePools,
      bondTypes,
      lawProfiles,
      deities,
      policies,
      crops,
      stageTables,
      speciesCompatibility,
      settlementCategories,
      demographicProfiles,
      genders,
      ambitions,
      endConditions,
      knowledgePropagation,
      rumorPropagation,
      nemesisHierarchies,
      relationshipThresholds,
      triggerTemplates,
      triggerBuckets: {},
      systemContent: parsedSystemContent
    };

    const result = CampaignDataSchema.safeParse(data);
    if (!result.success) {
      console.error('Campaign Validation Failed:', result.error);
      throw new Error(`Failed to validate campaign ${campaignId}: ${result.error.message}`);
    }

    const campaignData = result.data;

    const duplicateReligionDeityIds = Object.keys(campaignData.rules.religion?.deityTenets ?? {}).filter(
      (deityId) => campaignData.deities?.[deityId] !== undefined
    );
    if (duplicateReligionDeityIds.length > 0) {
      throw new Error(
        `Invalid religion declarations in campaign ${campaignId}: duplicate deity IDs in both deities.json and rules.religion.deityTenets (${duplicateReligionDeityIds.join(', ')})`
      );
    }

    if (campaignData.manifest.schemaVersion !== CURRENT_SCHEMA_VERSION) {
      console.warn(
        `Campaign "${campaignData.manifest.name}" was built with schema v${campaignData.manifest.schemaVersion}, ` +
          `but the engine expects v${CURRENT_SCHEMA_VERSION}. It loaded successfully, but some features may not work.`
      );
    }

    campaignData.triggerBuckets = buildTriggerBuckets(campaignData.triggers);
    return hydrateCampaignSpritePacks(campaignData);
  } catch (error) {
    console.error(`Error loading campaign ${campaignId}:`, error);
    throw error;
  }
}

/**
 * Loads and validates all JSON files for a given campaign ID, automatically resolving
 * layered `manifest.baseCampaignId` inheritance chains and applying `deletedRecords` tombstones.
 *
 * @param campaignId The ID of the campaign to load (e.g., `'default'`, `'shroudgarde'`).
 * @returns A promise that resolves to the fully populated and validated `CampaignData`.
 */
export async function loadCampaign(campaignId: string): Promise<CampaignData> {
  return loadCampaignWithChain(campaignId, new Set<string>(), 0);
}
