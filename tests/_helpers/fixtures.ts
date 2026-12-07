/**
 * @file Shared headless test fixtures and open-arena builders (`Rule #23` SPOC).
 */

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CampaignDataSchema,
  CampaignCategorySchemas,
  SpritePackSchema,
  type SpritePack
} from '../../src/types/campaign.types.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  SPRITE_PACKS_DATA_SUBPATH,
  SPRITE_PACK_MANIFEST_FILENAME,
  attachLoadedSpritePacks,
  getReferencedSpritePackIds
} from '../../src/utils/sprite_pack.ts';
import { generateArea } from '../../src/map/generator.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { initRNG } from '../../src/core/rng.ts';
import { ComponentType, type FighterComponent } from '../../src/types/components.types.ts';
import { type EntityId, type GameState, UIMode, EngineMode } from '../../src/types/game-state.types.ts';
import { DEFAULT_GLOBAL_DRAMA_BUDGET } from '../../src/constants/pacing.constants.ts';
import { getRuleset } from '../../src/rulesets/registry.ts';
import type { RulesetId } from '../../src/types/ruleset.types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(__dirname, '..', '..');
const CAMPAIGNS_ROOT = join(REPO_ROOT, 'public', 'data', 'campaigns');
const RULESETS_ROOT = join(REPO_ROOT, 'public', 'data', 'rulesets');

export const DEFAULT_TEST_RNG_SEED = 42;

initRNG(DEFAULT_TEST_RNG_SEED);

function toSnakeCase(str: string): string {
  return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

const CATEGORY_FILE_OVERRIDES: Partial<Record<keyof CampaignData, string>> = {
  schemeRecipes: 'schemes.json'
};

const CAMPAIGN_CACHE = new Map<string, CampaignData>();

/**
 * Returns a fresh CampaignData shell whose top-level category dictionaries/arrays are shallow-copied
 * so tests can safely assign `campaign.areas[id] = ...` or `campaign.items[id] = ...` without
 * poisoning the shared cache, while heavy read-only subgraphs (`systemContent`, `theme`, and all
 * nested definitions) remain deep-frozen so accidental in-place mutation throws immediately.
 */
function cloneCampaignTopLevel(cached: CampaignData): CampaignData {
  const shallow: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cached)) {
    if (key === 'systemContent' || key === 'theme' || value === null || typeof value !== 'object') {
      shallow[key] = value;
    } else if (Array.isArray(value)) {
      shallow[key] = [...value];
    } else {
      shallow[key] = { ...(value as Record<string, unknown>) };
    }
  }
  return shallow as unknown as CampaignData;
}

/** Loads a campaign from disk the same way the runtime loader maps files, including parent ruleset System Content. */
export function loadCampaignFromDisk(
  id: string,
  options?: { readonly deepClone?: boolean | undefined }
): CampaignData {
  const cached = CAMPAIGN_CACHE.get(id);
  if (cached) {
    return options?.deepClone === true ? structuredClone(cached) : cloneCampaignTopLevel(cached);
  }
  const dir = join(CAMPAIGNS_ROOT, id);
  const defaultDir = join(CAMPAIGNS_ROOT, 'default');
  const assembled: Record<string, unknown> = {};
  const noDefaultFallbackKeys: ReadonlySet<keyof CampaignData> = new Set([
    'policies',
    'crops',
    'stageTables',
    'speciesCompatibility',
    'genders',
    'settlementCategories',
    'demographicProfiles',
    'ambitions',
    'endConditions',
    'lawProfiles'
  ]);
  for (const key of Object.keys(CampaignCategorySchemas) as (keyof CampaignData)[]) {
    if (key === 'triggerBuckets' || key === 'systemContent') continue;
    const filename = CATEGORY_FILE_OVERRIDES[key] ?? `${toSnakeCase(key)}.json`;
    let filePath = join(dir, filename);
    if (!existsSync(filePath) && id !== 'default' && !noDefaultFallbackKeys.has(key)) {
      filePath = join(defaultDir, filename);
    }
    if (!existsSync(filePath)) continue;
    assembled[key] = JSON.parse(readFileSync(filePath, 'utf-8'));
  }

  const manifest = assembled['manifest'] as Record<string, unknown> | undefined;
  const rulesetId = typeof manifest?.['rulesetId'] === 'string' ? (manifest['rulesetId'] as RulesetId) : 'classic';
  const ruleset = getRuleset(rulesetId);
  const rulesetDir = join(RULESETS_ROOT, ruleset.id);
  const readRulesetJson = (filename: string): Record<string, unknown> => {
    const p = join(rulesetDir, filename);
    return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf-8')) as Record<string, unknown>) : {};
  };

  const baseDescriptors = ruleset.getBaseContentFiles?.() ?? [];
  for (const desc of baseDescriptors) {
    const baseRecord = readRulesetJson(desc.filename);
    if (Object.keys(baseRecord).length > 0) {
      assembled[desc.key] = {
        ...baseRecord,
        ...((assembled[desc.key] as Record<string, unknown> | undefined) ?? {})
      };
    }
  }

  const systemDescriptors = ruleset.getSystemContentFiles?.() ?? [];
  const rawSystemContent: Record<string, Record<string, unknown>> = {};
  for (const desc of systemDescriptors) {
    const incoming = readRulesetJson(desc.filename);
    const normalizedIncoming =
      typeof incoming['id'] === 'string' && typeof incoming['name'] === 'string'
        ? { [incoming['id']]: incoming }
        : incoming;
    const existing = rawSystemContent[desc.key];
    rawSystemContent[desc.key] = existing !== undefined ? { ...existing, ...normalizedIncoming } : normalizedIncoming;
  }
  const parsedSys = ruleset.parseSystemContent ? ruleset.parseSystemContent(rawSystemContent) : rawSystemContent;
  assembled['systemContent'] = parsedSys;

  const sysItems = (parsedSys as Record<string, unknown> | undefined)?.['items'] as Record<string, unknown> | undefined;
  if (sysItems && Object.keys(sysItems).length > 0) {
    assembled['items'] = {
      ...sysItems,
      ...((assembled['items'] as Record<string, unknown> | undefined) ?? {})
    };
  }

  const parsed = CampaignDataSchema.parse(assembled);
  const packIds = getReferencedSpritePackIds(parsed.theme);
  let finalCampaign = parsed;
  if (packIds.length > 0) {
    const packsById: Record<string, { readonly pack: SpritePack; readonly packBasePath: string }> = {};
    for (const packId of packIds) {
      const packPath = join(REPO_ROOT, 'public', SPRITE_PACKS_DATA_SUBPATH, packId, SPRITE_PACK_MANIFEST_FILENAME);
      if (!existsSync(packPath)) {
        throw new Error(`Missing sprite pack "${packId}" at ${packPath}`);
      }
      const pack = SpritePackSchema.parse(JSON.parse(readFileSync(packPath, 'utf-8')));
      packsById[packId] = { pack, packBasePath: `/${SPRITE_PACKS_DATA_SUBPATH}/${packId}` };
    }
    finalCampaign = {
      ...parsed,
      theme: attachLoadedSpritePacks(parsed.theme, packsById)
    };
  }
  const frozenCampaign = deepFreezeGameState(finalCampaign);
  CAMPAIGN_CACHE.set(id, frozenCampaign);
  return options?.deepClone === true ? structuredClone(frozenCampaign) : cloneCampaignTopLevel(frozenCampaign);
}

/**
 * Shared internal factory creating a fresh GameState skeleton for a provided map & room list
 * and spawning the `player` template at `startPos`.
 */
function createInitialGameState(
  campaign: CampaignData,
  startingAreaId: string,
  map: GameState['map'],
  rooms: GameState['activeRooms'],
  startPos: { readonly x: number; readonly y: number },
  rngSeed: number | null = DEFAULT_TEST_RNG_SEED
): GameState {
  if (rngSeed !== null) {
    initRNG(rngSeed);
  }

  let state: GameState = {
    campaignId: 'test',
    campaign,
    dynamicQuests: {},
    entities: [],
    components: new Map(),
    map,
    nextEntityId: 1,
    nextItemInstanceId: 1,
    nextQuestId: 1,
    messages: [],
    events: [],
    currentAreaId: startingAreaId,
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
    zoomLevel: 1.0,
    fovNeedsUpdate: true,
    cachedFov: new Set(),
    playerCommandQueue: [],
    activeRooms: rooms,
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

  state = spawnEntity(state, 'player', startPos.x, startPos.y)[0];
  return state;
}

/**
 * Builds a complete GameState the way `startNewGame` does: generate the starting
 * area and spawn the literal `player` template (no FOV yet).
 */
export function buildGameState(campaign: CampaignData, rngSeed: number | null = DEFAULT_TEST_RNG_SEED): GameState {
  if (rngSeed !== null) {
    initRNG(rngSeed);
  }
  const startingAreaId = campaign.rules.map.startingAreaId;
  const { map, startPos, rooms } = generateArea(campaign, startingAreaId);
  return createInitialGameState(campaign, startingAreaId, map, rooms, startPos, null);
}

/**
 * Builds a clean, explored open-floor arena containing only the player entity at `(playerX, playerY)`
 * so tactical AI/movement/combat tests never collide with stray procedural dungeon obstacles.
 */
export function buildOpenArenaState(
  rulesetCampaign: string | CampaignData = 'dnd35e-crypt',
  options?: {
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly tileId?: string | undefined;
    readonly playerX?: number | undefined;
    readonly playerY?: number | undefined;
    readonly playerHp?: number | undefined;
    readonly isSandbox?: boolean | undefined;
  }
): { readonly state: GameState; readonly playerId: EntityId } {
  const campaign = typeof rulesetCampaign === 'string' ? loadCampaignFromDisk(rulesetCampaign) : rulesetCampaign;
  const width = options?.width ?? 20;
  const height = options?.height ?? 20;
  const playerX = options?.playerX ?? 5;
  const playerY = options?.playerY ?? 5;
  const tileId =
    options?.tileId ??
    Object.values(campaign.tiles).find((t) => t.walkable && (t.movementCost ?? 100) <= 100)?.id ??
    'stone_floor';

  const tiles = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      tiles.push({ tileId, x, y, explored: true });
    }
  }

  const startingAreaId = campaign.rules.map.startingAreaId;
  let state = createInitialGameState(
    campaign,
    startingAreaId,
    { width, height, tiles, isFullyExplored: true },
    [],
    { x: playerX, y: playerY },
    DEFAULT_TEST_RNG_SEED
  );

  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) {
    throw new Error('Player entity missing');
  }

  if (options?.isSandbox) {
    state = { ...state, isSandbox: true };
  }

  state = addComponent(state, playerId, {
    type: ComponentType.Position,
    x: playerX,
    y: playerY,
    z: 0
  });
  if (options?.playerHp !== undefined) {
    const fighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter) {
      state = addComponent(state, playerId, {
        ...fighter,
        hp: options.playerHp,
        maxHp: options.playerHp
      });
    }
  }
  return { state, playerId };
}

/** A single `display.draw` invocation captured by {@link makeRecordingDisplay}. */
export interface RecordedDraw {
  readonly x: number;
  readonly y: number;
  readonly chars: unknown;
  readonly fg: unknown;
  readonly bg: unknown;
}

/**
 * Builds a ROT-like display stub that records every `draw` call and counts clears.
 */
export function makeRecordingDisplay(
  width = 50,
  height = 25
): {
  readonly display: Record<string, unknown>;
  readonly draws: RecordedDraw[];
  readonly clearCount: () => number;
} {
  const draws: RecordedDraw[] = [];
  let clears = 0;
  const display: Record<string, unknown> = {
    getOptions: () => ({ width, height, tileMap: {} }),
    clear: () => {
      clears++;
    },
    draw: (x: number, y: number, ch: unknown, fg: unknown, bg: unknown) => {
      draws.push({ x, y, chars: ch, fg, bg });
    },
    getContainer: () => null
  };
  return { display, draws, clearCount: () => clears };
}

/**
 * Recursively freezes all plain objects, arrays, Maps, and Sets inside a GameState
 * so any in-place mutation throws a TypeError immediately during tests.
 */
export function deepFreezeGameState<T>(value: T, seen: WeakSet<object> = new WeakSet()): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  const obj = value as object;
  if (seen.has(obj)) {
    return value;
  }
  seen.add(obj);

  if (obj instanceof Map) {
    for (const [k, v] of obj.entries()) {
      deepFreezeGameState(k, seen);
      deepFreezeGameState(v, seen);
    }
    const throwMutate = (): never => {
      throw new TypeError('Attempted to mutate a frozen Map in GameState');
    };
    Object.defineProperty(obj, 'set', { value: throwMutate });
    Object.defineProperty(obj, 'delete', { value: throwMutate });
    Object.defineProperty(obj, 'clear', { value: throwMutate });
    return value;
  }

  if (obj instanceof Set) {
    for (const v of obj.values()) {
      deepFreezeGameState(v, seen);
    }
    const throwMutate = (): never => {
      throw new TypeError('Attempted to mutate a frozen Set in GameState');
    };
    Object.defineProperty(obj, 'add', { value: throwMutate });
    Object.defineProperty(obj, 'delete', { value: throwMutate });
    Object.defineProperty(obj, 'clear', { value: throwMutate });
    return value;
  }

  if (Array.isArray(obj)) {
    for (const item of obj) {
      deepFreezeGameState(item, seen);
    }
    Object.freeze(obj);
    return value;
  }

  for (const key of Object.keys(obj)) {
    const prop = (obj as Record<string, unknown>)[key];
    deepFreezeGameState(prop, seen);
  }
  Object.freeze(obj);
  return value;
}
