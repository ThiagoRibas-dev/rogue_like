import { MAX_EXPIRED_STATUS_HISTORY, parseSuspendStatusKey } from '../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { getRuleset } from '../../rulesets/registry.ts';
import type { StatusEffectDefinition } from '../../types/campaign/entity.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type ExpiredStatusEffectRecord,
  type StatusEffectExpiryReason,
  type StatusEffectsComponent,
  type StatusTreatmentBonus,
  type TacticalDoctrineComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { StatusPurgeAttemptContext } from '../../types/ruleset.types.ts';
import { resolveGravityForEntity } from '../gravity.system.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from './status_condition_semantics.ts';

export function appendExpiredStatusHistory(
  existingHistory: ReadonlyArray<ExpiredStatusEffectRecord> | undefined,
  expiredEffects: ReadonlyArray<ActiveStatusEffect>,
  expiredTurn: number,
  reason: StatusEffectExpiryReason,
  interruptReason?: string
): ReadonlyArray<ExpiredStatusEffectRecord> {
  if (expiredEffects.length === 0) {
    return existingHistory ?? [];
  }
  const appended: ExpiredStatusEffectRecord[] = expiredEffects.map((eff) => ({
    effectId: eff.effectId,
    expiredTurn,
    reason,
    ...(eff.sourceEntityId !== undefined ? { sourceEntityId: eff.sourceEntityId } : {}),
    ...(interruptReason !== undefined ? { interruptReason } : {})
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

/** Resolves the canonical `StatusEffectDefinition` for an `ActiveStatusEffect` (supporting stacked instance keys via `baseStatusId`). */
export function resolveStatusDefForEffect(
  state: Readonly<GameState>,
  active: ActiveStatusEffect
): StatusEffectDefinition | undefined {
  return state.campaign.status[active.baseStatusId ?? active.effectId];
}

export function buildExpiryMessage(state: Readonly<GameState>, active: ActiveStatusEffect): string {
  if (active.displayName) {
    return `${active.displayName} has worn off.`;
  }
  const def = resolveStatusDefForEffect(state, active);
  return `You are no longer ${def?.name ?? active.baseStatusId ?? active.effectId}.`;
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
  for (const [groupId, stanceIds] of Object.entries(activeGroups)) {
    for (const stanceId of stanceIds) {
      tags.add(`stance:${groupId}:${stanceId}`);
      const opt = declaredGroups[groupId]?.options.find((o) => o.id === stanceId);
      if (opt?.grantsSelfTag) tags.add(opt.grantsSelfTag);
      for (const extra of opt?.grantsSelfTags ?? []) tags.add(extra);
    }
  }
  for (const [groupId, groupDef] of Object.entries(declaredGroups)) {
    if ((activeGroups[groupId]?.length ?? 0) > 0) continue;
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
 * evaluation on the very next turn (`perTurnDamage`, `perTurnHeal`, `sightAnchoredToEntityId`,
 * an unresolved legacy `secondaryTriggerAfterTurns` due in <= 1 turn, or a `progressionState` due in <= 1 turn).
 */
export function hasPerTurnStatusActivity(state: Readonly<GameState>, entityId: EntityId): boolean {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return false;
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);

  return statuses.activeEffects.some((eff) => {
    if (eff.sightAnchoredToEntityId !== undefined || eff.auraAnchor !== undefined) return true;
    const def = resolveStatusDefForEffect(state, eff);
    if (isStatusEffectSuspended(eff, def, suspended)) return false;

    const prog = eff.progressionState;
    if (prog && prog.stage !== 'recovered') {
      if (prog.turnsUntilNextCheck <= 1) return true;
    }

    if (!def || prog !== undefined) return false;
    const hasPerTurnTick = (def.perTurnDamage ?? 0) > 0 || (def.perTurnHeal ?? 0) > 0;
    if (hasPerTurnTick) return true;

    if (def.secondaryTriggerAfterTurns !== undefined && eff.secondaryResolved !== true) {
      const remainingToSecondary = def.secondaryTriggerAfterTurns - (eff.elapsedTurns ?? 0);
      return remainingToSecondary <= 1;
    }
    return false;
  });
}

/**
 * Computes the maximum number of turns `advanceActorStatusEffectsByTurns` / `world_time_skip`
 * can safely jump in one step on `entityId` before a non-suspended `progressionState` check,
 * legacy `secondaryTriggerAfterTurns` stage, or finite suspending ward (`Delay Poison`/`Delay Disease`) triggers.
 * Enables $O(\\text{stages})$ jumps across multi-day disease incubations.
 */
export function getNextStatusProgressionJumpCap(state: Readonly<GameState>, entityId: EntityId): number | undefined {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return undefined;
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);

  let minJump: number | undefined;
  let hasSuspendedProgression = false;
  const recordMin = (turns: number): void => {
    const safeTurns = Math.max(1, turns);
    minJump = minJump === undefined ? safeTurns : Math.min(minJump, safeTurns);
  };

  for (const eff of statuses.activeEffects) {
    const def = resolveStatusDefForEffect(state, eff);
    const isSusp = isStatusEffectSuspended(eff, def, suspended);

    if (eff.progressionState && eff.progressionState.stage !== 'recovered') {
      if (isSusp) {
        hasSuspendedProgression = true;
      } else if (eff.progressionState.turnsUntilNextCheck > 0) {
        recordMin(eff.progressionState.turnsUntilNextCheck);
      }
    }

    if (
      !isSusp &&
      eff.progressionState === undefined &&
      def?.secondaryTriggerAfterTurns !== undefined &&
      eff.secondaryResolved !== true
    ) {
      const rem = def.secondaryTriggerAfterTurns - (eff.elapsedTurns ?? 0);
      if (rem > 0) recordMin(rem);
    }
  }

  if (hasSuspendedProgression) {
    for (const eff of statuses.activeEffects) {
      if (eff.isPermanent === true) continue;
      if (eff.grantedTags?.some((t) => parseSuspendStatusKey(t) !== undefined) && eff.duration > 0) {
        recordMin(eff.duration);
      }
    }
  }

  return minJump;
}

function activeEffectMatchesTag(state: Readonly<GameState>, eff: ActiveStatusEffect, requiredTag: string): boolean {
  if (eff.grantedTags?.includes(requiredTag)) return true;
  if (requiredTag.startsWith('effect:')) {
    const bare = requiredTag.slice('effect:'.length);
    if (eff.effectId === bare || eff.baseStatusId === bare) return true;
    if (eff.progressionState?.kind === bare) return true;
  }
  const def = resolveStatusDefForEffect(state, eff);
  return def?.tags?.includes(requiredTag) ?? false;
}

/**
 * Purges active status effects matching `requiredTag`, honoring prerequisite locks (`lockedByTags`)
 * and optional `RulesetContract.tryPurgeStatusEffect` (e.g., Mummy Rot CL checks, spell resistance,
 * or Gripping poison save-credit). Records cured entries cleanly in `expiredHistory` and notifies
 * expiry callbacks.
 */
export function purgeStatusEffectsMatchingTag(
  state: GameState,
  entityId: EntityId,
  requiredTag: string,
  options?: {
    readonly casterLevel?: number | undefined;
    readonly purgeKind?: StatusPurgeAttemptContext['purgeKind'] | undefined;
    readonly bypassLocks?: boolean | undefined;
    readonly extraTags?: ReadonlyArray<string> | undefined;
  }
): {
  readonly state: GameState;
  readonly curedCount: number;
  readonly unlockedCount: number;
  readonly blockedCount: number;
  readonly messages: ReadonlyArray<string>;
} {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, curedCount: 0, unlockedCount: 0, blockedCount: 0, messages: [] };
  }

  const ruleset = getRuleset(state.campaign?.manifest?.rulesetId);
  const purgeKind = options?.purgeKind ?? 'magic_cure';
  const kept: ActiveStatusEffect[] = [];
  const cured: ActiveStatusEffect[] = [];
  let nextState = state;
  let unlockedCount = 0;
  let blockedCount = 0;
  let hasUpdatedEffects = false;
  const messages: string[] = [];

  for (const eff of statuses.activeEffects) {
    const matchesTag =
      activeEffectMatchesTag(nextState, eff, requiredTag) ||
      (eff.progressionState?.lockedByTags?.includes(requiredTag) ?? false);
    if (!matchesTag) {
      kept.push(eff);
      continue;
    }

    if (ruleset.tryPurgeStatusEffect) {
      const attempt = ruleset.tryPurgeStatusEffect(nextState, entityId, eff, {
        requiredTag,
        ...(options?.casterLevel !== undefined ? { casterLevel: options.casterLevel } : {}),
        purgeKind,
        ...(options?.bypassLocks !== undefined ? { bypassLocks: options.bypassLocks } : {}),
        ...(options?.extraTags !== undefined ? { extraTags: options.extraTags } : {})
      });
      nextState = attempt.state;
      if (attempt.message) messages.push(attempt.message);
      if (attempt.handled) {
        if (attempt.cured) {
          cured.push(eff);
        } else {
          if (attempt.updatedEffect) {
            hasUpdatedEffects = true;
            if (
              (attempt.updatedEffect.progressionState?.lockedByTags?.length ?? 0) <
              (eff.progressionState?.lockedByTags?.length ?? 0)
            ) {
              unlockedCount += 1;
            }
            kept.push(attempt.updatedEffect);
          } else {
            blockedCount += 1;
            kept.push(eff);
          }
        }
        continue;
      }
    }

    const locks = eff.progressionState?.lockedByTags ?? [];
    if (purgeKind === 'curse_unlock') {
      const nextLocks = locks.filter((t) => t !== requiredTag);
      if (nextLocks.length < locks.length && eff.progressionState) {
        unlockedCount += 1;
        hasUpdatedEffects = true;
        kept.push({
          ...eff,
          progressionState: { ...eff.progressionState, lockedByTags: nextLocks }
        });
      } else {
        kept.push(eff);
      }
      continue;
    }

    if (locks.length > 0 && options?.bypassLocks !== true) {
      blockedCount += 1;
      kept.push(eff);
      continue;
    }

    cured.push(eff);
  }

  if (cured.length === 0 && unlockedCount === 0 && !hasUpdatedEffects) {
    return { state: nextState, curedCount: 0, unlockedCount: 0, blockedCount, messages };
  }

  const nextHistory = appendExpiredStatusHistory(statuses.expiredHistory, cured, nextState.globalTurn || 0, 'cured');
  nextState = commitStatusEffectsComponent(nextState, entityId, kept, nextHistory);
  if (cured.length > 0) {
    nextState = notifyExpiredStatusEffects(nextState, entityId, cured);
  }
  return {
    state: nextState,
    curedCount: cured.length,
    unlockedCount,
    blockedCount,
    messages
  };
}

/**
 * Applies a single-use medical treatment bonus (`treatmentSaveBonus`, e.g., Heal skill `+4 competence`)
 * to active `StatusProgressionState` effects on `entityId` matching `requiredTag`, returning affected IDs.
 */
export function applyTreatmentToStatusEffects(
  state: GameState,
  entityId: EntityId,
  requiredTag: string,
  bonus: StatusTreatmentBonus,
  options?: { readonly setDiagnosed?: boolean | undefined; readonly targetEffectId?: string | undefined }
): { readonly state: GameState; readonly treatedEffects: ReadonlyArray<ActiveStatusEffect> } {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state, treatedEffects: [] };
  }

  const treatedEffects: ActiveStatusEffect[] = [];
  const nextActive = statuses.activeEffects.map((eff) => {
    if (options?.targetEffectId !== undefined && eff.effectId !== options.targetEffectId) {
      return eff;
    }
    if (!eff.progressionState || !activeEffectMatchesTag(state, eff, requiredTag)) {
      return eff;
    }
    const existingBonus = eff.progressionState.treatmentSaveBonus;
    if (existingBonus && existingBonus.remainingUses > 0 && existingBonus.value >= bonus.value) {
      return eff;
    }
    const updated: ActiveStatusEffect = {
      ...eff,
      progressionState: {
        ...eff.progressionState,
        treatmentSaveBonus: bonus,
        ...(options?.setDiagnosed === true ? { diagnosed: true, isHiddenUntilOnset: false } : {})
      }
    };
    treatedEffects.push(updated);
    return updated;
  });

  if (treatedEffects.length === 0) {
    return { state, treatedEffects: [] };
  }

  return {
    state: commitStatusEffectsComponent(state, entityId, nextActive, statuses.expiredHistory ?? []),
    treatedEffects
  };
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
    const def = resolveStatusDefForEffect(state, eff);
    if (!eff.progressionState && def?.secondaryTriggerAfterTurns !== undefined && eff.secondaryResolved !== true) {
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
