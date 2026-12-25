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
import { isStatusAuraAnchorSatisfied } from './status_aura_anchor.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended,
  resolveActorConditionSemantics
} from './status_condition_semantics.ts';
import {
  appendExpiredStatusHistory,
  buildExpiryMessage,
  commitStatusEffectsComponent,
  getNextStatusProgressionJumpCap,
  hasPerTurnStatusActivity,
  notifyExpiredStatusEffects,
  pruneStatusEffectsMissingRequiredStance,
  resolveStatusDefForEffect
} from './status_mutation_helpers.ts';

function resolveProgressionStageEffects(
  state: GameState,
  entityId: EntityId,
  dueEffects: ReadonlyArray<ActiveStatusEffect>
): GameState {
  if (dueEffects.length === 0) return state;
  const ruleset = getActiveRuleset(state);
  let nextState = state;
  const isPlayer = isPlayerEntity(nextState, entityId);

  for (const due of dueEffects) {
    const def = resolveStatusDefForEffect(nextState, due);
    const prevCheckTurn = due.progressionState?.lastCheckTurn;
    let outcome: 'continue' | 'resolved_cured' | 'resisted_stay' = 'continue';
    let nextProg = due.progressionState;
    let additionalDuration = 0;
    let interruptReason: string | undefined;

    if (ruleset.resolveStatusProgressionStage) {
      const stageRes = ruleset.resolveStatusProgressionStage(nextState, entityId, due, def);
      nextState = stageRes.state;
      outcome = stageRes.outcome;
      nextProg = stageRes.nextProgressionState ?? due.progressionState;
      additionalDuration = stageRes.additionalDurationTurns ?? 0;
      interruptReason = stageRes.interruptReason;
    } else if (due.progressionState) {
      nextProg = {
        ...due.progressionState,
        stage: 'recovered',
        turnsUntilNextCheck: 0,
        lastCheckTurn: nextState.globalTurn || prevCheckTurn || 0
      };
      outcome = 'resolved_cured';
    }

    const latestStatuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (!latestStatuses) continue;
    const idx = latestStatuses.activeEffects.findIndex((e) => e.effectId === due.effectId);
    if (idx < 0) continue;

    if (outcome === 'resolved_cured') {
      const resolvedEffect = latestStatuses.activeEffects[idx]!;
      const kept = latestStatuses.activeEffects.filter((_, i) => i !== idx);
      const expiryReason = interruptReason !== undefined ? 'secondary_resolved' : 'cured';
      const nextHistory = appendExpiredStatusHistory(
        latestStatuses.expiredHistory,
        [resolvedEffect],
        nextState.globalTurn || 0,
        expiryReason,
        interruptReason
      );
      nextState = commitStatusEffectsComponent(nextState, entityId, kept, nextHistory);
      nextState = notifyExpiredStatusEffects(nextState, entityId, [resolvedEffect]);
      if (isPlayer && interruptReason === undefined) {
        const label = resolvedEffect.displayName ?? def?.name ?? resolvedEffect.effectId;
        nextState = addMessage(nextState, `You recover from ${label}.`, MessageLogCategory.System);
      }
    } else if (nextProg !== undefined) {
      const { lastInterruptReason: _prevInterrupt, ...progWithoutInterrupt } = nextProg;
      const stampedProg =
        interruptReason !== undefined
          ? { ...progWithoutInterrupt, lastInterruptReason: interruptReason }
          : progWithoutInterrupt;
      const cur = latestStatuses.activeEffects[idx]!;
      const nextDuration =
        cur.isPermanent === true || additionalDuration <= 0
          ? cur.duration
          : Math.max(cur.duration, cur.duration + additionalDuration);
      const updatedEffects = latestStatuses.activeEffects.map((e, i) =>
        i === idx ? { ...e, duration: nextDuration, progressionState: stampedProg } : e
      );
      nextState = commitStatusEffectsComponent(
        nextState,
        entityId,
        updatedEffects,
        latestStatuses.expiredHistory ?? []
      );
    }
  }

  return nextState;
}

function isSightAnchorVisible(state: Readonly<GameState>, observerId: EntityId, anchorId: EntityId): boolean {
  const anchorFighter = getComponent(state, anchorId, ComponentType.Fighter);
  if (!anchorFighter || anchorFighter.hp <= 0) return false;

  const observerPos = getComponent(state, observerId, ComponentType.Position);
  const anchorPos = getComponent(state, anchorId, ComponentType.Position);
  if (!observerPos || !anchorPos) return false;

  if (resolveActorConditionSemantics(state, anchorId).grantsInvisibility) {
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
  const auraExpiredEffects: ActiveStatusEffect[] = [];
  const secondaryResolvedEffects: ActiveStatusEffect[] = [];
  const dueProgressionEffects: ActiveStatusEffect[] = [];
  let damageTaken = 0;
  let secondaryDamageTaken = 0;
  let healthGained = 0;

  const isPlayer = isPlayerEntity(nextState, entityId);
  const name = resolveEntityDisplayName(nextState, entityId, 'Someone');

  let xpToGrant: { source: EntityId; amount: number } | null = null;
  let damageInteraction: InteractionChain | undefined;
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);

  for (const active of statuses.activeEffects) {
    const def = resolveStatusDefForEffect(nextState, active);
    if (isStatusEffectSuspended(active, def, suspended)) {
      nextActiveEffects.push(active);
      continue;
    }
    let nextElapsed = active.elapsedTurns ?? 0;
    let nextSecondaryResolved = active.secondaryResolved === true;
    let nextProgressionState = active.progressionState;
    let progDueThisTurn = false;
    const statusEffectFrame = {
      kind: 'effect' as const,
      effectId: active.baseStatusId ?? active.effectId,
      effectKind: 'status' as const
    };
    const activeChain =
      active.interaction !== undefined
        ? appendInteractionFrame(active.interaction, statusEffectFrame)
        : active.sourceEntityId !== undefined
          ? createInteractionChain(active.sourceEntityId, [statusEffectFrame])
          : undefined;

    if (def && !nextProgressionState) {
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

      if (def.secondaryTriggerAfterTurns !== undefined && !nextSecondaryResolved && !nextProgressionState) {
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

    if (nextProgressionState && nextProgressionState.stage !== 'recovered') {
      const nextCheckTurns = Math.max(0, nextProgressionState.turnsUntilNextCheck - 1);
      nextProgressionState = {
        ...nextProgressionState,
        turnsUntilNextCheck: nextCheckTurns
      };
      if (nextCheckTurns === 0) {
        progDueThisTurn = true;
      }
    }

    const updatedActiveBase: ActiveStatusEffect = {
      ...active,
      ...(def?.secondaryTriggerAfterTurns !== undefined && !active.progressionState
        ? { elapsedTurns: nextElapsed, secondaryResolved: nextSecondaryResolved }
        : {}),
      ...(nextProgressionState !== undefined ? { progressionState: nextProgressionState } : {})
    };

    if (active.auraAnchor !== undefined) {
      const anchor = active.auraAnchor;
      const satisfied = isStatusAuraAnchorSatisfied(nextState, entityId, anchor);
      if (satisfied) {
        const { exitCountdownRemaining: _cleared, ...restAnchor } = anchor;
        const pushed: ActiveStatusEffect = { ...updatedActiveBase, auraAnchor: restAnchor };
        nextActiveEffects.push(pushed);
        if (progDueThisTurn) dueProgressionEffects.push(pushed);
      } else if (anchor.lingerRoundsOnExit <= 0) {
        auraExpiredEffects.push(active);
        if (isPlayer) {
          nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
        }
      } else {
        const countdown = anchor.exitCountdownRemaining ?? anchor.lingerRoundsOnExit;
        if (countdown > 1) {
          const pushed: ActiveStatusEffect = {
            ...updatedActiveBase,
            auraAnchor: { ...anchor, exitCountdownRemaining: countdown - 1 }
          };
          nextActiveEffects.push(pushed);
          if (progDueThisTurn) dueProgressionEffects.push(pushed);
        } else {
          auraExpiredEffects.push(active);
          if (isPlayer) {
            nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
          }
        }
      }
    } else if (active.sightAnchoredToEntityId !== undefined) {
      const seen = isSightAnchorVisible(nextState, entityId, active.sightAnchoredToEntityId);
      if (seen) {
        const { sightLostRemainingRounds: _cleared, ...restActive } = updatedActiveBase;
        nextActiveEffects.push(restActive);
        if (progDueThisTurn) dueProgressionEffects.push(restActive);
      } else {
        const countdown = active.sightLostRemainingRounds ?? active.afterSightLostRounds ?? active.duration;
        if (countdown > 1) {
          const pushed = { ...updatedActiveBase, sightLostRemainingRounds: countdown - 1 };
          nextActiveEffects.push(pushed);
          if (progDueThisTurn) dueProgressionEffects.push(pushed);
        } else {
          expiredEffects.push(active);
          if (isPlayer) {
            nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
          }
        }
      }
    } else if (active.isPermanent === true) {
      nextActiveEffects.push(updatedActiveBase);
      if (progDueThisTurn) dueProgressionEffects.push(updatedActiveBase);
    } else if (active.duration > 1 || progDueThisTurn) {
      const nextDur = active.duration > 1 ? active.duration - 1 : 1;
      const pushed = { ...updatedActiveBase, duration: nextDur };
      nextActiveEffects.push(pushed);
      if (progDueThisTurn) dueProgressionEffects.push(pushed);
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
  if (auraExpiredEffects.length > 0) {
    nextHistory = appendExpiredStatusHistory(nextHistory, auraExpiredEffects, nextState.globalTurn || 0, 'aura_exited');
  }
  const allExpired = auraExpiredEffects.length > 0 ? [...expiredEffects, ...auraExpiredEffects] : expiredEffects;
  nextState = commitStatusEffectsComponent(nextState, entityId, nextActiveEffects, nextHistory);
  nextState = notifyExpiredStatusEffects(nextState, entityId, allExpired);
  nextState = resolveProgressionStageEffects(nextState, entityId, dueProgressionEffects);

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
    const progressionJumpCap = getNextStatusProgressionJumpCap(nextState, entityId);
    if (progressionJumpCap !== undefined && progressionJumpCap < step) {
      step = Math.max(1, progressionJumpCap);
    }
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
        step = Math.min(step, shortestSuspendingWard);
      }
    }

    const isPlayer = isPlayerEntity(nextState, entityId);
    const nextActiveEffects: ActiveStatusEffect[] = [];
    const expiredEffects: ActiveStatusEffect[] = [];
    const dueProgressionEffects: ActiveStatusEffect[] = [];
    const secondaryResolvedEffects: ActiveStatusEffect[] = [];
    let secondaryDamageTaken = 0;

    for (const active of statuses.activeEffects) {
      const def = resolveStatusDefForEffect(nextState, active);
      if (isStatusEffectSuspended(active, def, suspended)) {
        nextActiveEffects.push(active);
        continue;
      }

      let nextProg = active.progressionState;
      let progDue = false;
      if (nextProg && nextProg.stage !== 'recovered') {
        const nextTurns = Math.max(0, nextProg.turnsUntilNextCheck - step);
        nextProg = { ...nextProg, turnsUntilNextCheck: nextTurns };
        if (nextTurns === 0) progDue = true;
      }

      let nextElapsed = active.elapsedTurns ?? 0;
      let nextSecondaryResolved = active.secondaryResolved === true;
      if (def?.secondaryTriggerAfterTurns !== undefined && !nextSecondaryResolved && !nextProg) {
        nextElapsed += step;
        if (nextElapsed >= def.secondaryTriggerAfterTurns) {
          nextSecondaryResolved = true;
          secondaryResolvedEffects.push(active);
          const stageRes = evaluateStatusSecondaryStageTick(nextState, entityId, active, def);
          nextState = stageRes.state;
          if (stageRes.damage > 0) secondaryDamageTaken += stageRes.damage;
        }
      }

      const updatedBase: ActiveStatusEffect = {
        ...active,
        ...(def?.secondaryTriggerAfterTurns !== undefined && !active.progressionState
          ? { elapsedTurns: nextElapsed, secondaryResolved: nextSecondaryResolved }
          : {}),
        ...(nextProg !== undefined ? { progressionState: nextProg } : {})
      };

      if (active.isPermanent === true) {
        nextActiveEffects.push(updatedBase);
        if (progDue) dueProgressionEffects.push(updatedBase);
        continue;
      }

      const nextDuration = active.duration - step;
      if (nextDuration > 0 || progDue) {
        const pushed = { ...updatedBase, duration: Math.max(1, nextDuration) };
        nextActiveEffects.push(pushed);
        if (progDue) dueProgressionEffects.push(pushed);
      } else {
        expiredEffects.push(active);
        if (isPlayer) {
          nextState = addMessage(nextState, buildExpiryMessage(nextState, active), MessageLogCategory.System);
        }
      }
    }

    if (secondaryDamageTaken > 0) {
      const fighter = getComponent(nextState, entityId, ComponentType.Fighter);
      if (fighter && getComponent(nextState, entityId, ComponentType.GodMode) === undefined) {
        const existingDamageComp = getComponent(nextState, entityId, ComponentType.Damage) as
          DamageComponent | undefined;
        const dmgInst: DamageInstance = {
          amount: secondaryDamageTaken,
          tags: ['status_effect', 'dot', CONSOLE_DAMAGE_TAG.SecondaryStatus]
        };
        nextState = addComponent(nextState, entityId, {
          type: ComponentType.Damage,
          instances: existingDamageComp ? [...existingDamageComp.instances, dmgInst] : [dmgInst]
        });
      }
    }

    let nextHistory = statuses.expiredHistory ?? [];
    if (secondaryResolvedEffects.length > 0) {
      nextHistory = appendExpiredStatusHistory(
        nextHistory,
        secondaryResolvedEffects,
        nextState.globalTurn || 0,
        'secondary_resolved'
      );
    }
    nextHistory = appendExpiredStatusHistory(nextHistory, expiredEffects, nextState.globalTurn || 0, 'duration');
    nextState = commitStatusEffectsComponent(nextState, entityId, nextActiveEffects, nextHistory);
    nextState = notifyExpiredStatusEffects(nextState, entityId, expiredEffects);
    nextState = resolveProgressionStageEffects(nextState, entityId, dueProgressionEffects);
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
