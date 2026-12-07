/**
 * @file Pure Tier 1 Console footprint & multi-tile crossing geometry helpers.
 * Supports 1x1x1 fast paths, rectangular footprints, arbitrary non-rectangular voxel offset masks,
 * and cardinal rotation transforms.
 */

/** Relative 3D voxel offset from an entity's anchor coordinate `(x, y, z)`. */
export interface VoxelOffset {
  readonly dx: number;
  readonly dy: number;
  readonly dz?: number | undefined;
}

/** Absolute 3D voxel coordinate `(x, y, z)`. */
export interface AbsoluteVoxelCell {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Minimal positional shape needed to enumerate occupied voxel cells. */
export interface PositionalFootprintShape {
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly footprintWidth?: number | undefined;
  readonly footprintHeight?: number | undefined;
  readonly footprintDepth?: number | undefined;
  readonly footprintCells?: ReadonlyArray<VoxelOffset> | undefined;
}

/** Minimal crossing shape needed to enumerate multi-tile crossing span cells. */
export interface CrossingSpanShape {
  readonly spanCells?: ReadonlyArray<VoxelOffset> | undefined;
  readonly spanWidth?: number | undefined;
  readonly spanLength?: number | undefined;
}

/**
 * Rotates a list of relative `VoxelOffset` cells clockwise around the origin `(0, 0)`
 * by a cardinal facing (`'north'` = identity, `'east'` = +90 deg, `'south'` = +180 deg, `'west'` = +270 deg),
 * normalizing minimum `(dx, dy)` back to `(0, 0)` when `normalizeOrigin` is enabled.
 */
export function rotateFootprintOffsets(
  offsets: ReadonlyArray<VoxelOffset>,
  facing: 'north' | 'south' | 'east' | 'west',
  normalizeOrigin = true
): ReadonlyArray<VoxelOffset> {
  if (offsets.length === 0 || facing === 'north') return offsets;
  const rotated = offsets.map((cell) => {
    switch (facing) {
      case 'east':
        return { dx: -cell.dy, dy: cell.dx, ...(cell.dz !== undefined ? { dz: cell.dz } : {}) };
      case 'south':
        return { dx: -cell.dx, dy: -cell.dy, ...(cell.dz !== undefined ? { dz: cell.dz } : {}) };
      case 'west':
        return { dx: cell.dy, dy: -cell.dx, ...(cell.dz !== undefined ? { dz: cell.dz } : {}) };
    }
  });
  if (!normalizeOrigin) return rotated;
  let minDx = Infinity;
  let minDy = Infinity;
  for (const c of rotated) {
    if (c.dx < minDx) minDx = c.dx;
    if (c.dy < minDy) minDy = c.dy;
  }
  if (minDx === 0 && minDy === 0) return rotated;
  return rotated.map((c) => ({
    dx: c.dx - minDx,
    dy: c.dy - minDy,
    ...(c.dz !== undefined ? { dz: c.dz } : {})
  }));
}

/**
 * Enumerates all relative `VoxelOffset`s covered by a positional shape.
 * Single `1x1x1` positions return a constant frozen singleton array without heap allocation.
 */
const SINGLE_CELL_OFFSET: ReadonlyArray<VoxelOffset> = Object.freeze([{ dx: 0, dy: 0, dz: 0 }]);

export function getRelativeFootprintOffsets(pos: PositionalFootprintShape): ReadonlyArray<VoxelOffset> {
  if (pos.footprintCells !== undefined && pos.footprintCells.length > 0) {
    return pos.footprintCells;
  }
  const width = Math.max(1, pos.footprintWidth ?? 1);
  const height = Math.max(1, pos.footprintHeight ?? 1);
  const depth = Math.max(1, pos.footprintDepth ?? 1);
  if (width === 1 && height === 1 && depth === 1) {
    return SINGLE_CELL_OFFSET;
  }
  const offsets: VoxelOffset[] = [];
  for (let dz = 0; dz < depth; dz++) {
    for (let dy = 0; dy < height; dy++) {
      for (let dx = 0; dx < width; dx++) {
        offsets.push({ dx, dy, dz });
      }
    }
  }
  return offsets;
}

/**
 * Enumerates all occupied world `(x, y, z)` cells for a position component or candidate anchor.
 */
export function getPositionFootprintCells(pos: PositionalFootprintShape): ReadonlyArray<AbsoluteVoxelCell> {
  const baseZ = pos.z ?? 0;
  if (pos.footprintCells !== undefined && pos.footprintCells.length > 0) {
    const seen = new Set<string>();
    const cells: AbsoluteVoxelCell[] = [];
    for (const offset of pos.footprintCells) {
      const x = pos.x + offset.dx;
      const y = pos.y + offset.dy;
      const z = baseZ + (offset.dz ?? 0);
      const key = `${x},${y},${z}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cells.push({ x, y, z });
    }
    return cells;
  }
  const width = Math.max(1, pos.footprintWidth ?? 1);
  const height = Math.max(1, pos.footprintHeight ?? 1);
  const depth = Math.max(1, pos.footprintDepth ?? 1);
  if (width === 1 && height === 1 && depth === 1) {
    return [{ x: pos.x, y: pos.y, z: baseZ }];
  }
  const cells: AbsoluteVoxelCell[] = [];
  for (let dz = 0; dz < depth; dz++) {
    for (let dy = 0; dy < height; dy++) {
      for (let dx = 0; dx < width; dx++) {
        cells.push({ x: pos.x + dx, y: pos.y + dy, z: baseZ + dz });
      }
    }
  }
  return cells;
}

/**
 * Enumerates all covered relative offsets for a multi-tile crossing span (`spanCells` or `spanWidth x spanLength`).
 */
export function getCrossingRelativeSpanOffsets(crossing: CrossingSpanShape | undefined): ReadonlyArray<VoxelOffset> {
  if (!crossing) return SINGLE_CELL_OFFSET;
  if (crossing.spanCells !== undefined && crossing.spanCells.length > 0) {
    return crossing.spanCells;
  }
  const width = Math.max(1, crossing.spanWidth ?? 1);
  const length = Math.max(1, crossing.spanLength ?? 1);
  if (width === 1 && length === 1) {
    return SINGLE_CELL_OFFSET;
  }
  const offsets: VoxelOffset[] = [];
  for (let dy = 0; dy < length; dy++) {
    for (let dx = 0; dx < width; dx++) {
      offsets.push({ dx, dy, dz: 0 });
    }
  }
  return offsets;
}

/**
 * Enumerates all covered world cells for a multi-tile crossing anchored at `(pos.x, pos.y, pos.z)`.
 */
export function getCrossingCoveredCells(
  pos: PositionalFootprintShape,
  crossing?: CrossingSpanShape
): ReadonlyArray<AbsoluteVoxelCell> {
  if (crossing?.spanCells !== undefined && crossing.spanCells.length > 0) {
    return getPositionFootprintCells({ ...pos, footprintCells: crossing.spanCells });
  }
  if (crossing && ((crossing.spanWidth ?? 1) > 1 || (crossing.spanLength ?? 1) > 1)) {
    return getPositionFootprintCells({
      ...pos,
      footprintWidth: Math.max(1, crossing.spanWidth ?? pos.footprintWidth ?? 1),
      footprintHeight: Math.max(1, crossing.spanLength ?? pos.footprintHeight ?? 1)
    });
  }
  return getPositionFootprintCells(pos);
}
