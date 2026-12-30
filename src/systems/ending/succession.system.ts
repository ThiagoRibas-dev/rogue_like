import {
  DEFAULT_SUCCESSION_ELIGIBLE_STAGE_IDS,
  HEIRLOOM_TAG,
  JUVENILE_STAGE_TAGS,
  LEGACY_ITEM_TAG,
  QUEST_ITEM_TAG
} from '../../constants/ending.constants.ts';
import {
  BOND_ROLE_TAG_FAMILY,
  BOND_ROLE_TAG_KIN,
  BOND_ROLE_TAG_OFFSPRING,
  BOND_ROLE_TAG_PARENT,
  BOND_ROLE_TAG_SPOUSE
} from '../../constants/social.constants.ts';
import {
  addComponent,
  getComponent,
  getPlayerEntityId,
  removeComponent,
  removeEntity
} from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { updateSpatialIndex } from '../../core/ecs/ecs_spatial.ts';
import { wakeEntityIntoActiveArea } from '../../core/ecs/ecs_world_limbo.ts';
import { locateEntityInWorld } from '../../core/ecs/ecs_world_storage.ts';
import { mapAllWorldEntityComponents } from '../../core/ecs/ecs_world_traversal.ts';
import { addActor, resetSchedulerActors } from '../../core/scheduler.ts';
import {
  type AIComponent,
  type AttitudeComponent,
  type Component,
  ComponentType,
  type ControllerLinkComponent,
  type DeathComponent,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ItemLegacyComponent,
  type LifeCycleComponent,
  type PositionComponent,
  type QuestLogComponent,
  type SocialGraphComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { LegacyLineageEntry, SuccessorCandidateDTO } from '../../types/ending.types.ts';
import { type AreaData, type EntityId, type GameState, UIMode } from '../../types/game-state.types.ts';
import { archiveDeceasedActor, resolveActorDeathDisposition } from '../deceased_archive.system.ts';
import { updateAreaSettlement } from '../labor/settlement.system.ts';
import { computeActorAgeDays, getAgingDaysPerYear, resolveLifeStageTable } from '../lifecycle/age_stage.system.ts';
import { wakeSavedAreaFloor } from '../map/map_wake_respawn.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { getActorHousehold, removeHouseholdMember, transferHouseholdHead } from '../social/household.system.ts';
import { resolveBondTypes } from '../social/exclusivity.ts';
import { getActorAmbitions } from './ambition_state.ts';
import { advanceItemLegacyGeneration } from './item_legacy.system.ts';

/** Declarative tag marking intrinsic natural weapons or grafts that must never drop on death. */
const NO_DROP_ITEM_TAG = 'no_drop';

function resolveKinBondLabel(
  state: Readonly<GameState>,
  outgoingComps: Readonly<Record<string, Component>>,
  outgoingId: EntityId,
  candidateId: EntityId,
  candidateComps: Readonly<Record<string, Component>>
): { readonly isKinOrSpouse: boolean; readonly label: string; readonly priority: number } {
  const outgoingGraph = outgoingComps[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
  const edgeFromOutgoing = outgoingGraph?.edges[String(candidateId)];
  const candidateGraph = candidateComps[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
  const edgeFromCandidate = candidateGraph?.edges[String(outgoingId)];

  const bondTypes = resolveBondTypes(state.campaign);
  let best: { readonly isKinOrSpouse: boolean; readonly label: string; readonly priority: number } = {
    isKinOrSpouse: false,
    label: 'Household Member',
    priority: 4
  };

  const considerMatch = (label: string, priority: number): void => {
    if (!best.isKinOrSpouse || priority < best.priority) {
      best = { isKinOrSpouse: true, label, priority };
    }
  };

  for (const bond of edgeFromOutgoing?.bonds ?? []) {
    const bondDef = bondTypes[bond.bondKind];
    const roleTags = new Set<string>([...(bond.roleTags ?? []), ...(bondDef?.roleTags ?? [])]);
    if (roleTags.has(BOND_ROLE_TAG_OFFSPRING)) {
      considerMatch('Child', 1);
    } else if (roleTags.has(BOND_ROLE_TAG_SPOUSE)) {
      considerMatch('Spouse', 2);
    } else if (roleTags.has(BOND_ROLE_TAG_KIN) || roleTags.has(BOND_ROLE_TAG_FAMILY)) {
      considerMatch(bondDef?.name ?? 'Kin', 3);
    }
  }

  for (const bond of edgeFromCandidate?.bonds ?? []) {
    const bondDef = bondTypes[bond.bondKind];
    const roleTags = new Set<string>([...(bond.roleTags ?? []), ...(bondDef?.roleTags ?? [])]);
    if (roleTags.has(BOND_ROLE_TAG_PARENT)) {
      considerMatch('Child', 1);
    } else if (roleTags.has(BOND_ROLE_TAG_SPOUSE)) {
      considerMatch('Spouse', 2);
    } else if (roleTags.has(BOND_ROLE_TAG_KIN) || roleTags.has(BOND_ROLE_TAG_FAMILY)) {
      considerMatch(bondDef?.name ?? 'Kin', 3);
    }
  }

  return best;
}

function itemHasDeclarativeTag(state: Readonly<GameState>, itemEntityId: EntityId, tag: string): boolean {
  const tagsComp = getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined;
  if (tagsComp?.tags.includes(tag)) return true;
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return false;
  const itemDef = state.campaign.items[itemComp.itemId];
  if (itemDef?.tags.includes(tag)) return true;
  const sysContent = state.campaign.systemContent as
    { readonly items?: Readonly<Record<string, { readonly tags?: ReadonlyArray<string> }>> } | undefined;
  return sysContent?.items?.[itemComp.itemId]?.tags?.includes(tag) ?? false;
}

function isTransferableInheritanceItem(state: Readonly<GameState>, itemEntityId: EntityId): boolean {
  const legacyComp = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
  if (legacyComp?.isDesignatedHeirloom) return true;
  return (
    itemHasDeclarativeTag(state, itemEntityId, HEIRLOOM_TAG) ||
    itemHasDeclarativeTag(state, itemEntityId, LEGACY_ITEM_TAG) ||
    itemHasDeclarativeTag(state, itemEntityId, QUEST_ITEM_TAG)
  );
}

/**
 * Lists all living, non-juvenile household members and kin/spouse actors across all 5 world storage
 * buckets (`active`, `persistent`, `area`, `active_evicted`, and `area_evicted`) eligible to succeed
 * `outgoingPlayerIdOverride ?? getPlayerEntityId(state)` (`M213`).
 *
 * Excludes any ancestor already recorded in `state.lineageHistory` so retired founders never re-inherit.
 *
 * @param state Current readonly GameState.
 * @param outgoingPlayerIdOverride Optional explicit outgoing protagonist EntityId.
 * @returns Deterministically ordered array of `SuccessorCandidateDTO`s.
 */
export function listEligibleSuccessors(
  state: Readonly<GameState>,
  outgoingPlayerIdOverride?: EntityId
): ReadonlyArray<SuccessorCandidateDTO> {
  const outgoingId = outgoingPlayerIdOverride ?? getPlayerEntityId(state);
  if (outgoingId === undefined) return [];

  const outgoingRecord = locateEntityInWorld(state, outgoingId);
  const outgoingComps = outgoingRecord?.components ?? {};

  const household =
    getActorHousehold(state, outgoingId) ??
    Object.values(state.households ?? {}).find((h) => h.formerHeadEntityId === outgoingId);

  const candidateIds = new Set<EntityId>();
  const livestockSet = new Set<EntityId>(household?.livestockEntityIds ?? []);
  const previousLineageIds = new Set<EntityId>((state.lineageHistory ?? []).map((entry) => entry.entityId));

  if (household) {
    for (const memberId of household.memberEntityIds) {
      if (memberId !== outgoingId && !livestockSet.has(memberId) && !previousLineageIds.has(memberId)) {
        candidateIds.add(memberId);
      }
    }
    if (
      household.designatedHeirEntityId !== undefined &&
      household.designatedHeirEntityId !== outgoingId &&
      !livestockSet.has(household.designatedHeirEntityId) &&
      !previousLineageIds.has(household.designatedHeirEntityId)
    ) {
      candidateIds.add(household.designatedHeirEntityId);
    }
  }

  const outgoingGraph = outgoingComps[ComponentType.SocialGraph] as SocialGraphComponent | undefined;
  if (outgoingGraph) {
    for (const [targetKey, edge] of Object.entries(outgoingGraph.edges)) {
      if (edge.targetMemorial !== undefined) continue;
      const parsedId = Number.parseInt(targetKey, 10) as EntityId;
      if (
        !Number.isNaN(parsedId) &&
        parsedId !== outgoingId &&
        !livestockSet.has(parsedId) &&
        !previousLineageIds.has(parsedId)
      ) {
        candidateIds.add(parsedId);
      }
    }
  }

  const allowedStages = new Set<string>(
    state.campaign.rules.lifeSim?.successionEligibleStages ?? DEFAULT_SUCCESSION_ELIGIBLE_STAGE_IDS
  );
  const daysPerYear = getAgingDaysPerYear(state);

  const scored: Array<{ readonly dto: SuccessorCandidateDTO; readonly relPriority: number }> = [];

  for (const candidateId of candidateIds) {
    if (previousLineageIds.has(candidateId)) continue;
    if (state.deceasedActors?.[String(candidateId)] !== undefined) continue;
    const located = locateEntityInWorld(state, candidateId);
    if (!located || located.isOwnedChild === true) continue;
    const comps = located.components;

    if (comps[ComponentType.Death] !== undefined) continue;
    if (comps[ComponentType.Husbandry] !== undefined) continue;
    if (comps[ComponentType.Fighter] === undefined && comps[ComponentType.Actor] === undefined) continue;

    const tags = (comps[ComponentType.Tags] as TagsComponent | undefined)?.tags ?? [];
    if (tags.some((t) => JUVENILE_STAGE_TAGS.has(t))) continue;

    const lifeCycle = comps[ComponentType.LifeCycle] as LifeCycleComponent | undefined;
    let stageId = 'adult';
    let ageYears: number | undefined;
    if (lifeCycle) {
      if (lifeCycle.eggIncubation !== undefined) continue;
      stageId = lifeCycle.currentStageId;
      const table = resolveLifeStageTable(state, lifeCycle.stageTableId);
      const stageEntry = table?.stages.find((s) => s.stageId === lifeCycle.currentStageId);
      if (stageEntry?.isJuvenile === true) continue;
      if (!allowedStages.has(stageId)) continue;
      const ageDays = computeActorAgeDays(state, lifeCycle);
      ageYears = Math.max(0, Math.floor(ageDays / Math.max(1, daysPerYear)));
    }

    const inHousehold =
      household !== undefined &&
      (household.memberEntityIds.includes(candidateId) || household.designatedHeirEntityId === candidateId);
    const kinInfo = resolveKinBondLabel(state, outgoingComps, outgoingId, candidateId, comps);
    if (!inHousehold && !kinInfo.isKinOrSpouse) continue;

    const isDesignatedHeir =
      household?.designatedHeirEntityId === candidateId ||
      (household?.formerHeadEntityId === outgoingId && household?.headEntityId === candidateId);
    const fighterComp = comps[ComponentType.Fighter] as { readonly level?: number | undefined } | undefined;
    const level = fighterComp?.level ?? 1;
    const displayName = resolveEntityDisplayName(state, candidateId, `Actor #${candidateId}`);

    scored.push({
      dto: {
        entityId: candidateId,
        displayName,
        relationshipLabel: isDesignatedHeir ? `Designated Heir (${kinInfo.label})` : kinInfo.label,
        areaId: located.areaId,
        stageId,
        ...(ageYears !== undefined ? { ageYears } : {}),
        level,
        isDesignatedHeir
      },
      relPriority: kinInfo.priority
    });
  }

  scored.sort((a, b) => {
    if (a.dto.isDesignatedHeir !== b.dto.isDesignatedHeir) {
      return a.dto.isDesignatedHeir ? -1 : 1;
    }
    if (a.relPriority !== b.relPriority) {
      return a.relPriority - b.relPriority;
    }
    return a.dto.entityId - b.dto.entityId;
  });

  return scored.map((entry) => entry.dto);
}

function reparentControllerLinksAcrossWorld(
  state: GameState,
  oldControllerId: EntityId,
  newControllerId: EntityId
): GameState {
  return mapAllWorldEntityComponents(state, (_entityId, comps) => {
    const link = comps[ComponentType.ControllerLink] as ControllerLinkComponent | undefined;
    if (!link || link.controllerEntityId !== oldControllerId) {
      return undefined;
    }
    return {
      ...comps,
      [ComponentType.ControllerLink]: {
        ...link,
        controllerEntityId: newControllerId
      }
    };
  });
}

/**
 * Transfers player control, household headship, settlement ownership, companion controller links,
 * active quests, and designated heirlooms (`ItemLegacyComponent`) from `outgoingPlayerId` to `heirEntityId` (`M213`).
 *
 * - On `'death'`: outgoing protagonist is archived into `state.deceasedActors` and non-heirloom carried/equipped gear
 *   (excluding intrinsic `no_drop` items) drops at their death site for a future heir corpse-run.
 * - On `'retire'`: outgoing protagonist remains alive in the world as a friendly elder Homestead NPC keeping their worn non-heirloom gear.
 *
 * @param state Current immutable GameState.
 * @param outgoingPlayerId Outgoing protagonist EntityId.
 * @param heirEntityId Selected successor EntityId.
 * @param reason Succession trigger reason (`'death'` or `'retire'`).
 * @returns Result containing updated GameState and success status.
 */
export function succeedToHeir(
  state: GameState,
  outgoingPlayerId: EntityId,
  heirEntityId: EntityId,
  reason: 'death' | 'retire'
): { readonly state: GameState; readonly succeeded: boolean; readonly reason?: string | undefined } {
  const candidates = listEligibleSuccessors(state, outgoingPlayerId);
  const matchedCandidate = candidates.find((c) => c.entityId === heirEntityId);
  if (!matchedCandidate) {
    return {
      state,
      succeeded: false,
      reason: 'Selected heir is not eligible for succession.'
    };
  }

  let nextState = state;
  const outgoingName = resolveEntityDisplayName(nextState, outgoingPlayerId, `Protagonist #${outgoingPlayerId}`);
  const outgoingFighter = getComponent(nextState, outgoingPlayerId, ComponentType.Fighter) as
    { readonly level?: number | undefined } | undefined;
  const outgoingLevel = outgoingFighter?.level ?? 1;
  const deathComp = getComponent(nextState, outgoingPlayerId, ComponentType.Death) as DeathComponent | undefined;
  const outgoingAmbitions = getActorAmbitions(nextState, outgoingPlayerId);

  const lineageEntry: LegacyLineageEntry = {
    generationIndex: (nextState.lineageHistory?.length ?? 0) + 1,
    entityId: outgoingPlayerId,
    displayName: outgoingName,
    level: outgoingLevel,
    fate: reason === 'death' ? 'fallen' : 'retired',
    ...(deathComp?.causeOfDeath !== undefined ? { causeOfDeath: deathComp.causeOfDeath } : {}),
    endTurn: nextState.globalTurn || 0,
    completedAmbitionIds: [...(outgoingAmbitions?.completedAmbitionIds ?? [])]
  };

  nextState = {
    ...nextState,
    lineageHistory: [...(nextState.lineageHistory ?? []), lineageEntry]
  };

  const household =
    getActorHousehold(nextState, outgoingPlayerId) ??
    Object.values(nextState.households ?? {}).find((h) => h.formerHeadEntityId === outgoingPlayerId);

  // 1. Collect transferable heirlooms and quest items from outgoing protagonist
  const outgoingInv = getComponent(nextState, outgoingPlayerId, ComponentType.Inventory) as
    InventoryComponent | undefined;
  const outgoingEquip = getComponent(nextState, outgoingPlayerId, ComponentType.Equipment) as
    EquipmentComponent | undefined;

  const allCarriedIds: EntityId[] = [...(outgoingInv?.items ?? [])];
  if (outgoingEquip) {
    for (const slot of outgoingEquip.slots) {
      if (slot.equippedItem !== null && !allCarriedIds.includes(slot.equippedItem)) {
        allCarriedIds.push(slot.equippedItem);
      }
    }
  }

  const transferredItemIds: EntityId[] = [];
  for (const itemEntityId of allCarriedIds) {
    if (isTransferableInheritanceItem(nextState, itemEntityId)) {
      transferredItemIds.push(itemEntityId);
    }
  }
  const transferredSet = new Set<EntityId>(transferredItemIds);

  if (outgoingEquip && transferredSet.size > 0) {
    nextState = addComponent(nextState, outgoingPlayerId, {
      ...outgoingEquip,
      slots: outgoingEquip.slots.map((slot) =>
        slot.equippedItem !== null && transferredSet.has(slot.equippedItem) ? { ...slot, equippedItem: null } : slot
      )
    });
  }

  if (outgoingInv && transferredSet.size > 0) {
    nextState = addComponent(nextState, outgoingPlayerId, {
      ...outgoingInv,
      items: outgoingInv.items.filter((id) => !transferredSet.has(id))
    });
  }

  // Advance item legacy generation on each inherited legacy item
  for (const itemEntityId of transferredItemIds) {
    if (getComponent(nextState, itemEntityId, ComponentType.ItemLegacy) !== undefined) {
      nextState = advanceItemLegacyGeneration(nextState, itemEntityId, heirEntityId, matchedCandidate.displayName);
    }
  }

  const transferredComponentSnapshots = new Map<EntityId, Readonly<Record<string, Component>>>();
  for (const itemEntityId of transferredItemIds) {
    const itemComps = nextState.components.get(itemEntityId);
    if (itemComps) {
      const { [ComponentType.Position]: _pos, ...restItemComps } = itemComps;
      transferredComponentSnapshots.set(itemEntityId, restItemComps);
    }
  }

  const outgoingQuests = getComponent(nextState, outgoingPlayerId, ComponentType.QuestLog) as
    QuestLogComponent | undefined;

  // 2. Outgoing protagonist disposition ('death' vs 'retire')
  if (reason === 'death') {
    const outgoingPos = getComponent(nextState, outgoingPlayerId, ComponentType.Position) as
      PositionComponent | undefined;

    // Collect all remaining non-transferred carried and equipped items (filtering out intrinsic `no_drop` items)
    const remainingInv = getComponent(nextState, outgoingPlayerId, ComponentType.Inventory) as
      InventoryComponent | undefined;
    const remainingEquip = getComponent(nextState, outgoingPlayerId, ComponentType.Equipment) as
      EquipmentComponent | undefined;

    const dropCandidateIds: EntityId[] = [];
    for (const itemId of remainingInv?.items ?? []) {
      if (!transferredSet.has(itemId) && !dropCandidateIds.includes(itemId)) {
        dropCandidateIds.push(itemId);
      }
    }
    for (const slot of remainingEquip?.slots ?? []) {
      if (
        slot.equippedItem !== null &&
        !transferredSet.has(slot.equippedItem) &&
        !dropCandidateIds.includes(slot.equippedItem)
      ) {
        dropCandidateIds.push(slot.equippedItem);
      }
    }

    const intrinsicItemIds = dropCandidateIds.filter((itemId) =>
      itemHasDeclarativeTag(nextState, itemId, NO_DROP_ITEM_TAG)
    );
    const droppedItemIds = dropCandidateIds.filter(
      (itemId) => !itemHasDeclarativeTag(nextState, itemId, NO_DROP_ITEM_TAG)
    );
    const droppedSet = new Set<EntityId>(droppedItemIds);

    if (outgoingPos && droppedItemIds.length > 0) {
      const nextEntities = [...nextState.entities];
      for (const dropItemId of droppedItemIds) {
        if (!nextEntities.includes(dropItemId)) {
          nextEntities.push(dropItemId);
        }
        nextState = addComponent(nextState, dropItemId, {
          type: ComponentType.Position,
          x: outgoingPos.x,
          y: outgoingPos.y,
          ...(outgoingPos.z !== undefined ? { z: outgoingPos.z } : {})
        });
      }
      if (nextEntities.length !== nextState.entities.length) {
        nextState = {
          ...nextState,
          entities: nextEntities
        };
      }
    }

    if (remainingInv) {
      nextState = addComponent(nextState, outgoingPlayerId, {
        ...remainingInv,
        items: remainingInv.items.filter((id) => !droppedSet.has(id))
      });
    }

    if (remainingEquip) {
      nextState = addComponent(nextState, outgoingPlayerId, {
        ...remainingEquip,
        slots: remainingEquip.slots.map((slot) =>
          slot.equippedItem !== null && droppedSet.has(slot.equippedItem) ? { ...slot, equippedItem: null } : slot
        )
      });
    }

    const disposition = resolveActorDeathDisposition(
      nextState,
      outgoingPlayerId,
      deathComp?.killerId,
      deathComp?.causeOfDeath
    );
    nextState = archiveDeceasedActor(nextState, outgoingPlayerId, disposition, {
      deathAreaId: nextState.currentAreaId,
      ...(outgoingPos !== undefined ? { deathPos: outgoingPos } : {}),
      ...(deathComp?.killerId !== undefined ? { killerEntityId: deathComp.killerId } : {}),
      ...(deathComp?.causeOfDeath !== undefined ? { causeOfDeath: deathComp.causeOfDeath } : {})
    });
    if (household) {
      nextState = removeHouseholdMember(nextState, household.id, outgoingPlayerId);
    }
    for (const intrinsicId of intrinsicItemIds) {
      nextState = removeEntity(nextState, intrinsicId);
    }
    nextState = removeEntity(nextState, outgoingPlayerId);
  } else {
    nextState = removeComponent(nextState, outgoingPlayerId, ComponentType.Player);
    nextState = removeComponent(nextState, outgoingPlayerId, ComponentType.Death);
    const retiredAi: AIComponent = {
      type: ComponentType.AI,
      profileId: 'default',
      wanders: true
    };
    const retiredAttitude: AttitudeComponent = {
      type: ComponentType.Attitude,
      attitude: 'helpful'
    };
    nextState = addComponent(nextState, outgoingPlayerId, retiredAi);
    nextState = addComponent(nextState, outgoingPlayerId, retiredAttitude);
  }

  // 3. If heir resides in a dormant area, pack current area (preserving streamingState) and wake heir's area
  const targetAreaId = matchedCandidate.areaId;
  if (targetAreaId !== nextState.currentAreaId && nextState.areas.has(targetAreaId)) {
    const savedEntityIds = nextState.entities.filter((id) => !transferredSet.has(id));
    const regularSavedEntityIds: EntityId[] = [];
    const nextPersistentEntities = new Map(nextState.persistentEntities);
    const currentLevelComponents = new Map<EntityId, Readonly<Record<string, Component>>>();

    for (const id of savedEntityIds) {
      const comps = nextState.components.get(id);
      if (!comps) continue;
      if (comps[ComponentType.Persistent] !== undefined) {
        nextPersistentEntities.set(id, {
          areaId: nextState.currentAreaId,
          components: comps
        });
      } else {
        regularSavedEntityIds.push(id);
        currentLevelComponents.set(id, comps);
      }
    }

    const packedCurrentArea: AreaData = {
      map: nextState.map,
      entities: regularSavedEntityIds,
      components: currentLevelComponents,
      spatialIndex: updateSpatialIndex({
        ...nextState,
        entities: regularSavedEntityIds,
        components: currentLevelComponents
      }).spatialIndex,
      rooms: nextState.activeRooms ?? [],
      lastSpawnTurn: nextState.lastSpawnTurn ?? 0,
      lastVisitedTurn: nextState.globalTurn ?? 0
    };

    const nextAreas = new Map(nextState.areas);
    nextAreas.set(nextState.currentAreaId, packedCurrentArea);

    const savedTargetArea = nextAreas.get(targetAreaId)!;
    const wakeResult = wakeSavedAreaFloor(
      nextState,
      targetAreaId,
      savedTargetArea.map,
      savedTargetArea.rooms ?? [],
      [...savedTargetArea.entities],
      new Map(savedTargetArea.components),
      nextPersistentEntities,
      savedTargetArea.lastSpawnTurn ?? 0,
      nextAreas
    );
    nextAreas.delete(targetAreaId);

    nextState = {
      ...wakeResult.state,
      currentAreaId: targetAreaId,
      map: savedTargetArea.map,
      entities: wakeResult.nextEntities,
      components: wakeResult.nextComponents,
      areas: nextAreas,
      persistentEntities: nextPersistentEntities,
      activeRooms: savedTargetArea.rooms ?? [],
      lastSpawnTurn: wakeResult.targetLastSpawnTurn
    };
  }

  // Wake heir from persistentEntities or active map's evictedChunkEntities (along with ownedEntities)
  nextState = wakeEntityIntoActiveArea(nextState, heirEntityId).state;

  // 4. Ensure transferred heirloom/quest items exist in active area components and heir's inventory
  if (transferredItemIds.length > 0) {
    const nextEntities = [...nextState.entities];
    const nextComponents = new Map(nextState.components);
    for (const itemEntityId of transferredItemIds) {
      if (!nextEntities.includes(itemEntityId)) {
        nextEntities.push(itemEntityId);
      }
      const snapshot = transferredComponentSnapshots.get(itemEntityId);
      if (snapshot) {
        nextComponents.set(itemEntityId, snapshot);
      }
    }
    nextState = {
      ...nextState,
      entities: nextEntities,
      components: nextComponents
    };
  }

  // 5. Promote heirEntityId to active Player
  nextState = removeComponent(nextState, heirEntityId, ComponentType.AI);
  nextState = removeComponent(nextState, heirEntityId, ComponentType.ControllerLink);
  nextState = addComponent(nextState, heirEntityId, { type: ComponentType.Player });

  const heirInv = getComponent(nextState, heirEntityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const mergedItems = [...(heirInv?.items ?? [])];
  for (const itemEntityId of transferredItemIds) {
    if (!mergedItems.includes(itemEntityId)) {
      mergedItems.push(itemEntityId);
    }
  }
  nextState = addComponent(nextState, heirEntityId, {
    type: ComponentType.Inventory,
    items: mergedItems,
    baseCapacity: Math.max(heirInv?.baseCapacity ?? 26, mergedItems.length + 4),
    ...(heirInv?.currencyBalance !== undefined ? { currencyBalance: heirInv.currencyBalance } : {})
  });

  if (outgoingQuests) {
    const heirQuests = getComponent(nextState, heirEntityId, ComponentType.QuestLog) as QuestLogComponent | undefined;
    nextState = addComponent(nextState, heirEntityId, {
      type: ComponentType.QuestLog,
      quests: {
        ...(outgoingQuests.quests ?? {}),
        ...(heirQuests?.quests ?? {})
      }
    });
  }

  // 6. Transfer household headship, settlement ownership, and companion controller links across all 5 buckets
  if (household) {
    nextState = transferHouseholdHead(nextState, household.id, heirEntityId);
  }

  const settlements = nextState.colonyState?.settlements;
  if (settlements) {
    for (const [areaId, settlement] of Object.entries(settlements)) {
      if (settlement.ownerEntityId === outgoingPlayerId) {
        nextState = updateAreaSettlement(nextState, areaId, (s) => ({
          ...s,
          ownerEntityId: heirEntityId
        }));
      }
    }
  }

  nextState = reparentControllerLinksAcrossWorld(nextState, outgoingPlayerId, heirEntityId);

  // 7. Reset scheduler, spatial index, FOV, and active ending modal state
  nextState = updateSpatialIndex(nextState);
  const { activeCampaignEnding: _clearedEnding, ...restState } = nextState;
  nextState = {
    ...restState,
    isGameOver: false,
    uiMode: UIMode.Game,
    fovNeedsUpdate: true
  };

  resetSchedulerActors();
  for (const entId of nextState.entities) {
    const isHeir = entId === heirEntityId;
    const hasAi = getComponent(nextState, entId, ComponentType.AI) !== undefined;
    if (isHeir || hasAi) {
      addActor(entId, isHeir);
    }
  }

  const successionVerb =
    reason === 'death'
      ? `Upon the fall of ${outgoingName}, ${matchedCandidate.displayName} takes up the mantle of the dynasty!`
      : `${outgoingName} retires with honor, passing the torch of leadership to ${matchedCandidate.displayName}!`;
  nextState = addMessage(nextState, successionVerb, MessageLogCategory.System);

  return {
    state: nextState,
    succeeded: true
  };
}
