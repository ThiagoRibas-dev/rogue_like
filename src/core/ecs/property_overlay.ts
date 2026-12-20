import { LIFECYCLE_OVERLAY_SOURCE_PREFIX } from '../../constants/lifecycle.constants.ts';
import {
  ComponentType,
  type PropertyOverlayComponent,
  type PropertyOverlayLayer
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { addComponent, getComponent, removeComponent } from './ecs_core.ts';

function buildLegacyRootLayer(overlay: Readonly<PropertyOverlayComponent>): PropertyOverlayLayer {
  return {
    layerId: overlay.source,
    source: overlay.source,
    priority: overlay.priority,
    ...(overlay.durationTurns !== undefined ? { durationTurns: overlay.durationTurns } : {}),
    ...(overlay.statOverrides !== undefined ? { statOverrides: overlay.statOverrides } : {}),
    ...(overlay.statModifiers !== undefined ? { statModifiers: overlay.statModifiers } : {}),
    ...(overlay.sizeCategoryOverride !== undefined ? { sizeCategoryOverride: overlay.sizeCategoryOverride } : {}),
    ...(overlay.creatureTypeOverride !== undefined ? { creatureTypeOverride: overlay.creatureTypeOverride } : {}),
    ...(overlay.movementModesOverride !== undefined ? { movementModesOverride: overlay.movementModesOverride } : {}),
    ...(overlay.naturalWeaponsOverride !== undefined ? { naturalWeaponsOverride: overlay.naturalWeaponsOverride } : {}),
    ...(overlay.footprintOverride !== undefined ? { footprintOverride: overlay.footprintOverride } : {}),
    ...(overlay.footprintsBySizeOverride !== undefined
      ? { footprintsBySizeOverride: overlay.footprintsBySizeOverride }
      : {}),
    ...(overlay.grantedTags !== undefined ? { grantedTags: overlay.grantedTags } : {}),
    ...(overlay.suppressedTags !== undefined ? { suppressedTags: overlay.suppressedTags } : {}),
    ...(overlay.suppressedSlots !== undefined ? { suppressedSlots: overlay.suppressedSlots } : {})
  };
}

/**
 * Extracts a normalized, priority-sorted array of {@link PropertyOverlayLayer}s from a
 * {@link PropertyOverlayComponent}, preserving legacy single-layer overlays when `overlay.layers` is omitted.
 */
export function extractPropertyOverlayLayers(
  overlay: Readonly<PropertyOverlayComponent>
): ReadonlyArray<PropertyOverlayLayer> {
  if (overlay.layers && overlay.layers.length > 0) {
    return [...overlay.layers].sort((a, b) => a.priority - b.priority);
  }
  return [buildLegacyRootLayer(overlay)];
}

/**
 * Composes a normalized, JSON-serializable {@link PropertyOverlayComponent} from an array of layers.
 * Top-level summary metadata mirrors the highest-priority layer for UI/inspection compatibility,
 * while `layers` remains the canonical stack evaluated by `resolveEffectiveEntityDataWithOverlays`
 * and `tickEntityPropertyOverlayLayers`.
 */
export function composePropertyOverlayComponent(
  layers: ReadonlyArray<PropertyOverlayLayer>
): PropertyOverlayComponent | undefined {
  if (layers.length === 0) return undefined;

  const sorted = [...layers].sort((a, b) => a.priority - b.priority);
  const top = sorted[sorted.length - 1]!;
  const allGrantedTags = [...new Set(sorted.flatMap((l) => l.grantedTags ?? []))];
  const allSuppressedTags = [...new Set(sorted.flatMap((l) => l.suppressedTags ?? []))];
  const allSuppressedSlots = [...new Set(sorted.flatMap((l) => l.suppressedSlots ?? []))];

  let mergedStatOverrides: Record<string, number> | undefined;
  const mergedStatModifiers: Array<NonNullable<PropertyOverlayLayer['statModifiers']>[number]> = [];
  let sizeCategoryOverride: PropertyOverlayLayer['sizeCategoryOverride'];
  let creatureTypeOverride: PropertyOverlayLayer['creatureTypeOverride'];
  let movementModesOverride: PropertyOverlayLayer['movementModesOverride'];
  let naturalWeaponsOverride: PropertyOverlayLayer['naturalWeaponsOverride'];
  let footprintOverride: PropertyOverlayLayer['footprintOverride'];
  let footprintsBySizeOverride: PropertyOverlayLayer['footprintsBySizeOverride'];

  for (const layer of sorted) {
    if (layer.statOverrides !== undefined) {
      mergedStatOverrides = { ...(mergedStatOverrides ?? {}), ...layer.statOverrides };
    }
    if (layer.statModifiers !== undefined) {
      mergedStatModifiers.push(...layer.statModifiers);
    }
    if (layer.sizeCategoryOverride !== undefined) sizeCategoryOverride = layer.sizeCategoryOverride;
    if (layer.creatureTypeOverride !== undefined) creatureTypeOverride = layer.creatureTypeOverride;
    if (layer.movementModesOverride !== undefined) movementModesOverride = layer.movementModesOverride;
    if (layer.naturalWeaponsOverride !== undefined) naturalWeaponsOverride = layer.naturalWeaponsOverride;
    if (layer.footprintOverride !== undefined) footprintOverride = layer.footprintOverride;
    if (layer.footprintsBySizeOverride !== undefined) footprintsBySizeOverride = layer.footprintsBySizeOverride;
  }

  return {
    type: ComponentType.PropertyOverlay,
    source: top.source,
    priority: top.priority,
    ...(top.durationTurns !== undefined ? { durationTurns: top.durationTurns } : {}),
    ...(mergedStatOverrides !== undefined ? { statOverrides: mergedStatOverrides } : {}),
    ...(mergedStatModifiers.length > 0 ? { statModifiers: mergedStatModifiers } : {}),
    ...(sizeCategoryOverride !== undefined ? { sizeCategoryOverride } : {}),
    ...(creatureTypeOverride !== undefined ? { creatureTypeOverride } : {}),
    ...(movementModesOverride !== undefined ? { movementModesOverride } : {}),
    ...(naturalWeaponsOverride !== undefined ? { naturalWeaponsOverride } : {}),
    ...(footprintOverride !== undefined ? { footprintOverride } : {}),
    ...(footprintsBySizeOverride !== undefined ? { footprintsBySizeOverride } : {}),
    ...(allGrantedTags.length > 0 ? { grantedTags: allGrantedTags } : {}),
    ...(allSuppressedTags.length > 0 ? { suppressedTags: allSuppressedTags } : {}),
    ...(allSuppressedSlots.length > 0 ? { suppressedSlots: allSuppressedSlots } : {}),
    layers: sorted
  };
}

/**
 * Inserts or replaces a {@link PropertyOverlayLayer} on `entityId` matched by `layer.layerId` or `layer.source`,
 * preserving all other active permanent or temporary overlay layers.
 */
export function upsertPropertyOverlayLayer(
  state: GameState,
  entityId: EntityId,
  layer: PropertyOverlayLayer
): GameState {
  const existing = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  const currentLayers = existing ? extractPropertyOverlayLayers(existing) : [];
  const filtered = currentLayers.filter((l) => l.layerId !== layer.layerId && l.source !== layer.source);
  const composed = composePropertyOverlayComponent([...filtered, layer]);
  if (!composed) {
    return removeComponent(state, entityId, ComponentType.PropertyOverlay);
  }
  return addComponent(state, entityId, composed);
}

/**
 * Removes all {@link PropertyOverlayLayer} entries on `entityId` whose `source` starts with `sourcePrefix`,
 * deleting the `PropertyOverlayComponent` only when zero layers remain.
 */
export function removePropertyOverlayLayersBySource(
  state: GameState,
  entityId: EntityId,
  sourcePrefix: string
): GameState {
  const existing = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (!existing) return state;

  const currentLayers = extractPropertyOverlayLayers(existing);
  const remaining = currentLayers.filter((l) => !l.source.startsWith(sourcePrefix));
  if (remaining.length === currentLayers.length) return state;

  const composed = composePropertyOverlayComponent(remaining);
  if (!composed) {
    return removeComponent(state, entityId, ComponentType.PropertyOverlay);
  }
  return addComponent(state, entityId, composed);
}

/**
 * Removes all alternate-form {@link PropertyOverlayLayer} entries on `entityId` (wild shape, shapeshift,
 * polymorph/disguise spells, etc.) while preserving permanent biological layers matching
 * `preservedSourcePrefixes` (defaulting to `['lifecycle:']`).
 */
export function removeAlternateFormPropertyOverlayLayers(
  state: GameState,
  entityId: EntityId,
  preservedSourcePrefixes: ReadonlyArray<string> = [LIFECYCLE_OVERLAY_SOURCE_PREFIX]
): { readonly state: GameState; readonly removedAny: boolean } {
  const existing = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (!existing) return { state, removedAny: false };

  const currentLayers = extractPropertyOverlayLayers(existing);
  const remaining = currentLayers.filter((l) => preservedSourcePrefixes.some((prefix) => l.source.startsWith(prefix)));
  if (remaining.length === currentLayers.length) return { state, removedAny: false };

  const composed = composePropertyOverlayComponent(remaining);
  const nextState = composed
    ? addComponent(state, entityId, composed)
    : removeComponent(state, entityId, ComponentType.PropertyOverlay);
  return { state: nextState, removedAny: true };
}

/**
 * Checks whether `entityId` currently has any active {@link PropertyOverlayLayer} whose `source`
 * starts with `sourcePrefix`.
 */
export function hasPropertyOverlaySource(
  state: Readonly<GameState>,
  entityId: EntityId,
  sourcePrefix: string
): boolean {
  const existing = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (!existing) return false;
  return extractPropertyOverlayLayers(existing).some((l) => l.source.startsWith(sourcePrefix));
}

/**
 * Ticks per-layer `durationTurns` on `entityId`'s {@link PropertyOverlayComponent} by `elapsedTurns`,
 * expiring only timed layers while keeping permanent (`durationTurns === undefined`) layers intact.
 */
export function tickEntityPropertyOverlayLayers(
  state: GameState,
  entityId: EntityId,
  elapsedTurns: number
): { readonly state: GameState; readonly expiredAnySuppressedLayer: boolean } {
  if (elapsedTurns <= 0) return { state, expiredAnySuppressedLayer: false };

  const existing = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (!existing) return { state, expiredAnySuppressedLayer: false };

  const currentLayers = extractPropertyOverlayLayers(existing);
  let changed = false;
  let expiredAnySuppressedLayer = false;
  const remaining: PropertyOverlayLayer[] = [];

  for (const layer of currentLayers) {
    if (layer.durationTurns === undefined) {
      remaining.push(layer);
      continue;
    }
    changed = true;
    const nextDuration = layer.durationTurns - elapsedTurns;
    if (nextDuration <= 0) {
      if (layer.suppressedSlots && layer.suppressedSlots.length > 0) {
        expiredAnySuppressedLayer = true;
      }
      continue;
    }
    remaining.push({
      ...layer,
      durationTurns: nextDuration
    });
  }

  if (!changed) return { state, expiredAnySuppressedLayer: false };

  const composed = composePropertyOverlayComponent(remaining);
  const nextState = composed
    ? addComponent(state, entityId, composed)
    : removeComponent(state, entityId, ComponentType.PropertyOverlay);

  return { state: nextState, expiredAnySuppressedLayer };
}
