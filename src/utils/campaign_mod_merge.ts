import { z } from 'zod';
import { type CampaignData, CampaignDataSchema, unwrapZodSchema } from '../types/campaign.types.ts';

/** Maximum allowed mod inheritance chain depth (`mod -> parent -> base`) before aborting. */
export const MAX_MOD_LAYER_DEPTH = 3;

/**
 * Returns `true` when `categoryKey` is a top-level collection (`ZodRecord` or `ZodArray`,
 * excluding derived `triggerBuckets`) that supports `manifest.deletedRecords` tombstones.
 *
 * @param categoryKey Top-level `CampaignData` property key.
 * @returns Whether record IDs may be deleted from this category via `deletedRecords`.
 */
export function isDeletableCampaignCategory(categoryKey: string): boolean {
  if (categoryKey === 'triggerBuckets' || categoryKey === 'systemContent') return false;
  const shape = CampaignDataSchema.shape as Record<string, z.ZodTypeAny | undefined>;
  const fieldSchema = shape[categoryKey];
  if (!fieldSchema) return false;
  const inner = unwrapZodSchema(fieldSchema);
  return inner instanceof z.ZodRecord || inner instanceof z.ZodArray;
}

/**
 * Type guard checking whether a value is a non-null, non-array plain record object.
 *
 * @param val Unknown runtime value.
 * @returns `true` if `val` is a plain key-value record.
 */
export function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Recursively deep-merges two arbitrary values using RFC 7396 layered-mod semantics:
 * - Plain objects recursively merge keys (patch keys override matching base keys).
 * - Explicit `null` values in a plain object patch delete the corresponding optional key.
 * - Arrays and primitives from `patchVal` cleanly replace `baseVal`.
 *
 * @param baseVal Underlying base value.
 * @param patchVal Incoming mod overlay value.
 * @returns Cloned deep-merged result.
 */
export function deepMergeRecord<T>(baseVal: T, patchVal: unknown): T {
  if (patchVal === undefined) {
    return structuredClone(baseVal);
  }

  if (isPlainObject(baseVal) && isPlainObject(patchVal)) {
    const out: Record<string, unknown> = structuredClone(baseVal);
    for (const [key, nextVal] of Object.entries(patchVal)) {
      if (nextVal === undefined) continue;
      if (nextVal === null) {
        delete out[key];
        continue;
      }
      const existing = out[key];
      out[key] = existing !== undefined ? deepMergeRecord(existing, nextVal) : stripNullTombstones(nextVal);
    }
    return out as T;
  }

  return stripNullTombstones(patchVal) as T;
}

/**
 * Strips any stray `null` deletion tombstones when cloning a brand-new patch branch that has no base counterpart.
 */
function stripNullTombstones(val: unknown): unknown {
  if (isPlainObject(val)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v === null || v === undefined) continue;
      out[k] = stripNullTombstones(v);
    }
    return out;
  }
  return structuredClone(val);
}

/**
 * Deep structural equality check across plain JSON values (objects, arrays, primitives).
 *
 * @param a First JSON value to compare.
 * @param b Second JSON value to compare.
 * @returns `true` if both values are structurally identical.
 */
export function deepEqualJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualJson(a[i], b[i])) return false;
    }
    return true;
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
    const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!(key in b) || !deepEqualJson(a[key], b[key])) return false;
    }
    return true;
  }

  return false;
}

/**
 * Computes a minimal recursive delta between two plain JSON values, emitting `null` tombstones
 * for keys removed from plain objects and returning `undefined` when equal.
 */
function computeValueDelta(baseVal: unknown, modVal: unknown): unknown {
  if (deepEqualJson(baseVal, modVal)) return undefined;

  if (isPlainObject(baseVal) && isPlainObject(modVal)) {
    const diff: Record<string, unknown> = {};
    for (const [key, prevVal] of Object.entries(baseVal)) {
      if (prevVal !== undefined && modVal[key] === undefined) {
        diff[key] = null;
      }
    }
    for (const [key, nextVal] of Object.entries(modVal)) {
      if (nextVal === undefined) continue;
      if (!(key in baseVal) || baseVal[key] === undefined) {
        diff[key] = structuredClone(nextVal);
        continue;
      }
      const nested = computeValueDelta(baseVal[key], nextVal);
      if (nested !== undefined) {
        diff[key] = nested;
      }
    }
    return Object.keys(diff).length > 0 ? diff : undefined;
  }

  return structuredClone(modVal);
}

/**
 * Applies a sparse mod patch (and optional `manifest.deletedRecords` tombstones) over a base
 * `CampaignData` document, producing a new merged campaign without mutating either input.
 *
 * @param baseCampaign Resolved base campaign document.
 * @param modPatch Sparse mod overlay document (may include partial sections, `null` nested key tombstones, and `manifest.deletedRecords`).
 * @returns Newly merged `CampaignData`.
 */
export function applyCampaignModLayer(
  baseCampaign: Readonly<CampaignData>,
  modPatch: Readonly<Partial<CampaignData>>
): CampaignData {
  const merged = structuredClone(baseCampaign) as Record<string, unknown>;
  const deletedRecords = modPatch.manifest?.deletedRecords;

  if (deletedRecords) {
    for (const [categoryKey, ids] of Object.entries(deletedRecords)) {
      if (!isDeletableCampaignCategory(categoryKey) || !Array.isArray(ids) || ids.length === 0) continue;
      const targetCategory = merged[categoryKey];
      if (isPlainObject(targetCategory)) {
        for (const id of ids) {
          delete targetCategory[id];
        }
      } else if (Array.isArray(targetCategory)) {
        const deletedSet = new Set(ids);
        merged[categoryKey] = targetCategory.filter((entry) => {
          if (isPlainObject(entry) && typeof entry['id'] === 'string') {
            return !deletedSet.has(entry['id']);
          }
          return true;
        });
      }
    }
  }

  for (const [categoryKey, patchValue] of Object.entries(modPatch)) {
    if (patchValue === undefined) continue;
    if (categoryKey === 'triggerBuckets' || categoryKey === 'systemContent') {
      continue;
    }
    const baseValue = merged[categoryKey];
    merged[categoryKey] =
      baseValue !== undefined ? deepMergeRecord(baseValue, patchValue) : stripNullTombstones(patchValue);
  }

  const typedMerged = merged as CampaignData;
  if (isPlainObject(typedMerged.triggers)) {
    const buckets: Record<string, (typeof typedMerged.triggers)[string][]> = {};
    for (const trig of Object.values(typedMerged.triggers)) {
      if (!trig || typeof trig.eventType !== 'string') continue;
      const list = buckets[trig.eventType] ?? [];
      list.push(trig);
      buckets[trig.eventType] = list;
    }
    typedMerged.triggerBuckets = buckets;
  }

  return typedMerged;
}

/**
 * Extracts a sparse mod patch (`Partial<CampaignData>`) representing all additions, overrides,
 * nested `null` deletions, and `manifest.deletedRecords` tombstones needed to reproduce
 * `modifiedCampaign` on top of `baseCampaign` via `applyCampaignModLayer`.
 *
 * @param baseCampaign Underlying base campaign document.
 * @param modifiedCampaign Edited target campaign document.
 * @returns Sparse mod overlay including `manifest.baseCampaignId` and `manifest.deletedRecords`.
 */
export function extractCampaignModDelta(
  baseCampaign: Readonly<CampaignData>,
  modifiedCampaign: Readonly<CampaignData>
): Partial<CampaignData> {
  const patch: Record<string, unknown> = {};
  const deletedRecords: Record<string, string[]> = {};
  const baseObj = baseCampaign as unknown as Record<string, unknown>;
  const modObj = modifiedCampaign as unknown as Record<string, unknown>;

  for (const [categoryKey, modVal] of Object.entries(modObj)) {
    if (modVal === undefined) continue;
    if (categoryKey === 'manifest' || categoryKey === 'triggerBuckets' || categoryKey === 'systemContent') {
      continue;
    }

    const baseVal = baseObj[categoryKey];
    if (baseVal === undefined) {
      patch[categoryKey] = structuredClone(modVal);
      continue;
    }

    if (isPlainObject(baseVal) && isPlainObject(modVal) && isDeletableCampaignCategory(categoryKey)) {
      const removedIds: string[] = [];
      for (const baseRecordId of Object.keys(baseVal)) {
        if (!(baseRecordId in modVal)) {
          removedIds.push(baseRecordId);
        }
      }
      if (removedIds.length > 0) {
        deletedRecords[categoryKey] = removedIds;
      }

      const categoryDiff: Record<string, unknown> = {};
      for (const [recordId, modRecord] of Object.entries(modVal)) {
        if (!(recordId in baseVal)) {
          categoryDiff[recordId] = structuredClone(modRecord);
          continue;
        }
        const recordDiff = computeValueDelta(baseVal[recordId], modRecord);
        if (recordDiff !== undefined) {
          categoryDiff[recordId] = recordDiff;
        }
      }
      if (Object.keys(categoryDiff).length > 0) {
        patch[categoryKey] = categoryDiff;
      }
      continue;
    }

    const diff =
      categoryKey === 'theme' && isPlainObject(baseVal) && isPlainObject(modVal)
        ? (() => {
            const cleanBase = { ...baseVal };
            const cleanMod = { ...modVal };
            delete cleanBase['loadedSpritePacks'];
            delete cleanBase['srcBasePath'];
            delete cleanMod['loadedSpritePacks'];
            delete cleanMod['srcBasePath'];
            return computeValueDelta(cleanBase, cleanMod);
          })()
        : computeValueDelta(baseVal, modVal);
    if (diff !== undefined) {
      patch[categoryKey] = diff;
    }
  }

  const nextManifest = {
    ...structuredClone(modifiedCampaign.manifest),
    baseCampaignId: modifiedCampaign.manifest.baseCampaignId ?? baseCampaign.manifest.id,
    ...(Object.keys(deletedRecords).length > 0 ? { deletedRecords } : {})
  };
  if (Object.keys(deletedRecords).length === 0) {
    delete nextManifest.deletedRecords;
  }

  patch['manifest'] = nextManifest;
  return patch as Partial<CampaignData>;
}
