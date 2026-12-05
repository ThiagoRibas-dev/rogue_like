import { describe, expect, test } from 'bun:test';
import { PLACE_TAG_HOME, PLACE_TAG_SHRINE, ScheduleActivityKind } from '../../src/constants/schedule.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { serializeGameState, type SerializedSavePayload } from '../../src/core/save.ts';
import { isTileKeyInFov } from '../../src/map/map_accessor.ts';
import { getAreaPlaceAnchors } from '../../src/systems/labor/job_blackboard.ts';
import { processChangeAreaIntent, updateExploredTiles } from '../../src/systems/map.system.ts';
import { syncAllActorsNeedsToTurn } from '../../src/systems/psychology/needs.system.ts';
import { advanceWorldTimeBulk } from '../../src/systems/world_time_skip.ts';
import { type CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type NeedsComponent,
  type PositionComponent,
  type ScheduleComponent
} from '../../src/types/components.types.ts';
import { type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { initRNG } from '../../src/core/rng.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function runScheduleCatchupRun(
  baseCampaign: CampaignData,
  seed: number
): {
  readonly payload: SerializedSavePayload;
  readonly offscreenFinalPos: PositionComponent;
  readonly onscreenMidPos: PositionComponent;
  readonly shrineAnchor: { readonly x: number; readonly y: number };
  readonly midSyncTurn: number;
  readonly idempotentSyncTurn: number;
} {
  initRNG(seed);
  const campaign: CampaignData = {
    ...baseCampaign,
    rules: {
      ...baseCampaign.rules,
      map: { ...baseCampaign.rules.map, startingAreaId: 'shroudgarde_gate' }
    }
  };

  let state: GameState = buildGameState(campaign, seed);
  const playerId = getPlayerEntityId(state)!;

  const enterRes = processChangeAreaIntent(state, {
    type: IntentType.ChangeArea,
    entityId: playerId,
    targetAreaId: 'shroudgarde_courtyard',
    targetX: 1,
    targetY: 5
  });
  expect(enterRes.success).toBe(true);
  state = updateExploredTiles({ ...enterRes.state, fovNeedsUpdate: true });

  // Offscreen persistent villager at northeast corner (beyond FOV) & onscreen barkeep beside player (inside FOV)
  let offscreenId: EntityId;
  [state, offscreenId] = spawnEntity(state, 'villager_subverted', 18, 2);
  let onscreenId: EntityId;
  [state, onscreenId] = spawnEntity(state, 'barkeep_bertram', 3, 5);

  const offscreenSched = getComponent(state, offscreenId, ComponentType.Schedule) as ScheduleComponent;
  const { templateId: _dropOffTpl, ...restOffSched } = offscreenSched;
  state = addComponent(state, offscreenId, {
    ...restOffSched,
    customBlocks: [
      { startHour: 0, endHour: 24, activityId: ScheduleActivityKind.Worship, placeTag: PLACE_TAG_SHRINE, priority: 10 }
    ]
  });

  const onscreenSched = getComponent(state, onscreenId, ComponentType.Schedule) as ScheduleComponent;
  const { templateId: _dropOnTpl, ...restOnSched } = onscreenSched;
  state = addComponent(state, onscreenId, {
    ...restOnSched,
    customBlocks: [
      { startHour: 0, endHour: 24, activityId: ScheduleActivityKind.Sleep, placeTag: PLACE_TAG_HOME, priority: 10 }
    ]
  });

  expect(isTileKeyInFov(state, 18, 2, 0)).toBe(false);
  expect(isTileKeyInFov(state, 3, 5, 0)).toBe(true);

  // Advance 120 turns (~2 hours): offscreen NPC relocates analytically to shrine; onscreen NPC does NOT teleport in FOV
  state = advanceWorldTimeBulk(state, 120, playerId).state;
  const shrineAnchor = getAreaPlaceAnchors(state, 'shroudgarde_courtyard', PLACE_TAG_SHRINE)[0]!;
  const offscreenMidPos = getComponent(state, offscreenId, ComponentType.Position) as PositionComponent;
  const onscreenMidPos = getComponent(state, onscreenId, ComponentType.Position) as PositionComponent;
  expect(
    Math.max(Math.abs(offscreenMidPos.x - shrineAnchor.x), Math.abs(offscreenMidPos.y - shrineAnchor.y))
  ).toBeLessThanOrEqual(2);
  expect(onscreenMidPos.x).toBe(3);
  expect(onscreenMidPos.y).toBe(5);

  // Needs sync monotonicity: invoking syncAllActorsNeedsToTurn at current globalTurn produces no double-tick jump
  const midSyncTurn =
    (getComponent(state, playerId, ComponentType.Needs) as NeedsComponent | undefined)?.lastSyncTurn ?? state.globalTurn;
  const resynced = syncAllActorsNeedsToTurn(state, state.globalTurn);
  const idempotentSyncTurn =
    (getComponent(resynced, playerId, ComponentType.Needs) as NeedsComponent | undefined)?.lastSyncTurn ??
    resynced.globalTurn;

  // Transition back out to shroudgarde_gate, advance bulk turns while area is dormant, and return to courtyard
  const leaveRes = processChangeAreaIntent(resynced, {
    type: IntentType.ChangeArea,
    entityId: playerId,
    targetAreaId: 'shroudgarde_gate',
    targetX: 10,
    targetY: 2
  });
  expect(leaveRes.success).toBe(true);
  const awayState = advanceWorldTimeBulk(leaveRes.state, 90, playerId).state;

  const returnRes = processChangeAreaIntent(awayState, {
    type: IntentType.ChangeArea,
    entityId: playerId,
    targetAreaId: 'shroudgarde_courtyard',
    targetX: 10,
    targetY: 1
  });
  expect(returnRes.success).toBe(true);
  const finalState = returnRes.state;
  const offscreenFinalPos = getComponent(finalState, offscreenId, ComponentType.Position) as PositionComponent;

  return {
    payload: serializeGameState(finalState),
    offscreenFinalPos,
    onscreenMidPos,
    shrineAnchor,
    midSyncTurn,
    idempotentSyncTurn
  };
}

describe('Cross-Concern Integration — World Time Skip, Schedule Catch-Up, Area Transitions & Seed Determinism', () => {
  const cachedShroudgarde = loadCampaignFromDisk('shroudgarde');

  test('bulk time advance + offscreen vs in-FOV schedule catch-up + monotonic needs + round-trip area transitions stay byte-identical under equal seed', () => {
    const runA = runScheduleCatchupRun(cachedShroudgarde, 20742);
    const runB = runScheduleCatchupRun(cachedShroudgarde, 20742);

    expect(runA.midSyncTurn).toBe(runA.idempotentSyncTurn);
    expect(runA.onscreenMidPos.x).toBe(3);
    expect(runA.onscreenMidPos.y).toBe(5);
    expect(
      Math.max(
        Math.abs(runA.offscreenFinalPos.x - runA.shrineAnchor.x),
        Math.abs(runA.offscreenFinalPos.y - runA.shrineAnchor.y)
      )
    ).toBeLessThanOrEqual(2);

    expect(JSON.stringify(runA.payload)).toBe(JSON.stringify(runB.payload));
  });
});
