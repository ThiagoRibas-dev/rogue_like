/**
 * @file Tier 1 Generic Invariant-Guarded Track Primitive (`src/systems/invariant_track.system.ts`).
 * Manages JSON-serializable `InvariantTrackComponent` entries that watch oath/vow/alignment
 * conditions, mark tracks `'violated'` with automatic suppression/status hooks, and handle
 * atonement restoration when `atoneable === true`.
 */

import { addComponent, getComponent, removeComponent } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { ComponentType, type InvariantTrackComponent, type InvariantTrackEntry } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { DeedEvaluationPayload } from '../types/ruleset.types.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { applyStatusEffect } from './status-effect.system.ts';

/**
 * Returns all `InvariantTrackEntry` records registered on `entityId`.
 */
export function getActorInvariantTracks(
  state: Readonly<GameState>,
  entityId: EntityId
): ReadonlyArray<InvariantTrackEntry> {
  const comp = getComponent(state, entityId, ComponentType.InvariantTrack) as InvariantTrackComponent | undefined;
  return comp?.tracks ?? [];
}

/**
 * Returns `true` when `trackId` is registered on `entityId` and currently `'active'` (not violated).
 */
export function isInvariantTrackActive(state: Readonly<GameState>, entityId: EntityId, trackId: string): boolean {
  const entry = getActorInvariantTracks(state, entityId).find((t) => t.trackId === trackId);
  return entry !== undefined && entry.status === 'active';
}

/**
 * Registers or updates an `InvariantTrackEntry` on `entityId`, preserving any existing
 * `'violated'` state and earliest `acquiredAtCharacterLevel` unless reset via atonement.
 */
export function upsertInvariantTrack(
  state: GameState,
  entityId: EntityId,
  entry: Omit<InvariantTrackEntry, 'status'> & { readonly status?: 'active' | 'violated' | undefined }
): GameState {
  const existing = getComponent(state, entityId, ComponentType.InvariantTrack) as InvariantTrackComponent | undefined;
  const currentList = existing?.tracks ?? [];
  const prev = currentList.find((t) => t.trackId === entry.trackId);
  const merged: InvariantTrackEntry = {
    ...entry,
    status: prev?.status ?? entry.status ?? 'active',
    acquiredAtCharacterLevel: prev?.acquiredAtCharacterLevel ?? entry.acquiredAtCharacterLevel,
    ...(prev?.violatedAtTurn !== undefined ? { violatedAtTurn: prev.violatedAtTurn } : {}),
    ...(prev?.violationReason !== undefined ? { violationReason: prev.violationReason } : {})
  };
  const nextTracks = prev
    ? currentList.map((t) => (t.trackId === entry.trackId ? merged : t))
    : [...currentList, merged];
  return addComponent(state, entityId, { type: ComponentType.InvariantTrack, tracks: nextTracks });
}

/**
 * Removes any `InvariantTrackEntry` on `entityId` whose `trackId` is not present in `keepTrackIds`.
 */
export function pruneInvariantTracks(
  state: GameState,
  entityId: EntityId,
  keepTrackIds: ReadonlySet<string>
): GameState {
  const existing = getComponent(state, entityId, ComponentType.InvariantTrack) as InvariantTrackComponent | undefined;
  if (!existing) return state;
  const filtered = existing.tracks.filter((t) => keepTrackIds.has(t.trackId));
  if (filtered.length === existing.tracks.length) return state;
  if (filtered.length === 0) {
    return removeComponent(state, entityId, ComponentType.InvariantTrack);
  }
  return addComponent(state, entityId, { type: ComponentType.InvariantTrack, tracks: filtered });
}

/**
 * Marks `trackId` as `'violated'`, optionally applies a fallout status condition (`onBreakApplyStatusId`),
 * logs a violation warning, and notifies the active ruleset cartridge to revoke granted benefits.
 */
export function markInvariantTrackViolated(
  state: GameState,
  entityId: EntityId,
  trackId: string,
  reason: string,
  options?: {
    readonly requiresAtonement?: boolean | undefined;
    readonly violationScope?: 'temporary' | 'full' | undefined;
  }
): { readonly state: GameState; readonly newlyViolated: boolean } {
  const existing = getComponent(state, entityId, ComponentType.InvariantTrack) as InvariantTrackComponent | undefined;
  const target = existing?.tracks.find((t) => t.trackId === trackId);
  const requestedScope = options?.violationScope ?? 'full';
  const isEscalatingTemporaryToFull =
    target !== undefined &&
    target.status === 'violated' &&
    target.violationScope === 'temporary' &&
    requestedScope === 'full';
  if (!existing || !target || (target.status === 'violated' && !isEscalatingTemporaryToFull)) {
    return { state, newlyViolated: false };
  }

  const nextTracks = existing.tracks.map((t) => {
    if (t.trackId !== trackId) return t;
    if (options?.requiresAtonement === true) {
      const { lockedUntilTurn: _dropLock, ...rest } = t;
      return {
        ...rest,
        status: 'violated' as const,
        violationScope: requestedScope,
        requiresAtonement: true,
        violatedAtTurn: state.globalTurn,
        violationReason: reason
      };
    }
    return {
      ...t,
      status: 'violated' as const,
      violationScope: requestedScope,
      violatedAtTurn: state.globalTurn,
      violationReason: reason
    };
  });
  let nextState = addComponent(state, entityId, { type: ComponentType.InvariantTrack, tracks: nextTracks });
  if (target.onBreakApplyStatusId) {
    nextState = applyStatusEffect(
      nextState,
      entityId,
      target.onBreakApplyStatusId,
      Math.max(1, target.breakDurationTurns ?? 10),
      entityId,
      undefined,
      { displayName: `${target.label} Breach`, polarity: 'debuff', replaceExisting: true }
    );
  }
  const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
  const recoveryHint = target.atoneable ? ' Requires atonement to restore.' : ' Lost permanently unless DM atoned.';
  nextState = addMessage(
    nextState,
    `[Invariant Breach] ${actorName} violated ${target.label}: ${reason}.${recoveryHint}`,
    MessageLogCategory.System
  );
  const hook = getActiveRuleset(nextState)?.onActorInvariantStateChanged;
  if (hook) {
    nextState = hook(nextState, entityId, trackId, 'violated');
  }
  return { state: nextState, newlyViolated: true };
}

/**
 * Restores a violated invariant track to `'active'` via atonement (`atonement` spell or ritual).
 * Rejects atonement when `track.atoneable === false` unless `options.allowNonAtoneableOverride` is true.
 */
export function atoneInvariantTrack(
  state: GameState,
  entityId: EntityId,
  trackId: string,
  options?: { readonly allowNonAtoneableOverride?: boolean | undefined }
): { readonly state: GameState; readonly restored: boolean; readonly reason?: string | undefined } {
  const existing = getComponent(state, entityId, ComponentType.InvariantTrack) as InvariantTrackComponent | undefined;
  const target = existing?.tracks.find((t) => t.trackId === trackId);
  if (!existing || !target) {
    return { state, restored: false, reason: `No invariant track "${trackId}" found.` };
  }
  if (target.status === 'active') {
    return { state, restored: false, reason: `${target.label} is already active.` };
  }
  if (!target.atoneable && options?.allowNonAtoneableOverride !== true) {
    return {
      state: addMessage(
        state,
        `${target.label} cannot be restored after an intentional breach without extraordinary atonement.`,
        MessageLogCategory.System
      ),
      restored: false,
      reason: `${target.label} is marked non-atoneable.`
    };
  }

  const nextTracks = existing.tracks.map((t) => {
    if (t.trackId !== trackId) return t;
    const { violatedAtTurn: _vt, violationReason: _vr, violationScope: _vs, lockedUntilTurn: _lu, ...rest } = t;
    return {
      ...rest,
      status: 'active' as const,
      requiresAtonement: t.gearViolationCooldownHours !== undefined ? false : t.requiresAtonement
    };
  });
  let nextState = addComponent(state, entityId, { type: ComponentType.InvariantTrack, tracks: nextTracks });
  const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
  nextState = addMessage(
    nextState,
    `[Atonement] ${actorName}'s ${target.label} has been restored.`,
    MessageLogCategory.System
  );
  const hook = getActiveRuleset(nextState)?.onActorInvariantStateChanged;
  if (hook) {
    nextState = hook(nextState, entityId, trackId, 'active');
  }
  return { state: nextState, restored: true };
}

/**
 * Evaluates a committed deed against all active `InvariantTrackEntry` watches on `deed.actorId`,
 * checking both declarative `watchedDeedTags` and active Cartridge `RulesetContract.evaluateDeedAgainstInvariants?`.
 *
 * @param state Current immutable GameState.
 * @param deed Normalized deed evaluation payload.
 * @returns Updated GameState with any newly breached invariant tracks marked `'violated'`.
 */
export function evaluateDeedAgainstInvariantTracks(state: GameState, deed: DeedEvaluationPayload): GameState {
  const activeTracks = getActorInvariantTracks(state, deed.actorId).filter(
    (t) => t.status === 'active' || t.violationScope === 'temporary'
  );
  if (activeTracks.length === 0) {
    return state;
  }

  let nextState = state;
  const deedTagSet = new Set(deed.deedTags);

  for (const track of activeTracks) {
    if (!track.watchedDeedTags || track.watchedDeedTags.length === 0) continue;
    const matchedTag = track.watchedDeedTags.find((tag) => deedTagSet.has(tag));
    if (matchedTag) {
      nextState = markInvariantTrackViolated(
        nextState,
        deed.actorId,
        track.trackId,
        `Committed forbidden act (${matchedTag})`,
        { requiresAtonement: true }
      ).state;
    }
  }

  const rulesetBreaches = getActiveRuleset(nextState)?.evaluateDeedAgainstInvariants?.(nextState, deed) ?? [];
  for (const breach of rulesetBreaches) {
    nextState = markInvariantTrackViolated(nextState, deed.actorId, breach.trackId, breach.reason, {
      requiresAtonement: true
    }).state;
  }

  return nextState;
}
