/**
 * Cached reverse-reference indexer & unified field-reference resolver over `CampaignData`.
 *
 * Shared by `<WhereUsedDrawer />`, campaign validation navigation, and `<ZodFormRenderer />`
 * dropdown projection (`getReferenceOptions`) so adding a new schema field resolves cleanly
 * in both directions from a single mapping table.
 */
import type { CampaignData } from '../types/campaign.types.ts';
import type { EditorReferenceKind } from '../types/editor_metadata.types.ts';
import type { RulesetId } from '../types/ruleset.types.ts';
import {
  QUEST_OBJECTIVE_PROFILES,
  resolveQuestObjectiveBehaviorProfile,
  type QuestObjectiveType
} from '../utils/quest_objective_profiles.ts';
import { getCampaignSchemaMetaIndexForRuleset } from './ruleset_editor_bridge.ts';
import {
  type SchemaMetadataIndex,
  resolveSchemaFieldMetaForPath,
  resolveSchemaRecordKeyMetaForPath
} from './schema_metadata_index.ts';

/** Canonical reference target kind identifier (unified with `EditorReferenceKind`). */
export type ReferenceTargetKind = EditorReferenceKind;

/** A single usage reference pointing back to a source location. */
export interface ReferenceUsage {
  readonly targetKind: string;
  readonly targetId: string;
  readonly sourcePath: string;
}

/** The full inverted reference index for a single campaign document. */
export interface ReferenceIndex {
  readonly usages: ReadonlyMap<string, ReadonlyArray<ReferenceUsage>>;
}

/** Cache keyed by document identity (not value equality). */
const indexCache = new WeakMap<object, ReferenceIndex>();

const PROCEDURAL_TILE_KEYS = new Set<string>(['floor', 'wall', 'water']);
const PROCEDURAL_ENTITY_KEYS = new Set<string>(['door', 'player', 'stairsDown', 'stairsUp', 'portal', 'chest']);

/**
 * Resolves the canonical `ReferenceTargetKind` for a schema field name and canonical JSON path.
 * Checks explicit AST schema metadata and structural compound rules first, then falls back
 * to suffix/key heuristics for dynamic records.
 *
 * @param fieldKey The leaf field key (or parent array key when indexing array elements).
 * @param jsonPath Canonical slash-leading JSON pointer path (e.g. `/areas/crypt/placedEntities/0/templateId`).
 * @param rootDocument Optional live `CampaignData` document used to disambiguate discriminated union fields.
 * @returns The canonical target kind, or `null` if the field is not a foreign-key reference.
 */
export function resolveFieldReferenceKind(
  fieldKey: string,
  jsonPath: string,
  rootDocument?: unknown
): ReferenceTargetKind | null {
  const lower = fieldKey.toLowerCase();

  // AST Schema Metadata Index lookup (authoritative for all annotated Console & Cartridge fields)
  if (jsonPath) {
    const manifestRulesetId =
      rootDocument && typeof rootDocument === 'object' && 'manifest' in rootDocument
        ? ((rootDocument as { readonly manifest?: { readonly rulesetId?: RulesetId | undefined } }).manifest
            ?.rulesetId ?? undefined)
        : undefined;
    const astMeta = resolveSchemaFieldMetaForPath(
      getCampaignSchemaMetaIndexForRuleset(manifestRulesetId),
      jsonPath,
      rootDocument
    );
    if (astMeta?.referenceLookup) {
      return astMeta.referenceLookup;
    }
  }

  // Path-specific compound rules for untyped/dynamic sub-paths
  if (jsonPath.includes('/staticMap/legend/')) return 'tile';
  if (jsonPath.includes('/staticMap/entityLegend/')) return 'entity';
  if (jsonPath.includes('/cohortTemplateByOccupation/')) return 'entity';
  if (jsonPath.includes('/proceduralPalette/')) {
    if (PROCEDURAL_TILE_KEYS.has(fieldKey) || lower.includes('tile')) return 'tile';
    if (PROCEDURAL_ENTITY_KEYS.has(fieldKey) || lower.includes('entity')) return 'entity';
    return 'entity';
  }
  if (jsonPath.includes('/biomePalette/')) {
    if (lower.includes('tile') || PROCEDURAL_TILE_KEYS.has(fieldKey)) return 'tile';
  }
  if (jsonPath.includes('/lootTable/') || lower === 'inventory' || lower === 'startinginventory') {
    return 'item';
  }

  // Exact & suffix/pattern field rules for dynamic/partial paths
  if (fieldKey === 'archetypeId') return 'archetype';
  if (fieldKey === 'faction' || lower.includes('factionid') || fieldKey === 'factionA' || fieldKey === 'factionB') {
    return 'faction';
  }
  if (
    fieldKey === 'startingAreaId' ||
    fieldKey === 'targetArea' ||
    fieldKey === 'targetAreaId' ||
    fieldKey === 'areaId' ||
    fieldKey === 'connectedAreaId' ||
    fieldKey === 'boardAreaId'
  ) {
    return 'area';
  }
  if (fieldKey === 'effectId' || fieldKey === 'effectIds') return 'effect';
  if (fieldKey === 'profileId' || fieldKey === 'aiProfileId') return 'ai';
  if (fieldKey === 'statusId' || fieldKey === 'immuneStatuses' || fieldKey === 'cureStatusIds') return 'status';
  if (fieldKey === 'dialogueId') return 'dialogue';
  if (
    fieldKey === 'nextNodeId' ||
    fieldKey === 'onKnownNodeId' ||
    fieldKey === 'onUnknownNodeId' ||
    fieldKey === 'startNodeId' ||
    fieldKey === 'onSuccessNodeId' ||
    fieldKey === 'onFailureNodeId'
  ) {
    return 'dialogueNode';
  }
  if (fieldKey === 'questId' || fieldKey === 'nextQuestId') return 'quest';
  if (fieldKey === 'questTemplateId') return 'questTemplate';
  if (
    fieldKey === 'itemId' ||
    fieldKey === 'boulderItemId' ||
    fieldKey === 'seedItemId' ||
    fieldKey === 'yieldItemId' ||
    fieldKey === 'harvestItemId' ||
    fieldKey === 'favoredWeaponId'
  ) {
    return 'item';
  }
  if (fieldKey === 'encounterProfileId') return 'encounterProfile';
  if (
    fieldKey === 'portalTemplateId' ||
    fieldKey === 'entityTemplateId' ||
    fieldKey === 'fallbackTemplateId' ||
    fieldKey === 'promotionSources' ||
    fieldKey === 'promotionSource' ||
    fieldKey === 'bossTemplateId' ||
    fieldKey === 'villainTemplateId' ||
    fieldKey === 'avatarTemplateId'
  ) {
    return 'entity';
  }
  if (fieldKey === 'templateId') {
    if (jsonPath.startsWith('/areas/') || jsonPath.startsWith('/spawnPools/')) {
      return 'entity';
    }
    return 'entity_or_item';
  }
  if (
    fieldKey === 'minedTileId' ||
    fieldKey === 'obsidianTileId' ||
    fieldKey === 'burnedTileId' ||
    fieldKey === 'tileId'
  ) {
    return 'tile';
  }
  if (fieldKey === 'fieldId' || fieldKey === 'spawnFieldType' || fieldKey === 'fieldType') {
    return 'field';
  }
  if (fieldKey === 'materialId') return 'material';
  if (fieldKey === 'thoughtOverride' || fieldKey === 'thoughtId' || fieldKey === 'thoughtSlot') return 'thought';
  if (fieldKey === 'needId') return 'need';
  if (fieldKey === 'jobTypeId' || fieldKey === 'primaryJobTypeId') return 'jobType';
  if (fieldKey === 'occupationId') return 'occupation';
  if (fieldKey === 'scheduleId' || fieldKey === 'defaultScheduleTemplateId') return 'schedule';
  if (fieldKey === 'preferencePoolId') return 'preferencePool';
  if (
    fieldKey === 'baseUnitId' ||
    fieldKey === 'defaultValueDenominationId' ||
    fieldKey === 'currencyUnitId' ||
    fieldKey === 'denominationId'
  ) {
    return 'currency';
  }
  if (fieldKey === 'injectRumorId' || fieldKey === 'rumorId') return 'rumor';
  if (fieldKey === 'settlementCategoryId' || fieldKey === 'defaultSettlementCategoryId') {
    return 'settlementCategory';
  }
  if (fieldKey === 'demographicProfileId' || fieldKey === 'defaultDemographicProfileId') {
    return 'demographicProfile';
  }
  if (
    fieldKey === 'bondKind' ||
    fieldKey === 'requiredBondsAny' ||
    fieldKey === 'forbiddenBondsAny' ||
    fieldKey === 'removeBondKinds'
  ) {
    return 'bondType';
  }
  if (fieldKey === 'jurisdictionId' || fieldKey === 'lawProfileId') return 'lawProfile';
  if (fieldKey === 'deityId') return 'deity';
  if (fieldKey === 'socialActionId') return 'socialAction';
  if (fieldKey === 'policyId') return 'policy';
  if (fieldKey === 'cropId') return 'crop';
  if (fieldKey === 'stageTableId') return 'stageTable';
  if (fieldKey === 'genderId' || fieldKey === 'gendersA' || fieldKey === 'gendersB') return 'gender';
  if (fieldKey === 'ambitionId' || fieldKey === 'ambitionIds') return 'ambition';
  if (fieldKey === 'endConditionId' || fieldKey === 'linkedEndConditionId') return 'endCondition';
  if (fieldKey === 'trait' || fieldKey === 'traitsAdded' || fieldKey === 'traitsRemoved') return 'trait';
  if (fieldKey === 'triggerId') return 'trigger';
  if (fieldKey === 'villainArchetypeId') return 'villain';
  if (fieldKey === 'schemeRecipeId') return 'schemeRecipe';
  if (fieldKey === 'phaseBlockId') return 'phaseBlock';
  if (fieldKey === 'agreementId') return 'agreement';
  if (fieldKey === 'nemesisHierarchyId') return 'nemesisHierarchy';
  if (fieldKey === 'skillId' || fieldKey === 'requiredSkill') return 'skill';
  if (fieldKey === 'spriteId') return 'sprite';
  if (fieldKey === 'eventType') return 'eventType';
  if (lower.includes('tag') && fieldKey !== 'tagRegistry') return 'tag';

  return null;
}

function recordUsage(usages: ReferenceUsage[], targetKind: string, targetId: string, sourcePath: string): void {
  if (!targetId) return;
  usages.push({ targetKind, targetId, sourcePath });
}

function walkCampaignReferences(
  node: unknown,
  currentPath: string,
  leafKey: string,
  usages: ReferenceUsage[],
  rootDoc: unknown,
  metaIndex: SchemaMetadataIndex
): void {
  if (node === null || node === undefined) return;

  // Special multi-kind cases that depend on sibling discriminator fields
  if (typeof node === 'object' && !Array.isArray(node)) {
    const rec = node as Record<string, unknown>;

    // Record-key foreign references (e.g. spawnWeights, lootTable, occupationWeights, cohortTemplateByOccupation)
    const keyRefKind = currentPath
      ? resolveSchemaRecordKeyMetaForPath(metaIndex, currentPath, rootDoc)?.referenceLookup
      : undefined;

    if (
      currentPath.startsWith('/quests/') &&
      currentPath.includes('/objectives/') &&
      typeof rec.targetId === 'string' &&
      typeof rec.type === 'string' &&
      rec.type in QUEST_OBJECTIVE_PROFILES
    ) {
      const targetKind = resolveQuestObjectiveBehaviorProfile(rec.type as QuestObjectiveType).targetKind;
      if (targetKind !== 'abstract') {
        recordUsage(usages, targetKind, rec.targetId, `${currentPath}/targetId`);
      }
    }

    // Quest reward: itemId when type === 'item'
    if (
      currentPath.startsWith('/quests/') &&
      currentPath.includes('/rewards/') &&
      rec.type === 'item' &&
      typeof rec.itemId === 'string'
    ) {
      recordUsage(usages, 'item', rec.itemId, `${currentPath}/itemId`);
    }

    for (const [k, val] of Object.entries(rec)) {
      if (k === 'loadedSpritePacks' || k === 'srcBasePath') continue;
      if (keyRefKind) {
        emitStringRef(usages, keyRefKind, k, currentPath, `${currentPath}/${k}`);
      }
      // Skip objective targetId / reward itemId since we handled their discriminated kind above
      if (
        (currentPath.startsWith('/quests/') && currentPath.includes('/objectives/') && k === 'targetId') ||
        (currentPath.startsWith('/quests/') && currentPath.includes('/rewards/') && k === 'itemId')
      ) {
        continue;
      }

      const childPath = `${currentPath}/${k}`;
      walkCampaignReferences(val, childPath, k, usages, rootDoc, metaIndex);
    }
    return;
  }

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const el = node[i];
      const childPath = `${currentPath}/${i}`;
      if (typeof el === 'string') {
        const refKind = resolveFieldReferenceKind(leafKey, childPath, rootDoc);
        if (refKind) {
          emitStringRef(usages, refKind, el, currentPath, childPath);
        }
      } else {
        walkCampaignReferences(el, childPath, leafKey, usages, rootDoc, metaIndex);
      }
    }
    return;
  }

  if (typeof node === 'string') {
    // Do not index dictionary primary definition IDs (e.g. /items/sword/id === 'sword')
    const segments = currentPath.split('/').filter(Boolean);
    if (segments.length === 3 && leafKey === 'id') {
      return;
    }
    const refKind = resolveFieldReferenceKind(leafKey, currentPath, rootDoc);
    if (refKind) {
      emitStringRef(usages, refKind, node, currentPath, currentPath);
    }
  }
}

function emitStringRef(
  usages: ReferenceUsage[],
  refKind: ReferenceTargetKind,
  value: string,
  parentPath: string,
  sourcePath: string
): void {
  if (!value) return;

  if (refKind === 'dialogueNode') {
    const segments = sourcePath.split('/').filter(Boolean);
    const dialogueId = segments[0] === 'dialogues' ? segments[1] : undefined;
    if (dialogueId) {
      recordUsage(usages, 'dialogueNode', `${dialogueId}:${value}`, sourcePath);
    }
    return;
  }

  if (refKind === 'entity_or_item') {
    recordUsage(usages, 'entity', value, sourcePath);
    recordUsage(usages, 'item', value, sourcePath);
    return;
  }

  // Area placedEntities & connections historically report paths anchored by object `.index` when present,
  // or array index cleanly from walker. Both resolve identically in `navigateToPath`.
  void parentPath;
  recordUsage(usages, refKind, value, sourcePath);
}

/**
 * Builds (or retrieves from `WeakMap` cache) the reverse-reference index for a campaign document.
 *
 * @param data The campaign document to index.
 * @returns Cached or newly constructed `ReferenceIndex`.
 */
export function buildReferenceIndex(data: CampaignData): ReferenceIndex {
  const cached = indexCache.get(data);
  if (cached) return cached;

  const usages: ReferenceUsage[] = [];
  const metaIndex = getCampaignSchemaMetaIndexForRuleset(data.manifest?.rulesetId);
  walkCampaignReferences(data, '', '', usages, data, metaIndex);

  const usageMap = new Map<string, ReferenceUsage[]>();
  for (const u of usages) {
    const key = `${u.targetKind}:${u.targetId}`;
    const existing = usageMap.get(key) ?? [];
    existing.push(u);
    usageMap.set(key, existing);
  }

  const index: ReferenceIndex = { usages: usageMap };
  indexCache.set(data, index);
  return index;
}

/**
 * Queries all source paths referencing a target entity/item/area/status/etc.
 */
export function queryUsages(
  index: ReferenceIndex,
  targetKind: string,
  targetId: string
): ReadonlyArray<ReferenceUsage> {
  return index.usages.get(`${targetKind}:${targetId}`) ?? [];
}

/**
 * Checks whether at least one reference points to a given target.
 */
export function hasUsage(index: ReferenceIndex, targetKind: string, targetId: string): boolean {
  return queryUsages(index, targetKind, targetId).length > 0;
}
