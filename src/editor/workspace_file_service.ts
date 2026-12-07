import JSZip from 'jszip';
import { CURRENT_SCHEMA_VERSION } from '../constants/campaign.constants.ts';
import { type CampaignData, CampaignDataSchema } from '../types/campaign.types.ts';
import { loadCampaign, loadRulesetSystemContent } from '../core/loader.ts';
import { hydrateCampaignSpritePacks } from '../core/loader/sprite_pack_loader.ts';
import { applyCampaignModLayer, extractCampaignModDelta, isPlainObject } from '../utils/campaign_mod_merge.ts';
import { stripTransientThemeHydration } from '../utils/sprite_pack.ts';
import type { RulesetId } from '../types/ruleset.types.ts';

export * from './blank_slate_campaign.ts';

// List of the JSON files making up the campaign data package
export const CAMPAIGN_FILES: ReadonlyArray<{
  readonly key: keyof CampaignData;
  readonly filename: string;
  readonly optional?: boolean;
}> = [
  { key: 'manifest', filename: 'manifest.json' },
  { key: 'rules', filename: 'rules.json' },
  { key: 'theme', filename: 'theme.json' },
  { key: 'advancement', filename: 'advancement.json' },
  { key: 'areas', filename: 'areas.json' },
  { key: 'items', filename: 'items.json' },
  { key: 'effects', filename: 'effects.json' },
  { key: 'entities', filename: 'entities.json' },
  { key: 'status', filename: 'status.json' },
  { key: 'tiles', filename: 'tiles.json' },
  { key: 'factions', filename: 'factions.json' },
  { key: 'ai', filename: 'ai.json' },
  { key: 'dialogues', filename: 'dialogues.json' },
  { key: 'quests', filename: 'quests.json' },
  { key: 'questTemplates', filename: 'quest_templates.json' },
  { key: 'triggers', filename: 'triggers.json' },
  { key: 'triggerTemplates', filename: 'trigger_templates.json' },
  { key: 'villains', filename: 'villains.json' },
  { key: 'schemeRecipes', filename: 'schemes.json' },
  { key: 'phaseBlocks', filename: 'phase_blocks.json' },
  { key: 'agreements', filename: 'agreements.json' },
  { key: 'tagRegistry', filename: 'tag_registry.json' },
  { key: 'reactions', filename: 'reactions.json' },
  { key: 'fields', filename: 'fields.json', optional: true },
  { key: 'spawnPools', filename: 'spawn_pools.json', optional: true },
  { key: 'encounterProfiles', filename: 'encounter_profiles.json', optional: true },
  { key: 'traitRegistry', filename: 'trait_registry.json', optional: true },
  { key: 'identityGeneration', filename: 'identity_generation.json', optional: true },
  { key: 'personalityGeneration', filename: 'personality_generation.json', optional: true },
  { key: 'needDefinitions', filename: 'need_definitions.json', optional: true },
  { key: 'jobTypes', filename: 'job_types.json', optional: true },
  { key: 'occupations', filename: 'occupations.json', optional: true },
  { key: 'schedules', filename: 'schedules.json', optional: true },
  { key: 'preferencePools', filename: 'preference_pools.json', optional: true },
  { key: 'socialActions', filename: 'social_actions.json', optional: true },
  { key: 'dialoguePools', filename: 'dialogue_pools.json', optional: true },
  { key: 'bondTypes', filename: 'bond_types.json', optional: true },
  { key: 'lawProfiles', filename: 'law_profiles.json', optional: true },
  { key: 'deities', filename: 'deities.json', optional: true },
  { key: 'policies', filename: 'policies.json', optional: true },
  { key: 'crops', filename: 'crops.json', optional: true },
  { key: 'knowledgePropagation', filename: 'knowledge_propagation.json', optional: true },
  { key: 'rumorPropagation', filename: 'rumor_propagation.json', optional: true },
  { key: 'nemesisHierarchies', filename: 'nemesis_hierarchies.json', optional: true },
  { key: 'relationshipThresholds', filename: 'relationship_thresholds.json', optional: true },
  { key: 'worldEvents', filename: 'world_events.json', optional: true },
  { key: 'stageTables', filename: 'stage_tables.json', optional: true },
  { key: 'speciesCompatibility', filename: 'species_compatibility.json', optional: true },
  { key: 'genders', filename: 'genders.json', optional: true },
  { key: 'ambitions', filename: 'ambitions.json', optional: true },
  { key: 'endConditions', filename: 'end_conditions.json', optional: true },
  { key: 'settlementCategories', filename: 'settlement_categories.json', optional: true },
  { key: 'demographicProfiles', filename: 'demographic_profiles.json', optional: true },
  { key: 'triggerPredicates', filename: 'trigger_predicates.json', optional: true },
  { key: 'triggerConsequences', filename: 'trigger_consequences.json', optional: true },
  { key: 'commandDomains', filename: 'command_domains.json', optional: true },
  { key: 'commandAuthorityRules', filename: 'command_authority_rules.json', optional: true },
  { key: 'gambitVocabulary', filename: 'gambit_vocabulary.json', optional: true },
  { key: 'farmingVerbs', filename: 'farming_verbs.json', optional: true },
  { key: 'husbandryVerbs', filename: 'husbandry_verbs.json', optional: true },
  { key: 'settlementRoles', filename: 'settlement_roles.json', optional: true },
  { key: 'stanceGroups', filename: 'stance_groups.json', optional: true },
  { key: 'anatomyBodyPlans', filename: 'anatomy_body_plans.json', optional: true },
  { key: 'slotAliases', filename: 'slot_aliases.json', optional: true },
  { key: 'slotOverlayOwners', filename: 'slot_overlay_owners.json', optional: true },
  { key: 'needRecoveryDrivers', filename: 'need_recovery_drivers.json', optional: true },
  { key: 'languages', filename: 'languages.json', optional: true },
  { key: 'scheduleActivityKinds', filename: 'schedule_activity_kinds.json', optional: true },
  { key: 'utilityConsiderations', filename: 'utility_considerations.json', optional: true },
  { key: 'conditionFlags', filename: 'condition_flags.json', optional: true },
  { key: 'aiBehaviors', filename: 'ai_behaviors.json', optional: true },
  { key: 'mentalBreakKinds', filename: 'mental_break_kinds.json', optional: true },
  { key: 'inspirationKinds', filename: 'inspiration_kinds.json', optional: true },
  { key: 'investigationRules', filename: 'investigation_rules.json', optional: true }
];

async function hydrateImportedCampaign(campaign: CampaignData): Promise<CampaignData> {
  const rulesetId = (campaign.manifest.rulesetId as RulesetId | undefined) ?? 'classic';
  if (!campaign.systemContent) {
    try {
      const sysContent = await loadRulesetSystemContent(rulesetId);
      if (Object.keys(sysContent).length > 0) {
        campaign.systemContent = sysContent;
      }
    } catch (err) {
      console.warn(`Could not hydrate system content for ruleset "${rulesetId}":`, err);
    }
  }
  return hydrateCampaignSpritePacks(campaign);
}

/**
 * Parses and extracts a campaign or layered mod patch from a flat ZIP container.
 * When `manifest.json` specifies `baseCampaignId`, resolves the base campaign and applies
 * sparse deep merge + `deletedRecords` tombstones prior to schema validation.
 *
 * @param file The ZIP file or Blob.
 * @param resolveBaseCampaign Optional resolver overriding `loadCampaign(baseCampaignId)` for tests or workspace previews.
 * @returns A promise resolving to the parsed and hydrated `CampaignData`.
 */
export async function readCampaignFromZip(
  file: File | Blob,
  resolveBaseCampaign?: (baseCampaignId: string) => Promise<CampaignData>
): Promise<CampaignData> {
  const zip = new JSZip();
  let loadedZip: JSZip;
  try {
    loadedZip = await zip.loadAsync(file);
  } catch {
    throw new Error('Failed to parse ZIP archive.');
  }

  const manifestEntry = loadedZip.file('manifest.json');
  if (!manifestEntry) {
    throw new Error('Missing required file manifest.json in ZIP package.');
  }

  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(await manifestEntry.async('string')) as unknown;
  } catch {
    throw new Error('Malformed JSON in file manifest.json within the ZIP.');
  }

  if (
    isPlainObject(parsedManifest) &&
    typeof parsedManifest['schemaVersion'] === 'number' &&
    parsedManifest['schemaVersion'] !== CURRENT_SCHEMA_VERSION
  ) {
    throw new Error(
      `Unsupported campaign manifest schemaVersion: ${parsedManifest['schemaVersion']} (expected ${CURRENT_SCHEMA_VERSION}).`
    );
  }

  const baseCampaignId =
    isPlainObject(parsedManifest) &&
    typeof parsedManifest['baseCampaignId'] === 'string' &&
    parsedManifest['baseCampaignId'].length > 0
      ? parsedManifest['baseCampaignId']
      : undefined;

  if (baseCampaignId) {
    const sparsePatch: Partial<CampaignData> = {
      manifest: parsedManifest as CampaignData['manifest']
    };
    for (const fileItem of CAMPAIGN_FILES) {
      if (fileItem.key === 'manifest') continue;
      const zipEntry = loadedZip.file(fileItem.filename);
      if (!zipEntry) continue;
      const text = await zipEntry.async('string');
      try {
        sparsePatch[fileItem.key] = JSON.parse(text) as never;
      } catch {
        throw new Error(`Malformed JSON in file ${fileItem.filename} within the ZIP.`);
      }
    }

    const baseCampaign = await (resolveBaseCampaign
      ? resolveBaseCampaign(baseCampaignId)
      : loadCampaign(baseCampaignId));
    const merged = applyCampaignModLayer(baseCampaign, sparsePatch);
    const mergedResult = CampaignDataSchema.safeParse(merged);
    if (!mergedResult.success) {
      console.error('Layered mod ZIP validation failed:', mergedResult.error);
      throw new Error(`Layered mod ZIP validation failed: ${mergedResult.error.message}`);
    }
    return hydrateImportedCampaign(mergedResult.data);
  }

  const data: Partial<CampaignData> = {
    manifest: parsedManifest as CampaignData['manifest']
  };

  for (const fileItem of CAMPAIGN_FILES) {
    if (fileItem.key === 'manifest') continue;
    const zipEntry = loadedZip.file(fileItem.filename);
    if (!zipEntry) {
      if (fileItem.optional) {
        continue;
      }
      throw new Error(`Missing required file ${fileItem.filename} in ZIP package.`);
    }
    const text = await zipEntry.async('string');
    try {
      data[fileItem.key] = JSON.parse(text) as never;
    } catch {
      throw new Error(`Malformed JSON in file ${fileItem.filename} within the ZIP.`);
    }
  }

  const result = CampaignDataSchema.safeParse(data);
  if (!result.success) {
    console.error('ZIP validation failed:', result.error);
    throw new Error(`ZIP campaign validation failed: ${result.error.message}`);
  }

  return hydrateImportedCampaign(result.data);
}

/**
 * Packages full `CampaignData` into a flat ZIP archive blob.
 *
 * @param data The CampaignData to compress.
 * @returns A promise resolving to the compressed ZIP Blob.
 */
export async function writeCampaignToZip(data: CampaignData): Promise<Blob> {
  const zip = new JSZip();

  for (const fileItem of CAMPAIGN_FILES) {
    const fileContent = fileItem.key === 'theme' ? stripTransientThemeHydration(data.theme) : data[fileItem.key];
    if (fileContent === undefined && fileItem.optional) continue;
    zip.file(fileItem.filename, JSON.stringify(fileContent, null, 2));
  }

  try {
    return await zip.generateAsync({ type: 'blob' });
  } catch (err) {
    console.error('Failed to generate ZIP archive:', err);
    throw new Error('Failed to package campaign into ZIP.');
  }
}

/**
 * Exports a minimal sparse layered-mod ZIP containing `manifest.json` (`baseCampaignId` +
 * `deletedRecords` tombstones) and only the changed data files relative to `baseCampaign`.
 *
 * @param baseCampaign Underlying base campaign document.
 * @param modifiedCampaign Edited target campaign document.
 * @returns A promise resolving to the sparse mod ZIP Blob.
 */
export async function writeCampaignModPatchToZip(
  baseCampaign: Readonly<CampaignData>,
  modifiedCampaign: Readonly<CampaignData>
): Promise<Blob> {
  const patch = extractCampaignModDelta(baseCampaign, modifiedCampaign);
  const zip = new JSZip();

  for (const fileItem of CAMPAIGN_FILES) {
    const patchValue = patch[fileItem.key];
    if (patchValue === undefined && fileItem.key !== 'manifest') continue;
    zip.file(fileItem.filename, JSON.stringify(patchValue ?? modifiedCampaign.manifest, null, 2));
  }

  try {
    return await zip.generateAsync({ type: 'blob' });
  } catch (err) {
    console.error('Failed to generate mod patch ZIP archive:', err);
    throw new Error('Failed to package layered mod patch into ZIP.');
  }
}
