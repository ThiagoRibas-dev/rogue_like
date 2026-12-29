/**
 * @file Acyclic Tier 1 Console Damage Queue SPOC (`M254a`).
 * Appends `DamageInstance` entries to an entity's `ComponentType.Damage` queue without
 * importing status, combat, or ruleset systems (preventing circular dependencies).
 */

import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { ComponentType, type DamageComponent, type DamageInstance } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';

/**
 * Appends one or more `DamageInstance` entries to `targetId`'s `ComponentType.Damage` queue,
 * creating the component if absent. Returns `state` unchanged when `instances` is empty.
 *
 * @param state Current immutable GameState.
 * @param targetId Target entity receiving queued damage instances.
 * @param instances One or more damage instances to append.
 * @returns Updated GameState.
 */
export function queueDamageInstances(
  state: GameState,
  targetId: EntityId,
  instances: ReadonlyArray<DamageInstance>
): GameState {
  if (instances.length === 0) return state;
  const existing = getComponent(state, targetId, ComponentType.Damage) as DamageComponent | undefined;
  const nextDamage: DamageComponent = {
    type: ComponentType.Damage,
    instances: existing ? [...existing.instances, ...instances] : [...instances]
  };
  return addComponent(state, targetId, nextDamage);
}

/**
 * Appends a single `DamageInstance` to `targetId`'s `ComponentType.Damage` queue,
 * creating the component if absent.
 *
 * @param state Current immutable GameState.
 * @param targetId Target entity receiving the queued damage instance.
 * @param instance Damage instance to append.
 * @returns Updated GameState.
 */
export function queueDamageInstance(state: GameState, targetId: EntityId, instance: DamageInstance): GameState {
  return queueDamageInstances(state, targetId, [instance]);
}
