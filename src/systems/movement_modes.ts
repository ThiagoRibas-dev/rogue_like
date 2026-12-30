/**
 * @file Acyclic leaf SPOC for resolving an actor's active movement modes (`M254f.2`).
 * Extracted from `movement_displacement.ts` so both `gravity.system.ts` and `movement_displacement.ts`
 * share a single source of truth with zero circular dependencies.
 */

import { getComponent } from '../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { ComponentType, type MovementModes, type PropertyOverlayComponent } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';

/**
 * Resolves an entity's active `MovementModes` from Tier 1 `PropertyOverlayComponent` overrides
 * or via `RulesetContract.getEntityMovementModes` without cartridge-specific imports or ID branches.
 *
 * @param state Current immutable GameState.
 * @param entityId The acting entity ID.
 * @returns Active MovementModes or `undefined`.
 */
export function getEntityMovementModes(state: Readonly<GameState>, entityId: EntityId): MovementModes | undefined {
  const overlay = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (overlay?.movementModesOverride) {
    return overlay.movementModesOverride;
  }
  return getActiveRuleset(state as GameState).getEntityMovementModes?.(state as GameState, entityId);
}
