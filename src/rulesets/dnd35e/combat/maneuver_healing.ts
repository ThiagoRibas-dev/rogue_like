/**
 * @file Leaf healing helpers coordinating D&D 3.5e HP restoration with toggleable
 * Delayed Damage Buffer priority (`hp_first` vs `buffer_first`) and active Martial Stance on-hit heals.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { applyHealingWithDelayedBuffer } from '../../../systems/delayed_damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DelayedDamageHealPriority,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { syncDnD35eVitalityAfterHpChange } from '../cartridge/dnd35e_downed_state.ts';
import { DND35E_MANEUVER_KEY, DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import {
  getDnD35SystemContent,
  type DnD35ManeuverDefinition,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { DND35E_DEATH_HP_THRESHOLD } from './damage_vitality.ts';

/** Options controlling healing provenance, subschool denial, and dead-state handling. */
export interface ApplyDnD35HealingOptions {
  readonly maxHpOverride?: number | undefined;
  readonly sourceKind?:
    'spell' | 'psionic' | 'pool' | 'natural_rest' | 'fast_healing' | 'maneuver' | 'item' | 'class_ability' | undefined;
  readonly spellSubschool?: string | undefined;
  readonly casterLevel?: number | undefined;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly allowHealDead?: boolean | undefined;
}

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
 * Applies healing to `targetId`, enforcing dead-state refusal and `deny_healing_subschool` overrides
 * (such as *Improved Fortification* blocking Conjuration [Healing] spells while permitting Repair or natural rest),
 * splitting between HP and any active `DelayedDamageBuffer` according to priority, reducing nonlethal damage cleanly,
 * and emitting floating combat text.
 */
export function applyDnD35eHealingToActor(
  state: GameState,
  targetId: EntityId,
  amount: number,
  optionsOrMaxHp?: number | ApplyDnD35HealingOptions
): {
  readonly state: GameState;
  readonly hpRestored: number;
  readonly bufferReduced: number;
  readonly deniedByRule?: string | undefined;
} {
  if (amount <= 0) return { state, hpRestored: 0, bufferReduced: 0 };
  const fighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return { state, hpRestored: 0, bufferReduced: 0 };

  const opts: ApplyDnD35HealingOptions =
    typeof optionsOrMaxHp === 'number' ? { maxHpOverride: optionsOrMaxHp } : (optionsOrMaxHp ?? {});

  const dag = evaluateDnD35eEntityDAG(state, targetId);
  const targetDnd = dag?.dndData ?? getDnD35EntityData(state, targetId);

  if (opts.allowHealDead !== true) {
    const deathComp = getComponent(state, targetId, ComponentType.Death);
    const suppressDeathThreshold =
      dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SuppressHpDeathThreshold && r.value === true) ??
      false;
    const deathThreshold = dag?.dagResult.deathHpThreshold ?? DND35E_DEATH_HP_THRESHOLD;
    const isConNull = targetDnd.abilityScores.con.base === null;
    const isDeadHp = isConNull ? fighter.hp <= 0 : fighter.hp <= deathThreshold;
    if (deathComp !== undefined || (!suppressDeathThreshold && isDeadHp)) {
      return { state, hpRestored: 0, bufferReduced: 0 };
    }
  }

  if (opts.spellSubschool !== undefined && opts.allowHealDead !== true) {
    const normalizedSubschool = opts.spellSubschool.trim().toLowerCase();
    const deniedRule = (dag?.ruleOverrides ?? []).find(
      (ro) =>
        ro.ruleKey === DND35E_RULE_KEY.DenyHealingSubschool &&
        String(ro.value).trim().toLowerCase() === normalizedSubschool &&
        (ro.condition === undefined ||
          matchesEntityTagCondition(ro.condition, undefined, opts.effectTags, dag?.selfTags))
    );
    if (deniedRule) {
      const targetName = resolveEntityDisplayName(state, targetId, 'Creature');
      const blockedState = addMessage(
        state,
        `${targetName} cannot be healed by ${opts.spellSubschool} effects.`,
        MessageLogCategory.System
      );
      return {
        state: blockedState,
        hpRestored: 0,
        bufferReduced: 0,
        deniedByRule: DND35E_RULE_KEY.DenyHealingSubschool
      };
    }

    if (opts.sourceKind === 'spell' && normalizedSubschool === 'healing') {
      const statuses = getComponent(state, targetId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
      if (statuses && statuses.activeEffects.length > 0) {
        const sysContent = getDnD35SystemContent(state.campaign);
        const suspended = collectSuspendedStatusSets(statuses.activeEffects);
        for (const eff of statuses.activeEffects) {
          const prog = eff.progressionState;
          if (!prog || prog.stage === 'recovered') continue;
          const statusDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
          if (isStatusEffectSuspended(eff, statusDef, suspended)) continue;
          const affDef = sysContent?.diseases?.[prog.payloadId] ?? sysContent?.poisons?.[prog.payloadId];
          const requiredLocks = affDef?.cureRequirements.requiredLockTagsFirst ?? [];
          const activeLocks = prog.lockedByTags ?? [];
          if (requiredLocks.length > 0 && activeLocks.length === 0) continue;
          const gateDc = affDef?.cureRequirements.healingCasterLevelCheckDc;
          if (gateDc !== undefined && gateDc > 0) {
            const cl = opts.casterLevel ?? 1;
            const clRoll = evaluateDiceExpression('1d20').total;
            if (clRoll + cl < gateDc) {
              const targetName = resolveEntityDisplayName(state, targetId, 'Creature');
              const affLabel = eff.displayName ?? affDef?.name ?? prog.payloadId;
              const blockedState = addMessage(
                state,
                `${affLabel} blocks healing on ${targetName} (CL check ${clRoll} + ${cl} vs DC ${gateDc})!`,
                MessageLogCategory.System
              );
              return {
                state: blockedState,
                hpRestored: 0,
                bufferReduced: 0,
                deniedByRule: DND35E_RULE_KEY.PreventMagicalAbilityHealing
              };
            }
          }
        }
      }
    }
  }

  const effectiveMaxHp = Math.max(fighter.maxHp, opts.maxHpOverride ?? dag?.dagResult.maxHp ?? fighter.maxHp);
  const priority = resolveSteelyResolveHealPriority(state, targetId);
  const splitRes = applyHealingWithDelayedBuffer(state, targetId, amount, effectiveMaxHp, priority);
  let nextState = splitRes.state;

  const postSplitDnd = getDnD35EntityData(nextState, targetId);
  if (postSplitDnd.nonlethalDamage > 0) {
    const reducedNonlethal = Math.min(postSplitDnd.nonlethalDamage, amount);
    nextState = setDnD35EntityData(nextState, targetId, {
      ...postSplitDnd,
      nonlethalDamage: postSplitDnd.nonlethalDamage - reducedNonlethal
    });
  }

  if (splitRes.hpRestored > 0 || postSplitDnd.nonlethalDamage > 0) {
    nextState = syncDnD35eVitalityAfterHpChange(nextState, targetId);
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
