/**
 * @file Canonical SPOC for hydrating, normalizing, and dehydrating `CampaignData`
 * across standalone disk loads, ZIP import/export, IndexedDB drafts, ruleset switches,
 * and playtest staging.
 */

import { getOptionalCampaignFileDescriptors } from '../../constants/campaign_manifest.constants.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { RulesetId } from '../../types/ruleset.types.ts';
import type { TriggerDefinition } from '../../types/trigger.types.ts';
import { deepEqualJson, isPlainObject } from '../../utils/campaign_mod_merge.ts';
import type { PatchOperation } from '../../utils/json-patch.ts';
import { hydrateCampaignSpritePacks } from './sprite_pack_loader.ts';
import { loadRulesetBaseContent, loadRulesetSystemContent } from './system_content_loader.ts';

/** Ruleset base content buckets merged beneath campaign definitions. */
export interface RulesetBaseBuckets {
  readonly items: Record<string, unknown>;
  readonly entities: Record<string, unknown>;
  readonly status: Record<string, unknown>;
  readonly effects: Record<string, unknown>;
}

/** Options controlling `dehydrateCampaignForTransfer`. */
export interface DehydrateCampaignOptions {
  readonly rulesetBase?: RulesetBaseBuckets | undefined;
  readonly systemContentItems?: Record<string, unknown> | undefined;
  readonly keepSystemContent?: boolean | undefined;
}

/** Options controlling `hydrateCampaignForRuleset`. */
export interface HydrateCampaignOptions {
  readonly normalize?: boolean | undefined;
  readonly hydrateSprites?: boolean | undefined;
  readonly rulesetBase?: RulesetBaseBuckets | undefined;
  readonly systemContent?: Record<string, Record<string, unknown>> | undefined;
}

const RULESET_BASE_KEYS = ['items', 'effects', 'entities', 'status'] as const;

/**
 * Builds O(1) trigger routing buckets from the trigger dictionary.
 *
 * @param triggers Campaign trigger dictionary.
 * @returns Trigger definitions grouped by `eventType`.
 */
export function buildTriggerBuckets(
  triggers: Record<string, TriggerDefinition> | undefined
): Record<string, TriggerDefinition[]> {
  const triggerBuckets: Record<string, TriggerDefinition[]> = {};
  if (!triggers) return triggerBuckets;
  for (const trigger of Object.values(triggers)) {
    if (!trigger || typeof trigger.eventType !== 'string') continue;
    const list = triggerBuckets[trigger.eventType] ?? [];
    list.push(trigger);
    triggerBuckets[trigger.eventType] = list;
  }
  return triggerBuckets;
}

/**
 * Backfills missing optional campaign registries derived from `CAMPAIGN_SCHEMA_REGISTRY`
 * and rebuilds transient `triggerBuckets`.
 *
 * @param rawDoc Raw `CampaignData` object (possibly from an older schema or draft).
 * @returns Normalized copy with optional registries and `triggerBuckets` populated.
 */
export function normalizeOptionalCampaignRegistries(rawDoc: Readonly<CampaignData>): CampaignData {
  const copy = { ...rawDoc } as Record<string, unknown>;
  for (const desc of getOptionalCampaignFileDescriptors()) {
    if (copy[desc.key] === undefined) {
      copy[desc.key] = desc.emptyFallback === 'array' ? [] : {};
    }
  }
  copy['triggerBuckets'] = buildTriggerBuckets(rawDoc.triggers);
  return copy as CampaignData;
}

function stripMatchingEntries(
  bucket: Record<string, unknown> | undefined,
  baseEntries: Record<string, unknown>
): Record<string, unknown> {
  if (!bucket) return {};
  const cleaned: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(bucket)) {
    if (id in baseEntries && deepEqualJson(value, baseEntries[id])) {
      continue;
    }
    cleaned[id] = value;
  }
  return cleaned;
}

/**
 * Strips unmodified ruleset base records (`items`, `effects`, `entities`, `status`)
 * whose JSON structure is identical to the ruleset's base definitions, preserving all
 * campaign-authored entries and campaign overrides.
 *
 * @param doc Source `CampaignData` document.
 * @param rulesetBase Base content buckets from the active ruleset.
 * @param systemContentItems Optional `systemContent.items` records merged into `items`.
 * @returns Shallow-cloned `CampaignData` with unmodified ruleset base entries removed.
 */
export function stripUnmodifiedRulesetBaseRecords(
  doc: Readonly<CampaignData>,
  rulesetBase: RulesetBaseBuckets,
  systemContentItems?: Record<string, unknown>
): CampaignData {
  const baseItems: Record<string, unknown> = {
    ...rulesetBase.items,
    ...(systemContentItems ?? {})
  };
  const next = { ...doc } as Record<string, unknown>;
  next['items'] = stripMatchingEntries(doc.items as Record<string, unknown>, baseItems);
  next['effects'] = stripMatchingEntries(doc.effects as Record<string, unknown>, rulesetBase.effects);
  next['entities'] = stripMatchingEntries(doc.entities as Record<string, unknown>, rulesetBase.entities);
  next['status'] = stripMatchingEntries(doc.status as Record<string, unknown>, rulesetBase.status);
  return next as CampaignData;
}

/**
 * Merges ruleset base buckets (`items`, `effects`, `entities`, `status`) and `systemContent`
 * into a mutable raw campaign record in place. Campaign-authored entries always win.
 *
 * @param target Raw campaign data record.
 * @param rulesetBase Ruleset base content buckets.
 * @param parsedSystemContent Parsed ruleset `systemContent` buckets.
 */
export function applyRulesetContentToRecord(
  target: Record<string, unknown>,
  rulesetBase: RulesetBaseBuckets,
  parsedSystemContent: Record<string, Record<string, unknown>>
): void {
  const sysItems = isPlainObject(parsedSystemContent['items']) ? parsedSystemContent['items'] : {};
  for (const key of RULESET_BASE_KEYS) {
    const existingBucket = isPlainObject(target[key]) ? target[key] : {};
    const rulesetBucket = key === 'items' ? { ...rulesetBase.items, ...sysItems } : rulesetBase[key];
    target[key] = { ...rulesetBucket, ...existingBucket };
  }
  if (Object.keys(parsedSystemContent).length > 0) {
    target['systemContent'] = parsedSystemContent;
  } else {
    delete target['systemContent'];
  }
}

/**
 * Builds a single atomic, Undo-safe JSON Patch transaction for switching `manifest.rulesetId`,
 * stripping unmodified base records from the previous ruleset and hydrating base/system records
 * for `nextRulesetId`.
 *
 * @param currentDoc Current campaign document before the switch.
 * @param nextRulesetId Target ruleset identifier.
 * @param oldBase Previous ruleset base buckets.
 * @param oldSystem Previous ruleset `systemContent` buckets.
 * @param newBase Target ruleset base buckets.
 * @param newSystem Target ruleset `systemContent` buckets.
 * @returns Atomic list of `PatchOperation`s suitable for a single `applyOperations` call.
 */
export function buildRulesetSwitchOperations(
  currentDoc: Readonly<CampaignData>,
  nextRulesetId: RulesetId,
  oldBase: RulesetBaseBuckets,
  oldSystem: Record<string, Record<string, unknown>>,
  newBase: RulesetBaseBuckets,
  newSystem: Record<string, Record<string, unknown>>
): PatchOperation[] {
  const oldSysItems = isPlainObject(oldSystem['items']) ? oldSystem['items'] : undefined;
  const newSysItems = isPlainObject(newSystem['items']) ? newSystem['items'] : {};
  const stripped = stripUnmodifiedRulesetBaseRecords(currentDoc, oldBase, oldSysItems);

  const ops: PatchOperation[] = [
    {
      op: currentDoc.manifest.rulesetId !== undefined ? 'replace' : 'add',
      path: '/manifest/rulesetId',
      value: nextRulesetId
    },
    { op: 'replace', path: '/items', value: { ...newBase.items, ...newSysItems, ...stripped.items } },
    { op: 'replace', path: '/effects', value: { ...newBase.effects, ...stripped.effects } },
    { op: 'replace', path: '/entities', value: { ...newBase.entities, ...stripped.entities } },
    { op: 'replace', path: '/status', value: { ...newBase.status, ...stripped.status } }
  ];

  if (Object.keys(newSystem).length > 0) {
    ops.push({
      op: currentDoc.systemContent !== undefined ? 'replace' : 'add',
      path: '/systemContent',
      value: newSystem
    });
  } else if (currentDoc.systemContent !== undefined) {
    ops.push({ op: 'remove', path: '/systemContent' });
  }

  return ops;
}

/**
 * Produces a compact transfer-safe copy of `CampaignData` for ZIP export, IndexedDB drafts,
 * or playtest `sessionStorage` staging by stripping transient runtime fields (`triggerBuckets`,
 * theme hydration caches, `systemContent`) and optionally unmodified ruleset base records.
 *
 * @param doc Active `CampaignData` document.
 * @param options Optional dehydration flags and pre-loaded ruleset base content.
 * @returns Compact cloned `CampaignData`.
 */
export function dehydrateCampaignForTransfer(
  doc: Readonly<CampaignData>,
  options?: DehydrateCampaignOptions
): CampaignData {
  const stripped = options?.rulesetBase
    ? stripUnmodifiedRulesetBaseRecords(doc, options.rulesetBase, options.systemContentItems)
    : ({ ...doc } as CampaignData);

  const mutable = stripped as Record<string, unknown>;
  delete mutable['triggerBuckets'];
  if (!options?.keepSystemContent) {
    delete mutable['systemContent'];
  }

  if (isPlainObject(doc.theme)) {
    const cleanTheme = { ...doc.theme } as Record<string, unknown>;
    delete cleanTheme['loadedSpritePacks'];
    delete cleanTheme['srcBasePath'];
    mutable['theme'] = cleanTheme;
  }

  return mutable as CampaignData;
}

/**
 * Hydrates a raw or dehydrated `CampaignData` document with optional-registry normalization,
 * `triggerBuckets`, active ruleset base content, `systemContent`, and sprite packs.
 * Campaign-authored entries always win over ruleset base records.
 *
 * @param rawDoc Raw campaign document from disk, ZIP, IDB, or sessionStorage.
 * @param options Optional hydration overrides (primarily for testing or avoiding redundant fetches).
 * @returns Hydrated `CampaignData`.
 */
export async function hydrateCampaignForRuleset(
  rawDoc: CampaignData,
  options?: HydrateCampaignOptions
): Promise<CampaignData> {
  const baseDoc = options?.normalize === false ? { ...rawDoc } : normalizeOptionalCampaignRegistries(rawDoc);
  const rulesetId: RulesetId = baseDoc.manifest?.rulesetId ?? 'classic';

  let rulesetBase = options?.rulesetBase;
  let parsedSystemContent = options?.systemContent;

  if (!rulesetBase || !parsedSystemContent) {
    try {
      const [loadedBase, loadedSystem] = await Promise.all([
        rulesetBase ? Promise.resolve(rulesetBase) : loadRulesetBaseContent(rulesetId),
        parsedSystemContent ? Promise.resolve(parsedSystemContent) : loadRulesetSystemContent(rulesetId)
      ]);
      rulesetBase = loadedBase;
      parsedSystemContent = loadedSystem;
    } catch {
      rulesetBase = rulesetBase ?? { items: {}, entities: {}, status: {}, effects: {} };
      parsedSystemContent = parsedSystemContent ?? {};
    }
  }

  const merged = { ...baseDoc } as Record<string, unknown>;
  applyRulesetContentToRecord(merged, rulesetBase, parsedSystemContent);

  merged['triggerBuckets'] = buildTriggerBuckets((merged['triggers'] as Record<string, TriggerDefinition>) ?? {});

  const hydratedDoc = merged as CampaignData;
  if (options?.hydrateSprites === false) {
    return hydratedDoc;
  }
  try {
    return await hydrateCampaignSpritePacks(hydratedDoc);
  } catch {
    return hydratedDoc;
  }
}
