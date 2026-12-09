import { beforeEach, describe, expect, test } from 'bun:test';
import { MIN_TURNS_BETWEEN_MAJOR_EVENTS } from '../../src/constants/pacing.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { buildGameState as createInitialState } from '../_helpers/fixtures.ts';
import { applyHealingWithDelayedBuffer } from '../../src/systems/delayed_damage.system.ts';
import { processDropIntent, processPickUpIntent } from '../../src/systems/inventory.system.ts';
import { processMoveIntent } from '../../src/systems/movement.system.ts';
import { displaceEntityStep } from '../../src/systems/movement_displacement.ts';
import { applyPacingCosts, evaluatePacing } from '../../src/systems/pacing.system.ts';
import { applyHealAndCureConsequence } from '../../src/systems/trigger/systemic.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type PositionComponent
} from '../../src/types/components.types.ts';
import {
  GameEventType,
  type EntityHealedEvent,
  type EntityMovedEvent,
  type ItemDroppedEvent,
  type ItemPickedUpEvent
} from '../../src/types/events.types.ts';
import { UIMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import type { TriggerDefinition } from '../../src/types/trigger.types.ts';

function createTestGameState(): GameState {
  const base = createBlankSlateCampaign('classic');
  const campaign = {
    ...base,
    items: {
      ...base.items,
      test_dagger: {
        id: 'test_dagger',
        name: 'Test Dagger',
        description: 'A plain dagger for testing pickup and drop events.',
        char: ')',
        color: '#cccccc',
        category: 'weapon' as const,
        weight: 1
      },
      test_coins: {
        id: 'test_coins',
        name: 'Test Coins',
        description: 'A small pouch of coins.',
        char: '$',
        color: '#facc15',
        category: 'currency' as const,
        weight: 0,
        currencyGrant: {
          amount: 10
        }
      }
    }
  };
  return {
    ...createInitialState(campaign),
    uiMode: UIMode.Game
  };
}

describe('Pacing Major-Event Spacing & Core GameEvent Emitters', () => {
  beforeEach(() => {
    initRNG(42);
  });

  test('enforces MIN_TURNS_BETWEEN_MAJOR_EVENTS and minTurnsSinceMajor override without blocking fresh games or minor triggers', () => {
    let state = createTestGameState();
    state = {
      ...state,
      globalTurn: 10,
      dramaTracker: {
        globalBudget: 100,
        domainBudgets: {},
        activeCooldowns: {},
        lastMajorEventTurn: 0
      }
    };

    const minorTrigger: TriggerDefinition = {
      id: 'minor_event',
      eventType: GameEventType.WorldEventFired,
      conditions: [],
      consequences: [],
      pacing: {
        dramaCost: 5,
        requiresSafeContext: false
      }
    };

    const majorTrigger: TriggerDefinition = {
      id: 'major_event',
      eventType: GameEventType.WorldEventFired,
      conditions: [],
      consequences: [],
      pacing: {
        dramaCost: 20,
        isMajorEvent: true,
        requiresSafeContext: false
      }
    };

    const customGapMajorTrigger: TriggerDefinition = {
      id: 'custom_gap_major_event',
      eventType: GameEventType.WorldEventFired,
      conditions: [],
      consequences: [],
      pacing: {
        dramaCost: 10,
        isMajorEvent: true,
        minTurnsSinceMajor: 15,
        requiresSafeContext: false
      }
    };

    // Fresh game (lastMajorEventTurn === 0) permits the first major event
    expect(evaluatePacing(state, majorTrigger)).toEqual({ allowed: true });

    // Minor paced trigger does not advance lastMajorEventTurn
    state = applyPacingCosts(state, minorTrigger);
    expect(state.dramaTracker.lastMajorEventTurn).toBe(0);
    expect(evaluatePacing(state, majorTrigger)).toEqual({ allowed: true });

    // Major trigger records lastMajorEventTurn = 10
    state = applyPacingCosts(state, majorTrigger);
    expect(state.dramaTracker.lastMajorEventTurn).toBe(10);

    // Within MIN_TURNS_BETWEEN_MAJOR_EVENTS (50 turns), majorTrigger is blocked
    const turn20 = { ...state, globalTurn: 10 + 10 };
    expect(evaluatePacing(turn20, majorTrigger)).toEqual({
      allowed: false,
      reason: 'major_event_cooldown'
    });
    // Minor trigger remains allowed while major events are cooling down
    expect(evaluatePacing(turn20, minorTrigger)).toEqual({ allowed: true });

    // Custom minTurnsSinceMajor (15) allows at turn 25 while default 50-turn majorTrigger is still blocked
    const turn25 = { ...state, globalTurn: 10 + 15 };
    expect(evaluatePacing(turn25, customGapMajorTrigger)).toEqual({ allowed: true });
    expect(evaluatePacing(turn25, majorTrigger)).toEqual({
      allowed: false,
      reason: 'major_event_cooldown'
    });

    // At exactly +MIN_TURNS_BETWEEN_MAJOR_EVENTS turns, default majorTrigger is allowed again
    const turn60 = { ...state, globalTurn: 10 + MIN_TURNS_BETWEEN_MAJOR_EVENTS };
    expect(evaluatePacing(turn60, majorTrigger)).toEqual({ allowed: true });
  });

  test('emits ItemPickedUp (standard & currency) and ItemDropped from inventory intents', () => {
    let state = createTestGameState();
    const playerId = getPlayerEntityId(state)!;
    const pos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;

    // Ensure clean inventory so dropped index 0 is deterministic
    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, { ...inv, items: [] });

    let daggerId: EntityId;
    [state, daggerId] = spawnItem(state, 'test_dagger', pos.x, pos.y);
    let coinsId: EntityId;
    [state, coinsId] = spawnItem(state, 'test_coins', pos.x, pos.y);

    // Standard item pickup emits ItemPickedUp
    const pickDagger = processPickUpIntent(state, playerId, daggerId);
    expect(pickDagger.success).toBe(true);
    const pickedUpEvents = (pickDagger.events ?? []).filter(
      (evt): evt is ItemPickedUpEvent => evt.type === GameEventType.ItemPickedUp
    );
    expect(pickedUpEvents).toHaveLength(1);
    expect(pickedUpEvents[0]).toMatchObject({
      type: GameEventType.ItemPickedUp,
      entityId: playerId,
      itemId: daggerId
    });

    // Currency item pickup also emits ItemPickedUp
    const pickCoins = processPickUpIntent(pickDagger.state, playerId, coinsId);
    expect(pickCoins.success).toBe(true);
    const currencyPickupEvents = (pickCoins.events ?? []).filter(
      (evt): evt is ItemPickedUpEvent => evt.type === GameEventType.ItemPickedUp
    );
    expect(currencyPickupEvents).toHaveLength(1);
    expect(currencyPickupEvents[0]).toMatchObject({
      type: GameEventType.ItemPickedUp,
      entityId: playerId,
      itemId: coinsId
    });

    // Drop emits ItemDropped
    const dropRes = processDropIntent(pickCoins.state, playerId, 0);
    expect(dropRes.success).toBe(true);
    const droppedEvents = (dropRes.events ?? []).filter(
      (evt): evt is ItemDroppedEvent => evt.type === GameEventType.ItemDropped
    );
    expect(droppedEvents).toHaveLength(1);
    expect(droppedEvents[0]).toMatchObject({
      type: GameEventType.ItemDropped,
      entityId: playerId,
      itemId: daggerId
    });
  });

  test('emits EntityHealed through canonical healing SPOC and trigger heal consequence only when HP is restored', () => {
    let state = createTestGameState();
    const playerId = getPlayerEntityId(state)!;
    const fighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;

    // At full HP, healing restores 0 HP and emits no EntityHealed event
    const fullHealRes = applyHealingWithDelayedBuffer(state, playerId, 10, fighter.maxHp);
    expect(fullHealRes.hpRestored).toBe(0);
    expect(fullHealRes.state.events.some((e) => e.type === GameEventType.EntityHealed)).toBe(false);

    // Wounded actor healed via applyHealingWithDelayedBuffer emits EntityHealed with restored amount
    state = addComponent(state, playerId, { ...fighter, maxHp: 30, hp: 10 });
    const healRes = applyHealingWithDelayedBuffer(state, playerId, 8, 30);
    expect(healRes.hpRestored).toBe(8);
    const healedEvents = healRes.state.events.filter(
      (evt): evt is EntityHealedEvent => evt.type === GameEventType.EntityHealed
    );
    expect(healedEvents).toHaveLength(1);
    expect(healedEvents[0]).toMatchObject({
      type: GameEventType.EntityHealed,
      entityId: playerId,
      amount: 8
    });

    // Trigger heal consequence routes through canonical SPOC and emits EntityHealed clamped to missing HP
    const clearedState: GameState = { ...healRes.state, events: [] };
    const trigHealedState = applyHealAndCureConsequence(clearedState, playerId, { amount: 50 });
    const trigHealedEvents = trigHealedState.events.filter(
      (evt): evt is EntityHealedEvent => evt.type === GameEventType.EntityHealed
    );
    expect(trigHealedEvents).toHaveLength(1);
    expect(trigHealedEvents[0]).toMatchObject({
      type: GameEventType.EntityHealed,
      entityId: playerId,
      amount: 12
    });
  });

  test('emits EntityMoved on coordinate displacement and ally swap, but not on in-place no-op displacement', () => {
    let state = createTestGameState();
    const playerId = getPlayerEntityId(state)!;
    const startPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;

    // 1. Standard movement step emits EntityMoved alongside TileEntered
    const moveRes = processMoveIntent(state, {
      type: IntentType.Move,
      entityId: playerId,
      dx: 1,
      dy: 0
    });
    expect(moveRes.success).toBe(true);
    const movedEvents = (moveRes.events ?? []).filter(
      (evt): evt is EntityMovedEvent => evt.type === GameEventType.EntityMoved
    );
    expect(movedEvents).toHaveLength(1);
    expect(movedEvents[0]).toMatchObject({
      type: GameEventType.EntityMoved,
      entityId: playerId,
      x: startPos.x + 1,
      y: startPos.y
    });

    // 2. Displacing to the exact same anchor coordinate does not emit EntityMoved
    const sameTileRes = displaceEntityStep({
      state: moveRes.state,
      entityId: playerId,
      targetX: startPos.x + 1,
      targetY: startPos.y,
      context: { mode: 'voluntary_walk', isForced: false, provokesAoO: false }
    });
    expect(sameTileRes.anchorMoved).toBe(false);
    expect(sameTileRes.events.some((e) => e.type === GameEventType.EntityMoved)).toBe(false);

    // 3. Friendly swap emits EntityMoved for both swapped actors
    const allyTemplateId = 'friendly_ally_test';
    const stateWithAllyDef: GameState = {
      ...moveRes.state,
      campaign: {
        ...moveRes.state.campaign,
        entities: {
          ...moveRes.state.campaign.entities,
          [allyTemplateId]: {
            ...moveRes.state.campaign.entities['player']!,
            id: allyTemplateId,
            name: 'Friendly Scout',
            faction: 'player',
            isPlayer: false
          }
        }
      }
    };
    const [swapReadyState, allyId] = spawnEntity(
      stateWithAllyDef,
      allyTemplateId,
      startPos.x + 2,
      startPos.y
    );

    const swapRes = processMoveIntent(swapReadyState, {
      type: IntentType.Move,
      entityId: playerId,
      dx: 1,
      dy: 0
    });
    expect(swapRes.success).toBe(true);
    const swapMoved = (swapRes.events ?? []).filter(
      (evt): evt is EntityMovedEvent => evt.type === GameEventType.EntityMoved
    );
    expect(swapMoved).toHaveLength(2);
    expect(swapMoved).toContainEqual({
      type: GameEventType.EntityMoved,
      entityId: playerId,
      x: startPos.x + 2,
      y: startPos.y
    });
    expect(swapMoved).toContainEqual({
      type: GameEventType.EntityMoved,
      entityId: allyId,
      x: startPos.x + 1,
      y: startPos.y
    });
  });
});
