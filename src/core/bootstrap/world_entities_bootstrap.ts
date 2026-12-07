import { DEFAULT_ZOOM_LEVEL } from '../../constants/display.constants.ts';
import { DEFAULT_GLOBAL_DRAMA_BUDGET } from '../../constants/pacing.constants.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import {
  ComponentType,
  type TagsComponent,
  type IdentityComponent,
  type InteractionScoreComponent,
  type DirectorBudgetComponent,
  type ChronicleComponent,
  type MemoryComponent
} from '../../types/components.types.ts';
import {
  EngineMode,
  type EntityId,
  type GameMap,
  type GameState,
  type PersistentEntityRecord,
  UIMode
} from '../../types/game-state.types.ts';
import { getComponent } from '../ecs/ecs_core.ts';
import { rng } from '../rng.ts';
import { clearModals } from '../modal_manager.ts';
import { resetAutoPauseTracking } from '../auto_pause.ts';
import { loadGame } from '../save.ts';
import { addActor, clearScheduler, initEngine, startEngine } from '../scheduler.ts';
import { updateExploredTiles } from '../../systems/map.system.ts';
import { resetMacroWorldWorker } from '../../worker/worker_bridge.ts';
import { NoLoadableSaveError } from '../../utils/save_errors.ts';

const POTION_DESCRIPTORS = [
  'Red',
  'Blue',
  'Green',
  'Yellow',
  'Purple',
  'Murky',
  'Bubbling',
  'Clear',
  'Swirling',
  'Thick'
];
const SCROLL_DESCRIPTORS = ['Scorched', 'Runed', 'Faded', 'Tattered', 'Glowing', 'Crumbling', 'Blood-Stained', 'Dusty'];

/**
 * Deterministically shuffles an array using Fisher-Yates and the global RNG.
 *
 * @param array The array to shuffle.
 * @returns A new shuffled array.
 */
function shuffle<T>(array: ReadonlyArray<T>): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng.getUniform() * (i + 1)) as number;
    const temp = result[i]!;
    result[i] = result[j]!;
    result[j] = temp;
  }
  return result;
}

export interface InitialCampaignWorldEntities {
  readonly itemUnidentifiedNames: Map<string, string>;
  readonly factionEntityIds: Record<string, EntityId>;
  readonly areaEntityIds: Record<string, EntityId>;
  readonly initialPersistentEntities: Map<EntityId, PersistentEntityRecord>;
  readonly nextEntityId: EntityId;
}

/**
 * Initializes unidentified item descriptions and registers faction/area
 * world-level persistent entities for a new campaign instance.
 *
 * @param campaign The campaign definition to initialize world entities from.
 * @param startEntityId The starting entity ID counter.
 * @returns Initialized world entity mappings and incremented nextEntityId.
 */
export function initializeCampaignWorldEntities(
  campaign: CampaignData,
  startEntityId: number = 1
): InitialCampaignWorldEntities {
  const itemUnidentifiedNames = new Map<string, string>();
  const potionDesc = shuffle(POTION_DESCRIPTORS);
  const scrollDesc = shuffle(SCROLL_DESCRIPTORS);

  let pIdx = 0;
  let sIdx = 0;

  for (const [id, def] of Object.entries(campaign.items)) {
    if (def.category === 'consumable') {
      if (def.id.includes('potion')) {
        itemUnidentifiedNames.set(id, `${potionDesc[pIdx++ % potionDesc.length]} Potion`);
      } else if (def.id.includes('scroll')) {
        itemUnidentifiedNames.set(id, `${scrollDesc[sIdx++ % scrollDesc.length]} Scroll`);
      }
    }
  }

  let nextEntityId = startEntityId;
  const factionEntityIds: Record<string, EntityId> = {};
  const areaEntityIds: Record<string, EntityId> = {};
  const initialPersistentEntities = new Map<EntityId, PersistentEntityRecord>();

  for (const factionId of Object.keys(campaign.factions)) {
    const id = nextEntityId++ as EntityId;
    factionEntityIds[factionId] = id;
    initialPersistentEntities.set(id, {
      areaId: 'world',
      components: {
        [ComponentType.Identity]: {
          type: ComponentType.Identity,
          name: factionId,
          mannerisms: []
        } as IdentityComponent,
        [ComponentType.Tags]: { type: ComponentType.Tags, tags: ['faction'] } as TagsComponent,
        [ComponentType.InteractionScore]: {
          type: ComponentType.InteractionScore,
          score: 0
        } as InteractionScoreComponent,
        [ComponentType.Chronicle]: {
          type: ComponentType.Chronicle,
          pis: 0,
          scars: [],
          coreMemories: [],
          eventExcerpts: []
        } as ChronicleComponent,
        [ComponentType.Memory]: {
          type: ComponentType.Memory,
          grudges: [],
          factionStandings: {},
          facts: [],
          knowledge: {}
        } as MemoryComponent
      }
    });
  }

  for (const [areaId, def] of Object.entries(campaign.areas)) {
    const id = nextEntityId++ as EntityId;
    areaEntityIds[areaId] = id;
    initialPersistentEntities.set(id, {
      areaId: 'world',
      components: {
        [ComponentType.Identity]: {
          type: ComponentType.Identity,
          name: def.name || areaId,
          mannerisms: []
        } as IdentityComponent,
        [ComponentType.Tags]: { type: ComponentType.Tags, tags: ['area', ...(def.tags || [])] } as TagsComponent,
        [ComponentType.InteractionScore]: {
          type: ComponentType.InteractionScore,
          score: 0
        } as InteractionScoreComponent,
        [ComponentType.DirectorBudget]: {
          type: ComponentType.DirectorBudget,
          budgetModifier: 0
        } as DirectorBudgetComponent,
        [ComponentType.Chronicle]: {
          type: ComponentType.Chronicle,
          pis: 0,
          scars: [],
          coreMemories: [],
          eventExcerpts: []
        } as ChronicleComponent,
        [ComponentType.Memory]: {
          type: ComponentType.Memory,
          grudges: [],
          factionStandings: {},
          facts: [],
          knowledge: {}
        } as MemoryComponent
      }
    });
  }

  return {
    itemUnidentifiedNames,
    factionEntityIds,
    areaEntityIds,
    initialPersistentEntities,
    nextEntityId: nextEntityId as EntityId
  };
}

/** Input options for constructing a canonical baseline `GameState` (`M219`). */
export interface FreshGameStateOptions {
  readonly campaignId: string;
  readonly campaign: CampaignData;
  readonly uiMode?: UIMode | undefined;
  readonly map?: GameMap | undefined;
  readonly currentAreaId?: string | undefined;
  readonly activeRooms?: GameState['activeRooms'] | undefined;
  readonly worldEntities?: InitialCampaignWorldEntities | undefined;
  readonly isRotated?: boolean | undefined;
  readonly is3D?: boolean | undefined;
  readonly zoomLevel?: number | undefined;
  readonly isSandbox?: boolean | undefined;
}

/**
 * Single Console-owned builder for the baseline `GameState` field set shared by
 * `createInitialMenuState`, `startNewGame`, and `startSandboxEncounter` so schema fields cannot drift.
 *
 * @param options Campaign, mode, map, and preserved camera/display flags.
 * @returns Fully populated baseline `GameState`.
 */
export function createFreshGameState(options: FreshGameStateOptions): GameState {
  const {
    campaignId,
    campaign,
    uiMode = UIMode.MainMenu,
    map = { width: campaign.rules.map.width, height: campaign.rules.map.height, tiles: [] },
    currentAreaId = campaign.rules.map.startingAreaId,
    activeRooms = [],
    worldEntities,
    isRotated = false,
    is3D = false,
    zoomLevel = DEFAULT_ZOOM_LEVEL,
    isSandbox
  } = options;

  return {
    campaignId,
    campaign,
    entities: [],
    components: new Map(),
    map,
    nextEntityId: worldEntities?.nextEntityId ?? 1,
    nextItemInstanceId: 1,
    nextQuestId: 1,
    dynamicQuests: {},
    messages: [],
    events: [],
    currentAreaId,
    areas: new Map(),
    persistentEntities: worldEntities?.initialPersistentEntities ?? new Map(),
    spatialIndex: new Map(),
    isGameOver: false,
    uiMode,
    identifiedItems: new Set(),
    itemUnidentifiedNames: worldEntities?.itemUnidentifiedNames ?? new Map(),
    engineMode: EngineMode.TurnBased,
    visualEffects: [],
    rtwpState: { paused: false, speedMultiplier: 1 },
    isRotated,
    is3D,
    zoomLevel,
    fovNeedsUpdate: true,
    cachedFov: new Set(),
    playerCommandQueue: [],
    activeRooms,
    lastSpawnTurn: 0,
    pendingKnowledge: [],
    pendingRumors: [],
    pendingRivalries: [],
    factionEntityIds: worldEntities?.factionEntityIds ?? {},
    areaEntityIds: worldEntities?.areaEntityIds ?? {},
    investigation: {
      knownActors: [],
      exposedAgreements: [],
      lastClueTurn: 0
    },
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
    },
    ...(isSandbox !== undefined ? { isSandbox } : {})
  };
}

/**
 * Loads a saved game session from persistent storage and re-initializes the scheduler.
 */
export async function continueGame(setGlobalState: (s: GameState) => void): Promise<void> {
  const loadedState = await loadGame();
  if (!loadedState) {
    throw new NoLoadableSaveError();
  }
  const state = { ...loadedState, playerCommandQueue: [] };

  clearModals();
  resetAutoPauseTracking();
  resetMacroWorldWorker();

  clearScheduler();
  initEngine();

  for (const id of state.entities) {
    const actor = getComponent(state, id, ComponentType.Actor);
    if (actor) {
      addActor(id);
    }
  }

  for (const [id, record] of state.persistentEntities.entries()) {
    if (record.components[ComponentType.Actor]) {
      addActor(id);
    }
  }

  const withFov = updateExploredTiles(state);
  setGlobalState(withFov);
  startEngine();
}
