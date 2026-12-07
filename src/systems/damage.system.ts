import { getComponent } from '../core/ecs/ecs_core.ts';
import { rng } from '../core/rng.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { ComponentType, type DamageComponent } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { breakStatusEffectsOnHitBySource } from './status-effect.system.ts';

/** Duration in milliseconds for floating combat text overlays. */
const FLOATING_TEXT_DURATION_MS = 1000;

/** Random ID range for floating text visual effects. */
const VFX_ID_MAX = 1000000;

/** Coordinate jitter factor for floating combat text. */
const FLOATING_TEXT_JITTER = 0.8;

/**
 * Appends a floating combat text visual effect above an entity.
 *
 * @param state The current GameState.
 * @param entityId The target entity ID.
 * @param content The text content to display.
 * @param color The CSS color string.
 * @returns The updated GameState.
 */
export function addFloatingText(state: GameState, entityId: EntityId, content: string, color: string): GameState {
  const pos = getComponent(state, entityId, ComponentType.Position);
  if (!pos) return state;

  const visualEffect = {
    id: `txt_${Math.floor(rng.getUniform() * VFX_ID_MAX)}`,
    type: 'floating_text' as const,
    x: pos.x + (rng.getUniform() - 0.5) * FLOATING_TEXT_JITTER,
    y: pos.y + (rng.getUniform() - 0.5) * FLOATING_TEXT_JITTER,
    content,
    color,
    expiresAt: performance.now() + FLOATING_TEXT_DURATION_MS
  };

  return { ...state, visualEffects: [...state.visualEffects, visualEffect] };
}

/**
 * Processes all entities that have a DamageComponent by breaking any Console
 * `breakOnHitSourceEntityId` status effects and delegating to the active ruleset
 * cartridge (`getActiveRuleset(state).processDamage`).
 *
 * @param state The current GameState.
 * @returns The updated GameState.
 */
export function processDamageSystem(state: GameState): GameState {
  let nextState = state;
  for (const entityId of state.entities) {
    const dmg = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
    if (!dmg || dmg.instances.length === 0) continue;
    for (const inst of dmg.instances) {
      const attackerId = inst.sourceEntityId ?? inst.interaction?.originatorEntityId;
      if (attackerId !== undefined && attackerId !== entityId && inst.amount > 0) {
        nextState = breakStatusEffectsOnHitBySource(nextState, entityId, attackerId).state;
      }
    }
  }
  return getActiveRuleset(nextState).processDamage(nextState);
}
