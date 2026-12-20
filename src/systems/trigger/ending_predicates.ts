import { getComponent, getPlayerEntityId } from '../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type ItemLegacyComponent,
  type ReligionComponent,
  type SocialGraphComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { GameEvent } from '../../types/events.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { ConditionPredicate, ConsequenceAction } from '../../types/trigger.types.ts';
import { assertNever } from '../../utils/assert.ts';
import { computeActorWantedSummary } from '../crime.system.ts';
import { hasCompletedAmbition, unlockActorAmbition } from '../ending/ambition_state.ts';
import { collectActorLegacyItems, consecrateItemLegacy } from '../ending/item_legacy.system.ts';
import { resolveActorPrimarySettlement } from '../labor/settlement.system.ts';
import { getEffectiveFame, getEffectiveInfamy } from '../reputation.system.ts';
import { getActorHousehold } from '../social/household.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';

const DEFAULT_DAYS_PER_YEAR = 365;

function compareNum(lhs: number, operator: '>=' | '<=' | '==' | '>' | '<', rhs: number): boolean {
  switch (operator) {
    case '>=':
      return lhs >= rhs;
    case '<=':
      return lhs <= rhs;
    case '==':
      return lhs === rhs;
    case '>':
      return lhs > rhs;
    case '<':
      return lhs < rhs;
    default:
      return assertNever(operator);
  }
}

function resolveActorId(
  state: Readonly<GameState>,
  target: {
    readonly _playerEntityId?: EntityId | undefined;
    readonly _npcEntityId?: EntityId | undefined;
    readonly entityId?: EntityId | undefined;
  }
): EntityId | undefined {
  return target._playerEntityId ?? target._npcEntityId ?? target.entityId ?? getPlayerEntityId(state);
}

/**
 * Condition evaluators for Phase 58 / M213 Homestead, Household, Social Bond, Renown,
 * Religion, World Clock, Personal Ambition, Actor Level, Item Legacy, and Dynasty Generation predicates.
 */
export const endingConditions = {
  homestead_rank: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'homestead_rank' }>
  ): boolean => {
    const actorId = resolveActorId(state, condition);
    const rank = resolveActorPrimarySettlement(state, actorId, condition.areaId)?.rank ?? 0;
    return compareNum(rank, condition.operator, condition.value);
  },

  household_members_count: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'household_members_count' }>
  ): boolean => {
    const actorId = resolveActorId(state, condition);
    const household = actorId !== undefined ? getActorHousehold(state, actorId) : undefined;
    const count = household?.memberEntityIds.length ?? 0;
    return compareNum(count, condition.operator, condition.value);
  },

  has_social_bond: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'has_social_bond' }>
  ): boolean => {
    const actorId = resolveActorId(state, condition);
    if (actorId === undefined) return false;
    const graph = getComponent(state, actorId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
    if (!graph) return false;
    let matchedCount = 0;
    for (const edge of Object.values(graph.edges)) {
      if (edge.targetMemorial !== undefined) continue;
      for (const bond of edge.bonds) {
        if (bond.bondKind === condition.bondKind) {
          matchedCount += 1;
        }
      }
    }
    return matchedCount >= condition.minCount;
  },

  renown_threshold: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'renown_threshold' }>
  ): boolean => {
    const actorId = resolveActorId(state, condition);
    if (actorId === undefined) return false;
    let value = 0;
    switch (condition.axis) {
      case 'fame':
        value = getEffectiveFame(state, actorId);
        break;
      case 'infamy':
        value = getEffectiveInfamy(state, actorId);
        break;
      case 'wanted':
        value = computeActorWantedSummary(state, actorId).totalActiveFineUnits;
        break;
      default:
        return assertNever(condition.axis);
    }
    return compareNum(value, condition.operator, condition.value);
  },

  deity_favor_threshold: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'deity_favor_threshold' }>
  ): boolean => {
    const actorId = resolveActorId(state, condition);
    if (actorId === undefined) return false;
    const religion = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
    if (!religion) return false;
    if (condition.deityId !== undefined && religion.deityOrPatronId !== condition.deityId) return false;
    return compareNum(religion.favorScore, condition.operator, condition.value);
  },

  world_years_elapsed: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'world_years_elapsed' }>
  ): boolean => {
    const daysPerYear = state.campaign.rules.lifeSim?.daysPerYear ?? DEFAULT_DAYS_PER_YEAR;
    const turnsPerDay = getTurnsPerDay(state);
    const yearsElapsed = (state.globalTurn || 0) / Math.max(1, turnsPerDay * daysPerYear);
    return compareNum(yearsElapsed, condition.operator, condition.value);
  },

  ambition_completed: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'ambition_completed' }>
  ): boolean => {
    const actorId = resolveActorId(state, condition);
    if (actorId === undefined) return false;
    return hasCompletedAmbition(state, actorId, condition.ambitionId);
  },

  actor_level: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'actor_level' }>
  ): boolean => {
    const actorId = resolveActorId(state, condition);
    if (actorId === undefined) return false;
    const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
    const level = fighter?.level ?? 1;
    return compareNum(level, condition.operator, condition.value);
  },

  has_legacy_item: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'has_legacy_item' }>
  ): boolean => {
    const actorId = resolveActorId(state, condition);
    if (actorId === undefined) return false;
    const legacyItemIds = collectActorLegacyItems(state, actorId);
    const onlyHeirloom = condition.isHeirloom ?? false;
    return legacyItemIds.some((itemEntityId) => {
      const legacy = getComponent(state, itemEntityId, ComponentType.ItemLegacy) as ItemLegacyComponent | undefined;
      if (!legacy) return false;
      if (onlyHeirloom && !legacy.isDesignatedHeirloom) return false;
      if (condition.minGeneration !== undefined && legacy.generationCount < condition.minGeneration) {
        return false;
      }
      if (condition.minFame !== undefined && legacy.fameScore < condition.minFame) {
        return false;
      }
      if (
        condition.tierId !== undefined &&
        !legacy.tracks.some((track) => track.unlockedTierIds.includes(condition.tierId!))
      ) {
        return false;
      }
      if (condition.trackId !== undefined && !legacy.tracks.some((track) => track.trackId === condition.trackId)) {
        return false;
      }
      return true;
    });
  },

  lineage_generation: (
    state: Readonly<GameState>,
    _event: GameEvent,
    condition: Extract<ConditionPredicate, { type: 'lineage_generation' }>
  ): boolean => {
    const currentGen = (state.lineageHistory?.length ?? 0) + 1;
    return compareNum(currentGen, condition.operator, condition.value);
  }
} satisfies Partial<
  Record<ConditionPredicate['type'], (state: Readonly<GameState>, event: GameEvent, condition: never) => boolean>
>;

/**
 * Consequence appliers for Phase 58 / M213 experiential ambition discovery and legacy item consecration.
 */
export const endingConsequences = {
  unlock_ambition: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'unlock_ambition' }>
  ): GameState => {
    const actorId = resolveActorId(state, consequence);
    if (actorId === undefined) return state;
    return unlockActorAmbition(state, actorId, consequence.ambitionId, {
      autoActivate: consequence.autoActivate ?? false
    }).state;
  },

  consecrate_legacy_item: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'consecrate_legacy_item' }>
  ): GameState => {
    const actorId = resolveActorId(state, consequence);
    if (actorId === undefined) return state;

    const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
    const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;

    const candidateItemIds: EntityId[] = [];
    for (const slot of eq?.slots ?? []) {
      if (slot.equippedItem !== null && !candidateItemIds.includes(slot.equippedItem)) {
        candidateItemIds.push(slot.equippedItem);
      }
    }
    for (const itemId of inv?.items ?? []) {
      if (!candidateItemIds.includes(itemId)) {
        candidateItemIds.push(itemId);
      }
    }

    const eligibleItemIds = candidateItemIds.filter((itemEntityId) => {
      const tagsComp = getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined;
      if (tagsComp?.tags.includes('no_drop')) return false;
      const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) return false;
      if (state.campaign.items[itemComp.itemId]?.tags.includes('no_drop')) return false;
      return true;
    });

    if (eligibleItemIds.length === 0) return state;

    let targetItemEntityId: EntityId | undefined;
    if (consequence.itemId !== undefined) {
      targetItemEntityId = eligibleItemIds.find((itemEntityId) => {
        const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
        return itemComp?.itemId === consequence.itemId;
      });
    } else {
      targetItemEntityId = eligibleItemIds[0];
    }

    if (targetItemEntityId === undefined) return state;
    return consecrateItemLegacy(state, actorId, targetItemEntityId, {
      isHeirloom: consequence.isHeirloom,
      ...(consequence.deedSummary !== undefined ? { initialDeed: consequence.deedSummary } : {}),
      ...(consequence.omenText !== undefined ? { omenText: consequence.omenText } : {})
    }).state;
  }
} satisfies Partial<
  Record<
    ConsequenceAction['type'],
    (
      state: GameState,
      event: GameEvent,
      consequence: never,
      apply: (state: GameState, event: GameEvent, consequence: ConsequenceAction) => GameState
    ) => GameState
  >
>;
