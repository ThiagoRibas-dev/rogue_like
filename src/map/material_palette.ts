import { VOID_MATERIAL_PALETTE_INDEX } from '../constants/world_chunk.constants.ts';
import type { MaterialDefinition } from '../types/campaign/meta.ts';
import type { MaterialPaletteRegistry } from '../types/world-chunk.types.ts';

/**
 * Builds a deterministic flyweight `MaterialPaletteRegistry` from configured material definitions.
 * Keys are sorted lexicographically so index `0` is always reserved for default/unspecified material
 * and `1..N` map identically across worker threads, saves, and restarts.
 *
 * @param materials Material definition dictionary (`campaign.rules.materials`).
 * @returns Immutable deterministic MaterialPaletteRegistry.
 */
export function buildMaterialPaletteRegistry(
  materials: Readonly<Record<string, MaterialDefinition>> | undefined
): MaterialPaletteRegistry {
  const sortedIds = Object.keys(materials ?? {}).sort();
  const indexToMaterialId: string[] = [''];
  const materialIdToIndex: Record<string, number> = {};

  for (const materialId of sortedIds) {
    const idx = indexToMaterialId.length;
    indexToMaterialId.push(materialId);
    materialIdToIndex[materialId] = idx;
  }

  return { indexToMaterialId, materialIdToIndex };
}

/**
 * Resolves a string material ID from its compact Uint16Array palette index.
 *
 * @param palette Active MaterialPaletteRegistry.
 * @param index Compact Uint16Array material index.
 * @returns Material ID string, or `undefined` if `0` (unspecified) or out of range.
 */
export function getMaterialIdFromPaletteIndex(palette: MaterialPaletteRegistry, index: number): string | undefined {
  if (index <= VOID_MATERIAL_PALETTE_INDEX || index >= palette.indexToMaterialId.length) {
    return undefined;
  }
  return palette.indexToMaterialId[index];
}

/**
 * Looks up the compact Uint16Array index assigned to a material ID.
 *
 * @param palette Active MaterialPaletteRegistry.
 * @param materialId String material ID.
 * @returns Palette index (`0` if unknown).
 */
export function getPaletteIndexForMaterialId(palette: MaterialPaletteRegistry, materialId: string): number {
  return palette.materialIdToIndex[materialId] ?? VOID_MATERIAL_PALETTE_INDEX;
}

/** Diagnostic report emitted by {@link validateMaterialPaletteParity} (`M219`). */
export interface MaterialPaletteParityResult {
  readonly valid: boolean;
  readonly errors: ReadonlyArray<string>;
}

/**
 * Validates strict bidirectional parity on a {@link MaterialPaletteRegistry}:
 * - Index `0` must be `''` (void/unspecified).
 * - Every index `1..N` must be non-empty, unique, and map bidirectionally to `materialIdToIndex[id] === idx`.
 * - Every entry in `materialIdToIndex` must point to a valid in-range index whose `indexToMaterialId[idx] === id`.
 */
export function validateMaterialPaletteParity(palette: Readonly<MaterialPaletteRegistry>): MaterialPaletteParityResult {
  const errors: string[] = [];

  if (palette.indexToMaterialId.length === 0 || palette.indexToMaterialId[VOID_MATERIAL_PALETTE_INDEX] !== '') {
    errors.push(`Index ${VOID_MATERIAL_PALETTE_INDEX} must be reserved for empty void material ID ''.`);
  }

  const seenIds = new Set<string>();
  for (let idx = 1; idx < palette.indexToMaterialId.length; idx++) {
    const id = palette.indexToMaterialId[idx];
    if (!id || id.trim().length === 0) {
      errors.push(`Palette index ${idx} has empty material ID.`);
      continue;
    }
    if (seenIds.has(id)) {
      errors.push(`Duplicate material ID '${id}' at palette index ${idx}.`);
    }
    seenIds.add(id);

    const reverseIdx = palette.materialIdToIndex[id];
    if (reverseIdx !== idx) {
      errors.push(
        `Asymmetric material mapping for '${id}': indexToMaterialId[${idx}]='${id}' but materialIdToIndex['${id}']=${String(reverseIdx)}.`
      );
    }
  }

  for (const [id, idx] of Object.entries(palette.materialIdToIndex)) {
    if (!Number.isInteger(idx) || idx <= VOID_MATERIAL_PALETTE_INDEX || idx >= palette.indexToMaterialId.length) {
      errors.push(`materialIdToIndex['${id}']=${String(idx)} is out of bounds.`);
      continue;
    }
    if (palette.indexToMaterialId[idx] !== id) {
      errors.push(
        `Reverse mapping mismatch for '${id}': index ${idx} points to '${String(palette.indexToMaterialId[idx])}'.`
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Immutably registers a new `materialId` into a {@link MaterialPaletteRegistry} while preserving
 * strict bidirectional parity and detecting duplicate registrations.
 */
export function registerMaterialInPalette(
  palette: Readonly<MaterialPaletteRegistry>,
  materialId: string
): {
  readonly palette: MaterialPaletteRegistry;
  readonly index: number;
  readonly alreadyRegistered: boolean;
} {
  const trimmed = materialId.trim();
  if (trimmed.length === 0) {
    throw new RangeError('Material ID registered in palette must be a non-empty string.');
  }

  const existing = palette.materialIdToIndex[trimmed];
  if (existing !== undefined && palette.indexToMaterialId[existing] === trimmed) {
    return { palette, index: existing, alreadyRegistered: true };
  }

  const nextIndex = palette.indexToMaterialId.length;
  const nextPalette: MaterialPaletteRegistry = {
    indexToMaterialId: [...palette.indexToMaterialId, trimmed],
    materialIdToIndex: {
      ...palette.materialIdToIndex,
      [trimmed]: nextIndex
    }
  };
  return { palette: nextPalette, index: nextIndex, alreadyRegistered: false };
}
