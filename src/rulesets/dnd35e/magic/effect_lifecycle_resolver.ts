/**
 * @file Declarative Effect Permanence, Dismissal, Charge Refresh & Trigger-Release SPOC (`effect_lifecycle_resolver.ts` — Gap 25).
 * Acyclic resolver shared across spells and psionic powers handling:
 * - Permanent status application & upgrading (`isPermanent: true, duration: -1`)
 * - Creator/bearer manual dismissal (`dismissible === true && sourceEntityId === actorId`)
 * - Anti-recursion `triggerRelease` execution & charge consumption
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect, removeStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  type ActiveStatusEffect,
  type ActiveStatusTriggerRelease,
  ComponentType,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { applyDnD35eHealingToActor } from '../combat/maneuver_healing.ts';
import { DND35E_LIFECYCLE_KEY } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId } from '../types/dnd35e.types.ts';
import type { DnD35EffectLifecycleDescriptor } from '../types/system/effect_system.types.ts';

/** Result of triggering matching `triggerRelease` status effects on an actor. */
export interface TriggerReleaseResult {
  readonly state: GameState;
  readonly triggeredEffectIds: ReadonlyArray<string>;
  readonly spawnedPowerIds: ReadonlyArray<string>;
  readonly spawnedSpellIds: ReadonlyArray<string>;
}

/** Dismisses an active `dismissible` status effect if owned by `actorId`, revoking its `sourcePath` modifiers. */
export function dismissActorEffect(
  state: GameState,
  actorId: EntityId,
  effectId: string
): { readonly state: GameState; readonly dismissed: boolean; readonly reason?: string } {
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const eff = statusComp?.activeEffects.find((e) => e.effectId === effectId);
  if (!eff) return { state, dismissed: false, reason: `Effect "${effectId}" is not active.` };
  if (eff.dismissible !== true) {
    return { state, dismissed: false, reason: `${eff.displayName ?? effectId} is not dismissible.` };
  }
  if (eff.sourceEntityId !== undefined && eff.sourceEntityId !== actorId) {
    return { state, dismissed: false, reason: `Only the creator may dismiss ${eff.displayName ?? effectId}.` };
  }

  let nextState = removeStatusEffect(state, actorId, effectId);
  if (eff.sourcePath) {
    const dnd = getDnD35EntityData(nextState, actorId);
    nextState = setDnD35EntityData(nextState, actorId, {
      ...dnd,
      statModifiers: revokeModifiersByPathPrefix(dnd.statModifiers ?? [], eff.sourcePath)
    });
  }
  nextState = addMessage(nextState, `Dismissed ${eff.displayName ?? effectId}.`, MessageLogCategory.System);
  return { state: nextState, dismissed: true };
}

/** Applies or upgrades a permanent/charge-gated/trigger-release status effect onto `targetId`. */
export function applyPermanenceToActiveEffect(
  state: GameState,
  casterId: EntityId,
  targetId: EntityId,
  descriptor: DnD35EffectLifecycleDescriptor,
  sourcePath: string,
  options?: { readonly targetEffectId?: string | undefined; readonly casterLevel?: number | undefined }
): { readonly state: GameState; readonly applied: boolean; readonly reason?: string } {
  if (descriptor.makeTargetExistingEffectPermanent) {
    const targetEffId = options?.targetEffectId;
    const statuses = getComponent(state, targetId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    const existing = targetEffId
      ? statuses?.activeEffects.find((e) => e.effectId === targetEffId)
      : statuses?.activeEffects.find((e) => !e.isPermanent && e.duration > 0);
    if (!statuses || !existing) {
      return { state, applied: false, reason: 'No active temporary effect found to make permanent.' };
    }
    const nextEffects = statuses.activeEffects.map((e) =>
      e.effectId === existing.effectId
        ? {
            ...e,
            duration: -1,
            isPermanent: true,
            dismissible: descriptor.dismissible || e.dismissible,
            grantedTags: Array.from(
              new Set([
                ...(e.grantedTags ?? []),
                ...descriptor.grantsPermanentTags,
                DND35E_LIFECYCLE_KEY.TagPermanentEffect
              ])
            )
          }
        : e
    );
    const nextState = addComponent(state, targetId, { ...statuses, activeEffects: nextEffects });
    return {
      state: addMessage(
        nextState,
        `${existing.displayName ?? existing.effectId} is now permanent!`,
        MessageLogCategory.System
      ),
      applied: true
    };
  }

  const tags = Array.from(
    new Set([
      ...descriptor.grantsPermanentTags,
      ...(descriptor.isPermanent ? [DND35E_LIFECYCLE_KEY.TagPermanentEffect] : []),
      ...(descriptor.dismissible ? [DND35E_LIFECYCLE_KEY.TagDismissibleEffect] : [])
    ])
  );
  const tr = descriptor.triggerRelease
    ? {
        triggerWindows: descriptor.triggerRelease.triggerWindows,
        actionCost: descriptor.triggerRelease.actionCost,
        consumesCharge: descriptor.triggerRelease.consumesCharge,
        ...(descriptor.triggerRelease.releasePowerId !== undefined
          ? { releasePowerId: descriptor.triggerRelease.releasePowerId }
          : {}),
        ...(descriptor.triggerRelease.releaseSpellId !== undefined
          ? { releaseSpellId: descriptor.triggerRelease.releaseSpellId }
          : {}),
        ...(descriptor.triggerRelease.releaseConditionId !== undefined
          ? { releaseConditionId: descriptor.triggerRelease.releaseConditionId }
          : {}),
        ...(descriptor.triggerRelease.releaseDamageDice !== undefined
          ? { releaseDamageDice: descriptor.triggerRelease.releaseDamageDice }
          : {}),
        ...(descriptor.triggerRelease.releaseDamageType !== undefined
          ? { releaseDamageType: descriptor.triggerRelease.releaseDamageType }
          : {}),
        ...(descriptor.triggerRelease.releaseDurationRounds !== undefined
          ? { releaseDurationRounds: descriptor.triggerRelease.releaseDurationRounds }
          : {}),
        ...(descriptor.triggerRelease.healDice !== undefined ? { healDice: descriptor.triggerRelease.healDice } : {}),
        ...(descriptor.triggerRelease.cureConditionIds !== undefined
          ? { cureConditionIds: descriptor.triggerRelease.cureConditionIds }
          : {}),
        ...(descriptor.triggerRelease.exclusiveGroup !== undefined
          ? { exclusiveGroup: descriptor.triggerRelease.exclusiveGroup }
          : {})
      }
    : undefined;

  const nextState = applyStatusEffect(
    state,
    targetId,
    descriptor.effectId,
    descriptor.isPermanent ? -1 : 10,
    casterId,
    undefined,
    {
      displayName: descriptor.displayName ?? descriptor.effectId,
      sourcePath,
      isPermanent: descriptor.isPermanent,
      dismissible: descriptor.dismissible,
      polarity: 'buff',
      replaceExisting: true,
      ...(options?.casterLevel !== undefined ? { casterLevel: options.casterLevel } : {}),
      ...(tags.length > 0 ? { grantedTags: tags } : {}),
      ...(descriptor.maxCharges !== undefined
        ? { maxCharges: descriptor.maxCharges, remainingCharges: descriptor.maxCharges }
        : {}),
      ...(descriptor.chargeRefreshCycle !== undefined ? { chargeRefreshCycle: descriptor.chargeRefreshCycle } : {}),
      ...(tr !== undefined ? { triggerRelease: tr } : {})
    }
  );
  return { state: nextState, applied: true };
}

/**
 * Triggers matching `triggerRelease` status effects on `actorId` for `triggerWindow`,
 * consuming charges / effect BEFORE dispatch to guarantee anti-recursion safety.
 */
export function triggerStatusEffectRelease(
  state: GameState,
  actorId: EntityId,
  triggerWindow: string,
  options?: {
    readonly visitedEffectIds?: ReadonlySet<string> | undefined;
    readonly bonusHealDice?: string | undefined;
    readonly onSpawnedEffect?:
      | ((params: {
          readonly state: GameState;
          readonly actorId: EntityId;
          readonly effect: ActiveStatusEffect;
          readonly triggerRelease: ActiveStatusTriggerRelease;
        }) => GameState)
      | undefined;
  }
): TriggerReleaseResult {
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) {
    return { state, triggeredEffectIds: [], spawnedPowerIds: [], spawnedSpellIds: [] };
  }
  const visited = options?.visitedEffectIds ?? new Set<string>();
  const matches = statusComp.activeEffects.filter(
    (eff) =>
      (eff.duration > 0 || eff.isPermanent === true) &&
      !visited.has(eff.effectId) &&
      eff.triggerRelease?.triggerWindows.includes(triggerWindow) &&
      (eff.remainingCharges === undefined || eff.remainingCharges > 0)
  );
  if (matches.length === 0) {
    return { state, triggeredEffectIds: [], spawnedPowerIds: [], spawnedSpellIds: [] };
  }

  let runningState = state;
  const triggeredIds: string[] = [];
  const spawnedPowerIds: string[] = [];
  const spawnedSpellIds: string[] = [];

  for (const eff of matches) {
    const tr = eff.triggerRelease!;
    triggeredIds.push(eff.effectId);
    // Atomically decrement charge / consume effect BEFORE resolving payload (anti-recursion guard).
    const latestStatuses = getComponent(runningState, actorId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (latestStatuses) {
      const updatedEffects: ActiveStatusEffect[] = [];
      for (const cur of latestStatuses.activeEffects) {
        if (cur.effectId !== eff.effectId) {
          updatedEffects.push(cur);
          continue;
        }
        if (tr.consumesCharge) {
          if (cur.remainingCharges !== undefined && cur.remainingCharges > 1) {
            updatedEffects.push({ ...cur, remainingCharges: cur.remainingCharges - 1 });
          } else if (cur.maxCharges !== undefined && cur.chargeRefreshCycle !== undefined) {
            updatedEffects.push({ ...cur, remainingCharges: 0 });
          }
          // Otherwise single-use trigger consumes the status effect cleanly.
        } else {
          updatedEffects.push(cur);
        }
      }
      runningState = addComponent(runningState, actorId, { ...latestStatuses, activeEffects: updatedEffects });
    }

    if (tr.releasePowerId) spawnedPowerIds.push(tr.releasePowerId);
    if (tr.releaseSpellId) spawnedSpellIds.push(tr.releaseSpellId);

    if (tr.cureConditionIds && tr.cureConditionIds.length > 0) {
      const curDnd = getDnD35EntityData(runningState, actorId);
      const cureSet = new Set(tr.cureConditionIds);
      runningState = setDnD35EntityData(runningState, actorId, {
        ...curDnd,
        conditions: curDnd.conditions.filter((c) => !cureSet.has(c))
      });
    }

    if (tr.releaseConditionId) {
      const relDur = Math.max(1, tr.releaseDurationRounds ?? 1);
      const curDnd = getDnD35EntityData(runningState, actorId);
      const nextConds = curDnd.conditions.includes(tr.releaseConditionId as DnD35ConditionId)
        ? curDnd.conditions
        : [...curDnd.conditions, tr.releaseConditionId as DnD35ConditionId];
      runningState = setDnD35EntityData(runningState, actorId, { ...curDnd, conditions: nextConds });
      runningState = applyStatusEffect(
        runningState,
        actorId,
        tr.releaseConditionId,
        relDur,
        eff.sourceEntityId ?? actorId,
        undefined,
        {
          displayName: `${eff.displayName ?? eff.effectId}: ${tr.releaseConditionId}`,
          linkedConditionId: tr.releaseConditionId,
          polarity: 'buff',
          replaceExisting: true
        }
      );
    }

    if (tr.releaseDamageDice) {
      const dmgTotal = Math.max(0, evaluateDiceExpression(tr.releaseDamageDice).total);
      if (tr.releaseDamageType === 'healing') {
        runningState = applyDnD35eHealingToActor(runningState, actorId, dmgTotal, {
          allowHealDead: true,
          sourceKind: 'psionic'
        }).state;
      } else {
        runningState = addMessage(
          runningState,
          `Triggered release (${eff.displayName ?? eff.effectId}) discharges ${dmgTotal} ${tr.releaseDamageType ?? 'untyped'} energy.`,
          MessageLogCategory.CombatHit
        );
      }
    }

    const effectiveHealDice = options?.bonusHealDice ?? tr.healDice;
    if (effectiveHealDice) {
      const healTotal = Math.max(1, evaluateDiceExpression(effectiveHealDice).total);
      runningState = applyDnD35eHealingToActor(runningState, actorId, healTotal, {
        allowHealDead: true,
        sourceKind: 'psionic'
      }).state;
    }

    if (options?.onSpawnedEffect) {
      runningState = options.onSpawnedEffect({ state: runningState, actorId, effect: eff, triggerRelease: tr });
    }

    runningState = addMessage(
      runningState,
      `Triggered Contingency release (${eff.displayName ?? eff.effectId}) on ${triggerWindow}.`,
      MessageLogCategory.CombatHit
    );
  }

  return { state: runningState, triggeredEffectIds: triggeredIds, spawnedPowerIds, spawnedSpellIds };
}
