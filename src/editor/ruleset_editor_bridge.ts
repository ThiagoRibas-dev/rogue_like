import { z } from 'zod';
import { getRuleset } from '../rulesets/registry.ts';
import {
  type CampaignData,
  CampaignDataSchema,
  EntityTemplateSchema,
  RulesConfigSchema,
  unwrapZodSchema
} from '../types/campaign.types.ts';
import type { EditorReferenceKind } from '../types/editor_metadata.types.ts';
import type { RulesetEditorSchemas, RulesetId } from '../types/ruleset.types.ts';
import {
  buildSchemaFieldMetaIndex,
  getCampaignSchemaMetaIndex,
  type SchemaMetadataIndex
} from './schema_metadata_index.ts';

/** Per-ruleset cache of overlaid AST `SchemaMetadataIndex` tries so schemas are indexed at most once per ruleset. */
const rulesetMetaIndexCache = new Map<string, SchemaMetadataIndex>();

const CORE_META_CACHE_KEY = '__core__';

/**
 * Safely retrieves the optional `RulesetEditorSchemas` declared by a ruleset cartridge.
 *
 * @param rulesetId Active campaign ruleset ID (defaults to `'classic'`).
 * @returns Cartridge editor schema overrides, or `undefined` if none are declared.
 */
export function getRulesetEditorSchemas(rulesetId: RulesetId | undefined): RulesetEditorSchemas | undefined {
  const effectiveId: RulesetId = rulesetId ?? 'classic';
  try {
    return getRuleset(effectiveId).getRulesetDataSchemas?.();
  } catch {
    return undefined;
  }
}

/**
 * Resolves the effective Zod schema for a JSON pointer path by overlaying active Cartridge schemas
 * onto `/entities/<id>/rulesetData`, `/items/<id>`, and `/rules/rulesetOptions` (plus direct child properties).
 *
 * @param basePath Slash-separated JSON pointer path (e.g. `/entities/goblin/rulesetData` or `/items/longsword`).
 * @param fallbackSchema Baseline Tier-1 schema node.
 * @param rulesetId Active campaign ruleset ID.
 * @returns Cartridge override schema when matched, otherwise `fallbackSchema`.
 */
export function resolveCartridgeSchemaForPath(
  basePath: string,
  fallbackSchema: z.ZodTypeAny,
  rulesetId: RulesetId | undefined
): z.ZodTypeAny {
  const schemas = getRulesetEditorSchemas(rulesetId);
  if (!schemas) return fallbackSchema;

  const segments = basePath.split('/').filter(Boolean);
  if (segments.length === 0) return fallbackSchema;

  // /entities/<id>/rulesetData or /entities/<id>/rulesetData/<field>
  if (segments[0] === 'entities' && segments[2] === 'rulesetData' && schemas.entity) {
    if (segments.length === 3) {
      return schemas.entity;
    }
    if (segments.length === 4) {
      const entityInner = unwrapZodSchema(schemas.entity);
      if (entityInner instanceof z.ZodObject) {
        const fieldSchema = (entityInner.shape as Record<string, z.ZodTypeAny>)[segments[3]!];
        if (fieldSchema) return fieldSchema;
      }
    }
  }

  // /rules/rulesetOptions or /rules/rulesetOptions/<field>
  if (segments[0] === 'rules' && segments[1] === 'rulesetOptions' && schemas.rulesetOptions) {
    if (segments.length === 2) {
      return schemas.rulesetOptions;
    }
    if (segments.length === 3) {
      const rulesInner = unwrapZodSchema(schemas.rulesetOptions);
      if (rulesInner instanceof z.ZodObject) {
        const fieldSchema = (rulesInner.shape as Record<string, z.ZodTypeAny>)[segments[2]!];
        if (fieldSchema) return fieldSchema;
      }
    }
  }

  // /items/<id> or /items/<id>/<field>
  if (segments[0] === 'items' && schemas.item) {
    if (segments.length === 2) {
      return schemas.item;
    }
    if (segments.length === 3) {
      const itemInner = unwrapZodSchema(schemas.item);
      if (itemInner instanceof z.ZodObject) {
        const fieldSchema = (itemInner.shape as Record<string, z.ZodTypeAny>)[segments[2]!];
        if (fieldSchema) return fieldSchema;
      }
    }
  }

  return fallbackSchema;
}

/**
 * Returns the cached AST `SchemaMetadataIndex` with active Cartridge editor schemas overlaid onto
 * `/entities/*\/rulesetData`, `/items/*`, and `/rules/rulesetOptions` without mutating `CampaignDataSchema`.
 *
 * @param rulesetId Active campaign ruleset ID (defaults to core schema when omitted or unextended).
 * @returns Cached `SchemaMetadataIndex` for the target ruleset.
 */
export function getCampaignSchemaMetaIndexForRuleset(rulesetId?: RulesetId): SchemaMetadataIndex {
  const schemas = getRulesetEditorSchemas(rulesetId);
  if (!schemas || (!schemas.entity && !schemas.item && !schemas.rulesetOptions)) {
    return getCampaignSchemaMetaIndex();
  }

  const cacheKey = rulesetId ?? CORE_META_CACHE_KEY;
  const cached = rulesetMetaIndexCache.get(cacheKey);
  if (cached) return cached;

  const overlayShape: Record<string, z.ZodTypeAny> = { ...CampaignDataSchema.shape };
  if (schemas.entity) {
    overlayShape['entities'] = z.record(
      EntityTemplateSchema.extend({
        rulesetData: schemas.entity.optional()
      })
    );
  }
  if (schemas.item) {
    overlayShape['items'] = z.record(schemas.item);
  }
  if (schemas.rulesetOptions) {
    overlayShape['rules'] = RulesConfigSchema.extend({
      rulesetOptions: schemas.rulesetOptions.optional()
    });
  }

  const overlaidSchema = z.object(overlayShape);
  const built = buildSchemaFieldMetaIndex(overlaidSchema);
  rulesetMetaIndexCache.set(cacheKey, built);
  return built;
}

function buildDictionaryCandidateKeys(kind: string): ReadonlyArray<string> {
  const candidates = new Set<string>([kind, `${kind}s`]);
  if (/(s|x|z|ch|sh)$/i.test(kind)) {
    candidates.add(`${kind}es`);
  }
  if (/[^aeiou]y$/i.test(kind)) {
    candidates.add(`${kind.slice(0, -1)}ies`);
  }
  if (kind.endsWith('ies') && kind.length > 3) {
    candidates.add(`${kind.slice(0, -3)}y`);
  }
  return Array.from(candidates);
}

function extractEntryKeysFromCollection(collection: unknown): ReadonlyArray<string> | null {
  if (!collection || typeof collection !== 'object') return null;
  if (Array.isArray(collection)) {
    const ids: string[] = [];
    for (const item of collection) {
      if (item && typeof item === 'object' && typeof (item as Record<string, unknown>)['id'] === 'string') {
        ids.push((item as Record<string, unknown>)['id'] as string);
      }
    }
    return ids.length > 0 ? Array.from(new Set(ids)).sort() : null;
  }
  const keys = Object.keys(collection as Record<string, unknown>);
  return keys.length > 0 ? keys.sort() : [];
}

function findSystemContentCollection(doc: CampaignData, kind: string): unknown {
  const sysContent = doc.systemContent as Readonly<Record<string, unknown>> | undefined;
  if (!sysContent || typeof sysContent !== 'object') return undefined;

  const candidateKeys = buildDictionaryCandidateKeys(kind);
  for (const candidate of candidateKeys) {
    if (Object.prototype.hasOwnProperty.call(sysContent, candidate)) {
      return sysContent[candidate];
    }
  }

  const normalizedCandidates = new Set(candidateKeys.map((k) => k.toLowerCase()));
  for (const existingKey of Object.keys(sysContent)) {
    if (normalizedCandidates.has(existingKey.toLowerCase())) {
      return sysContent[existingKey];
    }
  }

  return undefined;
}

function buildEntryLookupMap(collection: unknown): ReadonlyMap<string, Readonly<Record<string, unknown>>> {
  const map = new Map<string, Readonly<Record<string, unknown>>>();
  if (!collection || typeof collection !== 'object') return map;
  if (Array.isArray(collection)) {
    for (const item of collection) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const rec = item as Readonly<Record<string, unknown>>;
        if (typeof rec['id'] === 'string' && !map.has(rec['id'])) {
          map.set(rec['id'], rec);
        }
      }
    }
    return map;
  }
  for (const [k, raw] of Object.entries(collection as Readonly<Record<string, unknown>>)) {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      map.set(k, raw as Readonly<Record<string, unknown>>);
    }
  }
  return map;
}

/**
 * Dynamically indexes any dictionary or `{ id }[]` registry inside `doc.systemContent` matching `kind`
 * via exact, plural (`+s`/`+es`/`-ies`), or case-insensitive matching — requiring zero manual switch edits
 * when new ruleset content registries are added.
 *
 * @param doc Active campaign document.
 * @param kind Reference target kind (e.g. `'spell'`, `'feat'`, `'class'`, `'shadowMystery'`, `'invocation'`).
 * @returns Sorted list of matching IDs, or `null` when no matching `systemContent` collection exists.
 */
export function resolveSystemContentDictionaryKeys(doc: CampaignData, kind: string): ReadonlyArray<string> | null {
  const collection = findSystemContentCollection(doc, kind);
  if (collection === undefined) return null;
  return extractEntryKeysFromCollection(collection);
}

/**
 * Resolves Cartridge-provided reference options for a target kind by combining
 * `RulesetContract.getReferenceOptions?(doc, kind)` with automatic `doc.systemContent` dictionary discovery.
 *
 * @param doc Active campaign document.
 * @param kind Target reference kind.
 * @returns Deduplicated sorted array of IDs/values, or `null` if neither source defines options for `kind`.
 */
export function resolveCartridgeReferenceOptions(
  doc: CampaignData,
  kind: EditorReferenceKind
): ReadonlyArray<string> | null {
  let hookOptions: ReadonlyArray<string> | null = null;
  try {
    hookOptions = getRuleset(doc.manifest?.rulesetId ?? 'classic').getReferenceOptions?.(doc, kind) ?? null;
  } catch {
    hookOptions = null;
  }

  const autoOptions = resolveSystemContentDictionaryKeys(doc, kind);
  if (!hookOptions && !autoOptions) {
    return null;
  }
  return Array.from(new Set([...(hookOptions ?? []), ...(autoOptions ?? [])])).sort();
}

/**
 * Resolves Cartridge-supplied additional reference options ONLY from `RulesetContract.getReferenceOptions`
 * (used when augmenting a core Console kind such as `'effect'` with synthetic prefixed entries like `spell:<id>`).
 *
 * @param doc Active campaign document.
 * @param kind Target reference kind.
 * @returns Extra option strings supplied by the active ruleset hook, or `null` if none.
 */
export function resolveRulesetHookReferenceOptions(
  doc: CampaignData,
  kind: EditorReferenceKind
): ReadonlyArray<string> | null {
  try {
    return getRuleset(doc.manifest?.rulesetId ?? 'classic').getReferenceOptions?.(doc, kind) ?? null;
  } catch {
    return null;
  }
}

/**
 * Maps a raw `doc.systemContent` dictionary or `{ id }[]` entry list into labeled `<Select />` options.
 *
 * @param doc Active campaign document.
 * @param kind Target reference kind.
 * @param options Optional already-resolved ID list (avoids recomputing when caller already resolved it).
 * @returns Array of `{ value, label }` select options, or `null` if unavailable.
 */
export function formatSystemContentSelectOptions(
  doc: CampaignData,
  kind: EditorReferenceKind,
  options?: ReadonlyArray<string> | null
): Array<{ value: string; label: string }> | null {
  const ids = options ?? resolveCartridgeReferenceOptions(doc, kind);
  if (!ids) return null;

  const entryLookup = buildEntryLookupMap(findSystemContentCollection(doc, kind));
  const badge = kind.toUpperCase();
  return ids.map((id) => {
    const entryObj = entryLookup.get(id);
    const displayName =
      typeof entryObj?.['name'] === 'string'
        ? entryObj['name']
        : typeof entryObj?.['label'] === 'string'
          ? entryObj['label']
          : typeof entryObj?.['title'] === 'string'
            ? entryObj['title']
            : id;
    return {
      value: id,
      label: displayName !== id ? `${displayName} (${id}) [${badge}]` : `${id} [${badge}]`
    };
  });
}
