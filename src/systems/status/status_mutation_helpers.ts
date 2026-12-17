import { MAX_EXPIRED_STATUS_HISTORY } from '../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { getRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type ExpiredStatusEffectRecord,
  type StatusEffectExpiryReason,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveGravityForEntity } from '../gravity.system.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from './status_condition_semantics.ts';

export function appendExpiredStatusHistory(
  existingHistory: ReadonlyArray<ExpiredStatusEffectRecord> | undefined,
  expiredEffects: ReadonlyArray<ActiveStatusEffect>,
  expiredTurn: number,
  reason: StatusEffectExpiryReason
): ReadonlyArray<ExpiredStatusEffectRecord> {
  if (expiredEffects.length === 0) {
    return existingHistory ?? [];
  }
  const appended: ExpiredStatusEffectRecord[] = expiredEffects.map((eff) => ({
    effectId: eff.effectId,
    expiredTurn,
    reason,
    ...(eff.sourceEntityId !== undefined ? { sourceEntityId: eff.sourceEntityId } : {})
  }));
  const combined = [...(existingHistory ?? []), ...appended];
  if (combined.length <= MAX_EXPIRED_STATUS_HISTORY) {
    return combined;
  }
  return combined.slice(combined.length - MAX_EXPIRED_STATUS_HISTORY);
}

export function commitStatusEffectsComponent(
  state: GameState,
  entityId: EntityId,
  activeEffects: ReadonlyArray<ActiveStatusEffect>,
  expiredHistory: ReadonlyArray<ExpiredStatusEffectRecord>
): GameState {
  const nextStatuses: StatusEffectsComponent = {
    type: ComponentType.StatusEffects,
    activeEffects,
    ...(expiredHistory.length > 0 ? { expiredHistory } : {})
  };
  return addComponent(state, entityId, nextStatuses);
}

export function buildExpiryMessage(state: Readonly<GameState>, active: ActiveStatusEffect): string {
  if (active.displayName) {
    return `${active.displayName} has worn off.`;
  }
  const def = state.campaign.status[active.effectId];
  return `You are no longer ${def?.name ?? active.effectId}.`;
}

export function notifyExpiredStatusEffects(
  state: GameState,
  entityId: EntityId,
  expiredEffects: ReadonlyArray<ActiveStatusEffect>
): GameState {
  if (expiredEffects.length === 0) return state;
  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  let nextState = state;
  if (ruleset.onStatusEffectExpired) {
    for (const expired of expiredEffects) {
      nextState = ruleset.onStatusEffectExpired(nextState, entityId, expired);
    }
  }
  return resolveGravityForEntity(nextState, entityId).state;
}

function collectActorStanceTagsWithoutCycle(state: Readonly<GameState>, entityId: EntityId): ReadonlySet<string> {
  const tags = new Set<string>();
  const rawTags = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  if (rawTags) {
    for (const t of rawTags.tags) tags.add(t);
  }
  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const activeGroups = doctrine?.activeStanceGroups ?? {};
  const declaredGroups = state.campaign?.stanceGroups ?? {};
  for (const [groupId, stanceId] of Object.entries(activeGroups)) {
    tags.add(`stance:${groupId}:${stanceId}`);
    const opt = declaredGroups[groupId]?.options.find((o) => o.id === stanceId);
    if (opt?.grantsSelfTag) tags.add(opt.grantsSelfTag);
    for (const extra of opt?.grantsSelfTags ?? []) tags.add(extra);
  }
  for (const [groupId, groupDef] of Object.entries(declaredGroups)) {
    if (activeGroups[groupId] !== undefined) continue;
    for (const opt of groupDef.options) {
      if (opt.isDefaultInGroup === true) {
        tags.add(`stance:${groupId}:${opt.id}`);
        if (opt.grantsSelfTag) tags.add(opt.grantsSelfTag);
        for (const extra of opt.grantsSelfTags ?? []) tags.add(extra);
      }
    }
  }
  return tags;
}

/**
 * Removes any active status effects on `actorId` whose `modalRequiredStanceTag` is no longer present
 * among the actor's active stance/self tags, recording each removed effect in `expiredHistory`
 * with `reason: 'stance_lost'`.
 */
export function pruneStatusEffectsMissingRequiredStance(
  state: GameState,
  actorId: EntityId
): { readonly state: GameState; readonly prunedEffectIds: ReadonlyArray<string> } {
  const statuses = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, prunedEffectIds: [] };
  }

  const hasAnyStanceRequirement = statuses.activeEffects.some((e) => e.modalRequiredStanceTag !== undefined);
  if (!hasAnyStanceRequirement) {
    return { state, prunedEffectIds: [] };
  }

  const activeStanceTags = collectActorStanceTagsWithoutCycle(state, actorId);
  const kept: ActiveStatusEffect[] = [];
  const pruned: ActiveStatusEffect[] = [];

  for (const eff of statuses.activeEffects) {
    if (eff.modalRequiredStanceTag !== undefined && !activeStanceTags.has(eff.modalRequiredStanceTag)) {
      pruned.push(eff);
    } else {
      kept.push(eff);
    }
  }

  if (pruned.length === 0) {
    return { state, prunedEffectIds: [] };
  }

  const nextHistory = appendExpiredStatusHistory(statuses.expiredHistory, pruned, state.globalTurn || 0, 'stance_lost');
  let nextState = commitStatusEffectsComponent(state, actorId, kept, nextHistory);
  nextState = notifyExpiredStatusEffects(nextState, actorId, pruned);
  return {
    state: nextState,
    prunedEffectIds: pruned.map((e) => e.effectId)
  };
}

/**
 * Breaks any active status effects on `victimId` whose `breakOnHitSourceEntityId === attackerId`,
 * recording them in `expiredHistory` with `reason: 'broken_on_hit'` and notifying expiry hooks.
 */
export function breakStatusEffectsOnHitBySource(
  state: GameState,
  victimId: EntityId,
  attackerId: EntityId
): { readonly state: GameState; readonly brokenEffectIds: ReadonlyArray<string> } {
  const statuses = getComponent(state, victimId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, brokenEffectIds: [] };
  }

  const kept: ActiveStatusEffect[] = [];
  const broken: ActiveStatusEffect[] = [];
  for (const eff of statuses.activeEffects) {
    if (eff.breakOnHitSourceEntityId === attackerId) {
      broken.push(eff);
    } else {
      kept.push(eff);
    }
  }

  if (broken.length === 0) {
    return { state, brokenEffectIds: [] };
  }

  const nextHistory = appendExpiredStatusHistory(
    statuses.expiredHistory,
    broken,
    state.globalTurn || 0,
    'broken_on_hit'
  );
  let nextState = commitStatusEffectsComponent(state, victimId, kept, nextHistory);
  nextState = notifyExpiredStatusEffects(nextState, victimId, broken);
  return {
    state: nextState,
    brokenEffectIds: broken.map((e) => e.effectId)
  };
}

/**
 * Removes a status effect by `effectId` from `entityId`, recording an `expiredHistory` entry
 * with `reason` (defaulting to `'removed'`).
 */
export function removeStatusEffect(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  reason: StatusEffectExpiryReason = 'removed'
): GameState {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return state;

  const kept: ActiveStatusEffect[] = [];
  const removed: ActiveStatusEffect[] = [];
  for (const eff of statuses.activeEffects) {
    if (eff.effectId === effectId) {
      removed.push(eff);
    } else {
      kept.push(eff);
    }
  }
  if (removed.length === 0) return state;

  const nextHistory = appendExpiredStatusHistory(statuses.expiredHistory, removed, state.globalTurn || 0, reason);
  let nextState = commitStatusEffectsComponent(state, entityId, kept, nextHistory);
  nextState = notifyExpiredStatusEffects(nextState, entityId, removed);
  return nextState;
}

/**
 * Dismisses a `dismissible === true` status effect by `effectId`, firing expiry callbacks
 * so associated `sourcePath` modifiers revoke cleanly (`Gap 25`).
 */
export function dismissStatusEffect(
  state: GameState,
  entityId: EntityId,
  effectId: string
): { readonly state: GameState; readonly dismissed: boolean } {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const target = statuses?.activeEffects.find((eff) => eff.effectId === effectId);
  if (!statuses || !target || target.dismissible !== true) {
    return { state, dismissed: false };
  }
  return {
    state: removeStatusEffect(state, entityId, effectId, 'removed'),
    dismissed: true
  };
}

/**
 * Spends `count` charge(s) from a charge-bearing `ActiveStatusEffect` (`Gap 25`).
 * Optionally expires and notifies listeners when depleted (`expireWhenDepleted === true`).
 */
export function consumeStatusEffectCharge(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  count: number = 1,
  expireWhenDepleted: boolean = false
): { readonly state: GameState; readonly consumed: boolean; readonly remainingCharges: number } {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || count <= 0) {
    return { state, consumed: false, remainingCharges: 0 };
  }
  const index = statuses.activeEffects.findIndex((eff) => eff.effectId === effectId);
  if (index < 0) {
    return { state, consumed: false, remainingCharges: 0 };
  }
  const target = statuses.activeEffects[index]!;
  const current = target.remainingCharges ?? 0;
  if (current < count) {
    return { state, consumed: false, remainingCharges: current };
  }
  const nextRemaining = current - count;
  if (nextRemaining <= 0 && expireWhenDepleted) {
    return {
      state: removeStatusEffect(state, entityId, effectId, 'removed'),
      consumed: true,
      remainingCharges: 0
    };
  }
  const nextEffects = statuses.activeEffects.map((eff, i) =>
    i === index ? { ...eff, remainingCharges: nextRemaining } : eff
  );
  const nextState = commitStatusEffectsComponent(state, entityId, nextEffects, statuses.expiredHistory ?? []);
  return {
    state: nextState,
    consumed: true,
    remainingCharges: nextRemaining
  };
}

/**
 * Returns `true` when at least one active, non-suspended status effect on `entityId` requires per-turn
 * evaluation (`perTurnDamage`, `perTurnHeal`, or an unresolved `secondaryTriggerAfterTurns`).
 */
export function hasPerTurnStatusActivity(state: Readonly<GameState>, entityId: EntityId): boolean {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return false;
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);

  return statuses.activeEffects.some((eff) => {
    if (eff.sightAnchoredToEntityId !== undefined) return true;
    const def = state.campaign.status[eff.effectId];
    if (!def) return false;
    if (isStatusEffectSuspended(eff, def, suspended)) return false;
    const hasPerTurnTick = (def.perTurnDamage ?? 0) > 0 || (def.perTurnHeal ?? 0) > 0;
    const hasPendingSecondary = def.secondaryTriggerAfterTurns !== undefined && eff.secondaryResolved !== true;
    return hasPerTurnTick || hasPendingSecondary;
  });
}

/**
 * Neutralizes any unresolved secondary-stage status effects (such as multi-stage poisons)
 * on `entityId` by marking `secondaryResolved: true` without triggering secondary damage.
 */
export function neutralizePendingSecondaryStatuses(
  state: GameState,
  entityId: EntityId
): { readonly state: GameState; readonly neutralizedCount: number } {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, neutralizedCount: 0 };
  }

  let neutralizedCount = 0;
  const updatedEffects = statuses.activeEffects.map((eff) => {
    const def = state.campaign.status[eff.effectId];
    if (def?.secondaryTriggerAfterTurns !== undefined && eff.secondaryResolved !== true) {
      neutralizedCount++;
      return { ...eff, secondaryResolved: true };
    }
    return eff;
  });

  if (neutralizedCount === 0) {
    return { state, neutralizedCount: 0 };
  }

  return {
    state: addComponent(state, entityId, { ...statuses, activeEffects: updatedEffects }),
    neutralizedCount
  };
}
