/**
 * @file Leaf healing helpers coordinating D&D 3.5e HP restoration with toggleable
 * Delayed Damage Buffer priority (`hp_first` vs `buffer_first`) and active Martial Stance on-hit heals.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { applyHealingWithDelayedBuffer } from '../../../systems/delayed_damage.system.ts';
import {
  ComponentType,
  type DelayedDamageHealPriority,
  type FighterComponent,
  type PositionComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ManeuverDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/**
 * Resolves the actor's active Steely Resolve healing split preference
 * (`'hp_first'` by default, or `'buffer_first'` when toggled in `TacticalDoctrineComponent`).
 */
export function resolveSteelyResolveHealPriority(state: GameState, actorId: EntityId): DelayedDamageHealPriority {
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const active = doctrine?.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupSteelyResolveHeal];
  return active === DND35E_MANEUVER_KEY.HealPriorityBufferFirst
    ? DND35E_MANEUVER_KEY.HealPriorityBufferFirst
    : DND35E_MANEUVER_KEY.HealPriorityHpFirst;
}

/**
 * Applies healing to `targetId`, splitting between HP and any active `DelayedDamageBuffer` according
 * to the actor's toggleable priority (`hp_first` vs `buffer_first`), reducing nonlethal damage cleanly,
 * and emitting floating combat text.
 */
export function applyDnD35eHealingToActor(
  state: GameState,
  targetId: EntityId,
  amount: number,
  maxHpOverride?: number
): { readonly state: GameState; readonly hpRestored: number; readonly bufferReduced: number } {
  if (amount <= 0) return { state, hpRestored: 0, bufferReduced: 0 };
  const fighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return { state, hpRestored: 0, bufferReduced: 0 };

  const dag = maxHpOverride === undefined ? evaluateDnD35eEntityDAG(state, targetId) : undefined;
  const effectiveMaxHp = Math.max(fighter.maxHp, maxHpOverride ?? dag?.dagResult.maxHp ?? fighter.maxHp);
  const priority = resolveSteelyResolveHealPriority(state, targetId);
  const splitRes = applyHealingWithDelayedBuffer(state, targetId, amount, effectiveMaxHp, priority);
  let nextState = splitRes.state;

  const targetDnd = getDnD35EntityData(nextState, targetId);
  if (targetDnd.nonlethalDamage > 0) {
    const reducedNonlethal = Math.min(targetDnd.nonlethalDamage, amount);
    nextState = setDnD35EntityData(nextState, targetId, {
      ...targetDnd,
      nonlethalDamage: targetDnd.nonlethalDamage - reducedNonlethal
    });
  }

  if (splitRes.hpRestored > 0) {
    nextState = addFloatingText(nextState, targetId, `+${splitRes.hpRestored}`, '#4ade80');
  }
  if (splitRes.bufferReduced > 0) {
    nextState = addFloatingText(nextState, targetId, `-${splitRes.bufferReduced} Delay`, '#fbbf24');
  }

  return { state: nextState, hpRestored: splitRes.hpRestored, bufferReduced: splitRes.bufferReduced };
}

/**
 * Resolves the actor's currently active Martial Stance definition (`activeStanceGroups['martial_stance']`),
 * if any.
 */
export function resolveActiveMartialStanceDefinition(
  state: GameState,
  actorId: EntityId,
  sysContent: DnD35SystemContent | undefined
): DnD35ManeuverDefinition | undefined {
  if (!sysContent?.maneuvers) return undefined;
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const stanceId = doctrine?.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupMartial];
  if (!stanceId) return undefined;
  const mDef = sysContent.maneuvers[stanceId];
  return mDef?.maneuverType === 'stance' ? mDef : undefined;
}

/**
 * Selects self or nearest/most-injured non-hostile ally within `rangeFt` for on-hit maneuver healing.
 */
export function selectBestHealingRecipient(
  state: GameState,
  attackerId: EntityId,
  rangeFt: number,
  targetScope: 'self' | 'self_or_ally',
  preferredRecipientId?: EntityId
): EntityId | undefined {
  if (targetScope === 'self') return attackerId;
  const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const candidates: Array<{ readonly id: EntityId; readonly deficit: number }> = [];

  for (const candId of state.entities) {
    const f = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!f || f.hp <= 0) continue;
    if (candId !== attackerId && isHostile(state, attackerId, candId)) continue;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (attackerPos && candPos) {
      const distFt = measureDnD35Distance3DFt(
        attackerPos.x,
        attackerPos.y,
        attackerPos.z ?? 0,
        candPos.x,
        candPos.y,
        candPos.z ?? 0
      );
      if (distFt > rangeFt) continue;
    }
    if (preferredRecipientId !== undefined && candId === preferredRecipientId) {
      return candId;
    }
    const buf = getComponent(state, candId, ComponentType.DelayedDamageBuffer) as
      { readonly bufferedAmount?: number } | undefined;
    const deficit = Math.max(0, f.maxHp - f.hp) + (buf?.bufferedAmount ?? 0);
    candidates.push({ id: candId, deficit });
  }

  if (candidates.length === 0) return attackerId;
  candidates.sort((a, b) => b.deficit - a.deficit);
  return candidates[0]!.id;
}

/**
 * Resolves passive on-hit healing triggered by an active Martial Stance (such as *Martial Spirit*)
 * when `attackerId` scores a successful melee hit.
 */
export function resolveActiveMartialStanceOnHitHeal(
  state: GameState,
  attackerId: EntityId,
  sysContent: DnD35SystemContent | undefined,
  preferredRecipientId?: EntityId
): { readonly state: GameState; readonly riderText: string } {
  const stanceDef = resolveActiveMartialStanceDefinition(state, attackerId, sysContent);
  const onHitHeal = stanceDef?.stanceProfile?.onMeleeHitHeal;
  if (!stanceDef || !onHitHeal) return { state, riderText: '' };

  const recipientId = selectBestHealingRecipient(
    state,
    attackerId,
    onHitHeal.rangeFt,
    onHitHeal.targetScope,
    preferredRecipientId
  );
  if (recipientId === undefined) return { state, riderText: '' };

  const healRes = applyDnD35eHealingToActor(state, recipientId, onHitHeal.flatBonus);
  if (healRes.hpRestored <= 0 && healRes.bufferReduced <= 0) {
    return { state: healRes.state, riderText: '' };
  }
  const recipientName = resolveEntityDisplayName(healRes.state, recipientId, 'ally');
  return {
    state: healRes.state,
    riderText: ` [${stanceDef.name}: ${recipientName} +${onHitHeal.flatBonus} HP]`
  };
}
