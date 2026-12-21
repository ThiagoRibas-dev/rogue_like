import { z } from 'zod';
import { type CampaignData, CampaignDataSchema, unwrapZodSchema } from '../types/campaign.types.ts';
import { EDITOR_REFERENCE_TO_CATEGORY, type EditorReferenceKind } from '../types/editor_metadata.types.ts';
import type { PatchOperation } from '../utils/json-patch.ts';
import { buildDefaultCampaignRecord } from './default_record_builder.ts';
import { EDITOR_RECORD_ID_REGEX } from './editor_id_validation.ts';
import { buildAddFactionOps } from './faction_matrix_ops.ts';
import { resolveFieldReferenceKind } from './reference_index.ts';
import { getCampaignSchemaMetaIndexForRuleset } from './ruleset_editor_bridge.ts';
import { resolveSchemaFieldMetaForPath } from './schema_metadata_index.ts';
import { splitPath, toFormPathString } from './validation_path.ts';
import type { ValidationError } from './validator/validator.types.ts';

/** Executable, undoable Quick Fix action derived from a `ValidationError`. */
export interface ValidationQuickFix {
  readonly id: string;
  readonly label: string;
  readonly ops: ReadonlyArray<PatchOperation>;
}

function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function readValueAtPointer(doc: unknown, canonicalPath: string): unknown {
  const parts = splitPath(canonicalPath);
  let cur: unknown = doc;
  for (const seg of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      cur = cur[idx];
    } else {
      cur = (cur as Record<string, unknown>)[seg];
    }
  }
  return cur;
}

function extractQuotedToken(message: string): string | undefined {
  const matches = Array.from(message.matchAll(/["']([a-zA-Z0-9_:-]+)["']/g));
  const last = matches[matches.length - 1];
  return last?.[1];
}

function resolveCreatableCategory(kind: string): keyof CampaignData | undefined {
  const cat = EDITOR_REFERENCE_TO_CATEGORY[kind as EditorReferenceKind];
  if (!cat || cat === 'manifest' || cat === 'rules' || cat === 'theme' || cat === 'worldEvents') {
    return undefined;
  }
  const shape = CampaignDataSchema.shape as Record<string, z.ZodTypeAny | undefined>;
  const fieldSchema = shape[cat];
  if (!fieldSchema || !(unwrapZodSchema(fieldSchema) instanceof z.ZodRecord)) {
    return undefined;
  }
  return cat as keyof CampaignData;
}

function buildCreateRecordOps(
  doc: CampaignData,
  categoryKey: keyof CampaignData,
  newId: string
): ReadonlyArray<PatchOperation> {
  if (categoryKey === 'factions') {
    return buildAddFactionOps(doc, '/factions', newId);
  }
  const existingCategory = (doc as unknown as Record<string, unknown>)[categoryKey];
  const newEntry = buildDefaultCampaignRecord(categoryKey, newId);
  if (existingCategory === undefined) {
    return [{ op: 'add', path: `/${categoryKey}`, value: { [newId]: newEntry } }];
  }
  return [{ op: 'add', path: `/${categoryKey}/${escapePointer(newId)}`, value: newEntry }];
}

/**
 * Generates deterministic, undoable RFC 6902 Quick Fix actions for a `ValidationError`.
 * Consumed by `<ValidationDock />`.
 *
 * @param doc Active campaign document.
 * @param issue Validation diagnostic emitted by shallow or deep campaign validation.
 * @returns Zero or more safe, deterministic quick-fix actions.
 */
export function buildValidationQuickFixes(
  doc: CampaignData,
  issue: ValidationError
): ReadonlyArray<ValidationQuickFix> {
  const canonicalPath = toFormPathString(issue.path);
  const parts = splitPath(canonicalPath);
  const fixes: ValidationQuickFix[] = [];

  // 1. Self-referential baseCampaignId
  if (canonicalPath === '/manifest/baseCampaignId') {
    fixes.push({
      id: 'clear_base_campaign',
      label: 'Clear baseCampaignId',
      ops: [{ op: 'remove', path: '/manifest/baseCampaignId' }]
    });
    return fixes;
  }

  // 2. Invalid or singleton deletedRecords category
  if (parts[0] === 'manifest' && parts[1] === 'deletedRecords' && parts[2]) {
    fixes.push({
      id: `remove_deleted_cat_${parts[2]}`,
      label: `Remove deletedRecords.${parts[2]}`,
      ops: [{ op: 'remove', path: `/manifest/deletedRecords/${escapePointer(parts[2])}` }]
    });
    return fixes;
  }

  // 3. Invalid startingAreaId -> fallback to first valid area
  if (canonicalPath === '/rules/map/startingAreaId') {
    const firstAreaId = Object.keys(doc.areas)[0];
    if (firstAreaId) {
      fixes.push({
        id: `set_start_area_${firstAreaId}`,
        label: `Set startingAreaId to "${firstAreaId}"`,
        ops: [{ op: 'replace', path: '/rules/map/startingAreaId', value: firstAreaId }]
      });
    }
    return fixes;
  }

  const rawValueAtPath = readValueAtPointer(doc, canonicalPath);
  const lastSeg = parts[parts.length - 1] ?? '';
  const astMeta = resolveSchemaFieldMetaForPath(
    getCampaignSchemaMetaIndexForRuleset(doc.manifest?.rulesetId),
    canonicalPath,
    doc
  );
  const resolvedKind = astMeta?.referenceLookup ?? resolveFieldReferenceKind(lastSeg, canonicalPath, doc);
  const missingId =
    typeof rawValueAtPath === 'string' && rawValueAtPath.trim().length > 0
      ? rawValueAtPath.trim()
      : extractQuotedToken(issue.message);

  // 4. Unregistered / stale tag reference
  const isTagIssue =
    resolvedKind === 'tag' ||
    issue.message.toLowerCase().includes('unregistered tag') ||
    issue.message.toLowerCase().includes('unknown tag');

  if (isTagIssue && missingId) {
    if (!doc.tagRegistry[missingId]) {
      fixes.push({
        id: `register_tag_${missingId}`,
        label: `Register tag "${missingId}"`,
        ops: buildCreateRecordOps(doc, 'tagRegistry', missingId)
      });
    }
    if (parts.length >= 2 && /^\d+$/.test(lastSeg) && typeof rawValueAtPath === 'string') {
      fixes.push({
        id: `remove_stale_tag_${missingId}`,
        label: `Remove stale tag "${missingId}"`,
        ops: [{ op: 'remove', path: canonicalPath }]
      });
    }
    return fixes;
  }

  // 5. Broken foreign-key reference -> create missing stub record
  if (resolvedKind && missingId) {
    const targetCategory = resolveCreatableCategory(resolvedKind);
    if (targetCategory) {
      const targetDict = (doc as unknown as Record<string, unknown>)[targetCategory];
      const alreadyExists =
        targetDict !== undefined &&
        targetDict !== null &&
        typeof targetDict === 'object' &&
        !Array.isArray(targetDict) &&
        Object.prototype.hasOwnProperty.call(targetDict, missingId);

      if (!alreadyExists && EDITOR_RECORD_ID_REGEX.test(missingId)) {
        fixes.push({
          id: `create_${targetCategory}_${missingId}`,
          label: `Create ${resolvedKind} "${missingId}"`,
          ops: buildCreateRecordOps(doc, targetCategory, missingId)
        });
      }
    }
  }

  return fixes;
}
