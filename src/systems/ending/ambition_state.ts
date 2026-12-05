/**
 * @file Cycle-free pure ECS helpers for reading and mutating `AmbitionComponent` (`M213`).
 * Kept free of `trigger.system.ts` imports so both `trigger/ending_predicates.ts`,
 * `ambition.system.ts`, and character-creation hydrators can share one canonical SPOC.
 */

import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import { type AmbitionComponent, ComponentType } from '../../types/components.types.ts';
import type { AmbitionDefinition } from '../../types/ending.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';

function dedupeStrings(items: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/**
 * Returns the actor's `AmbitionComponent`, or an empty default view if the actor does not yet have one.
 *
 * @param state Current readonly GameState.
 * @param entityId Target actor EntityId.
 * @returns Normalized `AmbitionComponent` snapshot.
 */
export function getActorAmbitions(state: Readonly<GameState>, entityId: EntityId): AmbitionComponent {
  const existing = getComponent(state, entityId, ComponentType.Ambition) as AmbitionComponent | undefined;
  if (existing) {
    return existing;
  }
  return {
    type: ComponentType.Ambition,
    discoveredAmbitionIds: [],
    activeAmbitionIds: [],
    completedAmbitionIds: [],
    failedAmbitionIds: []
  };
}

/**
 * Returns all starter ambitions (`availableAtCreation !== false`) authored in `campaign.ambitions`,
 * sorted deterministically by ID.
 *
 * @param campaign Active CampaignData.
 * @returns Ordered list of creation-selectable `AmbitionDefinition`s.
 */
export function listCreationAmbitions(campaign: Readonly<CampaignData> | undefined): ReadonlyArray<AmbitionDefinition> {
  const registry = campaign?.ambitions;
  if (!registry) return [];
  return Object.values(registry)
    .filter((def) => def.availableAtCreation !== false)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Returns all ambitions currently selectable/adoptable by `entityId` (starter ambitions plus
 * experientially discovered ambitions), excluding already-completed or failed non-repeatable ambitions.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Ordered list of available `AmbitionDefinition`s.
 */
export function listAvailableAmbitionsForActor(
  state: Readonly<GameState>,
  entityId: EntityId
): ReadonlyArray<AmbitionDefinition> {
  const registry = state.campaign?.ambitions;
  if (!registry) return [];
  const comp = getActorAmbitions(state, entityId);
  const discoveredSet = new Set(comp.discoveredAmbitionIds);
  const completedSet = new Set(comp.completedAmbitionIds);
  const failedSet = new Set(comp.failedAmbitionIds);

  return Object.values(registry)
    .filter((def) => {
      const isKnown = def.availableAtCreation !== false || discoveredSet.has(def.id);
      if (!isKnown) return false;
      if (!def.repeatable && (completedSet.has(def.id) || failedSet.has(def.id))) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Checks whether `entityId` has completed `ambitionId`.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @param ambitionId Ambition ID to query.
 * @returns True if `ambitionId` is in `completedAmbitionIds`.
 */
export function hasCompletedAmbition(state: Readonly<GameState>, entityId: EntityId, ambitionId: string): boolean {
  const comp = getComponent(state, entityId, ComponentType.Ambition) as AmbitionComponent | undefined;
  return comp?.completedAmbitionIds.includes(ambitionId) ?? false;
}

/**
 * Experientially unlocks/discovers `ambitionId` for `entityId` and optionally activates it
 * (setting it as `primaryAmbitionId` if the actor has no primary ambition yet).
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @param ambitionId Ambition definition ID to unlock.
 * @param options Optional `{ autoActivate?: boolean }`.
 * @returns `{ state, newlyDiscovered }` indicating whether the ambition was newly discovered.
 */
export function unlockActorAmbition(
  state: GameState,
  entityId: EntityId,
  ambitionId: string,
  options?: { readonly autoActivate?: boolean | undefined }
): { readonly state: GameState; readonly newlyDiscovered: boolean } {
  const def = state.campaign?.ambitions?.[ambitionId];
  const comp = getActorAmbitions(state, entityId);
  const alreadyKnown =
    (def !== undefined && def.availableAtCreation !== false) || comp.discoveredAmbitionIds.includes(ambitionId);
  const nextDiscovered = dedupeStrings([...comp.discoveredAmbitionIds, ambitionId]);

  const shouldActivate =
    options?.autoActivate === true &&
    (!comp.completedAmbitionIds.includes(ambitionId) || def?.repeatable === true) &&
    (!comp.failedAmbitionIds.includes(ambitionId) || def?.repeatable === true);

  const nextActive = shouldActivate ? dedupeStrings([...comp.activeAmbitionIds, ambitionId]) : comp.activeAmbitionIds;
  const nextPrimary =
    comp.primaryAmbitionId !== undefined ? comp.primaryAmbitionId : shouldActivate ? ambitionId : undefined;

  const updated: AmbitionComponent = {
    type: ComponentType.Ambition,
    ...(nextPrimary !== undefined ? { primaryAmbitionId: nextPrimary } : {}),
    discoveredAmbitionIds: nextDiscovered,
    activeAmbitionIds: nextActive,
    completedAmbitionIds: comp.completedAmbitionIds,
    failedAmbitionIds: comp.failedAmbitionIds
  };

  return {
    state: addComponent(state, entityId, updated),
    newlyDiscovered: !alreadyKnown
  };
}

/**
 * Selects or switches an actor's `primaryAmbitionId` and ensures it is enrolled in `activeAmbitionIds`
 * and `discoveredAmbitionIds`. Passing `undefined` clears `primaryAmbitionId`.
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @param ambitionId Ambition ID to adopt as primary, or `undefined` to clear.
 * @returns Updated GameState.
 */
export function selectActorPrimaryAmbition(
  state: GameState,
  entityId: EntityId,
  ambitionId: string | undefined
): GameState {
  const comp = getActorAmbitions(state, entityId);
  if (ambitionId === undefined || ambitionId.trim() === '') {
    const { primaryAmbitionId: _cleared, ...rest } = comp;
    return addComponent(state, entityId, rest);
  }

  const nextDiscovered = dedupeStrings([...comp.discoveredAmbitionIds, ambitionId]);
  const nextActive = dedupeStrings([ambitionId, ...comp.activeAmbitionIds]);
  const nextCompleted =
    state.campaign?.ambitions?.[ambitionId]?.repeatable === true
      ? comp.completedAmbitionIds.filter((id) => id !== ambitionId)
      : comp.completedAmbitionIds;
  const nextFailed =
    state.campaign?.ambitions?.[ambitionId]?.repeatable === true
      ? comp.failedAmbitionIds.filter((id) => id !== ambitionId)
      : comp.failedAmbitionIds;

  return addComponent(state, entityId, {
    type: ComponentType.Ambition,
    primaryAmbitionId: ambitionId,
    discoveredAmbitionIds: nextDiscovered,
    activeAmbitionIds: nextActive,
    completedAmbitionIds: nextCompleted,
    failedAmbitionIds: nextFailed
  });
}

/**
 * Abandons an active ambition on `entityId`. If it was `primaryAmbitionId`, promotes the next remaining
 * active ambition (if any) to `primaryAmbitionId`.
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @param ambitionId Ambition ID to abandon.
 * @returns Updated GameState.
 */
export function abandonActorAmbition(state: GameState, entityId: EntityId, ambitionId: string): GameState {
  const comp = getActorAmbitions(state, entityId);
  if (!comp.activeAmbitionIds.includes(ambitionId) && comp.primaryAmbitionId !== ambitionId) {
    return state;
  }
  const nextActive = comp.activeAmbitionIds.filter((id) => id !== ambitionId);
  const nextPrimary = comp.primaryAmbitionId === ambitionId ? nextActive[0] : comp.primaryAmbitionId;

  return addComponent(state, entityId, {
    type: ComponentType.Ambition,
    ...(nextPrimary !== undefined ? { primaryAmbitionId: nextPrimary } : {}),
    discoveredAmbitionIds: comp.discoveredAmbitionIds,
    activeAmbitionIds: nextActive,
    completedAmbitionIds: comp.completedAmbitionIds,
    failedAmbitionIds: comp.failedAmbitionIds
  });
}
