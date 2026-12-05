import { describe, expect, it } from 'bun:test';
import { z } from 'zod';
import { getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { loadCampaign } from '../../src/core/loader.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { buildReferenceIndex, queryUsages, resolveFieldReferenceKind } from '../../src/editor/reference_index.ts';
import {
  buildSchemaFieldMetaIndex,
  getCampaignSchemaMetaIndex,
  resolveSchemaFieldMetaForPath
} from '../../src/editor/schema_metadata_index.ts';
import { ComponentType, type FighterComponent } from '../../src/types/components.types.ts';
import {
  readCampaignFromZip,
  writeCampaignModPatchToZip
} from '../../src/editor/workspace_file_service.ts';
import { resolveCategoryReferenceKind } from '../../src/rendering/ui/editor/editor_store_helpers.ts';
import { getReferenceOptions } from '../../src/rendering/ui/ui_utils.ts';
import {
  CampaignDataSchema,
  type CampaignData,
  unwrapZodSchema
} from '../../src/types/campaign.types.ts';
import {
  CATEGORY_TO_EDITOR_REFERENCE,
  EDITOR_REFERENCE_TO_CATEGORY,
  type EditorFieldMeta,
  readDirectEditorMeta,
  readMergedZodEditorMeta,
  withEditorMeta,
  zColor,
  zRef,
  zRefArray,
  zTagArray
} from '../../src/types/editor_metadata.types.ts';
import {
  applyCampaignModLayer,
  extractCampaignModDelta,
  isDeletableCampaignCategory,
  MAX_MOD_LAYER_DEPTH
} from '../../src/utils/campaign_mod_merge.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function collectMissingMetaAudit(root: z.ZodTypeAny): string[] {
  const missing: string[] = [];
  const visited = new Set<z.ZodTypeAny>();

  const localOrDynamicKeyAllowlist = new Set<string>([
    'id',
    'baseCampaignId',
    'category',
    'spritePackId',
    'packId',
    'sheetId',
    'packTags',
    'tag',
    'slotId',
    'rankId',
    'phaseId',
    'nodeId',
    'optionId',
    'roomId',
    'zoneId',
    'regionId',
    'speciesId',
    'preySpeciesIds',
    'classId',
    'featId',
    'spellId',
    'domainId',
    'trackId',
    'poolId',
    'macroSiteId',
    'siteId',
    'targetId',
    'actorId',
    'templateVar',
    'factionRankId',
    'thoughtId',
    'facetId',
    'facet',
    'thoughtSlot',
    'channelId',
    'verbId',
    'designationKind',
    'parentId',
    'rootId',
    'sourceId',
    'questTag',
    'requiredTags',
    'forbiddenTags',
    'grantedTags',
    'tagWeights',
    'tagsToSet'
  ]);

  const fkSuffixRegex =
    /(TemplateId|AreaId|ItemId|EffectId|StatusId|DeityId|FactionId|LawProfileId|ScheduleTemplateId|SocialActionId|PolicyId|CropId|SettlementCategoryId|DemographicProfileId|BondKind|AvatarTemplateId|FavoredWeaponId)$/;

  const walk = (schema: z.ZodTypeAny, path: string, fieldName: string, inheritedMeta?: EditorFieldMeta): void => {
    const mergedMeta = readMergedZodEditorMeta(schema) ?? inheritedMeta;
    const inner = unwrapZodSchema(schema);
    if (visited.has(inner)) return;
    visited.add(inner);

    if (fieldName && !localOrDynamicKeyAllowlist.has(fieldName)) {
      if (inner instanceof z.ZodString) {
        if (fkSuffixRegex.test(fieldName) && !mergedMeta?.referenceLookup) {
          missing.push(`${path} (missing referenceLookup on FK string "${fieldName}")`);
        }
        if ((fieldName === 'fg' || fieldName === 'bg' || fieldName === 'color') && mergedMeta?.widgetHint !== 'color_picker') {
          missing.push(`${path} (missing color_picker widgetHint on "${fieldName}")`);
        }
      } else if (inner instanceof z.ZodArray) {
        const elemInner = unwrapZodSchema(inner.element as z.ZodTypeAny);
        const elemMeta = readMergedZodEditorMeta(inner.element as z.ZodTypeAny) ?? mergedMeta;
        if (
          elemInner instanceof z.ZodString &&
          (fieldName === 'tags' || fieldName === 'tabooTags' || fieldName === 'guardTagsAny') &&
          mergedMeta?.widgetHint !== 'tag_chips' &&
          elemMeta?.referenceLookup !== 'tag'
        ) {
          missing.push(`${path} (missing tag_chips / tag referenceLookup on "${fieldName}")`);
        }
      }
    }

    if (inner instanceof z.ZodObject) {
      const shape = inner.shape as Record<string, z.ZodTypeAny>;
      for (const [key, child] of Object.entries(shape)) {
        walk(child, `${path}.${key}`, key);
      }
    } else if (inner instanceof z.ZodRecord) {
      walk(inner.valueSchema as z.ZodTypeAny, `${path}.*`, '');
    } else if (inner instanceof z.ZodArray) {
      walk(inner.element as z.ZodTypeAny, `${path}[]`, '', mergedMeta);
    } else if (inner instanceof z.ZodDiscriminatedUnion) {
      for (const opt of inner.optionsMap.values()) {
        walk(opt as z.ZodTypeAny, path, fieldName);
      }
    } else if (inner instanceof z.ZodUnion) {
      for (const opt of inner.options as ReadonlyArray<z.ZodTypeAny>) {
        walk(opt, path, fieldName);
      }
    } else if (inner instanceof z.ZodTuple) {
      for (const item of inner.items as ReadonlyArray<z.ZodTypeAny>) {
        walk(item, `${path}[]`, '');
      }
    }
  };

  walk(root, 'CampaignDataSchema', '');
  return missing;
}

describe('Milestone 216 — Schema Editor Metadata, Reference Parity & Layered Mod Manifests', () => {
  it('preserves _def.editorMeta across Zod wrappers without mutating original schemas', () => {
    const rawString = z.string().min(1);
    const tagged = withEditorMeta(rawString, {
      referenceLookup: 'deity',
      inlineCreateTarget: 'deity',
      workbenchGroup: 'deity_law_workbench'
    });

    expect(readDirectEditorMeta(rawString)).toBeUndefined();
    expect(readDirectEditorMeta(tagged)).toEqual({
      referenceLookup: 'deity',
      inlineCreateTarget: 'deity',
      workbenchGroup: 'deity_law_workbench'
    });

    const wrapped = zRef('entity', {
      inlineCreateTarget: 'entity',
      workbenchGroup: 'deity_law_workbench'
    })
      .min(1)
      .describe('Avatar Template')
      .optional()
      .nullable()
      .default('avatar_hero')
      .refine((v) => v !== 'forbidden');

    expect(readMergedZodEditorMeta(wrapped)).toEqual({
      referenceLookup: 'entity',
      inlineCreateTarget: 'entity',
      workbenchGroup: 'deity_law_workbench'
    });
    expect(wrapped.parse(undefined)).toBe('avatar_hero');
    expect(() => wrapped.parse('forbidden')).toThrow();

    const tagArr = zTagArray({ workbenchGroup: 'settlement_workbench' }).default([]);
    expect(readMergedZodEditorMeta(tagArr)).toEqual({
      referenceLookup: 'tag',
      widgetHint: 'tag_chips',
      workbenchGroup: 'settlement_workbench'
    });

    const refArr = zRefArray('area', { inlineCreateTarget: 'area' }).optional();
    expect(readMergedZodEditorMeta(refArr)).toEqual({
      referenceLookup: 'area',
      inlineCreateTarget: 'area'
    });

    const color = zColor().default('#112233');
    expect(readMergedZodEditorMeta(color)).toEqual({
      widgetHint: 'color_picker'
    });
  });

  it('indexes CampaignDataSchema via WeakMap cache safely across cycles, wildcards, and discriminated unions', () => {
    const idx1 = getCampaignSchemaMetaIndex();
    const idx2 = buildSchemaFieldMetaIndex(CampaignDataSchema);
    expect(idx1).toBe(idx2);

    // Cycle safety & field indexing on recursive z.lazy schema
    interface RecursiveNode {
      readonly ref?: string | undefined;
      readonly next?: RecursiveNode | undefined;
    }
    const RecursiveSchema: z.ZodType<RecursiveNode> = z.lazy(() =>
      z.object({
        ref: zRef('quest').optional(),
        next: RecursiveSchema.optional()
      })
    );
    const recursiveIdx = buildSchemaFieldMetaIndex(RecursiveSchema);
    expect(resolveSchemaFieldMetaForPath(recursiveIdx, '/ref')).toEqual({
      referenceLookup: 'quest'
    });

    // Procedural palette door resolves to 'entity' (AST zRef precedence) and array element paths resolve cleanly
    expect(resolveFieldReferenceKind('door', '/areas/crypt/proceduralPalette/door')).toBe('entity');
    expect(resolveFieldReferenceKind('floor', '/areas/crypt/proceduralPalette/floor')).toBe('tile');
    const refCampaign = loadCampaignFromDisk('shroudgarde', { deepClone: true });
    const sampleDoorEntityId = Object.keys(refCampaign.entities).find((id) => id !== 'player') ?? 'player';
    const sampleAreaId = Object.keys(refCampaign.areas)[0]!;
    refCampaign.areas[sampleAreaId] = {
      ...refCampaign.areas[sampleAreaId]!,
      proceduralPalette: {
        ...(refCampaign.areas[sampleAreaId]!.proceduralPalette ?? {}),
        door: sampleDoorEntityId
      }
    };
    const sampleRefItemId = Object.keys(refCampaign.items)[0]!;
    refCampaign.entities['player'] = {
      ...refCampaign.entities['player']!,
      inventory: [sampleRefItemId]
    };
    const refIndex = buildReferenceIndex(refCampaign);
    expect(
      queryUsages(refIndex, 'entity', sampleDoorEntityId).some(
        (u) => u.sourcePath === `/areas/${sampleAreaId}/proceduralPalette/door`
      )
    ).toBe(true);
    expect(
      queryUsages(refIndex, 'item', sampleRefItemId).some((u) => u.sourcePath === '/entities/player/inventory/0')
    ).toBe(true);

    // Concrete path resolution across nested dictionaries & arrays
    expect(resolveSchemaFieldMetaForPath(idx1, '/deities/helm/avatarTemplateId')).toEqual({
      referenceLookup: 'entity',
      inlineCreateTarget: 'entity',
      workbenchGroup: 'deity_law_workbench'
    });
    expect(resolveSchemaFieldMetaForPath(idx1, '/crops/wheat/seedItemId')).toEqual({
      referenceLookup: 'item',
      inlineCreateTarget: 'item',
      workbenchGroup: 'settlement_workbench'
    });
    expect(
      resolveSchemaFieldMetaForPath(idx1, '/demographicProfiles/village/cohortTemplateByOccupation/farmer')
    ).toEqual({
      referenceLookup: 'entity',
      inlineCreateTarget: 'entity',
      workbenchGroup: 'settlement_workbench'
    });
    expect(resolveSchemaFieldMetaForPath(idx1, '/schedules/farmer_day/blocks')?.widgetHint).toBe(
      'schedule_24h_strip'
    );
    expect(resolveSchemaFieldMetaForPath(idx1, '/ai/guard/behaviors/0/considerations/0')?.widgetHint).toBe(
      'utility_curve_svg'
    );

    // Union branch ambiguity vs rootDocument disambiguation
    expect(resolveSchemaFieldMetaForPath(idx1, '/triggers/t1/conditions/0/target')?.referenceLookup).toBeUndefined();
    const docWithFactionCond = {
      triggers: {
        t1: {
          conditions: [{ type: 'faction_standing', target: 'merchants', operator: '>=', value: 10 }]
        }
      }
    };
    expect(
      resolveSchemaFieldMetaForPath(idx1, '/triggers/t1/conditions/0/target', docWithFactionCond)?.referenceLookup
    ).toBe('faction');

    const docWithQuestCond = {
      triggers: {
        t1: {
          conditions: [{ type: 'quest_status', target: 'main_quest', status: 'active' }]
        }
      }
    };
    expect(
      resolveSchemaFieldMetaForPath(idx1, '/triggers/t1/conditions/0/target', docWithQuestCond)?.referenceLookup
    ).toBe('quest');
  });

  it('enforces 100% top-level category parity and detects unannotated FK/tag/color schema drift', () => {
    const defaultCampaign = loadCampaignFromDisk('default');
    const shape = CampaignDataSchema.shape;

    for (const [categoryKey, fieldSchema] of Object.entries(shape)) {
      if (categoryKey === 'triggerBuckets' || categoryKey === 'systemContent') continue;
      const unwrapped = unwrapZodSchema(fieldSchema);
      if (unwrapped instanceof z.ZodRecord) {
        const refKind = CATEGORY_TO_EDITOR_REFERENCE[categoryKey];
        expect(refKind).toBeDefined();
        expect(resolveCategoryReferenceKind(categoryKey)).toBe(refKind!);
        expect(EDITOR_REFERENCE_TO_CATEGORY[refKind!]).toBeDefined();
        const opts = getReferenceOptions('', defaultCampaign, '', refKind);
        expect(opts).not.toBeNull();
      }
    }

    const missingAnnotations = collectMissingMetaAudit(CampaignDataSchema);
    expect(missingAnnotations).toEqual([]);
  });

  it('supports layered mod deep-merge, deletedRecords tombstones, sparse ZIP round-trip, validation, and live ECS spawn', async () => {
    expect(MAX_MOD_LAYER_DEPTH).toBe(3);

    const baseShroudgarde = loadCampaignFromDisk('shroudgarde', { deepClone: true });
    const modified: CampaignData = structuredClone(baseShroudgarde);

    // 1. Add a brand new item & deity
    const sampleItemId = Object.keys(modified.items)[0]!;
    modified.items['mod_silver_sickle'] = {
      ...structuredClone(modified.items[sampleItemId]!),
      id: 'mod_silver_sickle',
      name: 'Silver Sickle of Dawn',
      value: 250
    };
    const sampleActorId = Object.keys(modified.entities).find((id) => modified.entities[id]?.isActor && id !== 'player')!;
    modified.deities['dawnfather'] = {
      id: 'dawnfather',
      name: 'Dawnfather',
      allowedAlignments: ['LG', 'NG'],
      favoredWeaponId: 'mod_silver_sickle',
      avatarTemplateId: sampleActorId,
      tabooTags: ['undead']
    };

    // 2. Override existing entity template nested field (record-level deep merge)
    const baseFighter = modified.entities['player']!.fighter!;
    modified.entities['player'] = {
      ...modified.entities['player']!,
      name: 'Modded Shroudgarde Warden',
      fighter: {
        ...baseFighter,
        maxHp: 42
      }
    };

    // 3b. Delete an optional nested property on an existing entity (RFC 7396 null tombstone)
    const entityWithOptionalKey = Object.entries(baseShroudgarde.entities).find(
      ([id, ent]) => id !== 'player' && ent.dialogueId !== undefined
    );
    expect(entityWithOptionalKey).toBeDefined();
    const deletedOptEntityId = entityWithOptionalKey![0];
    const clonedEnt = structuredClone(modified.entities[deletedOptEntityId]!);
    delete clonedEnt.dialogueId;
    modified.entities[deletedOptEntityId] = clonedEnt;

    // 3. Delete an existing item record to test deletedRecords tombstones
    const deletableItemId = Object.keys(baseShroudgarde.items).find((id) => {
      if (id === sampleItemId) return false;
      const serialized = JSON.stringify({
        areas: modified.areas,
        entities: modified.entities,
        quests: modified.quests,
        crops: modified.crops,
        dialogues: modified.dialogues,
        triggers: modified.triggers,
        deities: modified.deities
      });
      return !serialized.includes(`"${id}"`);
    });
    if (deletableItemId) {
      delete modified.items[deletableItemId];
    }

    modified.manifest = {
      ...modified.manifest,
      id: 'shroudgarde-dawn-mod',
      name: 'Shroudgarde: Dawn Mod',
      baseCampaignId: 'shroudgarde'
    };

    // Extract sparse delta
    const delta = extractCampaignModDelta(baseShroudgarde, modified);
    expect(delta.manifest?.baseCampaignId).toBe('shroudgarde');
    expect(delta.rules).toBeUndefined();
    expect(delta.areas).toBeUndefined();
    expect(delta.items?.['mod_silver_sickle']?.name).toBe('Silver Sickle of Dawn');
    expect(delta.deities?.['dawnfather']?.favoredWeaponId).toBe('mod_silver_sickle');
    expect(delta.entities?.['player']).toEqual({
      name: 'Modded Shroudgarde Warden',
      fighter: {
        maxHp: 42
      }
    });
    const entDelta = delta.entities?.[deletedOptEntityId] as unknown as Record<string, unknown> | undefined;
    expect(entDelta?.['dialogueId']).toBeNull();
    if (deletableItemId) {
      expect(delta.manifest?.deletedRecords?.['items']).toContain(deletableItemId);
    }

    // Apply in-memory merge
    const mergedInMemory = applyCampaignModLayer(baseShroudgarde, delta);
    expect(mergedInMemory.entities['player']?.name).toBe('Modded Shroudgarde Warden');
    expect(mergedInMemory.entities['player']?.fighter?.maxHp).toBe(42);
    expect(mergedInMemory.entities['player']?.fighter?.attack).toBe(baseFighter.attack);
    expect(mergedInMemory.items['mod_silver_sickle']?.value).toBe(250);
    expect('dialogueId' in (mergedInMemory.entities[deletedOptEntityId] ?? {})).toBe(false);
    if (deletableItemId) {
      expect(mergedInMemory.items[deletableItemId]).toBeUndefined();
    }

    // Singleton tombstone guard in merge + validator + SPOC predicate
    expect(isDeletableCampaignCategory('items')).toBe(true);
    expect(isDeletableCampaignCategory('rules')).toBe(false);
    expect(isDeletableCampaignCategory('manifest')).toBe(false);
    expect(isDeletableCampaignCategory('triggerBuckets')).toBe(false);
    const singletonTombstonePatch: Partial<CampaignData> = {
      manifest: {
        ...modified.manifest,
        deletedRecords: {
          rules: ['map']
        }
      }
    };
    const mergedWithSingletonTombstone = applyCampaignModLayer(baseShroudgarde, singletonTombstonePatch);
    expect(mergedWithSingletonTombstone.rules.map.startingAreaId).toBe(baseShroudgarde.rules.map.startingAreaId);

    // ZIP export -> sparse ZIP import round-trip
    const patchZip = await writeCampaignModPatchToZip(baseShroudgarde, modified);
    const rehydratedFromZip = await readCampaignFromZip(patchZip, async (baseId) => {
      expect(baseId).toBe('shroudgarde');
      return loadCampaignFromDisk('shroudgarde', { deepClone: true });
    });

    expect(rehydratedFromZip.manifest.id).toBe('shroudgarde-dawn-mod');
    expect(rehydratedFromZip.deities['dawnfather']?.avatarTemplateId).toBe(sampleActorId);
    expect(rehydratedFromZip.items['mod_silver_sickle']?.name).toBe('Silver Sickle of Dawn');
    expect(rehydratedFromZip.entities['player']?.fighter?.maxHp).toBe(42);
    expect(rehydratedFromZip.entities['player']?.fighter?.attack).toBe(baseFighter.attack);
    expect('dialogueId' in (rehydratedFromZip.entities[deletedOptEntityId] ?? {})).toBe(false);
    if (deletableItemId) {
      expect(rehydratedFromZip.items[deletableItemId]).toBeUndefined();
    }

    // Validate merged campaign (0 errors) and spawn real ECS state
    const report = await validateCampaign(rehydratedFromZip);
    expect(report.errors).toEqual([]);

    const state = buildGameState(rehydratedFromZip);
    const playerEntity = getPlayerEntityId(state);
    expect(playerEntity).toBeDefined();
    const fighter = getComponent(state, playerEntity!, ComponentType.Fighter) as FighterComponent | undefined;
    expect(fighter?.maxHp).toBe(42);

    // Validator catches self-referential baseCampaignId, unknown categories, and singleton deletedRecords keys
    const brokenMod: CampaignData = {
      ...structuredClone(baseShroudgarde),
      manifest: {
        ...baseShroudgarde.manifest,
        baseCampaignId: baseShroudgarde.manifest.id,
        deletedRecords: {
          nonexistentCategory: ['foo'],
          rules: ['map']
        }
      }
    };
    const brokenReport = await validateCampaign(brokenMod);
    expect(brokenReport.errors.some((e) => e.path === 'manifest.baseCampaignId')).toBe(true);
    expect(brokenReport.errors.some((e) => e.path === 'manifest.deletedRecords.nonexistentCategory')).toBe(true);
    expect(brokenReport.errors.some((e) => e.path === 'manifest.deletedRecords.rules')).toBe(true);
  });

  it('loads sparse layered disk mods via loadCampaign with Vite HTML fallback safety, cycle detection, and depth limit', async () => {
    const baseCampaign = loadCampaignFromDisk('shroudgarde', { deepClone: true });
    const baseFiles: Record<string, unknown> = {
      'manifest.json': baseCampaign.manifest,
      'rules.json': baseCampaign.rules,
      'theme.json': baseCampaign.theme,
      'advancement.json': baseCampaign.advancement,
      'items.json': baseCampaign.items,
      'effects.json': baseCampaign.effects,
      'entities.json': baseCampaign.entities,
      'status.json': baseCampaign.status,
      'tiles.json': baseCampaign.tiles,
      'factions.json': baseCampaign.factions,
      'ai.json': baseCampaign.ai,
      'areas.json': baseCampaign.areas,
      'dialogues.json': baseCampaign.dialogues,
      'quests.json': baseCampaign.quests,
      'quest_templates.json': baseCampaign.questTemplates,
      'villains.json': baseCampaign.villains,
      'schemes.json': baseCampaign.schemeRecipes,
      'phase_blocks.json': baseCampaign.phaseBlocks,
      'agreements.json': baseCampaign.agreements,
      'triggers.json': baseCampaign.triggers,
      'tag_registry.json': baseCampaign.tagRegistry,
      'reactions.json': baseCampaign.reactions,
      'fields.json': baseCampaign.fields,
      'spawn_pools.json': baseCampaign.spawnPools,
      'encounter_profiles.json': baseCampaign.encounterProfiles,
      'trait_registry.json': baseCampaign.traitRegistry,
      'identity_generation.json': baseCampaign.identityGeneration,
      'knowledge_propagation.json': baseCampaign.knowledgePropagation,
      'rumor_propagation.json': baseCampaign.rumorPropagation,
      'nemesis_hierarchies.json': baseCampaign.nemesisHierarchies,
      'relationship_thresholds.json': baseCampaign.relationshipThresholds,
      'trigger_templates.json': baseCampaign.triggerTemplates,
      'personality_generation.json': baseCampaign.personalityGeneration,
      'need_definitions.json': baseCampaign.needDefinitions,
      'job_types.json': baseCampaign.jobTypes,
      'occupations.json': baseCampaign.occupations,
      'preference_pools.json': baseCampaign.preferencePools,
      'schedules.json': baseCampaign.schedules,
      'social_actions.json': baseCampaign.socialActions,
      'dialogue_pools.json': baseCampaign.dialoguePools,
      'bond_types.json': baseCampaign.bondTypes,
      'law_profiles.json': baseCampaign.lawProfiles,
      'deities.json': baseCampaign.deities,
      'policies.json': baseCampaign.policies,
      'crops.json': baseCampaign.crops,
      'stage_tables.json': baseCampaign.stageTables,
      'species_compatibility.json': baseCampaign.speciesCompatibility,
      'genders.json': baseCampaign.genders,
      'ambitions.json': baseCampaign.ambitions,
      'end_conditions.json': baseCampaign.endConditions,
      'settlement_categories.json': baseCampaign.settlementCategories,
      'demographic_profiles.json': baseCampaign.demographicProfiles,
      'world_events.json': baseCampaign.worldEvents
    };

    const virtualCampaigns: Record<string, Record<string, unknown>> = {
      'base-shroud': baseFiles,
      'sparse-mod': {
        'manifest.json': {
          ...baseCampaign.manifest,
          id: 'sparse-mod',
          name: 'Sparse Mod',
          baseCampaignId: 'base-shroud'
        },
        'entities.json': {
          player: {
            name: 'Layered Disk Hero'
          }
        }
      },
      'cycle-a': {
        'manifest.json': {
          ...baseCampaign.manifest,
          id: 'cycle-a',
          name: 'Cycle A',
          baseCampaignId: 'cycle-b'
        }
      },
      'cycle-b': {
        'manifest.json': {
          ...baseCampaign.manifest,
          id: 'cycle-b',
          name: 'Cycle B',
          baseCampaignId: 'cycle-a'
        }
      },
      'depth-0': {
        'manifest.json': { ...baseCampaign.manifest, id: 'depth-0', name: 'D0', baseCampaignId: 'depth-1' }
      },
      'depth-1': {
        'manifest.json': { ...baseCampaign.manifest, id: 'depth-1', name: 'D1', baseCampaignId: 'depth-2' }
      },
      'depth-2': {
        'manifest.json': { ...baseCampaign.manifest, id: 'depth-2', name: 'D2', baseCampaignId: 'depth-3' }
      },
      'depth-3': {
        'manifest.json': { ...baseCampaign.manifest, id: 'depth-3', name: 'D3', baseCampaignId: 'base-shroud' }
      }
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const match = /data\/campaigns\/([^/]+)\/([^/?#]+)$/.exec(url);
      if (match) {
        const [, campId, fileName] = match;
        const files = campId ? virtualCampaigns[campId] : undefined;
        if (files && fileName && Object.prototype.hasOwnProperty.call(files, fileName)) {
          return new Response(JSON.stringify(files[fileName]), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
        // Simulate Vite dev server SPA HTML fallback on missing optional files for sparse mods
        if (campId === 'sparse-mod') {
          return new Response('<!doctype html><html><body>Vite SPA</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
          });
        }
      }
      return new Response('Not Found', { status: 404, statusText: 'Not Found' });
    }) as typeof globalThis.fetch;

    try {
      const loaded = await loadCampaign('sparse-mod');
      expect(loaded.manifest.id).toBe('sparse-mod');
      expect(loaded.entities['player']?.name).toBe('Layered Disk Hero');
      expect(loaded.entities['player']?.fighter?.maxHp).toBe(baseCampaign.entities['player']?.fighter?.maxHp);

      await expect(loadCampaign('cycle-a')).rejects.toThrow(/Cyclic baseCampaignId/);
      await expect(loadCampaign('depth-0')).rejects.toThrow(/MAX_MOD_LAYER_DEPTH/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
