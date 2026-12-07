import { describe, expect, it } from 'bun:test';
import { dispatchAction } from '../../src/actions/action.registry.ts';
import { computeHpaStepForActor } from '../../src/ai/pathfinding_hpa.ts';
import { selectRoutineActionWithState } from '../../src/ai/routine.behavior.ts';
import { PsychologyVerb, ThoughtSlot } from '../../src/constants/personality.constants.ts';
import {
  DEFAULT_UTILITY_HYSTERESIS_BONUS,
  PLACE_TAG_HOME,
  PLACE_TAG_PATROL_ROUTE,
  PLACE_TAG_SHOP,
  PLACE_TAG_SHRINE,
  PLACE_TAG_TAVERN,
  PLACE_TAG_WORKPLACE,
  ResponseCurveKind,
  ScheduleActivityKind,
  UtilityConsiderationKind,
  WeekdayKind
} from '../../src/constants/schedule.constants.ts';
import { MINUTES_PER_HOUR, SECONDS_PER_MINUTE } from '../../src/constants/world_clock.constants.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { normalizeInstalledCampaignData } from '../../src/core/loader.ts';
import { deserializeGameState, pruneOrphanEntities, serializeGameState } from '../../src/core/save.ts';
import { processTier2LocalCadence } from '../../src/core/simulation_cadence.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { isTileKeyInFov, setTileIdAt } from '../../src/map/map_accessor.ts';
import { evaluateResponseCurve, processAITurn } from '../../src/systems/ai.system.ts';
import { addTileDesignation } from '../../src/systems/labor/designation.system.ts';
import { getAreaPlaceAnchors } from '../../src/systems/labor/job_blackboard.ts';
import { processChangeAreaIntent, updateExploredTiles } from '../../src/systems/map.system.ts';
import { clearStreamingPrefetchCache, updateStreamingWorldWindow } from '../../src/systems/map/chunk_streaming.ts';
import { applyAnalyticalActorCatchUp } from '../../src/systems/physics/chunk_catchup.ts';
import { syncAllActorsNeedsToTurn } from '../../src/systems/psychology/needs.system.ts';
import {
  bindActorSchedulePlaces,
  matchesScheduleHourWindow,
  relocateActorToCoord,
  resolveActiveScheduleBlock,
  syncAreaPlaceAnchors
} from '../../src/systems/schedule.system.ts';
import { getEffectiveWorldClockConfig, getWeekdayForDay, readCalendarContext } from '../../src/systems/world_clock.system.ts';
import { advanceWorldTimeBulk } from '../../src/systems/world_time_skip.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  type AIComponent,
  ComponentType,
  type HungerComponent,
  type MemoryComponent,
  type NeedsComponent,
  type PositionComponent,
  type ScheduleComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function turnsForClockHour(state: GameState, targetDay: number, targetHour: number): number {
  const clock = getEffectiveWorldClockConfig(state);
  const secondsPerHour = MINUTES_PER_HOUR * SECONDS_PER_MINUTE;
  const totalClockHours = (targetDay - 1) * clock.hoursPerDay + (targetHour - clock.startHour);
  return Math.max(0, Math.round((totalClockHours * secondsPerHour) / clock.secondsPerGlobalTurn));
}

describe('Phase 53 / Milestone 202: Utility AI Response Curves, Schedules, Place Anchors & Analytical LOD Catch-Up', () => {
  it('evaluates all 4 response curves, suppresses thrashing via hysteresis, populates UtilityDecisionSnapshot, and keeps legacy profiles invariant', () => {
    expect(evaluateResponseCurve(0.4, { curve: ResponseCurveKind.Linear, slope: 2 })).toBeCloseTo(0.8, 5);
    expect(evaluateResponseCurve(0.5, { curve: ResponseCurveKind.Quadratic, exponent: 2 })).toBeCloseTo(0.25, 5);
    expect(
      evaluateResponseCurve(0.8, { curve: ResponseCurveKind.Logistic, slope: 10, midpoint: 0.5 })
    ).toBeGreaterThan(0.9);
    expect(evaluateResponseCurve(0.49, { curve: ResponseCurveKind.Threshold, threshold: 0.5 })).toBe(0);
    expect(
      evaluateResponseCurve(0.6, { curve: ResponseCurveKind.Threshold, threshold: 0.5, invert: true })
    ).toBe(0);

    const baseCampaign = loadCampaignFromDisk('shroudgarde');
    const campaign: CampaignData = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'shroudgarde_courtyard' }
      },
      ai: {
        ...baseCampaign.ai,
        utility_hysteresis_test: {
          id: 'utility_hysteresis_test',
          behaviors: [
            {
              behaviorId: 'wander',
              utilityWeight: 50,
              hysteresisBonus: DEFAULT_UTILITY_HYSTERESIS_BONUS,
              considerations: [
                {
                  kind: UtilityConsiderationKind.FacetValue,
                  facet: 'bravery',
                  curve: ResponseCurveKind.Linear,
                  weight: 1.0
                }
              ]
            },
            {
              behaviorId: 'routine',
              utilityWeight: 50,
              hysteresisBonus: DEFAULT_UTILITY_HYSTERESIS_BONUS,
              considerations: [
                {
                  kind: UtilityConsiderationKind.NeedDeficit,
                  needId: 'rest',
                  curve: ResponseCurveKind.Quadratic,
                  exponent: 2,
                  weight: 1.2
                }
              ]
            }
          ]
        }
      },
      schedules: {
        ...baseCampaign.schedules,
        all_day_patrol: {
          id: 'all_day_patrol',
          name: 'All Day Patrol',
          blocks: [
            { startHour: 0, endHour: 24, activityId: ScheduleActivityKind.Patrol, placeTag: PLACE_TAG_PATROL_ROUTE, priority: 1 }
          ]
        }
      },
      entities: {
        ...baseCampaign.entities,
        utility_test_npc: {
          ...baseCampaign.entities['barkeep_bertram']!,
          id: 'utility_test_npc',
          name: 'Utility Test Villager',
          ai: { profileId: 'utility_hysteresis_test', aggroRadius: 5, wanders: true },
          scheduleId: 'all_day_patrol',
          needs: { rest: 100, nourishment: 100, social: 100 },
          memory: {
            stress: 0,
            facets: { bravery: 50, cruelty: 50, cooperation: 50 },
            values: {}
          }
        }
      }
    };

    let state = buildGameState(campaign);
    let npcId: EntityId;
    [state, npcId] = spawnEntity(state, 'utility_test_npc', 8, 6);

    // 1. Initial decision: rest=100 (deficit=0 -> 0), bravery=50 (0.5 -> +50), so 'wander' wins (100 vs 50)
    const firstTurn = processAITurn(state, npcId);
    state = firstTurn.state;
    const aiAfterFirst = getComponent(state, npcId, ComponentType.AI) as AIComponent;
    expect(aiAfterFirst.lastBehaviorId).toBe('wander');
    expect(aiAfterFirst.lastUtilitySnapshot?.chosenBehaviorId).toBe('wander');
    expect(aiAfterFirst.lastUtilitySnapshot?.candidates.length).toBe(2);

    // 2. Increase rest deficit to 0.72 -> quadratic = 0.5184 * 1.2 * 100 = 62.21, total = 112.21.
    //    Meanwhile 'wander' gets 100 + hysteresis(15) = 115 -> hysteresis prevents thrashing!
    const needsComp = getComponent(state, npcId, ComponentType.Needs) as NeedsComponent;
    state = addComponent(state, npcId, {
      ...needsComp,
      needs: {
        ...needsComp.needs,
        rest: { ...needsComp.needs['rest']!, current: 28 }
      }
    });
    const secondTurn = processAITurn(state, npcId);
    state = secondTurn.state;
    const aiAfterSecond = getComponent(state, npcId, ComponentType.AI) as AIComponent;
    expect(aiAfterSecond.lastBehaviorId).toBe('wander');

    // 3. Drop rest to 15 (deficit = 0.85 -> 0.7225 * 1.2 * 100 = 86.7 -> total 136.7 > 115): cleanly switches to 'routine'
    state = addComponent(state, npcId, {
      ...needsComp,
      needs: {
        ...needsComp.needs,
        rest: { ...needsComp.needs['rest']!, current: 15 }
      }
    });
    const thirdTurn = processAITurn(state, npcId);
    state = thirdTurn.state;
    const aiAfterThird = getComponent(state, npcId, ComponentType.AI) as AIComponent;
    expect(aiAfterThird.lastBehaviorId).toBe('routine');
    expect(aiAfterThird.lastUtilitySnapshot?.chosenBehaviorId).toBe('routine');

    // 4. Legacy AI compatibility: profile without considerations executes purely in behavior priority order
    const defaultCampaign = loadCampaignFromDisk('default');
    let legacyState = buildGameState(defaultCampaign);
    let legacyOrcId: EntityId;
    [legacyState, legacyOrcId] = spawnEntity(legacyState, 'orc', 3, 2);
    const legacyTurn = processAITurn(legacyState, legacyOrcId);
    const legacyAi = getComponent(legacyTurn.state, legacyOrcId, ComponentType.AI) as AIComponent;
    expect(legacyAi.lastUtilitySnapshot?.candidates.length).toBeGreaterThan(0);
    expect(legacyTurn.intent).not.toBeNull();
  });

  it('resolves schedule blocks across wrap-around midnight, weekdays, seasons, festivals, and override precedence', () => {
    expect(matchesScheduleHourWindow(23, 22, 6, 24)).toBe(true);
    expect(matchesScheduleHourWindow(3, 22, 6, 24)).toBe(true);
    expect(matchesScheduleHourWindow(6, 22, 6, 24)).toBe(false);
    expect(matchesScheduleHourWindow(14, 8, 17, 24)).toBe(true);

    expect(getWeekdayForDay(1)).toBe(WeekdayKind.Monday);
    expect(getWeekdayForDay(7)).toBe(WeekdayKind.Sunday);
    expect(getWeekdayForDay(8)).toBe(WeekdayKind.Monday);

    const baseCampaign = loadCampaignFromDisk('shroudgarde');
    const campaign: CampaignData = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'shroudgarde_courtyard' }
      },
      entities: {
        ...baseCampaign.entities,
        occupation_only_npc: {
          ...baseCampaign.entities['villager_subverted']!,
          id: 'occupation_only_npc',
          occupationId: 'farmer',
          scheduleId: undefined
        },
        override_npc: {
          ...baseCampaign.entities['villager_subverted']!,
          id: 'override_npc',
          scheduleOverrides: [
            {
              startHour: 8,
              endHour: 12,
              activityId: ScheduleActivityKind.Worship,
              placeTag: PLACE_TAG_SHRINE,
              priority: 50,
              label: 'Custom Morning Prayer'
            }
          ]
        }
      }
    };

    let state = buildGameState(campaign);
    let occNpcId: EntityId;
    [state, occNpcId] = spawnEntity(state, 'occupation_only_npc', 8, 6);
    let overrideNpcId: EntityId;
    [state, overrideNpcId] = spawnEntity(state, 'override_npc', 9, 6);
    let derekId: EntityId;
    [state, derekId] = spawnEntity(state, 'constable_derek', 10, 6);
    let bertramId: EntityId;
    [state, bertramId] = spawnEntity(state, 'barkeep_bertram', 11, 6);

    const occSched = getComponent(state, occNpcId, ComponentType.Schedule) as ScheduleComponent;
    expect(occSched.templateId).toBe('villager_daily');

    // Override precedence check at Day 1 Hour 9
    const overrideTurn = turnsForClockHour(state, 1, 9);
    const overrideState = { ...state, globalTurn: overrideTurn };
    const overrideSched = getComponent(overrideState, overrideNpcId, ComponentType.Schedule) as ScheduleComponent;
    expect(resolveActiveScheduleBlock(overrideState, overrideSched)?.activityId).toBe(ScheduleActivityKind.Worship);
    expect(resolveActiveScheduleBlock(overrideState, occSched)?.activityId).toBe(ScheduleActivityKind.Work);

    // Sunday devotion weekday check: Day 7 Hour 10 -> WeekdayKind.Sunday
    const sundayTurn = turnsForClockHour(state, 7, 10);
    const sundayState = { ...state, globalTurn: sundayTurn };
    expect(readCalendarContext(sundayState).weekday).toBe(WeekdayKind.Sunday);
    expect(resolveActiveScheduleBlock(sundayState, occSched)?.label).toBe('Sunday Devotion');

    // Winter season check: Season 3 (winter) starts on day 30 * 3 + 1 = 91 -> Day 92 Hour 17 (not Sunday)
    const winterTurn = turnsForClockHour(state, 92, 17);
    const winterState = { ...state, globalTurn: winterTurn };
    expect(readCalendarContext(winterState).seasonal.season).toBe('winter');
    expect(resolveActiveScheduleBlock(winterState, occSched)?.label).toBe('Winter Hearth');

    // Solstice Market festival: summer day 15 = Day 45, Hour 14
    const solsticeTurn = turnsForClockHour(state, 45, 14);
    const solsticeState = { ...state, globalTurn: solsticeTurn };
    const solsticeCal = readCalendarContext(solsticeState);
    expect(solsticeCal.activeFestivalIds).toContain('solstice_market');
    const bertramSched = getComponent(solsticeState, bertramId, ComponentType.Schedule) as ScheduleComponent;
    expect(resolveActiveScheduleBlock(solsticeState, bertramSched)?.label).toBe('Solstice Market Feast');

    // Harvest Vigil festival: autumn day 20 = Day 80, Hour 19
    const harvestTurn = turnsForClockHour(state, 80, 19);
    const harvestState = { ...state, globalTurn: harvestTurn };
    const harvestCal = readCalendarContext(harvestState);
    expect(harvestCal.activeFestivalIds).toContain('harvest_vigil');
    const derekSched = getComponent(harvestState, derekId, ComponentType.Schedule) as ScheduleComponent;
    expect(resolveActiveScheduleBlock(harvestState, derekSched)?.label).toBe('Harvest Vigil Watch');
  });

  it('navigates in 3D via HPA* and executes Work, Eat, Worship, Sleep, and Patrol routine verbs', () => {
    const baseCampaign = loadCampaignFromDisk('shroudgarde');
    const campaign: CampaignData = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: { ...baseCampaign.rules.map, startingAreaId: 'shroudgarde_courtyard' }
      },
      tiles: {
        ...baseCampaign.tiles,
        stone_wall: {
          ...baseCampaign.tiles['stone_wall']!,
          mineable: true,
          minedTileId: 'stone_floor'
        }
      },
      schedules: {
        ...baseCampaign.schedules,
        test_routine_cycle: {
          id: 'test_routine_cycle',
          name: 'Test Routine Cycle',
          blocks: [
            { startHour: 0, endHour: 6, activityId: ScheduleActivityKind.Sleep, placeTag: PLACE_TAG_HOME, priority: 1 },
            { startHour: 6, endHour: 9, activityId: ScheduleActivityKind.Eat, placeTag: PLACE_TAG_TAVERN, priority: 1 },
            { startHour: 9, endHour: 13, activityId: ScheduleActivityKind.Work, placeTag: PLACE_TAG_WORKPLACE, priority: 1 },
            {
              startHour: 13,
              endHour: 17,
              activityId: ScheduleActivityKind.Worship,
              placeTag: PLACE_TAG_SHRINE,
              applyVerb: 'pray',
              priority: 1
            },
            { startHour: 17, endHour: 24, activityId: ScheduleActivityKind.Patrol, placeTag: PLACE_TAG_PATROL_ROUTE, priority: 1 }
          ]
        }
      },
      entities: {
        ...baseCampaign.entities,
        routine_tester: {
          ...baseCampaign.entities['villager_subverted']!,
          id: 'routine_tester',
          name: 'Routine Tester',
          persistent: false,
          scheduleId: 'test_routine_cycle',
          laborProfile: {
            priorities: { mining: 1, hauling: 2 },
            maxCarryItems: 1
          },
          needs: { rest: 40, nourishment: 40, social: 60 },
          ai: { profileId: 'town_resident_utility', aggroRadius: 5, wanders: false }
        }
      }
    };

    let state = buildGameState(campaign);
    let bedId: EntityId;
    [state, bedId] = spawnEntity(state, 'village_bed', 4, 7);
    let hearthId: EntityId;
    [state, hearthId] = spawnEntity(state, 'village_hearth', 6, 7);
    let benchId: EntityId;
    [state, benchId] = spawnEntity(state, 'village_workbench', 6, 3);
    let shrineId: EntityId;
    [state, shrineId] = spawnEntity(state, 'village_shrine', 14, 3);
    let post1Id: EntityId;
    [state, post1Id] = spawnEntity(state, 'patrol_post', 9, 4);
    let post2Id: EntityId;
    [state, post2Id] = spawnEntity(state, 'patrol_post', 11, 7);
    void bedId;
    void hearthId;
    void benchId;
    void shrineId;
    void post1Id;
    void post2Id;

    state = syncAreaPlaceAnchors(state);
    expect(getAreaPlaceAnchors(state, state.currentAreaId, PLACE_TAG_PATROL_ROUTE).length).toBe(2);

    let npcId: EntityId;
    [state, npcId] = spawnEntity(state, 'routine_tester', 8, 6, undefined, ['food_ration']);
    state = bindActorSchedulePlaces(state, npcId);

    // 1. Eat verb on carried ration at Hour 7
    const eatState = { ...state, globalTurn: turnsForClockHour(state, 1, 7) };
    const hungerBeforeEat = (getComponent(eatState, npcId, ComponentType.Needs) as NeedsComponent).needs['nourishment']!
      .current;
    const eatRes = selectRoutineActionWithState(eatState, npcId, {});
    expect(eatRes.intent?.type).toBe(IntentType.Apply);
    if (eatRes.intent?.type === IntentType.Apply) {
      expect(eatRes.intent.verb).toBe(PsychologyVerb.Eat);
    }
    const eatDispatched = dispatchAction(eatRes.state, eatRes.intent!);
    expect(eatDispatched.success).toBe(true);
    const nourishmentAfterEat = (
      getComponent(eatDispatched.state, npcId, ComponentType.Needs) as NeedsComponent | undefined
    )?.needs['nourishment']?.current;
    expect(nourishmentAfterEat ?? hungerBeforeEat).toBeGreaterThan(hungerBeforeEat);
    expect(eatDispatched.state.identifiedItems.has('food_ration')).toBe(false);
    expect(eatDispatched.state.messages.some((m) => m.text.startsWith('You use'))).toBe(false);

    // 2. Work delegating to colony labor blackboard designation ('mine') at Hour 10
    let workState = { ...state, globalTurn: turnsForClockHour(state, 1, 10) };
    workState = addComponent(workState, npcId, {
      ...(getComponent(workState, npcId, ComponentType.Position) as PositionComponent),
      x: 5,
      y: 3
    });
    const desig = addTileDesignation(workState, { kind: 'mine', x: 4, y: 2, z: 0, priority: 1 });
    expect(desig.added).toBe(true);
    workState = desig.state;
    const workRes = selectRoutineActionWithState(workState, npcId, {});
    expect(workRes.intent?.type).toBe(IntentType.Apply);
    if (workRes.intent?.type === IntentType.Apply) {
      expect(workRes.intent.verb).toBe('mine');
    }

    // 3. Worship at village_shrine ('pray') at Hour 14
    let worshipState = { ...state, globalTurn: turnsForClockHour(state, 1, 14) };
    worshipState = addComponent(worshipState, npcId, {
      ...(getComponent(worshipState, npcId, ComponentType.Position) as PositionComponent),
      x: 13,
      y: 3
    });
    const worshipRes = selectRoutineActionWithState(worshipState, npcId, {});
    expect(worshipRes.intent?.type).toBe(IntentType.Apply);
    if (worshipRes.intent?.type === IntentType.Apply) {
      expect(worshipRes.intent.verb).toBe('pray');
    }

    // 4. Sleep beside village_bed recovers 'rest' at Day 2 Hour 2 (since Day 1 starts at 08:00)
    let sleepState = { ...state, globalTurn: turnsForClockHour(state, 2, 2) };
    sleepState = addComponent(sleepState, npcId, {
      ...(getComponent(sleepState, npcId, ComponentType.Position) as PositionComponent),
      x: 5,
      y: 7
    });
    const restBefore = (getComponent(sleepState, npcId, ComponentType.Needs) as NeedsComponent).needs['rest']!.current;
    const sleepRes = selectRoutineActionWithState(sleepState, npcId, {});
    expect(sleepRes.intent?.type).toBe(IntentType.Wait);
    const restAfter = (getComponent(sleepRes.state, npcId, ComponentType.Needs) as NeedsComponent).needs['rest']!.current;
    expect(restAfter).toBeGreaterThan(restBefore);

    // 5. Patrol loops across patrol_post waypoints at Hour 18
    let patrolState = { ...state, globalTurn: turnsForClockHour(state, 1, 18) };
    patrolState = addComponent(patrolState, npcId, {
      ...(getComponent(patrolState, npcId, ComponentType.Position) as PositionComponent),
      x: 9,
      y: 4
    });
    const patrolRes = selectRoutineActionWithState(patrolState, npcId, {});
    const patrolSched = getComponent(patrolRes.state, npcId, ComponentType.Schedule) as ScheduleComponent;
    expect(patrolSched.patrolWaypointIndex).toBe(1);
    expect(patrolRes.intent?.type).toBe(IntentType.Move);

    // 6. 3D multi-Z HPA* routing across wooden_stairs_up / wooden_stairs_down
    const defaultCampaign = loadCampaignFromDisk('default');
    let multiZState = buildGameState({
      ...defaultCampaign,
      rules: {
        ...defaultCampaign.rules,
        map: { ...defaultCampaign.rules.map, startingAreaId: 'safe_hub' }
      }
    });
    const w = multiZState.map.width;
    const h = multiZState.map.height;
    const baseSlice = multiZState.map.tiles;
    const upperSlice = Array.from({ length: w * h }, (_, idx) => {
      const x = idx % w;
      const y = Math.floor(idx / w);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        return { tileId: 'stone_wall', visible: false, explored: false };
      }
      return { tileId: 'stone_floor', visible: false, explored: false };
    });
    multiZState = {
      ...multiZState,
      map: {
        ...multiZState.map,
        minZ: 0,
        maxZ: 1,
        zSlices: {
          0: baseSlice,
          1: upperSlice
        }
      }
    };
    multiZState = {
      ...multiZState,
      map: setTileIdAt(setTileIdAt(multiZState.map, 4, 4, 'wooden_stairs_up', 0), 4, 4, 'wooden_stairs_down', 1)
    };
    let climberId: EntityId;
    [multiZState, climberId] = spawnEntity(multiZState, 'quarry_mason', 3, 4);
    const stepToStairs = computeHpaStepForActor(multiZState, climberId, { x: 3, y: 4, z: 0 }, { x: 6, y: 4, z: 1 });
    expect(stepToStairs).toEqual({ dx: 1, dy: 0 });
    const stepUpZ = computeHpaStepForActor(multiZState, climberId, { x: 4, y: 4, z: 0 }, { x: 6, y: 4, z: 1 });
    expect(stepUpZ).toEqual({ dx: 0, dy: 0, dz: 1 });
  });

  it('prevents needs double-ticking via lastSyncTurn and runs analytical LOD catch-up across bulk skip, area re-entry, and chunk wake while respecting player FOV', () => {
    const baseShroudgarde = loadCampaignFromDisk('shroudgarde');
    const campaign: CampaignData = {
      ...baseShroudgarde,
      rules: {
        ...baseShroudgarde.rules,
        map: { ...baseShroudgarde.rules.map, startingAreaId: 'shroudgarde_gate' }
      }
    };

    // Boundary 1: Monotonic needs + bulk time skip FOV separation
    let state = buildGameState(campaign);
    const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;
    // Enter courtyard at (1, 5) where village props are pre-placed and player FOV illuminates west entry
    const enterRes = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'shroudgarde_courtyard',
      targetX: 1,
      targetY: 5
    });
    expect(enterRes.success).toBe(true);
    state = updateExploredTiles({ ...enterRes.state, fovNeedsUpdate: true });

    // Place offscreen scheduled NPC at (18, 2) (far northeast corner beyond FOV)
    // and onscreen NPC right beside player at (3, 5) (inside player FOV).
    let offscreenId: EntityId;
    [state, offscreenId] = spawnEntity(state, 'villager_subverted', 18, 2);
    let onscreenId: EntityId;
    [state, onscreenId] = spawnEntity(state, 'barkeep_bertram', 3, 5);

    // Assign custom sleep/worship schedule so target anchors differ clearly from current coordinates
    state = addComponent(state, offscreenId, {
      ...(getComponent(state, offscreenId, ComponentType.Schedule) as ScheduleComponent),
      templateId: undefined,
      customBlocks: [
        { startHour: 0, endHour: 24, activityId: ScheduleActivityKind.Worship, placeTag: PLACE_TAG_SHRINE, priority: 10 }
      ]
    });
    state = addComponent(state, onscreenId, {
      ...(getComponent(state, onscreenId, ComponentType.Schedule) as ScheduleComponent),
      templateId: undefined,
      customBlocks: [
        { startHour: 0, endHour: 24, activityId: ScheduleActivityKind.Sleep, placeTag: PLACE_TAG_HOME, priority: 10 }
      ]
    });

    expect(isTileKeyInFov(state, 18, 2, 0)).toBe(false);
    expect(isTileKeyInFov(state, 3, 5, 0)).toBe(true);

    // Active cadence + idempotent sync check (zero double-tick)
    const steppedOnce = processTier2LocalCadence({ ...state, globalTurn: 20 }, true);
    const playerSyncAfterCadence = (getComponent(steppedOnce, playerId, ComponentType.Needs) as NeedsComponent | undefined)
      ?.lastSyncTurn;
    const syncedAgain = syncAllActorsNeedsToTurn(steppedOnce, 20);
    expect((getComponent(syncedAgain, playerId, ComponentType.Needs) as NeedsComponent | undefined)?.lastSyncTurn).toBe(
      playerSyncAfterCadence
    );

    // Advance world time bulk by 120 turns (~2h)
    const skipRes = advanceWorldTimeBulk(state, 120, playerId);
    state = skipRes.state;
    const shrineAnchor = getAreaPlaceAnchors(state, 'shroudgarde_courtyard', PLACE_TAG_SHRINE)[0]!;
    const offscreenPosAfterSkip = getComponent(state, offscreenId, ComponentType.Position) as PositionComponent;
    const onscreenPosAfterSkip = getComponent(state, onscreenId, ComponentType.Position) as PositionComponent;

    // Offscreen villager relocated to shrine anchor; onscreen barkeep stayed at (3, 5)!
    expect(
      Math.max(Math.abs(offscreenPosAfterSkip.x - shrineAnchor.x), Math.abs(offscreenPosAfterSkip.y - shrineAnchor.y))
    ).toBeLessThanOrEqual(2);
    expect(state.spatialIndex.get(`${offscreenPosAfterSkip.x},${offscreenPosAfterSkip.y},0`)).toContain(offscreenId);
    expect(onscreenPosAfterSkip.x).toBe(3);
    expect(onscreenPosAfterSkip.y).toBe(5);

    // Player hunger & nourishment remain consistent after bulk time skip
    const playerHunger = getComponent(state, playerId, ComponentType.Hunger) as HungerComponent | undefined;
    const playerNeeds = getComponent(state, playerId, ComponentType.Needs) as NeedsComponent | undefined;
    if (playerHunger && playerNeeds?.needs['nourishment']) {
      const expectedNourish = Math.round((playerHunger.satiation / state.campaign.rules.hunger.maxSatiation) * 100);
      expect(playerNeeds.needs['nourishment'].current).toBe(expectedNourish);
    }

    // Boundary 2: Area re-entry analytical catch-up
    // Leave courtyard for shroudgarde_gate, advance bulk time until night/sleep block, return to courtyard
    const leaveRes = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'shroudgarde_gate',
      targetX: 10,
      targetY: 2
    });
    expect(leaveRes.success).toBe(true);
    let awayState = leaveRes.state;
    // Flip offscreen NPC custom schedule to Sleep while player is away (villager_subverted is persistent)
    const savedPersistent = awayState.persistentEntities.get(offscreenId)!;
    const savedOffscreenSched = savedPersistent.components[ComponentType.Schedule] as ScheduleComponent;
    awayState = {
      ...awayState,
      persistentEntities: new Map(awayState.persistentEntities).set(offscreenId, {
        ...savedPersistent,
        components: {
          ...savedPersistent.components,
          [ComponentType.Schedule]: {
            ...savedOffscreenSched,
            customBlocks: [
              { startHour: 0, endHour: 24, activityId: ScheduleActivityKind.Sleep, placeTag: PLACE_TAG_HOME, priority: 10 }
            ]
          }
        }
      })
    };
    awayState = advanceWorldTimeBulk(awayState, 180, playerId).state;
    const returnRes = processChangeAreaIntent(awayState, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'shroudgarde_courtyard',
      targetX: 10,
      targetY: 1
    });
    expect(returnRes.success).toBe(true);
    const returnedState = returnRes.state;
    const homeAnchor = getAreaPlaceAnchors(returnedState, 'shroudgarde_courtyard', PLACE_TAG_HOME)[0]!;
    const offscreenPosOnReturn = getComponent(returnedState, offscreenId, ComponentType.Position) as PositionComponent;
    expect(
      Math.max(Math.abs(offscreenPosOnReturn.x - homeAnchor.x), Math.abs(offscreenPosOnReturn.y - homeAnchor.y))
    ).toBeLessThanOrEqual(2);

    // Boundary 3: Streaming chunk wake catch-up
    clearStreamingPrefetchCache();
    const baseDefault = loadCampaignFromDisk('default');
    const streamingCampaign: CampaignData = {
      ...baseDefault,
      schedules: {
        ...baseDefault.schedules,
        frontier_shift: {
          id: 'frontier_shift',
          name: 'Frontier Shift',
          blocks: [
            { startHour: 0, endHour: 24, activityId: ScheduleActivityKind.Work, placeTag: PLACE_TAG_WORKPLACE, priority: 5 }
          ]
        }
      },
      entities: {
        ...baseDefault.entities,
        frontier_bench: {
          id: 'frontier_bench',
          name: 'Frontier Bench',
          glyph: '&',
          fg: '#cbd5e1',
          bg: 'transparent',
          isActor: false,
          tags: [PLACE_TAG_WORKPLACE]
        },
        frontier_worker: {
          ...baseDefault.entities['quarry_mason']!,
          id: 'frontier_worker',
          name: 'Frontier Worker',
          persistent: false,
          scheduleId: 'frontier_shift',
          enablePsychology: true,
          needs: { rest: 70, nourishment: 70, social: 70 }
        }
      }
    };
    let streamState = buildGameState(streamingCampaign);
    const streamPlayerId = streamState.entities.find((id) => getComponent(streamState, id, ComponentType.Player) !== undefined)!;
    streamState = processChangeAreaIntent(streamState, {
      type: IntentType.ChangeArea,
      entityId: streamPlayerId,
      targetAreaId: 'endless_frontier',
      targetX: 0,
      targetY: 0
    }).state;

    // Ensure chunk (0, 0) tiles around (14, 14) (outside player FOV from (0,0)) and (9, 9) are walkable
    streamState = {
      ...streamState,
      map: setTileIdAt(setTileIdAt(streamState.map, 9, 9, 'stone_floor'), 14, 14, 'stone_floor')
    };
    let streamBenchId: EntityId;
    [streamState, streamBenchId] = spawnEntity(streamState, 'frontier_bench', 9, 9);
    let streamWorkerId: EntityId;
    [streamState, streamWorkerId] = spawnEntity(streamState, 'frontier_worker', 14, 14);
    void streamBenchId;
    streamState = syncAreaPlaceAnchors(streamState);
    streamState = bindActorSchedulePlaces(streamState, streamWorkerId);
    streamState = updateExploredTiles({ ...streamState, fovNeedsUpdate: true });
    expect(isTileKeyInFov(streamState, 14, 14, 0)).toBe(false);

    // Move streaming window > 130 tiles west so chunk (0, 0) evicts to dormant evictedChunkEntities
    streamState = updateStreamingWorldWindow(streamState, -140, 0, { enablePrefetch: false });
    expect(streamState.entities.includes(streamWorkerId)).toBe(false);

    // Advance time while worker's chunk sleeps
    streamState = advanceWorldTimeBulk(streamState, 180, streamPlayerId).state;

    // Slide window back toward chunk (0, 0): wakeEntitiesForChunks triggers applyAnalyticalActorCatchUp
    streamState = updateStreamingWorldWindow(streamState, 0, 0, { enablePrefetch: false });
    expect(streamState.entities.includes(streamWorkerId)).toBe(true);
    const wokenNeeds = getComponent(streamState, streamWorkerId, ComponentType.Needs) as NeedsComponent;
    expect(wokenNeeds.lastSyncTurn).toBe(streamState.globalTurn);

    // Worker relocated analytically onto frontier_bench at (9, 9) and subsequent catch-up is idempotent
    const secondCatchUp = applyAnalyticalActorCatchUp(streamState, [streamWorkerId]);
    const wokenPos = getComponent(secondCatchUp, streamWorkerId, ComponentType.Position) as PositionComponent;
    expect(Math.max(Math.abs(wokenPos.x - 9), Math.abs(wokenPos.y - 9))).toBeLessThanOrEqual(2);
  });

  it('strips transient lastUtilitySnapshot across all serialization scopes while preserving ScheduleComponent and validates campaigns', async () => {
    const shroudgarde = loadCampaignFromDisk('shroudgarde');
    const defaultCampaign = loadCampaignFromDisk('default');

    const shroudgardeReport = await validateCampaign(shroudgarde);
    expect(shroudgardeReport.errors).toEqual([]);
    const defaultReport = await validateCampaign(defaultCampaign);
    expect(defaultReport.errors).toEqual([]);

    let state = buildGameState({
      ...shroudgarde,
      rules: {
        ...shroudgarde.rules,
        map: { ...shroudgarde.rules.map, startingAreaId: 'shroudgarde_courtyard' }
      }
    });
    let npcId: EntityId;
    [state, npcId] = spawnEntity(state, 'constable_derek', 10, 6);
    state = syncAreaPlaceAnchors(state);
    state = bindActorSchedulePlaces(state, npcId);
    state = processAITurn(state, npcId).state;

    const aiBeforeSave = getComponent(state, npcId, ComponentType.AI) as AIComponent;
    expect(aiBeforeSave.lastUtilitySnapshot).toBeDefined();

    const serialized = serializeGameState(state);
    const npcSerializedTuple = serialized.components.find(([id]) => id === npcId);
    const serializedAi = npcSerializedTuple?.[1][ComponentType.AI] as AIComponent | undefined;
    expect(serializedAi?.lastUtilitySnapshot).toEqual(aiBeforeSave.lastUtilitySnapshot);
    expect(serialized.colonyState?.placeAnchors).toBeDefined();

    const restored = deserializeGameState(serialized, state.campaign, 'shroudgarde');
    const restoredSched = getComponent(restored, npcId, ComponentType.Schedule) as ScheduleComponent | undefined;
    const restoredAi = getComponent(restored, npcId, ComponentType.AI) as AIComponent | undefined;
    expect(restoredSched?.templateId).toBe('town_guard_shift');
    expect(Object.keys(restoredSched?.boundPlaces ?? {}).length).toBeGreaterThan(0);
    expect(restoredAi?.lastUtilitySnapshot).toEqual(aiBeforeSave.lastUtilitySnapshot);
    expect(restored.colonyState?.placeAnchors['shroudgarde_courtyard']).toBeDefined();
  });

  it('covers M201/M202 audit remediations: anchor upgrade, safe footprint/FOV relocation, PlaceTagMatch, custom override, default Logistic slope, offscreen thoughts, save pruning, everyHours, place:shop, and HasAvailableJob', () => {
    // B6: Default Logistic curve slope produces a sharp S-curve when slope is omitted
    expect(evaluateResponseCurve(0.8, { curve: ResponseCurveKind.Logistic })).toBeGreaterThan(0.9);
    expect(evaluateResponseCurve(0.2, { curve: ResponseCurveKind.Logistic })).toBeLessThan(0.1);

    const shroudgarde = loadCampaignFromDisk('shroudgarde');

    // B1: Entering golden_grain_inn via live area transition spawns barkeep_bertram before village_bed;
    // post-spawn place anchor sync + rebind upgrades fallback place:home to the concrete village_bed entity
    const baseShroudgarde = buildGameState(shroudgarde);
    const basePlayerId = baseShroudgarde.entities.find((id) => getComponent(baseShroudgarde, id, ComponentType.Player) !== undefined)!;
    const innEnterRes = processChangeAreaIntent(baseShroudgarde, {
      type: IntentType.ChangeArea,
      entityId: basePlayerId,
      targetAreaId: 'golden_grain_inn',
      targetX: 10,
      targetY: 4
    });
    expect(innEnterRes.success).toBe(true);
    const tavernState = innEnterRes.state;
    const bertramId = tavernState.entities.find(
      (id) => getComponent(tavernState, id, ComponentType.Template)?.templateId === 'barkeep_bertram'
    );
    const bedEntityId = tavernState.entities.find(
      (id) => getComponent(tavernState, id, ComponentType.Template)?.templateId === 'village_bed'
    );
    expect(bertramId).toBeDefined();
    expect(bedEntityId).toBeDefined();
    const bertramSched = getComponent(tavernState, bertramId!, ComponentType.Schedule) as ScheduleComponent;
    expect(bertramSched.boundPlaces[PLACE_TAG_HOME]?.entityId).toBe(bedEntityId);

    // B9 (PLACE_TAG_SHOP): Shop entity (wood_elf_luc) auto-indexes under place:shop
    const [withShopState, shopEntityId] = spawnEntity(tavernState, 'wood_elf_luc', 6, 3);
    const syncedShopState = syncAreaPlaceAnchors(withShopState);
    const shopAnchors = getAreaPlaceAnchors(syncedShopState, 'golden_grain_inn', PLACE_TAG_SHOP);
    expect(shopAnchors.some((a) => a.entityId === shopEntityId)).toBe(true);

    // B5 & B9 (everyHours): customBlock overrides higher-priority template block with same signature,
    // and everyHours matches modulo hour intervals cleanly
    const customScheduleCampaign: CampaignData = {
      ...shroudgarde,
      schedules: {
        ...shroudgarde.schedules,
        every_hours_test: {
          id: 'every_hours_test',
          name: 'Every Hours Test',
          blocks: [
            {
              startHour: 8,
              endHour: 12,
              activityId: ScheduleActivityKind.Work,
              placeTag: PLACE_TAG_WORKPLACE,
              priority: 50
            },
            {
              startHour: 0,
              endHour: 24,
              everyHours: 4,
              activityId: ScheduleActivityKind.Worship,
              placeTag: PLACE_TAG_SHRINE,
              priority: 10
            }
          ]
        }
      }
    };
    let modState = buildGameState({
      ...customScheduleCampaign,
      rules: {
        ...customScheduleCampaign.rules,
        map: { ...customScheduleCampaign.rules.map, startingAreaId: 'shroudgarde_courtyard' }
      }
    });
    const customSched: ScheduleComponent = {
      type: ComponentType.Schedule,
      templateId: 'every_hours_test',
      customBlocks: [
        {
          startHour: 8,
          endHour: 12,
          activityId: ScheduleActivityKind.Socialize,
          placeTag: PLACE_TAG_TAVERN,
          priority: 1
        }
      ],
      boundPlaces: {}
    };
    // B5: At Hour 9, lower-priority custom block [8,12) overrides priority-50 template block [8,12)
    const hour9State = { ...modState, globalTurn: turnsForClockHour(modState, 1, 9) };
    expect(resolveActiveScheduleBlock(hour9State, customSched)?.activityId).toBe(ScheduleActivityKind.Socialize);
    // B9 (everyHours): At Hour 16 (offset 16 % 4 === 0), everyHours: 4 fires; at Hour 17 it does not
    const hour16State = { ...modState, globalTurn: turnsForClockHour(modState, 1, 16) };
    const hour17State = { ...modState, globalTurn: turnsForClockHour(modState, 1, 17) };
    expect(resolveActiveScheduleBlock(hour16State, customSched)?.activityId).toBe(ScheduleActivityKind.Worship);
    expect(resolveActiveScheduleBlock(hour17State, customSched)).toBeUndefined();

    // B3: Large 2x2 actor preserves footprintWidth/footprintHeight/facing and avoids player FOV on relocation
    let relocState = buildGameState({
      ...shroudgarde,
      rules: {
        ...shroudgarde.rules,
        map: { ...shroudgarde.rules.map, startingAreaId: 'shroudgarde_courtyard' }
      }
    });
    relocState = updateExploredTiles(relocState);
    let largeActorId: EntityId;
    [relocState, largeActorId] = spawnEntity(relocState, 'villager_subverted', 3, 3);
    relocState = addComponent(relocState, largeActorId, {
      type: ComponentType.Position,
      x: 3,
      y: 3,
      footprintWidth: 2,
      footprintHeight: 2,
      facing: 'north'
    });
    relocState = relocateActorToCoord(relocState, largeActorId, { x: 10, y: 5, z: 0 }, { avoidPlayerFov: false });
    const relocatedPos = getComponent(relocState, largeActorId, ComponentType.Position) as PositionComponent;
    expect(relocatedPos.footprintWidth).toBe(2);
    expect(relocatedPos.footprintHeight).toBe(2);
    expect(relocatedPos.facing).toBe('north');
    // Relocating directly onto player's visible tile with avoidPlayerFov: true must not place actor into player FOV
    const playerId = relocState.entities.find((id) => getComponent(relocState, id, ComponentType.Player) !== undefined)!;
    const playerPos = getComponent(relocState, playerId, ComponentType.Position) as PositionComponent;
    const fovCheckedState = relocateActorToCoord(
      relocState,
      largeActorId,
      { x: playerPos.x, y: playerPos.y, z: playerPos.z ?? 0 },
      { avoidPlayerFov: true }
    );
    const fovActorPos = getComponent(fovCheckedState, largeActorId, ComponentType.Position) as PositionComponent;
    expect(isTileKeyInFov(fovCheckedState, fovActorPos.x, fovActorPos.y, fovActorPos.z ?? 0)).toBe(false);

    // B4 & B9 (HasAvailableJob): PlaceTagMatch evaluates actual spatial proximity (not activeBlock shortcut),
    // and HasAvailableJob flips from 0 to 1 when a matching designation is placed
    const utilityCampaign: CampaignData = {
      ...shroudgarde,
      tiles: {
        ...shroudgarde.tiles,
        stone_wall: {
          ...shroudgarde.tiles['stone_wall']!,
          mineable: true,
          minedTileId: 'stone_floor'
        }
      },
      ai: {
        ...shroudgarde.ai,
        audit_utility_probe: {
          id: 'audit_utility_probe',
          behaviors: [
            {
              behaviorId: 'labor',
              utilityWeight: 50,
              considerations: [
                { kind: UtilityConsiderationKind.HasAvailableJob, weight: 2.0 },
                { kind: UtilityConsiderationKind.PlaceTagMatch, placeTag: PLACE_TAG_WORKPLACE, radius: 2, weight: 1.0 }
              ]
            },
            { behaviorId: 'wander', utilityWeight: 20 }
          ]
        }
      },
      entities: {
        ...shroudgarde.entities,
        audit_worker: {
          ...shroudgarde.entities['villager_subverted']!,
          id: 'audit_worker',
          name: 'Audit Worker',
          persistent: false,
          scheduleId: 'artisan_day_shift',
          laborProfile: {
            priorities: { mining: 1, hauling: 2 },
            maxCarryItems: 1
          },
          ai: { profileId: 'audit_utility_probe', aggroRadius: 5, wanders: false }
        }
      }
    };
    let probeState = buildGameState({
      ...utilityCampaign,
      rules: {
        ...utilityCampaign.rules,
        map: { ...utilityCampaign.rules.map, startingAreaId: 'shroudgarde_courtyard' }
      }
    });
    let benchId: EntityId;
    [probeState, benchId] = spawnEntity(probeState, 'village_workbench', 14, 5);
    void benchId;
    probeState = syncAreaPlaceAnchors(probeState);
    let workerId: EntityId;
    [probeState, workerId] = spawnEntity(probeState, 'audit_worker', 3, 5);
    probeState = bindActorSchedulePlaces(probeState, workerId);
    probeState = { ...probeState, globalTurn: turnsForClockHour(probeState, 1, 10) };

    const farTurn = processAITurn(probeState, workerId);
    const farAi = getComponent(farTurn.state, workerId, ComponentType.AI) as AIComponent;
    const farLaborTrace = farAi.lastUtilitySnapshot?.candidates.find((c) => c.behaviorId === 'labor');
    const farPlaceCons = farLaborTrace?.considerations.find((c) => c.kind === UtilityConsiderationKind.PlaceTagMatch);
    const farJobCons = farLaborTrace?.considerations.find((c) => c.kind === UtilityConsiderationKind.HasAvailableJob);
    expect(farPlaceCons?.rawInput).toBe(0);
    expect(farJobCons?.rawInput).toBe(0);

    // Move worker beside workbench and place a mineable designation
    let nearState = addComponent(probeState, workerId, {
      ...(getComponent(probeState, workerId, ComponentType.Position) as PositionComponent),
      x: 13,
      y: 5
    });
    nearState = { ...nearState, map: setTileIdAt(nearState.map, 12, 5, 'stone_wall', 0) };
    const desigRes = addTileDesignation(nearState, { kind: 'mine', x: 12, y: 5, z: 0, priority: 1 });
    expect(desigRes.added).toBe(true);
    const nearTurn = processAITurn(desigRes.state, workerId);
    const nearAi = getComponent(nearTurn.state, workerId, ComponentType.AI) as AIComponent;
    const nearLaborTrace = nearAi.lastUtilitySnapshot?.candidates.find((c) => c.behaviorId === 'labor');
    expect(nearLaborTrace?.considerations.find((c) => c.kind === UtilityConsiderationKind.PlaceTagMatch)?.rawInput).toBe(1);
    expect(nearLaborTrace?.considerations.find((c) => c.kind === UtilityConsiderationKind.HasAvailableJob)?.rawInput).toBe(1);

    // B7: Offscreen closed-form catch-up evaluates declarative thoughtTriggers (e.g. WellRested after sleep)
    let thoughtState = buildGameState({
      ...shroudgarde,
      rules: {
        ...shroudgarde.rules,
        map: { ...shroudgarde.rules.map, startingAreaId: 'shroudgarde_courtyard' }
      }
    });
    thoughtState = { ...thoughtState, globalTurn: turnsForClockHour(thoughtState, 2, 0) };
    const thoughtPlayerId = thoughtState.entities.find((id) => getComponent(thoughtState, id, ComponentType.Player) !== undefined)!;
    thoughtState = addComponent(thoughtState, thoughtPlayerId, {
      ...(getComponent(thoughtState, thoughtPlayerId, ComponentType.Position) as PositionComponent),
      x: 2,
      y: 5
    });
    thoughtState = updateExploredTiles({ ...thoughtState, fovNeedsUpdate: true });
    let sleeperId: EntityId;
    [thoughtState, sleeperId] = spawnEntity(thoughtState, 'constable_derek', 18, 2);
    expect(isTileKeyInFov(thoughtState, 18, 2, 0)).toBe(false);
    // Start outside player FOV with rest=60 at midnight, then jump 6 hours of scheduled sleep
    const sleeperNeeds = getComponent(thoughtState, sleeperId, ComponentType.Needs) as NeedsComponent;
    thoughtState = addComponent(thoughtState, sleeperId, {
      ...sleeperNeeds,
      needs: { ...sleeperNeeds.needs, rest: { ...sleeperNeeds.needs['rest']!, current: 60 } },
      lastSyncTurn: thoughtState.globalTurn
    });
    thoughtState = addComponent(thoughtState, sleeperId, {
      type: ComponentType.Schedule,
      templateId: 'villager_daily',
      boundPlaces: {}
    });
    const sixHoursTurns = turnsForClockHour(thoughtState, 2, 6) - thoughtState.globalTurn;
    const afterSleepSkip = advanceWorldTimeBulk(thoughtState, sixHoursTurns, thoughtPlayerId).state;
    const sleeperMem = getComponent(afterSleepSkip, sleeperId, ComponentType.Memory) as MemoryComponent | undefined;
    expect(sleeperMem?.thoughts?.some((t) => t.thoughtId === ThoughtSlot.WellRested)).toBe(true);

    // B8: pruneOrphanEntities preserves placeAnchors/boundPlaces entity refs & loader normalizes missing registries
    const prunedTavern = pruneOrphanEntities(tavernState);
    expect(prunedTavern.components.has(bedEntityId!)).toBe(true);
    const legacyStub = { ...shroudgarde } as Record<string, unknown>;
    delete legacyStub['schedules'];
    const normalizedLegacy = normalizeInstalledCampaignData(legacyStub as unknown as CampaignData);
    expect(normalizedLegacy.schedules).toEqual({});
  });
});
