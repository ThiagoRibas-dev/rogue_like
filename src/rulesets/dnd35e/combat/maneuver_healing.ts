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
import { resolveActiveStanceInGroup } from '../../../systems/stance.system.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from '../../../systems/status-effect.system.ts';
import { removeStatusEffect } from '../../../systems/status/status_mutation_helpers.ts';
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
import { buildAlignmentRelationalTags } from '../semantic_tags_context.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import {
  getDnD35SystemContent,
  type DnD35ManeuverDefinition,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { DND35E_DEATH_HP_THRESHOLD } from './damage_vitality.ts';
import { resolveActiveMartialStanceDefinitions } from './maneuver_stance_helpers.ts';

export { resolveActiveMartialStanceDefinitions } from './maneuver_stance_helpers.ts';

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
  const active = resolveActiveStanceInGroup(doctrine, DND35E_MANEUVER_KEY.StanceGroupSteelyResolveHeal);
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

  const fighterAfter = getComponent(nextState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  const statusesAfterHeal = getComponent(nextState, targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (statusesAfterHeal && statusesAfterHeal.activeEffects.length > 0) {
    const reachedFullHp = fighterAfter !== undefined && fighterAfter.hp >= effectiveMaxHp;
    const clearIds = statusesAfterHeal.activeEffects
      .filter((e) => {
        if (reachedFullHp && e.clearOnFullHp === true) return true;
        if (splitRes.hpRestored <= 0) return false;
        const statusDef = nextState.campaign?.status?.[e.baseStatusId ?? e.effectId];
        return (
          e.grantedTags?.includes('effect:clears_on_heal') === true ||
          statusDef?.tags?.includes('effect:clears_on_heal') === true
        );
      })
      .map((e) => e.effectId);
    for (const effectId of clearIds) {
      nextState = removeStatusEffect(nextState, targetId, effectId);
    }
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
 * Collects all living non-hostile actors (including self) within `rangeFt` for AoE maneuver heals.
 */
export function selectAllHealingRecipients(
  state: GameState,
  attackerId: EntityId,
  rangeFt: number
): ReadonlyArray<EntityId> {
  const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const recipients: EntityId[] = [];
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
    recipients.push(candId);
  }
  return recipients;
}

/**
 * Selects self or nearest/most-injured non-hostile ally within `rangeFt` for on-hit maneuver healing.
 */
export function selectBestHealingRecipient(
  state: GameState,
  attackerId: EntityId,
  rangeFt: number,
  targetScope: 'self' | 'self_or_ally' | 'all_allies',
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
 * Resolves passive on-hit healing triggered by an active Martial Stance (such as *Martial Spirit*
 * or *Aura of Triumph*) when `attackerId` scores a successful melee hit.
 */
export function resolveActiveMartialStanceOnHitHeal(
  state: GameState,
  attackerId: EntityId,
  sysContent: DnD35SystemContent | undefined,
  preferredRecipientId?: EntityId,
  targetContext?: {
    readonly defenderId?: EntityId | undefined;
    readonly defenderSelfTags?: ReadonlyArray<string> | undefined;
    readonly attackerSelfTags?: ReadonlyArray<string> | undefined;
  }
): { readonly state: GameState; readonly riderText: string } {
  const atkPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const sources: Array<{ readonly bearerId: EntityId; readonly stanceDef: DnD35ManeuverDefinition }> = [];
  for (const stanceDef of resolveActiveMartialStanceDefinitions(state, attackerId, sysContent)) {
    if (stanceDef.stanceProfile?.onMeleeHitHeal) {
      sources.push({ bearerId: attackerId, stanceDef });
    }
  }
  if (sysContent && atkPos) {
    for (const candId of state.entities) {
      if (candId === attackerId || isHostile(state, attackerId, candId)) continue;
      if (getComponent(state, candId, ComponentType.Death) !== undefined) continue;
      const f = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
      const pos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
      if (!f || f.hp <= 0 || !pos) continue;
      const distFt = measureDnD35Distance3DFt(atkPos.x, atkPos.y, atkPos.z ?? 0, pos.x, pos.y, pos.z ?? 0);
      for (const stanceDef of resolveActiveMartialStanceDefinitions(state, candId, sysContent)) {
        const sharedRadius = stanceDef.stanceProfile?.onMeleeHitHeal?.sharedWithAlliesWithinFt;
        if (sharedRadius !== undefined && distFt <= sharedRadius) {
          sources.push({ bearerId: candId, stanceDef });
        }
      }
    }
  }
  if (sources.length === 0) return { state, riderText: '' };

  let nextState = state;
  const riderParts: string[] = [];
  for (const { bearerId, stanceDef } of sources) {
    const onHitHeal = stanceDef.stanceProfile?.onMeleeHitHeal;
    if (!onHitHeal) continue;

    if (onHitHeal.targetCondition) {
      const defId = targetContext?.defenderId;
      const attackerDnd = getDnD35EntityData(nextState, attackerId);
      const defenderDnd = defId !== undefined ? getDnD35EntityData(nextState, defId) : undefined;
      const relationTags = defenderDnd ? buildAlignmentRelationalTags(attackerDnd, defenderDnd) : [];
      const evalTargetTags = [...(targetContext?.defenderSelfTags ?? []), ...relationTags];
      if (
        !matchesEntityTagCondition(
          onHitHeal.targetCondition,
          evalTargetTags,
          relationTags,
          targetContext?.attackerSelfTags
        )
      ) {
        continue;
      }
    }

    const recipients: ReadonlyArray<EntityId> =
      onHitHeal.sharedWithAlliesWithinFt !== undefined
        ? bearerId === attackerId
          ? selectAllHealingRecipients(nextState, bearerId, onHitHeal.sharedWithAlliesWithinFt)
          : [bearerId, attackerId]
        : (() => {
            const best = selectBestHealingRecipient(
              nextState,
              bearerId,
              onHitHeal.rangeFt,
              onHitHeal.targetScope,
              preferredRecipientId
            );
            return best !== undefined ? [best] : [];
          })();

    for (const recipientId of recipients) {
      const healRes = applyDnD35eHealingToActor(nextState, recipientId, onHitHeal.flatBonus);
      nextState = healRes.state;
      if (healRes.hpRestored <= 0 && healRes.bufferReduced <= 0) continue;
      const recipientName = resolveEntityDisplayName(nextState, recipientId, 'ally');
      riderParts.push(` [${stanceDef.name}: ${recipientName} +${onHitHeal.flatBonus} HP]`);
    }
  }

  return {
    state: nextState,
    riderText: riderParts.join('')
  };
}
