/**
 * @file Unit & integration tests for Milestone 254b Tier 1 Console primitives:
 * `targeting_primitives.ts`, `action_transaction.ts`, and read-only `canConsumeResourcePool`.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { canConsumeResourcePool, consumeResourcePool } from '../../src/core/ecs/ecs_lifecycle.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { initRNG } from '../../src/core/rng.ts';
import { runValidatedAction } from '../../src/systems/effects/action_transaction.ts';
import { addMessage, MessageLogCategory } from '../../src/systems/message.system.ts';
import {
  collectTargetsInScope,
  enterTargetingMode,
  pickLivingTargetAtPosition
} from '../../src/systems/targeting_primitives.ts';
import {
  ComponentType,
  type PositionComponent,
  type ResourcePoolComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function spawnActor(
  stateIn: GameState,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly z?: number;
    readonly hp: number;
    readonly factionId: string;
    readonly name: string;
  }
): { readonly state: GameState; readonly id: EntityId } {
  const [s1, id] = createEntity(stateIn);
  let state = addComponent(s1, id, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, id, { type: ComponentType.Name, name: opts.name, description: opts.name });
  state = addComponent(state, id, {
    type: ComponentType.Position,
    x: opts.x,
    y: opts.y,
    ...(opts.z !== undefined ? { z: opts.z } : {})
  });
  state = addComponent(state, id, { type: ComponentType.Faction, factionId: opts.factionId });
  if (opts.factionId === 'monsters') {
    state = addComponent(state, id, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  state = addComponent(state, id, {
    type: ComponentType.Fighter,
    hp: opts.hp,
    maxHp: Math.max(10, opts.hp),
    attack: 2,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  return { state, id };
}

describe('Milestone 254b: Tier 1 Console Targeting & Transaction Primitives', () => {
  it('enterTargetingMode sets targetingMode with z-elevation, radius, clamped maxRangeTiles, and optional context', () => {
    initRNG(25401);
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 4, playerY: 6 });
    const pos = getComponent(arena.state, arena.playerId, ComponentType.Position) as PositionComponent;
    const elevatedState = addComponent(arena.state, arena.playerId, { ...pos, z: 2 });

    const res = enterTargetingMode(elevatedState, arena.playerId, {
      maxRangeTiles: 0,
      radius: 3,
      promptMessage: 'Select target tile.',
      context: { verb: 'cast_spell', spellId: 'test_bolt', isOffensive: true }
    });

    expect(res.success).toBe(true);
    expect(res.state.targetingMode?.active).toBe(true);
    expect(res.state.targetingMode?.x).toBe(4);
    expect(res.state.targetingMode?.y).toBe(6);
    expect(res.state.targetingMode?.z).toBe(2);
    expect(res.state.targetingMode?.radius).toBe(3);
    expect(res.state.targetingMode?.maxRangeTiles).toBe(1);
    expect(res.state.targetingMode?.context?.spellId).toBe('test_bolt');

    const toggleRes = enterTargetingMode(elevatedState, arena.playerId, {
      promptMessage: 'Toggle targeting.',
      returnSuccess: false
    });
    expect(toggleRes.success).toBe(false);
    expect(toggleRes.state.targetingMode?.active).toBe(true);
    expect(toggleRes.state.targetingMode?.context).toBeUndefined();
  });

  it('pickLivingTargetAtPosition honors hostile_only, ally_only, hostile_first, and hostile_or_structural', () => {
    initRNG(25402);
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 5, playerY: 5 });
    let state = arena.state;

    const allySpawn = spawnActor(state, { x: 7, y: 5, hp: 10, factionId: 'player', name: 'Ally' });
    state = allySpawn.state;
    const foeSpawn = spawnActor(state, { x: 7, y: 5, hp: 10, factionId: 'monsters', name: 'Goblin' });
    state = foeSpawn.state;
    const deadFoe = spawnActor(state, { x: 8, y: 5, hp: 0, factionId: 'monsters', name: 'Corpse' });
    state = deadFoe.state;
    const [sWall, wallId] = createEntity(state);
    state = addComponent(sWall, wallId, { type: ComponentType.Position, x: 9, y: 5 });
    state = addComponent(state, wallId, {
      type: ComponentType.Structural,
      material: 'stone',
      hp: 20,
      maxHp: 20
    });
    state = updateSpatialIndex(state);

    expect(pickLivingTargetAtPosition(state, arena.playerId, { x: 7, y: 5 }, 'hostile_only')).toBe(foeSpawn.id);
    expect(pickLivingTargetAtPosition(state, arena.playerId, { x: 7, y: 5 }, 'ally_only')).toBe(allySpawn.id);
    expect(pickLivingTargetAtPosition(state, arena.playerId, { x: 7, y: 5 }, 'hostile_first')).toBe(foeSpawn.id);
    expect(pickLivingTargetAtPosition(state, arena.playerId, { x: 8, y: 5 }, 'hostile_only')).toBeUndefined();
    expect(pickLivingTargetAtPosition(state, arena.playerId, { x: 9, y: 5 }, 'hostile_only')).toBeUndefined();
    expect(pickLivingTargetAtPosition(state, arena.playerId, { x: 9, y: 5 }, 'hostile_or_structural')).toBe(wallId);
  });

  it('collectTargetsInScope filters self, area with custom distanceFn, enemy, and ally', () => {
    initRNG(25403);
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 5, playerY: 5 });
    let state = arena.state;

    const closeFoe = spawnActor(state, { x: 7, y: 5, hp: 12, factionId: 'monsters', name: 'Near Foe' });
    state = closeFoe.state;
    const farFoe = spawnActor(state, { x: 12, y: 5, hp: 12, factionId: 'monsters', name: 'Far Foe' });
    state = farFoe.state;
    state = updateSpatialIndex(state);

    expect(collectTargetsInScope(state, arena.playerId, 'self', { x: 0, y: 0 }, 0)).toEqual([arena.playerId]);

    const inAreaFt = collectTargetsInScope(
      state,
      arena.playerId,
      'area',
      { x: 6, y: 5 },
      10,
      (ax, ay, _az, bx, by, _bz) => Math.max(Math.abs(ax - bx), Math.abs(ay - by)) * 5
    );
    expect(inAreaFt).toContain(arena.playerId);
    expect(inAreaFt).toContain(closeFoe.id);
    expect(inAreaFt).not.toContain(farFoe.id);
    expect(collectTargetsInScope(state, arena.playerId, 'enemy', { x: 7, y: 5 }, 0)).toEqual([closeFoe.id]);
    expect(collectTargetsInScope(state, arena.playerId, 'ally', { x: 7, y: 5 }, 0)).toEqual([arena.playerId]);
  });

  it('runValidatedAction skips commit on validate or execute failure and preserves failure diagnostics', () => {
    initRNG(25404);
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 2, playerY: 2 });

    let commitCalls = 0;
    const valFail = runValidatedAction({
      state: arena.state,
      validate: (s) => ({
        ok: false,
        state: addMessage(s, 'Blocked at validate', MessageLogCategory.System)
      }),
      execute: (s) => ({ state: s, success: true }),
      commit: (s) => {
        commitCalls++;
        return s;
      }
    });
    expect(valFail.success).toBe(false);
    expect(commitCalls).toBe(0);
    expect(valFail.state.messages.some((l) => l.text === 'Blocked at validate')).toBe(true);

    const execFail = runValidatedAction({
      state: arena.state,
      validate: (s) => ({ ok: true, plan: { cost: 2 } }),
      execute: (s, plan) => ({
        state: addMessage(s, `Exec failed (${plan.cost})`, MessageLogCategory.System),
        success: false,
        reason: 'no_target'
      }),
      commit: (s) => {
        commitCalls++;
        return s;
      }
    });
    expect(execFail.success).toBe(false);
    expect(commitCalls).toBe(0);
    expect(execFail.state.messages.some((l) => l.text === 'Exec failed (2)')).toBe(true);

    const okRes = runValidatedAction({
      state: arena.state,
      validate: (s) => ({ ok: true, plan: { cost: 3 } }),
      execute: (s) => ({ state: s, success: true }),
      commit: (s, plan) => {
        commitCalls++;
        return { ...s, globalTurn: s.globalTurn + plan.cost };
      }
    });
    expect(okRes.success).toBe(true);
    expect(commitCalls).toBe(1);
    expect(okRes.state.globalTurn).toBe(arena.state.globalTurn + 3);
  });

  it('canConsumeResourcePool validates read-only without mutating charges or cooldowns', () => {
    initRNG(25405);
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 2, playerY: 2 });
    const poolComp: ResourcePoolComponent = {
      type: ComponentType.ResourcePool,
      pools: {
        test_pool: {
          poolId: 'test_pool',
          label: 'Test Pool',
          current: 2,
          max: 2,
          refreshTrigger: 'long_rest',
          sourceId: 'test'
        }
      }
    };
    const state = addComponent(arena.state, arena.playerId, poolComp);

    expect(canConsumeResourcePool(state, arena.playerId, 'test_pool', 2).allowed).toBe(true);
    expect(canConsumeResourcePool(state, arena.playerId, 'test_pool', 3).allowed).toBe(false);
    expect(canConsumeResourcePool(state, arena.playerId, 'missing_pool', 1).allowed).toBe(false);
    expect(
      (getComponent(state, arena.playerId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['test_pool']
        ?.current
    ).toBe(2);

    const spent = consumeResourcePool(state, arena.playerId, 'test_pool', 2);
    expect(spent.allowed).toBe(true);
    expect(canConsumeResourcePool(spent.state, arena.playerId, 'test_pool', 1).allowed).toBe(false);
  });
});
