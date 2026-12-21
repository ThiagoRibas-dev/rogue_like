/**
 * @file Pure RFC 6902 patch builders for symmetric Faction Matrix edits,
 * shared by `FactionMatrixEditor.tsx` and `validation_quick_fixes.ts`.
 */

import type { CampaignData, FactionRelation } from '../types/campaign.types.ts';
import type { PatchOperation } from '../utils/json-patch.ts';

function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Builds RFC 6902 patch operations that add a new faction symmetrically across
 * every existing faction row and initializes its own row (self = `'friendly'`, others = `'neutral'`).
 *
 * @param doc Active campaign document (used to read existing faction IDs).
 * @param basePath JSON Pointer path to the faction matrix root (typically `'/factions'`).
 * @param rawFactionId Desired faction identifier.
 * @returns Ordered patch operations, or an empty array if the ID is blank or already exists.
 */
export function buildAddFactionOps(
  doc: Readonly<CampaignData>,
  basePath: string,
  rawFactionId: string
): PatchOperation[] {
  const newId = rawFactionId.trim();
  const matrix = doc.factions ?? {};
  if (!newId || matrix[newId] !== undefined) {
    return [];
  }

  const existingIds = Object.keys(matrix);
  const newRow: Record<string, FactionRelation> = {};
  for (const id of existingIds) {
    newRow[id] = 'neutral';
  }
  newRow[newId] = 'friendly';

  const escapedNew = escapePointerSegment(newId);
  const ops: PatchOperation[] = [{ op: 'add', path: `${basePath}/${escapedNew}`, value: newRow }];
  for (const id of existingIds) {
    ops.push({ op: 'add', path: `${basePath}/${escapePointerSegment(id)}/${escapedNew}`, value: 'neutral' });
  }
  return ops;
}

/**
 * Builds RFC 6902 patch operations setting the relationship between two factions.
 * Uses `op: 'add'` so missing/sparse cells are populated cleanly without patch failures.
 *
 * @param basePath JSON Pointer path to the faction matrix root (typically `'/factions'`).
 * @param rowId First faction identifier.
 * @param colId Second faction identifier.
 * @param relation New relationship literal.
 * @param symmetric When `true` (default), also mirrors the relation onto `col->row` when distinct.
 * @returns Patch operations (`row->col`, plus `col->row` when `symmetric` and distinct).
 */
export function buildSetFactionRelationOps(
  basePath: string,
  rowId: string,
  colId: string,
  relation: FactionRelation,
  symmetric = true
): PatchOperation[] {
  const escapedRow = escapePointerSegment(rowId);
  const escapedCol = escapePointerSegment(colId);
  const ops: PatchOperation[] = [{ op: 'add', path: `${basePath}/${escapedRow}/${escapedCol}`, value: relation }];
  if (symmetric && rowId !== colId) {
    ops.push({ op: 'add', path: `${basePath}/${escapedCol}/${escapedRow}`, value: relation });
  }
  return ops;
}
