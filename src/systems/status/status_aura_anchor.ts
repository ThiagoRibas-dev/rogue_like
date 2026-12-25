/**
 * @file Tier 1 Console Spatial Aura-Anchored Status Lifecycle SPOC.
 * Turns any `ActiveStatusEffect` into a continuous (`lingerRoundsOnExit === 0`) or lingering
 * (`lingerRoundsOnExit > 0`) aura-bound status effect synchronized on movement steps and turn ticks.
 */

import { getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { has3DLineOfSight } from '../../map/fov_3d.ts';
import {
  ComponentType,
  type ActiveStatusAuraAnchor,
  type ActiveStatusEffect,
  type StatusEffectsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import {
  appendExpiredStatusHistory,
  buildExpiryMessage,
  commitStatusEffectsComponent,
  notifyExpiredStatusEffects
} from './status_mutation_helpers.ts';

/** Standard grid tile scale in feet used for Console radial aura proximity checks (`5` ft per tile). */
const CONSOLE_TILE_SIZE_FT = 5;

/**
 * Computes minimum 3D Chebyshev distance in feet between two rectangular entity footprints across `(x, y, z)`.
 */
function measureEntityDistanceFt(
  ax: number,
  ay: number,
  az: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bz: number,
  bw: number,
  bh: number
): number {
  const dx = ax > bx + bw - 1 ? ax - (bx + bw - 1) : bx > ax + aw - 1 ? bx - (ax + aw - 1) : 0;
  const dy = ay > by + bh - 1 ? ay - (by + bh - 1) : by > ay + ah - 1 ? by - (ay + ah - 1) : 0;
  const dz = Math.abs(az - bz);
  return Math.max(dx, dy, dz) * CONSOLE_TILE_SIZE_FT;
}

/**
 * Evaluates whether an `ActiveStatusAuraAnchor` condition currently holds for `targetId`:
 * - Anchor entity exists (and is conscious if `requireAnchorConscious !== false`).
 * - Anchor bears `requiredAnchorStatusId` if specified.
 * - Target footprint lies within `anchor.radiusFt` of anchor footprint in 3D `(x, y, z)` space.
 * - Line of sight exists when `requireLineOfSight === true`.
 *
 * @param state Readonly GameState.
 * @param targetId Entity bearing the aura-anchored status effect.
 * @param anchor Anchor descriptor attached to the status effect.
 * @returns `true` if the target is currently sustained inside the aura.
 */
export function isStatusAuraAnchorSatisfied(
  state: Readonly<GameState>,
  targetId: EntityId,
  anchor: ActiveStatusAuraAnchor
): boolean {
  const anchorPos = getComponent(state, anchor.anchorEntityId, ComponentType.Position);
  const targetPos = getComponent(state, targetId, ComponentType.Position);
  if (!anchorPos || !targetPos) return false;

  if (anchor.requireAnchorConscious !== false) {
    const anchorFighter = getComponent(state, anchor.anchorEntityId, ComponentType.Fighter);
    if (!anchorFighter || anchorFighter.hp <= 0) return false;
  }

  if (anchor.requiredAnchorStatusId !== undefined) {
    const anchorStatuses = getComponent(state, anchor.anchorEntityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const hasRequired =
      anchorStatuses?.activeEffects.some(
        (eff) => eff.effectId === anchor.requiredAnchorStatusId || eff.baseStatusId === anchor.requiredAnchorStatusId
      ) === true;
    if (!hasRequired) return false;
  }

  const distFt = measureEntityDistanceFt(
    anchorPos.x,
    anchorPos.y,
    anchorPos.z ?? 0,
    anchorPos.footprintWidth ?? 1,
    anchorPos.footprintHeight ?? 1,
    targetPos.x,
    targetPos.y,
    targetPos.z ?? 0,
    targetPos.footprintWidth ?? 1,
    targetPos.footprintHeight ?? 1
  );
  if (distFt > anchor.radiusFt) return false;

  if (anchor.requireLineOfSight === true) {
    return has3DLineOfSight(
      state,
      anchorPos.x,
      anchorPos.y,
      anchorPos.z ?? 0,
      targetPos.x,
      targetPos.y,
      targetPos.z ?? 0
    );
  }

  return true;
}

/**
 * Synchronizes all aura-anchored status effects affected by `changedEntityId` moving, losing consciousness,
 * or changing status. Checks BOTH:
 * - Aura-anchored effects ON `changedEntityId` (e.g., actor stepping out of or back into an aura).
 * - Aura-anchored effects ON OTHER entities whose `auraAnchor.anchorEntityId === changedEntityId`.
 *
 * Continuous auras (`lingerRoundsOnExit === 0`) drop immediately with reason `'aura_exited'`.
 * Lingering auras (`lingerRoundsOnExit > 0`) arm `exitCountdownRemaining` on exit and clear it on re-entry.
 *
 * @param state Current immutable GameState.
 * @param changedEntityId Entity whose position or anchor state just changed.
 * @returns Updated GameState.
 */
export function syncActorAuraAnchoredStatuses(state: GameState, changedEntityId: EntityId): GameState {
  let nextState = state;
  const candidateIds = new Set<EntityId>([changedEntityId]);

  for (const eid of nextState.entities) {
    const statuses = getComponent(nextState, eid, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    if (!statuses) continue;
    if (statuses.activeEffects.some((eff) => eff.auraAnchor?.anchorEntityId === changedEntityId)) {
      candidateIds.add(eid);
    }
  }

  for (const targetId of candidateIds) {
    const statuses = getComponent(nextState, targetId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (!statuses || statuses.activeEffects.length === 0) continue;

    let mutated = false;
    const kept: ActiveStatusEffect[] = [];
    const expired: ActiveStatusEffect[] = [];

    for (const eff of statuses.activeEffects) {
      const anchor = eff.auraAnchor;
      if (!anchor) {
        kept.push(eff);
        continue;
      }
      const satisfied = isStatusAuraAnchorSatisfied(nextState, targetId, anchor);
      if (satisfied) {
        if (anchor.exitCountdownRemaining !== undefined) {
          const { exitCountdownRemaining: _cleared, ...restAnchor } = anchor;
          kept.push({ ...eff, auraAnchor: restAnchor });
          mutated = true;
        } else {
          kept.push(eff);
        }
        continue;
      }

      if (anchor.lingerRoundsOnExit <= 0) {
        expired.push(eff);
        mutated = true;
        continue;
      }

      if (anchor.exitCountdownRemaining === undefined) {
        kept.push({
          ...eff,
          auraAnchor: {
            ...anchor,
            exitCountdownRemaining: anchor.lingerRoundsOnExit
          }
        });
        mutated = true;
      } else {
        kept.push(eff);
      }
    }

    if (!mutated) continue;

    const nextHistory =
      expired.length > 0
        ? appendExpiredStatusHistory(statuses.expiredHistory, expired, nextState.globalTurn || 0, 'aura_exited')
        : (statuses.expiredHistory ?? []);
    nextState = commitStatusEffectsComponent(nextState, targetId, kept, nextHistory);
    if (expired.length > 0) {
      if (isPlayerEntity(nextState, targetId)) {
        for (const ex of expired) {
          nextState = addMessage(nextState, buildExpiryMessage(nextState, ex), MessageLogCategory.System);
        }
      }
      nextState = notifyExpiredStatusEffects(nextState, targetId, expired);
    }
  }

  return nextState;
}
