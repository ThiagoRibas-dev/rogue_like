import { ComponentType, type DeathComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { HouseholdCoord, HouseholdRecord } from '../../types/lifecycle.types.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';

/** Input payload for registering a new top-level `HouseholdRecord` in `GameState.households`. */
export interface CreateHouseholdInput {
  readonly id: string;
  readonly name: string;
  readonly headEntityId?: EntityId | undefined;
  readonly memberEntityIds?: ReadonlyArray<EntityId> | undefined;
  readonly homeAreaId: string;
  readonly homeCoord: HouseholdCoord;
  readonly sharedStockpileId?: string | undefined;
  readonly treasuryCopper?: number | undefined;
  readonly livestockEntityIds?: ReadonlyArray<EntityId> | undefined;
}

function dedupeEntityIds(ids: ReadonlyArray<EntityId>): ReadonlyArray<EntityId> {
  const seen = new Set<EntityId>();
  const result: EntityId[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function withUpdatedHousehold(state: GameState, record: HouseholdRecord): GameState {
  return {
    ...state,
    households: {
      ...(state.households ?? {}),
      [record.id]: record
    }
  };
}

/**
 * Registers or replaces a canonical `HouseholdRecord` in `GameState.households` (`§M.3`, M212).
 * Automatically ensures `headEntityId` (when provided) is included in `memberEntityIds`.
 *
 * @param state Current immutable GameState.
 * @param input Household creation parameters.
 * @returns Updated GameState containing the registered household.
 */
export function createHousehold(state: GameState, input: Readonly<CreateHouseholdInput>): GameState {
  const initialMembers: EntityId[] = [];
  if (input.headEntityId !== undefined) {
    initialMembers.push(input.headEntityId);
  }
  if (input.memberEntityIds !== undefined) {
    initialMembers.push(...input.memberEntityIds);
  }
  const memberEntityIds = dedupeEntityIds(initialMembers);
  const livestockEntityIds = dedupeEntityIds(input.livestockEntityIds ?? []);

  const record: HouseholdRecord = {
    id: input.id,
    name: input.name,
    ...(input.headEntityId !== undefined ? { headEntityId: input.headEntityId } : {}),
    memberEntityIds,
    homeAreaId: input.homeAreaId,
    homeCoord: {
      x: input.homeCoord.x,
      y: input.homeCoord.y,
      ...(input.homeCoord.z !== undefined ? { z: input.homeCoord.z } : {})
    },
    ...(input.sharedStockpileId !== undefined ? { sharedStockpileId: input.sharedStockpileId } : {}),
    treasuryCopper: Math.max(0, Math.floor(input.treasuryCopper ?? 0)),
    livestockEntityIds
  };

  return withUpdatedHousehold(state, record);
}

/**
 * Looks up a `HouseholdRecord` by its canonical string ID.
 *
 * @param state Current readonly GameState.
 * @param householdId Household identifier.
 * @returns The matching `HouseholdRecord`, or `undefined`.
 */
export function getHouseholdById(state: Readonly<GameState>, householdId: string): HouseholdRecord | undefined {
  return state.households?.[householdId];
}

/**
 * Canonical SPOC returning the `HouseholdRecord` that `entityId` belongs to
 * (as head, member, or household livestock), or `undefined` if unaffiliated.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor or livestock EntityId.
 * @returns Matching `HouseholdRecord`, or `undefined`.
 */
export function getActorHousehold(state: Readonly<GameState>, entityId: EntityId): HouseholdRecord | undefined {
  const households = state.households;
  if (!households) return undefined;
  for (const household of Object.values(households)) {
    if (
      household.headEntityId === entityId ||
      household.memberEntityIds.includes(entityId) ||
      household.livestockEntityIds.includes(entityId)
    ) {
      return household;
    }
  }
  return undefined;
}

/**
 * Adds `entityId` to a household's `memberEntityIds` (idempotent).
 *
 * @param state Current immutable GameState.
 * @param householdId Target household ID.
 * @param entityId Member EntityId to enroll.
 * @returns Updated GameState.
 */
export function addHouseholdMember(state: GameState, householdId: string, entityId: EntityId): GameState {
  const existing = state.households?.[householdId];
  if (!existing) return state;
  if (existing.memberEntityIds.includes(entityId)) return state;
  return withUpdatedHousehold(state, {
    ...existing,
    memberEntityIds: [...existing.memberEntityIds, entityId]
  });
}

/**
 * Removes `entityId` from a household's `memberEntityIds`. If `entityId` was the head,
 * promotes the next remaining member (if any) and records `formerHeadEntityId`.
 *
 * @param state Current immutable GameState.
 * @param householdId Target household ID.
 * @param entityId Member EntityId to remove.
 * @returns Updated GameState.
 */
export function removeHouseholdMember(state: GameState, householdId: string, entityId: EntityId): GameState {
  const existing = state.households?.[householdId];
  if (!existing) return state;
  const wasHead = existing.headEntityId === entityId;
  const wasMember = existing.memberEntityIds.includes(entityId);
  if (!wasHead && !wasMember) return state;

  const nextMembers = existing.memberEntityIds.filter((id) => id !== entityId);
  const preferredHeir =
    existing.designatedHeirEntityId !== undefined &&
    existing.designatedHeirEntityId !== entityId &&
    nextMembers.includes(existing.designatedHeirEntityId)
      ? existing.designatedHeirEntityId
      : undefined;
  const nextHead = wasHead ? (preferredHeir ?? nextMembers[0]) : existing.headEntityId;
  const nextFormerHead = wasHead ? entityId : existing.formerHeadEntityId;
  const nextDesignatedHeir =
    existing.designatedHeirEntityId !== undefined &&
    existing.designatedHeirEntityId !== entityId &&
    existing.designatedHeirEntityId !== nextHead &&
    nextMembers.includes(existing.designatedHeirEntityId)
      ? existing.designatedHeirEntityId
      : undefined;

  const updated: HouseholdRecord = {
    id: existing.id,
    name: existing.name,
    ...(nextHead !== undefined ? { headEntityId: nextHead } : {}),
    ...(nextFormerHead !== undefined ? { formerHeadEntityId: nextFormerHead } : {}),
    ...(nextDesignatedHeir !== undefined ? { designatedHeirEntityId: nextDesignatedHeir } : {}),
    memberEntityIds: nextMembers,
    homeAreaId: existing.homeAreaId,
    homeCoord: existing.homeCoord,
    ...(existing.sharedStockpileId !== undefined ? { sharedStockpileId: existing.sharedStockpileId } : {}),
    treasuryCopper: existing.treasuryCopper,
    livestockEntityIds: existing.livestockEntityIds
  };

  return withUpdatedHousehold(state, updated);
}

/**
 * Enrolls a livestock or beast actor EntityId into a household's `livestockEntityIds` (idempotent).
 *
 * @param state Current immutable GameState.
 * @param householdId Target household ID.
 * @param animalEntityId Livestock EntityId.
 * @returns Updated GameState.
 */
export function addHouseholdLivestock(state: GameState, householdId: string, animalEntityId: EntityId): GameState {
  const existing = state.households?.[householdId];
  if (!existing) return state;
  if (existing.livestockEntityIds.includes(animalEntityId)) return state;
  return withUpdatedHousehold(state, {
    ...existing,
    livestockEntityIds: [...existing.livestockEntityIds, animalEntityId]
  });
}

/**
 * Removes a livestock EntityId from a household's `livestockEntityIds`.
 *
 * @param state Current immutable GameState.
 * @param householdId Target household ID.
 * @param animalEntityId Livestock EntityId to remove.
 * @returns Updated GameState.
 */
export function removeHouseholdLivestock(state: GameState, householdId: string, animalEntityId: EntityId): GameState {
  const existing = state.households?.[householdId];
  if (!existing) return state;
  if (!existing.livestockEntityIds.includes(animalEntityId)) return state;
  return withUpdatedHousehold(state, {
    ...existing,
    livestockEntityIds: existing.livestockEntityIds.filter((id) => id !== animalEntityId)
  });
}

/**
 * Adjusts a household's shared copper treasury, clamping to a minimum of `0`.
 *
 * @param state Current immutable GameState.
 * @param householdId Target household ID.
 * @param deltaCopper Signed copper delta.
 * @returns Updated GameState.
 */
export function adjustHouseholdTreasury(state: GameState, householdId: string, deltaCopper: number): GameState {
  const existing = state.households?.[householdId];
  if (!existing || deltaCopper === 0) return state;
  const nextCopper = Math.max(0, Math.floor(existing.treasuryCopper + deltaCopper));
  if (nextCopper === existing.treasuryCopper) return state;
  return withUpdatedHousehold(state, {
    ...existing,
    treasuryCopper: nextCopper
  });
}

/**
 * Sets or clears a household's `designatedHeirEntityId` (`M213`).
 *
 * @param state Current immutable GameState.
 * @param householdId Target household ID.
 * @param heirEntityId Optional designated heir EntityId (`undefined` clears designation).
 * @returns Updated GameState.
 */
export function setHouseholdDesignatedHeir(
  state: GameState,
  householdId: string,
  heirEntityId: EntityId | undefined
): GameState {
  const existing = state.households?.[householdId];
  if (!existing) return state;
  if (existing.designatedHeirEntityId === heirEntityId) return state;
  const { designatedHeirEntityId: _prev, ...rest } = existing;
  return withUpdatedHousehold(state, {
    ...rest,
    ...(heirEntityId !== undefined ? { designatedHeirEntityId: heirEntityId } : {})
  });
}

/**
 * Transfers household leadership to `newHeadEntityId`, automatically enrolling them as a member
 * and recording the previous head in `formerHeadEntityId`.
 *
 * @param state Current immutable GameState.
 * @param householdId Target household ID.
 * @param newHeadEntityId New household head EntityId.
 * @returns Updated GameState.
 */
export function transferHouseholdHead(state: GameState, householdId: string, newHeadEntityId: EntityId): GameState {
  const existing = state.households?.[householdId];
  if (!existing) return state;
  const prevHead = existing.headEntityId;
  const nextMembers = existing.memberEntityIds.includes(newHeadEntityId)
    ? existing.memberEntityIds
    : [newHeadEntityId, ...existing.memberEntityIds];
  const nextFormerHead =
    prevHead !== undefined && prevHead !== newHeadEntityId ? prevHead : existing.formerHeadEntityId;
  const nextDesignatedHeir =
    existing.designatedHeirEntityId !== undefined && existing.designatedHeirEntityId !== newHeadEntityId
      ? existing.designatedHeirEntityId
      : undefined;

  const updated: HouseholdRecord = {
    id: existing.id,
    name: existing.name,
    headEntityId: newHeadEntityId,
    ...(nextFormerHead !== undefined ? { formerHeadEntityId: nextFormerHead } : {}),
    ...(nextDesignatedHeir !== undefined ? { designatedHeirEntityId: nextDesignatedHeir } : {}),
    memberEntityIds: nextMembers,
    homeAreaId: existing.homeAreaId,
    homeCoord: existing.homeCoord,
    ...(existing.sharedStockpileId !== undefined ? { sharedStockpileId: existing.sharedStockpileId } : {}),
    treasuryCopper: existing.treasuryCopper,
    livestockEntityIds: existing.livestockEntityIds
  };

  return withUpdatedHousehold(state, updated);
}

/**
 * Removes a deceased actor from all `GameState.households` memberships and livestock rosters.
 * If the deceased actor was a household head, deterministically promotes the first surviving member
 * (skipping actors carrying a `DeathComponent`) and preserves `formerHeadEntityId` for M213 heir succession.
 *
 * @param state Current immutable GameState.
 * @param deceasedEntityId Slain or old-age-deceased EntityId.
 * @returns Updated GameState with sanitized households.
 */
export function pruneDeadActorFromHouseholds(state: GameState, deceasedEntityId: EntityId): GameState {
  const households = state.households;
  if (!households || Object.keys(households).length === 0) return state;

  let changed = false;
  const nextHouseholds: Record<string, HouseholdRecord> = {};

  for (const [id, household] of Object.entries(households)) {
    const isHead = household.headEntityId === deceasedEntityId;
    const isMember = household.memberEntityIds.includes(deceasedEntityId);
    const isLivestock = household.livestockEntityIds.includes(deceasedEntityId);
    if (!isHead && !isMember && !isLivestock) {
      nextHouseholds[id] = household;
      continue;
    }

    changed = true;
    const nextMembers = household.memberEntityIds.filter((memberId) => memberId !== deceasedEntityId);
    const nextLivestock = household.livestockEntityIds.filter((animalId) => animalId !== deceasedEntityId);

    let nextHead = household.headEntityId;
    let nextFormerHead = household.formerHeadEntityId;
    if (isHead) {
      nextFormerHead = deceasedEntityId;
      const designatedLiving =
        household.designatedHeirEntityId !== undefined &&
        household.designatedHeirEntityId !== deceasedEntityId &&
        nextMembers.includes(household.designatedHeirEntityId) &&
        (getComponent(state, household.designatedHeirEntityId, ComponentType.Death) as DeathComponent | undefined) ===
          undefined
          ? household.designatedHeirEntityId
          : undefined;
      const livingSuccessor =
        designatedLiving ??
        nextMembers.find(
          (candidateId) =>
            (getComponent(state, candidateId, ComponentType.Death) as DeathComponent | undefined) === undefined
        );
      nextHead = livingSuccessor ?? nextMembers[0];
    }

    const nextDesignatedHeir =
      household.designatedHeirEntityId !== undefined &&
      household.designatedHeirEntityId !== deceasedEntityId &&
      household.designatedHeirEntityId !== nextHead &&
      nextMembers.includes(household.designatedHeirEntityId)
        ? household.designatedHeirEntityId
        : undefined;

    nextHouseholds[id] = {
      id: household.id,
      name: household.name,
      ...(nextHead !== undefined ? { headEntityId: nextHead } : {}),
      ...(nextFormerHead !== undefined ? { formerHeadEntityId: nextFormerHead } : {}),
      ...(nextDesignatedHeir !== undefined ? { designatedHeirEntityId: nextDesignatedHeir } : {}),
      memberEntityIds: nextMembers,
      homeAreaId: household.homeAreaId,
      homeCoord: existingOrHouseholdCoord(household),
      ...(household.sharedStockpileId !== undefined ? { sharedStockpileId: household.sharedStockpileId } : {}),
      treasuryCopper: household.treasuryCopper,
      livestockEntityIds: nextLivestock
    };
  }

  return changed ? { ...state, households: nextHouseholds } : state;
}

function existingOrHouseholdCoord(household: HouseholdRecord): HouseholdCoord {
  return household.homeCoord;
}

/**
 * Sanitizes `GameState.households` against the set of live/retained entity IDs during save serialization,
 * stripping pruned/orphaned references while preserving valid `formerHeadEntityId` links when archived.
 *
 * @param households Optional household dictionary from GameState.
 * @param validEntityIds Set of entity IDs surviving save serialization.
 * @returns Sanitized household dictionary (or `undefined` when empty).
 */
export function pruneHouseholdsOnSave(
  households: Readonly<Record<string, HouseholdRecord>> | undefined,
  validEntityIds: ReadonlySet<EntityId>
): Readonly<Record<string, HouseholdRecord>> | undefined {
  if (!households) return undefined;
  const entries = Object.entries(households);
  if (entries.length === 0) return undefined;

  const cleaned: Record<string, HouseholdRecord> = {};
  for (const [id, household] of entries) {
    const nextMembers = household.memberEntityIds.filter((memberId) => validEntityIds.has(memberId));
    const nextLivestock = household.livestockEntityIds.filter((animalId) => validEntityIds.has(animalId));
    const validHead =
      household.headEntityId !== undefined && validEntityIds.has(household.headEntityId)
        ? household.headEntityId
        : nextMembers[0];
    const nextFormerHead =
      household.formerHeadEntityId !== undefined && validEntityIds.has(household.formerHeadEntityId)
        ? household.formerHeadEntityId
        : household.formerHeadEntityId !== undefined && validHead === undefined
          ? household.formerHeadEntityId
          : undefined;
    const nextDesignatedHeir =
      household.designatedHeirEntityId !== undefined && validEntityIds.has(household.designatedHeirEntityId)
        ? household.designatedHeirEntityId
        : undefined;

    cleaned[id] = {
      id: household.id,
      name: household.name,
      ...(validHead !== undefined ? { headEntityId: validHead } : {}),
      ...(nextFormerHead !== undefined ? { formerHeadEntityId: nextFormerHead } : {}),
      ...(nextDesignatedHeir !== undefined ? { designatedHeirEntityId: nextDesignatedHeir } : {}),
      memberEntityIds: nextMembers,
      homeAreaId: household.homeAreaId,
      homeCoord: household.homeCoord,
      ...(household.sharedStockpileId !== undefined ? { sharedStockpileId: household.sharedStockpileId } : {}),
      treasuryCopper: household.treasuryCopper,
      livestockEntityIds: nextLivestock
    };
  }
  return cleaned;
}
