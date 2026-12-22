import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { getGameState, processTurn, setGameState } from '../../src/core/game-loop.ts';
import {
  clearInputQueue,
  enqueueIntent,
  getInputQueueSize,
  isReplayQueueActive,
  loadInputQueue
} from '../../src/core/input_queue.ts';
import { initRNG } from '../../src/core/rng.ts';
import { validateAreas } from '../../src/editor/validator/area.validator.ts';
import { FLANKED_STATUS_ID, syncSpatialFlankingGraph } from '../../src/rulesets/dnd35e/spatial/flanking_graph.ts';
import {
  computeReachableFloorKeys,
  generateAndPopulateAreaFloor,
  resolveSafePlacedCoords
} from '../../src/systems/map/map_generation_spawner.ts';
import { processMoveIntent } from '../../src/systems/movement.system.ts';
import { ComponentType, type PositionComponent, type StatusEffectsComponent } from '../../src/types/components.types.ts';
import { EngineMode, type GameState, UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');

describe('Playtest Stabilization — Flanking Fast-Path, TurnBased Queue Drain & Placement Guards', () => {
  test('syncSpatialFlankingGraph takes O(N) peaceful fast-path when no hostile pairs exist and still clears stale flanking', () => {
    initRNG(9101);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5 });

    // Spawn a friendly NPC: zero mutually hostile living pairs.
    const [s1, npcId] = createEntity(s0);
    let peacefulState = addComponent(s1, npcId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    peacefulState = addComponent(peacefulState, npcId, { type: ComponentType.Faction, factionId: 'player' });
    peacefulState = addComponent(peacefulState, npcId, {
      type: ComponentType.Fighter,
      hp: 20,
      maxHp: 20,
      attack: 2,
      defense: 10,
      level: 1,
      xp: 0,
      xpGiven: 0
    });

    // Exact reference identity returned on peaceful maps with no stale flanking statuses.
    const afterPeaceful = syncSpatialFlankingGraph(peacefulState);
    expect(afterPeaceful).toBe(peacefulState);

    // If a stale flanking status lingers after combat ends, peaceful fast-path still cleans it up.
    const staleState = addComponent(peacefulState, playerId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: FLANKED_STATUS_ID,
          duration: 1
        }
      ]
    });
    const cleaned = syncSpatialFlankingGraph(staleState);
    const cleanedStatuses = getComponent(cleaned, playerId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect((cleanedStatuses?.activeEffects ?? []).some((e) => e.effectId === FLANKED_STATUS_ID)).toBe(false);

    // Downed actors (hp <= 0) also clear stale flanking statuses on peaceful fast-path.
    const downedWithFlank = addComponent(
      addComponent(peacefulState, npcId, {
        type: ComponentType.Fighter,
        hp: -2,
        maxHp: 20,
        attack: 2,
        defense: 10,
        level: 1,
        xp: 0,
        xpGiven: 0
      }),
      npcId,
      {
        type: ComponentType.StatusEffects,
        activeEffects: [{ effectId: FLANKED_STATUS_ID, duration: 1 }]
      }
    );
    const downedCleaned = syncSpatialFlankingGraph(downedWithFlank);
    const downedStatuses = getComponent(downedCleaned, npcId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect((downedStatuses?.activeEffects ?? []).some((e) => e.effectId === FLANKED_STATUS_ID)).toBe(false);
  });

  test('TurnBased queue clears leftover player moves after turn end while preserving replay queues', () => {
    initRNG(9102);
    const classicCampaign = loadCampaignFromDisk('default');
    const { state: s0, playerId } = buildOpenArenaState(classicCampaign, { playerX: 5, playerY: 5 });
    const tbState: GameState = { ...s0, engineMode: EngineMode.TurnBased };

    clearInputQueue();
    setGameState(tbState);

    // Pre-buffer three move intents and process a single player turn in TurnBased mode.
    enqueueIntent({ type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 });
    enqueueIntent({ type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 });
    enqueueIntent({ type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 });
    processTurn(playerId);

    // Only one step should have executed before leftover queued moves were cleared at turn end.
    const afterState = getGameState();
    const pos = getComponent(afterState, playerId, ComponentType.Position) as PositionComponent;
    expect(pos.x).toBe(6);
    expect(pos.y).toBe(5);
    expect(getInputQueueSize()).toBe(0);

    // Replay queues loaded via loadInputQueue must set isReplayQueueActive until drained or cleared.
    loadInputQueue([
      { type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 },
      { type: IntentType.Move, entityId: playerId, dx: 0, dy: 1 }
    ]);
    expect(isReplayQueueActive()).toBe(true);
    clearInputQueue();
    expect(isReplayQueueActive()).toBe(false);

    // RealTimeWithPause must preserve queued player intents across a single processed turn.
    const rtwpState: GameState = { ...s0, engineMode: EngineMode.RealTimeWithPause };
    clearInputQueue();
    setGameState(rtwpState);
    enqueueIntent({ type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 });
    enqueueIntent({ type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 });
    processTurn(playerId);
    expect(getInputQueueSize()).toBe(1);
    clearInputQueue();
  });

  test('Static area validator emits hard error when placedEntities stand on walls, empty space, or OOB', async () => {
    const mutatedCampaign = loadCampaignFromDisk('dnd35e-crypt');
    const floorTileId = Object.values(mutatedCampaign.tiles).find((t) => t.walkable)?.id ?? 'stone_floor';
    const wallTileId = Object.values(mutatedCampaign.tiles).find((t) => !t.walkable)?.id ?? 'stone_wall';
    const firstNpcId = Object.keys(mutatedCampaign.entities).find((id) => id !== 'player') ?? 'player';

    mutatedCampaign.areas['test_invalid_placement'] = {
      id: 'test_invalid_placement',
      name: 'Invalid Placement Test',
      generatorType: 'static',
      width: 5,
      height: 5,
      staticMap: {
        legend: {
          '.': floorTileId,
          '#': wallTileId
        },
        layout: ['#####', '#...#', '#. .#', '#...#', '#####']
      },
      placedEntities: [
        { templateId: firstNpcId, x: 0, y: 0, z: 0 }, // solid wall '#'
        { templateId: firstNpcId, x: 2, y: 2, z: 0 }, // empty space ' '
        { templateId: firstNpcId, x: 9, y: 9, z: 0 } // out of bounds
      ],
      connections: []
    };

    const errors = await validateAreas(mutatedCampaign);
    const areaErrors = errors.filter(
      (e) => e.path.startsWith('/areas/test_invalid_placement/placedEntities/') && e.severity === 'error'
    );
    expect(areaErrors.length).toBeGreaterThanOrEqual(3);
  });

  test('Procedural placement guard relocates wall placements onto reachable floor and returns null on solid maps', () => {
    initRNG(9103);
    const { state: s0 } = buildOpenArenaState(campaign, { width: 7, height: 7, playerX: 3, playerY: 3 });
    const wallTileId = Object.values(campaign.tiles).find((t) => !t.walkable)?.id ?? 'stone_wall';

    // Border walls around open 5x5 floor interior.
    const borderedMap = {
      ...s0.map,
      tiles: s0.map.tiles.map((t) =>
        t.x === 0 || t.y === 0 || t.x === 6 || t.y === 6 ? { ...t, tileId: wallTileId } : t
      )
    };
    const borderedState: GameState = { ...s0, map: borderedMap };
    const reachable = computeReachableFloorKeys(borderedState, borderedMap, 3, 3, 0);
    const occupied = new Set<string>(['3,3,0']);

    const relocated = resolveSafePlacedCoords(borderedState, borderedMap, occupied, 0, 0, 0, {
      reachableKeys: reachable,
      contextLabel: 'test_npc'
    });
    expect(relocated).not.toBeNull();
    expect(relocated!.relocated).toBe(true);
    expect(reachable.has(`${relocated!.x},${relocated!.y},0`)).toBe(true);

    // Completely solid wall map must return null rather than placing inside a wall.
    const solidMap = {
      ...s0.map,
      tiles: s0.map.tiles.map((t) => ({ ...t, tileId: wallTileId }))
    };
    const solidState: GameState = { ...s0, map: solidMap };
    const impossible = resolveSafePlacedCoords(solidState, solidMap, new Set<string>(), 2, 2, 0, {
      contextLabel: 'solid_map_npc'
    });
    expect(impossible).toBeNull();
  });

  test('Bump-to-talk guard blocks triggering dialogue with an NPC sitting on a non-walkable wall tile', () => {
    initRNG(9104);
    const { state: s0, playerId } = buildOpenArenaState(campaign, { width: 7, height: 7, playerX: 3, playerY: 3 });
    const wallTileId = Object.values(campaign.tiles).find((t) => !t.walkable)?.id ?? 'stone_wall';

    // Put a wall at (4, 3) and place an NPC with a DialogueComponent directly inside that wall tile.
    let state: GameState = {
      ...s0,
      map: {
        ...s0.map,
        tiles: s0.map.tiles.map((t) => (t.x === 4 && t.y === 3 ? { ...t, tileId: wallTileId } : t))
      }
    };
    const [s1, npcId] = createEntity(state);
    state = addComponent(s1, npcId, { type: ComponentType.Position, x: 4, y: 3, z: 0 });
    state = addComponent(state, npcId, { type: ComponentType.Faction, factionId: 'player' });
    state = addComponent(state, npcId, { type: ComponentType.Dialogue, dialogueId: 'test_dlg' });

    const moveRes = processMoveIntent(state, playerId, 1, 0);
    expect(moveRes.state.uiMode).toBe(UIMode.Game);
    expect(moveRes.state.activeDialogue).toBeUndefined();
    const pos = getComponent(moveRes.state, playerId, ComponentType.Position) as PositionComponent;
    expect(pos.x).toBe(3);
    expect(pos.y).toBe(3);

    // Missing/OOB blocker tile must also be treated as non-walkable (no bump-to-talk).
    const oobNpcState = addComponent(state, npcId, { type: ComponentType.Position, x: 99, y: 99, z: 0 });
    const oobMoveRes = processMoveIntent(oobNpcState, playerId, 1, 0);
    expect(oobMoveRes.state.activeDialogue).toBeUndefined();
  });

  test('shroudgarde_courtyard keeps portal-paired wooden_door fixtures and patrol_post on their authored coordinates', () => {
    initRNG(9105);
    const shroudCampaign = loadCampaignFromDisk('shroudgarde');
    const { state: s0 } = buildOpenArenaState(shroudCampaign, { playerX: 10, playerY: 5 });
    const pop = generateAndPopulateAreaFloor(s0, 'shroudgarde_courtyard', 10, 5, new Map());

    const coordsFor = (templateId: string): string[] => {
      const coords: string[] = [];
      for (const id of pop.nextEntities) {
        const comps = pop.nextComponents.get(id);
        const tpl = comps?.[ComponentType.Template] as { templateId?: string } | undefined;
        const pos = comps?.[ComponentType.Position] as PositionComponent | undefined;
        if (tpl?.templateId === templateId && pos) {
          coords.push(`${pos.x},${pos.y}`);
        }
      }
      return coords;
    };

    const doorCoords = coordsFor('wooden_door');
    expect(doorCoords).toContain('10,1');
    expect(doorCoords).toContain('1,5');
    expect(doorCoords).toContain('10,9');

    const postCoords = coordsFor('patrol_post');
    expect(postCoords).toContain('10,8');
  });
});
