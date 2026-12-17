import { CONSOLE_DAMAGE_TAG, parseSuspendStatusKey } from '../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { has3DLineOfSight } from '../../map/fov_3d.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type DamageComponent,
  type DamageInstance,
  type FighterComponent,
  type InteractionChain,
  type StatusEffectsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { getEffectiveStats } from '../../utils/stats.ts';
import { appendInteractionFrame, createInteractionChain } from '../interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { evaluateStatusSecondaryStageTick } from './status_apply.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from './status_condition_semantics.ts';
import {
  appendExpiredStatusHistory,
  buildExpiryMessage,
  commitStatusEffectsComponent,
  hasPerTurnStatusActivity,
  notifyExpiredStatusEffects,
  pruneStatusEffectsMissingRequiredStance
} from './status_mutation_helpers.ts';

function isSightAnchorVisible(state: Readonly<GameState>, observerId: EntityId, anchorId: EntityId): boolean {
  const anchorFighter = getComponent(state, anchorId, ComponentType.Fighter);
  if (!anchorFighter || anchorFighter.hp <= 0) return false;

  const observerPos = getComponent(state, observerId, ComponentType.Position);
  const anchorPos = getComponent(state, anchorId, ComponentType.Position);
  if (!observerPos || !anchorPos) return false;

  const anchorStatuses = getComponent(state, anchorId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (
    anchorStatuses?.activeEffects.some(
      (e) =>
        e.effectId === 'invisible' ||
        e.effectId === 'invisible_active' ||
        e.grantedTags?.includes('condition:invisible') ||
        e.grantedTags?.includes('trait:invisible')
    )
  ) {
    return false;
  }
  const anchorTags = getComponent(state, anchorId, ComponentType.Tags)?.tags ?? [];
  if (anchorTags.includes('condition:invisible') || anchorTags.includes('trait:invisible')) {
    return false;
  }
  const rulesetTags = getActiveRuleset(state as GameState).projectActorSemanticTags?.(state, anchorId) ?? [];
  if (rulesetTags.includes('condition:invisible') || rulesetTags.includes('trait:invisible')) {
    return false;
  }

  return has3DLineOfSight(
    state,
    observerPos.x,
    observerPos.y,
    observerPos.z ?? 0,
    anchorPos.x,
    anchorPos.y,
    anchorPos.z ?? 0
  );
}

function tickActorStatusEffectsSingleTurn(state: GameState, entityId: EntityId): GameState {
  let nextState = pruneStatusEffectsMissingRequiredStance(state, entityId).state;
  const statuses = getComponent(nextState, entityId, ComponentType.StatusEffects);
  if (!statuses || statuses.activeEffects.length === 0) return nextState;

  const nextActiveEffects: ActiveStatusEffect[] = [];
  const expiredEffects: ActiveStatusEffect[] = [];
  const secondaryResolvedEffects: ActiveStatusEffect[] = [];
  let damageTaken = 0;
  let secondaryDamageTaken = 0;
  let healthGained = 0;

  const isPlayer = isPlayerEntity(nextState, entityId);
  const name = resolveEntityDisplayName(nextState, entityId, 'Someone');

  let xpToGrant: { source: EntityId; amount: number } | null = null;
  let damageInteraction: InteractionChain | undefined;
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);

  for (const active of statuses.activeEffects) {
    const def = nextState.campaign.status[active.effectId];
    if (isStatusEffectSuspended(active, def, suspended)) {
      nextActiveEffects.push(active);
      continue;
    }
    let nextElapsed = active.elapsedTurns ?? 0;
    let nextSecondaryResolved = active.secondaryResolved === true;
    const statusEffectFrame = {
      kind: 'effect' as const,
      effectId: active.effectId,
      effectKind: 'status' as const
    };
    const activeChain =
      active.interaction !== undefined
        ? appendInteractionFrame(active.interaction, statusEffectFrame)
        : active.sourceEntityId !== undefined
          ? createInteractionChain(active.sourceEntityId, [statusEffectFrame])
          : undefined;

    if (def) {
      if (def.perTurnDamage) {
        damageTaken += def.perTurnDamage;
        if (damageInteraction === undefined && activeChain !== undefined) {
          damageInteraction = activeChain;
        }
      }
      if (def.perTurnHeal) healthGained += def.perTurnHeal;

      if (def.perTurnDamage && active.sourceEntityId) {
        const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
        if (fighter && fighter.xpGiven > 0) {
          xpToGrant = { source: active.sourceEntityId, amount: fighter.xpGiven };
        }
      }

      if (def.secondaryTriggerAfterTurns !== undefined && !nextSecondaryResolved) {
        nextElapsed += 1;
        if (nextElapsed >= def.secondaryTriggerAfterTurns) {
          nextSecondaryResolved = true;
          secondaryResolvedEffects.push(active);
          const stageRes = evaluateStatusSecondaryStageTick(nextState, entityId, active, def);
          nextState = stageRes.state;
          if (stageRes.damage > 0) {
            secondaryDamageTaken += stageRes.damage;
            if (damageInteraction === undefined && activeChain !== undefined) {
              damageInteraction = activeChain;
            }
            if (active.sourceEntityId !== undefined && xpToGrant === null) {
              const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
              if (fighter && fighter.xpGiven > 0) {
                xpToGrant = { source: active.sourceEntityId, amount: fighter.xpGiven };
              }
            }
          }
        }
      }
    }

    if (active.sightAnchoredToEntityId !== undefined) {
      const seen = isSightAnchorVisible(nextState, entityId, active.sightAnchoredToEntityId);
      if (seen) {
        const { sightLostRemainingRounds: _cleared, ...restActive } = active;
        nextActiveEffects.push({
          ...restActive,
          ...(def?.secondaryTriggerAfterTurns !== undefined
            ? { elapsedTurns: nextElapsed, secondaryResolved: nextSecondaryResolved }
            : {})
        });
      } else {
        const countdown = active.sightLostRemainingRounds ?? active.afterSightLostRounds ?? active.duration;
        if (countdown > 1) {
          nextActiveEffects.push({
            ...active,
            sightLostRemainingRounds: countdown - 1,
            ...(def?.secondaryTriggerAfterTurns !== undefined
              ? { elapsedTurns: nextElapsed, secondaryResolved: nextSecondaryResolved }
              : {})
          });
        } else {
          expiredEffects.push(active);
          if (isPlayer) {
            nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
          }
        }
      }
    } else if (active.isPermanent === true) {
      nextActiveEffects.push({
        ...active,
        ...(def?.secondaryTriggerAfterTurns !== undefined
          ? { elapsedTurns: nextElapsed, secondaryResolved: nextSecondaryResolved }
          : {})
      });
    } else if (active.duration > 1) {
      nextActiveEffects.push({
        ...active,
        duration: active.duration - 1,
        ...(def?.secondaryTriggerAfterTurns !== undefined
          ? { elapsedTurns: nextElapsed, secondaryResolved: nextSecondaryResolved }
          : {})
      });
    } else {
      expiredEffects.push(active);
      if (isPlayer) {
        nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
      }
    }
  }

  const totalDamageTaken = damageTaken + secondaryDamageTaken;
  const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
  if (fighter && (totalDamageTaken > 0 || healthGained > 0)) {
    const isGod = getComponent(nextState, entityId, ComponentType.GodMode) !== undefined;
    const actualDamage = isGod ? 0 : totalDamageTaken;

    if (healthGained > 0) {
      const stats = getEffectiveStats(nextState, entityId);
      const newHp = Math.min(stats.maxHp, fighter.hp + healthGained);
      const nextFighter: FighterComponent = { ...fighter, hp: newHp };
      nextState = addComponent(nextState, entityId, nextFighter);
    }

    if (actualDamage > 0) {
      nextState = addMessage(nextState, `${name} suffers from afflictions.`, MessageLogCategory.CombatHit);

      const existingDamageComp = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
      const resolvedSourceId = xpToGrant
        ? xpToGrant.source
        : damageInteraction !== undefined
          ? damageInteraction.originatorEntityId
          : undefined;

      const tags: string[] = ['status_effect', 'dot'];
      if (secondaryDamageTaken > 0) {
        tags.push(CONSOLE_DAMAGE_TAG.SecondaryStatus);
      }

      const damageInstance: DamageInstance = {
        amount: actualDamage,
        sourceEntityId: resolvedSourceId,
        tags,
        ...(damageInteraction !== undefined ? { interaction: damageInteraction } : {})
      };

      if (existingDamageComp) {
        nextState = addComponent(nextState, entityId, {
          ...existingDamageComp,
          instances: [...existingDamageComp.instances, damageInstance]
        });
      } else {
        nextState = addComponent(nextState, entityId, {
          type: ComponentType.Damage,
          instances: [damageInstance]
        });
      }
    }
  }

  if (getComponent(nextState, entityId, ComponentType.Fighter)) {
    let nextHistory = statuses.expiredHistory ?? [];
    if (secondaryResolvedEffects.length > 0) {
      nextHistory = appendExpiredStatusHistory(
        nextHistory,
        secondaryResolvedEffects,
        nextState.globalTurn || 0,
        'secondary_resolved'
      );
    }
    if (expiredEffects.length > 0) {
      nextHistory = appendExpiredStatusHistory(nextHistory, expiredEffects, nextState.globalTurn || 0, 'duration');
    }
    nextState = commitStatusEffectsComponent(nextState, entityId, nextActiveEffects, nextHistory);
    nextState = notifyExpiredStatusEffects(nextState, entityId, expiredEffects);
  }

  return nextState;
}

/**
 * Advances active status effects on `entityId` across `turnsElapsed` turns using the
 * canonical status elapsed-stage resolver for per-turn hazards and an $O(k)$ bulk countdown
 * fast path once no per-turn DoT/HoT or unresolved secondary stage remains active.
 */
export function advanceActorStatusEffectsByTurns(
  state: GameState,
  entityId: EntityId,
  turnsElapsed: number
): GameState {
  if (turnsElapsed <= 0) return state;
  let nextState = pruneStatusEffectsMissingRequiredStance(state, entityId).state;
  let remaining = turnsElapsed;

  while (remaining > 0) {
    while (remaining > 0 && hasPerTurnStatusActivity(nextState, entityId)) {
      nextState = tickActorStatusEffectsSingleTurn(nextState, entityId);
      remaining -= 1;
    }

    if (remaining <= 0) return nextState;

    const statuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (!statuses || statuses.activeEffects.length === 0) return nextState;

    const suspended = collectSuspendedStatusSets(statuses.activeEffects);
    let step = remaining;
    if (suspended.tags.size > 0 || suspended.effects.size > 0) {
      let shortestSuspendingWard: number | undefined;
      for (const eff of statuses.activeEffects) {
        if (eff.isPermanent === true) continue;
        if (eff.grantedTags?.some((t) => parseSuspendStatusKey(t) !== undefined)) {
          shortestSuspendingWard =
            shortestSuspendingWard === undefined ? eff.duration : Math.min(shortestSuspendingWard, eff.duration);
        }
      }
      if (shortestSuspendingWard !== undefined && shortestSuspendingWard > 0) {
        step = Math.min(remaining, shortestSuspendingWard);
      }
    }

    const isPlayer = isPlayerEntity(nextState, entityId);
    const nextActiveEffects: ActiveStatusEffect[] = [];
    const expiredEffects: ActiveStatusEffect[] = [];

    for (const active of statuses.activeEffects) {
      const def = nextState.campaign.status[active.effectId];
      if (active.isPermanent === true || isStatusEffectSuspended(active, def, suspended)) {
        nextActiveEffects.push(active);
        continue;
      }
      const nextDuration = active.duration - step;
      if (nextDuration > 0) {
        nextActiveEffects.push({ ...active, duration: nextDuration });
      } else {
        expiredEffects.push(active);
        if (isPlayer) {
          nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
        }
      }
    }

    const nextHistory = appendExpiredStatusHistory(
      statuses.expiredHistory,
      expiredEffects,
      nextState.globalTurn || 0,
      'duration'
    );
    nextState = commitStatusEffectsComponent(nextState, entityId, nextActiveEffects, nextHistory);
    nextState = notifyExpiredStatusEffects(nextState, entityId, expiredEffects);
    remaining -= step;
  }

  return nextState;
}

/**
 * Ticks active status effects on an entity by 1 turn.
 */
export function processStatusEffectsTick(state: GameState, entityId: EntityId): GameState {
  return advanceActorStatusEffectsByTurns(state, entityId, 1);
}
