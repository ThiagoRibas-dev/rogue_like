import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { spawnEntity } from '../../core/ecs/ecs_spawner.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import { ComponentType } from '../../types/components.types.ts';
import { EngineMode, UIMode, type EntityId, type GameState } from '../../types/game-state.types.ts';
import { DEFAULT_ZOOM_LEVEL } from '../../constants/display.constants.ts';
import { DEFAULT_GLOBAL_DRAMA_BUDGET } from '../../constants/pacing.constants.ts';
import { resolveCampaignDefaults } from '../../utils/campaign_defaults.ts';
import { runAIArena } from './ai_arena.ts';

/**
 * Telemetry record tracking HP levels, turns, and damage metrics during a simulation.
 */
export interface ArenaTelemetry {
  readonly winner: 'a' | 'b' | 'draw';
  readonly turnsElapsed: number;
  readonly damageDealtA: number;
  readonly damageDealtB: number;
  readonly finalHpA: number;
  readonly finalHpB: number;
}

/**
 * Combat simulation output logs paired with telemetry summaries.
 */
export interface ArenaResult {
  readonly logs: ReadonlyArray<string>;
  readonly telemetry: ArenaTelemetry;
}

/**
 * Configuration overrides for custom simulator arenas.
 */
export interface ArenaOptions {
  readonly mapWidth?: number;
  readonly mapHeight?: number;
  readonly mapTiles?: ReadonlyArray<{
    readonly tileId: string;
    readonly x: number;
    readonly y: number;
    readonly explored?: boolean;
  }>;
  readonly placementA?: { readonly x: number; readonly y: number };
  readonly placementB?: { readonly x: number; readonly y: number };
  readonly spawnExtraEntities?: ReadonlyArray<{
    readonly templateId: string;
    readonly x: number;
    readonly y: number;
  }>;
}

/**
 * Initializes the mock GameState and spawns combatants and extra entities for an AI Arena run.
 *
 * @param combatantAId Template ID for combatant A.
 * @param combatantBId Template ID for combatant B.
 * @param campaign Campaign data with entity/item/etc registries.
 * @param options Optional overrides for map layout, placement, extra entities.
 * @returns Initialized GameState, combatant A/B EntityIds, and extra EntityIds.
 */
export function createArenaMockState(
  combatantAId: string,
  combatantBId: string,
  campaign: CampaignData,
  options?: ArenaOptions
): {
  readonly state: GameState;
  readonly entA: EntityId;
  readonly entB: EntityId;
  readonly extraEntityIds: ReadonlyArray<EntityId>;
} {
  const mapWidth = options?.mapWidth ?? 10;
  const mapHeight = options?.mapHeight ?? 10;
  const placementA = options?.placementA ?? { x: 2, y: 5 };
  const placementB = options?.placementB ?? { x: 7, y: 5 };

  let state: GameState = {
    campaignId: 'arena',
    campaign,
    dynamicQuests: {},
    entities: [],
    components: new Map(),
    map: {
      width: mapWidth,
      height: mapHeight,
      tiles: []
    },
    nextEntityId: 1,
    nextItemInstanceId: 1,
    nextQuestId: 1,
    messages: [],
    events: [],
    currentAreaId: 'arena',
    areas: new Map(),
    persistentEntities: new Map(),
    spatialIndex: new Map(),
    isGameOver: false,
    uiMode: UIMode.Game,
    identifiedItems: new Set(),
    itemUnidentifiedNames: new Map(),
    engineMode: EngineMode.TurnBased,
    visualEffects: [],
    rtwpState: { paused: false, speedMultiplier: 1 },
    isRotated: false,
    is3D: false,
    zoomLevel: DEFAULT_ZOOM_LEVEL,
    fovNeedsUpdate: true,
    cachedFov: new Set(),
    playerCommandQueue: [],
    activeRooms: [],
    lastSpawnTurn: 0,
    pendingKnowledge: [],
    pendingRumors: [],
    pendingRivalries: [],
    factionEntityIds: {},
    areaEntityIds: {},
    investigation: { knownActors: [], exposedAgreements: [], lastClueTurn: 0 },
    historicalLedger: [],
    nemesisSlots: {},
    vacancyTurns: {},
    globalTurn: 0,
    lastCheatDeathTurn: -9999,
    dramaTracker: {
      globalBudget: DEFAULT_GLOBAL_DRAMA_BUDGET,
      domainBudgets: {},
      activeCooldowns: {},
      lastMajorEventTurn: 0
    },
    telemetry: {
      playerDeaths: 0,
      damageTaken: 0,
      resourcesConsumed: 0,
      questsCompleted: 0
    }
  };

  const tiles: Array<{ tileId: string; explored: boolean; x: number; y: number }> = [];
  if (options?.mapTiles && options.mapTiles.length > 0) {
    for (const t of options.mapTiles) {
      tiles.push({ tileId: t.tileId, explored: t.explored ?? true, x: t.x, y: t.y });
    }
  } else {
    const defaultWalkableTile = resolveCampaignDefaults(campaign).walkableTileId ?? 'stone_floor';
    for (let y = 0; y < mapHeight; y++) {
      for (let x = 0; x < mapWidth; x++) {
        tiles.push({ tileId: defaultWalkableTile, explored: true, x, y });
      }
    }
  }
  state = { ...state, map: { ...state.map, tiles } };

  const [stateAfterA, entA] = spawnEntity(state, combatantAId, placementA.x, placementA.y);
  state = stateAfterA;

  const [stateAfterB, entB] = spawnEntity(state, combatantBId, placementB.x, placementB.y);
  state = stateAfterB;

  const extraEntityIds: EntityId[] = [];
  if (options?.spawnExtraEntities) {
    for (const extra of options.spawnExtraEntities) {
      const [s, eid] = spawnEntity(state, extra.templateId, extra.x, extra.y);
      state = s;
      extraEntityIds.push(eid);

      const mem = getComponent(state, eid, ComponentType.Memory);
      if (mem) {
        state = addComponent(state, eid, {
          ...mem,
          grudges: [...mem.grudges, entA.toString(), entB.toString()]
        });
      } else {
        state = addComponent(state, eid, {
          type: ComponentType.Memory,
          grudges: [entA.toString(), entB.toString()],
          factionStandings: {},
          facts: [],
          knowledge: {}
        });
      }
    }
  }

  const allGrudgesA = [entB.toString(), ...extraEntityIds.map((id) => id.toString())];
  const allGrudgesB = [entA.toString(), ...extraEntityIds.map((id) => id.toString())];

  const memA = getComponent(state, entA, ComponentType.Memory);
  if (memA) {
    state = addComponent(state, entA, { ...memA, grudges: [...memA.grudges, ...allGrudgesA] });
  } else {
    state = addComponent(state, entA, {
      type: ComponentType.Memory,
      grudges: allGrudgesA,
      factionStandings: {},
      facts: [],
      knowledge: {}
    });
  }

  const memB = getComponent(state, entB, ComponentType.Memory);
  if (memB) {
    state = addComponent(state, entB, { ...memB, grudges: [...memB.grudges, ...allGrudgesB] });
  } else {
    state = addComponent(state, entB, {
      type: ComponentType.Memory,
      grudges: allGrudgesB,
      factionStandings: {},
      facts: [],
      knowledge: {}
    });
  }

  return { state, entA, entB, extraEntityIds };
}

/**
 * Runs a batch arena simulation where the player (as AI) fights all Director-spawned entities
 * one at a time, in a generated map context.
 *
 * @param playerTemplateId   The entity template ID for the player.
 * @param directorEntities   Entities spawned by the Encounter Director.
 * @param campaign           Campaign data.
 * @param map                The generated map (width, height, tiles).
 * @param playerStart        Player start position on the map.
 * @param maxTurns           Max turns per 1v1 engagement.
 * @returns Aggregate telemetry and per-engagement results.
 */
export function runEncounterArena(
  playerTemplateId: string,
  directorEntities: ReadonlyArray<{ readonly templateId: string; readonly x: number; readonly y: number }>,
  campaign: CampaignData,
  map: {
    readonly width: number;
    readonly height: number;
    readonly tiles: ReadonlyArray<{ readonly tileId: string; readonly x: number; readonly y: number }>;
  },
  playerStart: { readonly x: number; readonly y: number },
  maxTurns: number = 100
): {
  readonly results: ReadonlyArray<ArenaResult>;
  readonly aggregate: {
    readonly playerWins: number;
    readonly enemyWins: number;
    readonly draws: number;
    readonly avgTurns: number;
    readonly avgPlayerHpRemaining: number;
  };
} {
  const results: ArenaResult[] = [];

  for (const entity of directorEntities) {
    const playerX = Math.max(1, Math.min(map.width - 2, playerStart.x));
    const playerY = Math.max(1, Math.min(map.height - 2, playerStart.y));

    const result = runAIArena(playerTemplateId, entity.templateId, campaign, maxTurns, {
      mapWidth: map.width,
      mapHeight: map.height,
      mapTiles: map.tiles,
      placementA: { x: playerX, y: playerY },
      placementB: { x: entity.x, y: entity.y }
    });
    results.push(result);
  }

  const nonDraws = results.filter((r) => r.telemetry.winner !== 'draw');
  const playerWins = results.filter((r) => r.telemetry.winner === 'a').length;
  const enemyWins = results.filter((r) => r.telemetry.winner === 'b').length;
  const draws = results.filter((r) => r.telemetry.winner === 'draw').length;
  const avgTurns = results.length > 0 ? results.reduce((s, r) => s + r.telemetry.turnsElapsed, 0) / results.length : 0;
  const avgPlayerHpRemaining =
    nonDraws.length > 0
      ? nonDraws.filter((r) => r.telemetry.winner === 'a').reduce((s, r) => s + r.telemetry.finalHpA, 0) /
        nonDraws.length
      : 0;

  return {
    results,
    aggregate: { playerWins, enemyWins, draws, avgTurns, avgPlayerHpRemaining }
  };
}
