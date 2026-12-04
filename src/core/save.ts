import {
  type EntityId,
  type GameState,
  type AreaData,
  type SerializedGameState,
  type SerializedAreaData,
  EngineMode,
  UIMode
} from '../types/game-state.types.ts';
import { updateSpatialIndex, collectOwnedEntityIds, type ExtraEntityRefCollector } from './ecs.ts';
import {
  clearChunkStoreScope,
  flushDirtyChunksToStore,
  getCachedWorldChunkDeltaSync,
  putWorldChunkDeltaSync,
  rehydrateStreamingWorldAsync,
  resolveDefaultChunkScopeKey
} from './chunk_store.ts';
import { createInitialStreamingGrid } from '../map/chunk_generator.ts';
import { loadCampaign } from './loader.ts';
import { getTelemetryStore, setTelemetryStore } from './telemetry.ts';
import type { GameMap, SerializedPersistentEntityRecord, PersistentEntityRecord } from '../types/game-state.types.ts';
import type {
  ChunkedWorldGrid,
  DormantChunkEntityRecord,
  SerializedStreamingWorldState
} from '../types/world-chunk.types.ts';
import {
  type AIComponent,
  type Component,
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ItemLegacyComponent,
  type LaborProfileComponent,
  type LifeCycleComponent,
  type MemoryComponent,
  type ScheduleComponent,
  type ShopComponent
} from '../types/components.types.ts';
import type { ColonySimulationState } from '../types/colony.types.ts';
import type { HouseholdRecord } from '../types/lifecycle.types.ts';
import { CHUNK_DIRTY_PERSIST } from '../constants/world_chunk.constants.ts';
import { DEFAULT_ZOOM_LEVEL } from '../constants/display.constants.ts';
import { DEFAULT_GLOBAL_DRAMA_BUDGET } from '../constants/pacing.constants.ts';
import {
  CURRENT_SAVE_SCHEMA_VERSION,
  MAX_SAVE_SIZE_BYTES,
  MIN_SUPPORTED_SAVE_SCHEMA_VERSION,
  SAVE_SIZE_WARN_RATIO
} from '../constants/save.constants.ts';
import { collectDeceasedArchiveEntityIds, pruneDeceasedArchiveOnSave } from '../systems/deceased_archive.system.ts';
import { collectBountyEntityIds, pruneBountiesOnSave } from '../systems/crime.system.ts';
import { pruneHouseholdsOnSave } from '../systems/social/household.system.ts';
import { collectSecretsAndHooksEntityIds, pruneSecretsAndHooksOnSave } from '../systems/social/secrets_hooks.system.ts';
import { collectSocialGraphEntityIds, pruneSocialGraphOnSave } from '../systems/social/social_graph.system.ts';

export class CampaignNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CampaignNotFoundError';
  }
}

/**
 * Thrown when attempting to deserialize or load a save file whose `saveSchemaVersion`
 * is outside the supported `[MIN_SUPPORTED_SAVE_SCHEMA_VERSION, CURRENT_SAVE_SCHEMA_VERSION]` range.
 */
export class IncompatibleSaveVersionError extends Error {
  public readonly foundVersion: number;
  public readonly expectedVersion: number;

  constructor(foundVersion: number, expectedVersion: number = CURRENT_SAVE_SCHEMA_VERSION) {
    super(
      `Incompatible save schema version v${foundVersion}; expected v${expectedVersion} (minimum supported: v${MIN_SUPPORTED_SAVE_SCHEMA_VERSION}).`
    );
    this.name = 'IncompatibleSaveVersionError';
    this.foundVersion = foundVersion;
    this.expectedVersion = expectedVersion;
  }
}

const SAVE_KEY = 'roguelike_save';

/**
 * Checks if a save game exists in localStorage.
 */
export function hasSaveGame(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(SAVE_KEY) !== null;
}

/**
 * Deletes the save game from localStorage and clears persisted streaming chunk deltas
 * for the saved campaign (or the supplied fallback `campaignId`).
 */
export function deleteSave(campaignId?: string): void {
  let resolvedCampaignId = campaignId;
  if (typeof localStorage !== 'undefined') {
    if (resolvedCampaignId === undefined) {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { readonly campaignId?: unknown };
          if (typeof parsed.campaignId === 'string' && parsed.campaignId.trim().length > 0) {
            resolvedCampaignId = parsed.campaignId;
          }
        } catch {
          // Ignore malformed save strings and clear default scope below.
        }
      }
    }
    localStorage.removeItem(SAVE_KEY);
  }
  void clearChunkStoreScope(resolveDefaultChunkScopeKey(resolvedCampaignId ?? 'default'));
}

/**
 * Gets the raw serialized save string (useful for exporting to a file).
 */
export function getSaveData(): string | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage.getItem(SAVE_KEY);
}

/**
 * Overwrites the save game with a raw serialized string (useful for importing from a file).
 */
export function setSaveData(data: string): void {
  localStorage.setItem(SAVE_KEY, data);
}

function stripTransientAiFieldsFromComponents(
  comps: Readonly<Record<string, Component>>
): Readonly<Record<string, Component>> {
  const ai = comps[ComponentType.AI] as AIComponent | undefined;
  if (!ai || ai.lastUtilitySnapshot === undefined) return comps;
  const { lastUtilitySnapshot: _stripped, ...restAi } = ai;
  return {
    ...comps,
    [ComponentType.AI]: restAi
  };
}

function stripTransientFieldsFromEvicted(
  evicted: Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>>
): Readonly<Record<string, ReadonlyArray<DormantChunkEntityRecord>>> {
  const next: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};
  for (const [chunkKey, list] of Object.entries(evicted)) {
    next[chunkKey] = list.map((rec) => ({
      ...rec,
      components: stripTransientAiFieldsFromComponents(rec.components),
      ownedEntities: rec.ownedEntities.map((child) => ({
        ...child,
        components: stripTransientAiFieldsFromComponents(child.components)
      }))
    }));
  }
  return next;
}

function serializeStreamingGridMetadata(grid: ChunkedWorldGrid): SerializedStreamingWorldState {
  return {
    areaId: grid.areaId,
    worldSeed: grid.worldSeed,
    chunkSize: grid.chunkSize,
    activeRadiusChunks: grid.activeRadiusChunks,
    prefetchRadiusChunks: grid.prefetchRadiusChunks,
    evictRadiusChunks: grid.evictRadiusChunks,
    originChunkX: grid.originChunkX,
    originChunkY: grid.originChunkY,
    ...(grid.originChunkZ !== undefined ? { originChunkZ: grid.originChunkZ } : {}),
    ...(grid.activeRadiusZ !== undefined ? { activeRadiusZ: grid.activeRadiusZ } : {}),
    ...(grid.minZ !== undefined ? { minZ: grid.minZ } : {}),
    ...(grid.maxZ !== undefined ? { maxZ: grid.maxZ } : {}),
    dirtyChunkKeys: Array.from(grid.dirtyChunkKeys),
    evictedChunkEntities: stripTransientFieldsFromEvicted(grid.evictedChunkEntities)
  };
}

function stripRuntimeChunkGrid(map: GameMap): GameMap {
  if (map.chunkGrid === undefined) return map;
  return {
    width: map.width,
    height: map.height,
    tiles: [],
    ...(map.zSlices !== undefined ? { zSlices: map.zSlices } : {}),
    ...(map.minZ !== undefined ? { minZ: map.minZ } : {}),
    ...(map.maxZ !== undefined ? { maxZ: map.maxZ } : {}),
    ...(map.isFullyExplored !== undefined ? { isFullyExplored: map.isFullyExplored } : {}),
    ...(map.physicsOverlay !== undefined ? { physicsOverlay: map.physicsOverlay } : {})
  };
}

function hydrateStreamingMapSync(
  rawMap: GameMap,
  streamingState: SerializedStreamingWorldState | undefined,
  campaign: GameState['campaign'],
  campaignId: string
): GameMap {
  if (!streamingState) return rawMap;
  const areaDef = campaign.areas[streamingState.areaId];
  if (!areaDef) return rawMap;
  const baseGrid = createInitialStreamingGrid(
    campaign,
    areaDef,
    streamingState.originChunkX,
    streamingState.originChunkY,
    streamingState,
    streamingState.originChunkZ ?? 0
  );
  const scopeKey = resolveDefaultChunkScopeKey(campaignId);
  const nextChunks = new Map(baseGrid.chunks);
  let patched = false;
  for (const [packed, chunk] of nextChunks.entries()) {
    const cached = getCachedWorldChunkDeltaSync(scopeKey, baseGrid.areaId, chunk.cx, chunk.cy, chunk.cz);
    if (cached) {
      nextChunks.set(packed, cached);
      patched = true;
    }
  }
  const finalGrid = patched ? { ...baseGrid, chunks: nextChunks } : baseGrid;
  return {
    width: rawMap.width,
    height: rawMap.height,
    tiles: [],
    ...(finalGrid.minZ !== undefined ? { minZ: finalGrid.minZ } : {}),
    ...(finalGrid.maxZ !== undefined ? { maxZ: finalGrid.maxZ } : {}),
    ...(rawMap.isFullyExplored !== undefined ? { isFullyExplored: rawMap.isFullyExplored } : {}),
    ...(rawMap.physicsOverlay !== undefined ? { physicsOverlay: rawMap.physicsOverlay } : {}),
    chunkGrid: finalGrid
  };
}

function markEvictedEntitiesReachable(
  grid: ChunkedWorldGrid | undefined,
  mark: (id: EntityId) => void,
  reachable: Set<EntityId>
): void {
  if (!grid) return;
  for (const list of Object.values(grid.evictedChunkEntities)) {
    for (const rec of list) {
      reachable.add(rec.entityId);
      mark(rec.entityId);
      for (const child of rec.ownedEntities) {
        reachable.add(child.entityId);
      }
    }
  }
}

function collectLaborJobRefsFromComponents(
  comps: Readonly<Record<string, unknown>> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (!comps) return;
  const lp = comps[ComponentType.LaborProfile] as LaborProfileComponent | undefined;
  if (!lp?.activeJob) return;
  pushRef(lp.activeJob.carriedItemEntityId);
  pushRef(lp.activeJob.targetEntityId);
  pushRef(lp.activeJob.workshopEntityId);
}

function collectSchedulePlaceRefsFromComponents(
  comps: Readonly<Record<string, unknown>> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (!comps) return;
  const schedule = comps[ComponentType.Schedule] as ScheduleComponent | undefined;
  if (!schedule?.boundPlaces) return;
  for (const anchor of Object.values(schedule.boundPlaces)) {
    pushRef(anchor.entityId);
  }
}

function collectColonyStateRefs(
  colonyState: Readonly<ColonySimulationState> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (!colonyState) return;
  for (const workshop of Object.values(colonyState.workshops ?? {})) {
    pushRef(workshop.workshopEntityId);
  }
  for (const designation of Object.values(colonyState.designations ?? {})) {
    pushRef(designation.targetEntityId);
  }
  for (const reservation of Object.values(colonyState.reservations ?? {})) {
    pushRef(reservation.workerEntityId);
  }
  for (const byTag of Object.values(colonyState.placeAnchors ?? {})) {
    for (const entries of Object.values(byTag)) {
      for (const entry of entries) {
        pushRef(entry.entityId);
      }
    }
  }
  for (const settlement of Object.values(colonyState.settlements ?? {})) {
    pushRef(settlement.ownerEntityId);
    pushRef(settlement.hearthstoneEntityId);
    for (const shopkeeperId of settlement.assignedShopkeeperIds) {
      pushRef(shopkeeperId);
    }
    for (const innkeeperId of settlement.assignedInnkeeperIds) {
      pushRef(innkeeperId);
    }
  }
  for (const pasture of Object.values(colonyState.pastures ?? {})) {
    for (const animalId of pasture.assignedEntityIds) {
      pushRef(animalId);
    }
  }
}

function collectLifeCycleRefsFromComponents(
  comps: Readonly<Record<string, unknown>> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (!comps) return;
  const lc = comps[ComponentType.LifeCycle] as LifeCycleComponent | undefined;
  if (!lc) return;
  if (lc.gestation?.partnerEntityId !== undefined) {
    pushRef(lc.gestation.partnerEntityId);
  }
  if (lc.eggIncubation) {
    for (const parentId of lc.eggIncubation.parentEntityIds) {
      pushRef(parentId);
    }
  }
}

function collectItemLegacyRefsFromComponents(
  comps: Readonly<Record<string, unknown>> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (!comps) return;
  const legacy = comps[ComponentType.ItemLegacy] as ItemLegacyComponent | undefined;
  if (!legacy) return;
  pushRef(legacy.founderEntityId);
  for (const bond of legacy.bonds) {
    pushRef(bond.wielderEntityId);
  }
}

function collectHouseholdRefs(
  households: Readonly<Record<string, HouseholdRecord>> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (!households) return;
  for (const hh of Object.values(households)) {
    pushRef(hh.headEntityId);
    pushRef(hh.formerHeadEntityId);
    pushRef(hh.designatedHeirEntityId);
    for (const memberId of hh.memberEntityIds) pushRef(memberId);
    for (const animalId of hh.livestockEntityIds) pushRef(animalId);
  }
}

const laborJobEntityRefCollector: ExtraEntityRefCollector = (state, entityId): ReadonlyArray<EntityId> => {
  const refs: EntityId[] = [];
  const pushRef = (id: EntityId | undefined): void => {
    if (id !== undefined) refs.push(id);
  };
  const comps = state.components.get(entityId);
  collectLaborJobRefsFromComponents(comps, pushRef);
  collectSchedulePlaceRefsFromComponents(comps, pushRef);
  collectLifeCycleRefsFromComponents(comps, pushRef);
  collectItemLegacyRefsFromComponents(comps, pushRef);
  return refs;
};

function collectExtraReferencedEntityIds(state: Readonly<GameState>): ReadonlyArray<EntityId> {
  const refs: EntityId[] = [];
  const pushRef = (id: EntityId | undefined): void => {
    if (id !== undefined) refs.push(id);
  };

  collectColonyStateRefs(state.colonyState, pushRef);
  pushRef(state.activeCampaignEnding?.protagonistEntityId);

  for (const area of state.areas.values()) {
    for (const comps of area.components.values()) {
      collectLaborJobRefsFromComponents(comps, pushRef);
      collectSchedulePlaceRefsFromComponents(comps, pushRef);
      collectLifeCycleRefsFromComponents(comps, pushRef);
      collectItemLegacyRefsFromComponents(comps, pushRef);
    }
  }
  for (const record of state.persistentEntities.values()) {
    collectLaborJobRefsFromComponents(record.components, pushRef);
    collectSchedulePlaceRefsFromComponents(record.components, pushRef);
    collectLifeCycleRefsFromComponents(record.components, pushRef);
    collectItemLegacyRefsFromComponents(record.components, pushRef);
  }

  return refs;
}

/**
 * Prunes unreferenced entity components from state.components that are no longer
 * reachable by the active floor, sleeping areas, dormant streaming chunks, factions, or persistent entities.
 *
 * @param state The current game state.
 * @returns The sanitized game state with orphan components purged.
 */
export function pruneOrphanEntities(state: GameState): GameState {
  const reachable = new Set<EntityId>();
  const extraCollectors: ReadonlyArray<ExtraEntityRefCollector> = [laborJobEntityRefCollector];
  const mark = (id: EntityId): void => {
    for (const ownedId of collectOwnedEntityIds(state, id, extraCollectors)) reachable.add(ownedId);
  };

  for (const id of state.entities) mark(id);
  for (const area of state.areas.values()) {
    for (const id of area.entities) mark(id);
    markEvictedEntitiesReachable(area.map.chunkGrid, mark, reachable);
  }
  markEvictedEntitiesReachable(state.map.chunkGrid, mark, reachable);
  for (const id of Object.values(state.factionEntityIds || {})) mark(id);
  for (const id of Object.values(state.areaEntityIds || {})) mark(id);
  for (const id of collectExtraReferencedEntityIds(state)) mark(id);

  for (const [id, record] of state.persistentEntities.entries()) {
    mark(id);
    const inv = record.components[ComponentType.Inventory] as InventoryComponent | undefined;
    inv?.items.forEach(mark);
    const equip = record.components[ComponentType.Equipment] as EquipmentComponent | undefined;
    equip?.slots.forEach((s) => s.equippedItem !== null && mark(s.equippedItem));
    const shop = record.components[ComponentType.Shop] as ShopComponent | undefined;
    shop?.inventory.forEach(mark);
    const itemComp = record.components[ComponentType.Item] as ItemComponent | undefined;
    itemComp?.attachedSockets?.forEach(mark);
  }

  let modified = false;
  const nextComponents = new Map(state.components);
  for (const entityId of nextComponents.keys()) {
    if (!reachable.has(entityId)) {
      nextComponents.delete(entityId);
      modified = true;
    }
  }

  let prunedState = modified ? updateSpatialIndex({ ...state, components: nextComponents }) : state;
  prunedState = pruneSocialGraphOnSave(prunedState, reachable);
  prunedState = pruneDeceasedArchiveOnSave(prunedState);
  prunedState = pruneSecretsAndHooksOnSave(prunedState, reachable);
  const prunedBounties = pruneBountiesOnSave(prunedState.bounties);
  if (prunedBounties !== prunedState.bounties) {
    const { bounties: _oldBounties, ...restPruned } = prunedState;
    prunedState = prunedBounties ? { ...restPruned, bounties: prunedBounties } : restPruned;
  }
  const prunedHouseholds = pruneHouseholdsOnSave(prunedState.households, reachable);
  if (prunedHouseholds !== prunedState.households) {
    const { households: _oldHouseholds, ...restPrunedHh } = prunedState;
    prunedState = prunedHouseholds ? { ...restPrunedHh, households: prunedHouseholds } : restPrunedHh;
  }
  return prunedState;
}

/**
 * Purely serializes a live GameState (after pruning orphan entities) into a JSON-ready SerializedGameState DTO.
 * Stripping runtime `chunkGrid` TypedArrays keeps the JSON save slim while emitting `streamingState` metadata.
 *
 * @param state The current live GameState.
 * @returns The JSON-serializable SerializedGameState DTO.
 */
export function serializeGameState(state: GameState): SerializedGameState {
  const sanitized = pruneOrphanEntities(state);

  const serializedAreas: Array<[string, SerializedAreaData]> = Array.from(sanitized.areas.entries()).map(
    ([areaId, areaData]) => [
      areaId,
      {
        map: stripRuntimeChunkGrid(areaData.map),
        entities: areaData.entities,
        components: Array.from(areaData.components.entries()).map(([id, comps]) => [
          id,
          stripTransientAiFieldsFromComponents(comps)
        ]),
        rooms: areaData.rooms,
        lastSpawnTurn: areaData.lastSpawnTurn,
        lastVisitedTurn: areaData.lastVisitedTurn,
        ...(areaData.map.chunkGrid !== undefined
          ? { streamingState: serializeStreamingGridMetadata(areaData.map.chunkGrid) }
          : {})
      }
    ]
  );

  const serializedPersistentEntities: Array<[EntityId, SerializedPersistentEntityRecord]> = Array.from(
    sanitized.persistentEntities.entries()
  ).map(([id, record]) => [
    id,
    { areaId: record.areaId, components: stripTransientAiFieldsFromComponents(record.components) }
  ]);

  return {
    saveSchemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
    campaignId: sanitized.campaignId,
    entities: sanitized.entities,
    components: Array.from(sanitized.components.entries()).map(([id, comps]) => [
      id,
      stripTransientAiFieldsFromComponents(comps)
    ]),
    map: stripRuntimeChunkGrid(sanitized.map),
    ...(sanitized.map.chunkGrid !== undefined
      ? { streamingState: serializeStreamingGridMetadata(sanitized.map.chunkGrid) }
      : {}),
    nextEntityId: sanitized.nextEntityId,
    nextItemInstanceId: sanitized.nextItemInstanceId,
    nextQuestId: sanitized.nextQuestId,
    dynamicQuests: sanitized.dynamicQuests,
    messages: sanitized.messages,
    currentAreaId: sanitized.currentAreaId,
    activeRooms: sanitized.activeRooms,
    lastSpawnTurn: sanitized.lastSpawnTurn,
    areas: serializedAreas,
    persistentEntities: serializedPersistentEntities,
    isGameOver: sanitized.isGameOver,
    uiMode: sanitized.uiMode,
    nemesisSlots: sanitized.nemesisSlots || {},
    vacancyTurns: sanitized.vacancyTurns || {},
    globalTurn: sanitized.globalTurn || 0,
    lastCheatDeathTurn: sanitized.lastCheatDeathTurn || -9999,
    activeDialogue: sanitized.activeDialogue
      ? {
          treeId: sanitized.activeDialogue.treeId,
          currentNodeId: sanitized.activeDialogue.currentNodeId,
          npcEntityId: sanitized.activeDialogue.npcEntityId,
          ...(sanitized.activeDialogue.textOverride !== undefined
            ? { textOverride: sanitized.activeDialogue.textOverride }
            : {})
        }
      : undefined,
    identifiedItems: Array.from(sanitized.identifiedItems),
    itemUnidentifiedNames: Array.from(sanitized.itemUnidentifiedNames.entries()),
    engineMode: sanitized.engineMode,
    rtwpState: sanitized.rtwpState,
    visualEffects: sanitized.visualEffects,
    isRotated: sanitized.isRotated,
    is3D: sanitized.is3D,
    zoomLevel: sanitized.zoomLevel,
    investigation: sanitized.investigation,
    historicalLedger: sanitized.historicalLedger,
    factionEntityIds: sanitized.factionEntityIds,
    areaEntityIds: sanitized.areaEntityIds,
    pendingKnowledge: sanitized.pendingKnowledge,
    pendingRumors: sanitized.pendingRumors,
    pendingRivalries: sanitized.pendingRivalries,
    dramaTracker: sanitized.dramaTracker,
    telemetry: getTelemetryStore(),
    ...(sanitized.colonyState !== undefined ? { colonyState: sanitized.colonyState } : {}),
    ...(sanitized.macroWorld !== undefined ? { macroWorld: sanitized.macroWorld } : {}),
    ...(sanitized.automapNotes && sanitized.automapNotes.length > 0 ? { automapNotes: sanitized.automapNotes } : {}),
    ...(sanitized.deceasedActors && Object.keys(sanitized.deceasedActors).length > 0
      ? { deceasedActors: sanitized.deceasedActors }
      : {}),
    ...(sanitized.socialSecrets && Object.keys(sanitized.socialSecrets).length > 0
      ? { socialSecrets: sanitized.socialSecrets }
      : {}),
    ...(sanitized.socialHooks && Object.keys(sanitized.socialHooks).length > 0
      ? { socialHooks: sanitized.socialHooks }
      : {}),
    ...(sanitized.bounties && Object.keys(sanitized.bounties).length > 0 ? { bounties: sanitized.bounties } : {}),
    ...(sanitized.households && Object.keys(sanitized.households).length > 0
      ? { households: sanitized.households }
      : {}),
    ...(sanitized.activeCampaignEnding !== undefined ? { activeCampaignEnding: sanitized.activeCampaignEnding } : {}),
    ...(sanitized.completedEndConditionIds && sanitized.completedEndConditionIds.length > 0
      ? { completedEndConditionIds: sanitized.completedEndConditionIds }
      : {}),
    ...(sanitized.lineageHistory && sanitized.lineageHistory.length > 0
      ? { lineageHistory: sanitized.lineageHistory }
      : {})
  };
}

/**
 * Computes the strict high-water-mark `nextEntityId` across every entity ID present in active,
 * persistent, dormant area, faction, and area-tracking registries so stale saved counters never collide.
 */
function computeSafeNextEntityId(
  sState: SerializedGameState,
  rehydratedAreas: ReadonlyMap<string, AreaData>,
  rehydratedPersistentEntities: ReadonlyMap<EntityId, PersistentEntityRecord>
): number {
  let maxId = 0;
  const recordId = (id: number): void => {
    if (Number.isFinite(id) && id > maxId) maxId = id;
  };

  const recordOptionalId = (id: EntityId | undefined): void => {
    if (id !== undefined) recordId(id);
  };

  const inspectDormantStreaming = (streaming: SerializedStreamingWorldState | undefined): void => {
    if (!streaming) return;
    for (const list of Object.values(streaming.evictedChunkEntities)) {
      for (const rec of list) {
        recordId(rec.entityId);
        collectLaborJobRefsFromComponents(rec.components, recordOptionalId);
        collectSocialGraphEntityIds(rec.components, recordOptionalId);
        collectItemLegacyRefsFromComponents(rec.components, recordOptionalId);
        for (const child of rec.ownedEntities) {
          recordId(child.entityId);
          collectLaborJobRefsFromComponents(child.components, recordOptionalId);
          collectSocialGraphEntityIds(child.components, recordOptionalId);
          collectItemLegacyRefsFromComponents(child.components, recordOptionalId);
        }
      }
    }
  };

  for (const id of sState.entities) recordId(id);
  for (const [id] of sState.components) recordId(id);
  for (const [id] of rehydratedPersistentEntities) recordId(id);
  inspectDormantStreaming(sState.streamingState);
  for (const [, sArea] of sState.areas) {
    inspectDormantStreaming(sArea.streamingState);
  }
  for (const area of rehydratedAreas.values()) {
    for (const id of area.entities) recordId(id);
    for (const [id] of area.components) recordId(id);
  }
  for (const id of Object.values(sState.factionEntityIds ?? {})) recordId(id);
  for (const id of Object.values(sState.areaEntityIds ?? {})) recordId(id);
  collectColonyStateRefs(sState.colonyState, recordOptionalId);

  for (const [, comps] of sState.components) {
    collectLaborJobRefsFromComponents(comps, recordOptionalId);
    collectSocialGraphEntityIds(comps, recordOptionalId);
    collectLifeCycleRefsFromComponents(comps, recordOptionalId);
    collectItemLegacyRefsFromComponents(comps, recordOptionalId);
  }
  for (const area of rehydratedAreas.values()) {
    for (const comps of area.components.values()) {
      collectLaborJobRefsFromComponents(comps, recordOptionalId);
      collectSocialGraphEntityIds(comps, recordOptionalId);
      collectLifeCycleRefsFromComponents(comps, recordOptionalId);
      collectItemLegacyRefsFromComponents(comps, recordOptionalId);
    }
  }
  for (const rec of rehydratedPersistentEntities.values()) {
    collectLaborJobRefsFromComponents(rec.components, recordOptionalId);
    collectSocialGraphEntityIds(rec.components, recordOptionalId);
    collectLifeCycleRefsFromComponents(rec.components, recordOptionalId);
    collectItemLegacyRefsFromComponents(rec.components, recordOptionalId);
  }
  collectHouseholdRefs(sState.households, recordOptionalId);
  collectDeceasedArchiveEntityIds(sState.deceasedActors, recordOptionalId);
  collectSecretsAndHooksEntityIds(sState.socialSecrets, sState.socialHooks, recordOptionalId);
  for (const id of collectBountyEntityIds(sState.bounties)) {
    recordId(id);
  }
  recordOptionalId(sState.activeCampaignEnding?.protagonistEntityId);
  for (const entry of sState.lineageHistory ?? []) {
    recordId(entry.entityId);
  }

  return Math.max(sState.nextEntityId, maxId + 1);
}

function extractTrailingSequenceNumber(rawInstanceId: string | undefined): number {
  if (!rawInstanceId) return 0;
  const match = /_(\d+)$/.exec(rawInstanceId);
  if (!match?.[1]) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Computes the strict high-water-mark `nextItemInstanceId` across all item components present
 * in active, persistent, and dormant area inventories so stale saved counters never duplicate `instanceId`s.
 */
function computeSafeNextItemInstanceId(
  sState: SerializedGameState,
  rehydratedAreas: ReadonlyMap<string, AreaData>,
  rehydratedPersistentEntities: ReadonlyMap<EntityId, PersistentEntityRecord>
): number {
  let maxSeq = 0;
  const inspectCompMap = (comps: Readonly<Record<string, unknown>>): void => {
    const item = comps[ComponentType.Item] as ItemComponent | undefined;
    if (!item) return;
    const seq = extractTrailingSequenceNumber(item.instanceId);
    if (seq > maxSeq) maxSeq = seq;
  };

  for (const [, comps] of sState.components) inspectCompMap(comps);
  for (const record of rehydratedPersistentEntities.values()) inspectCompMap(record.components);
  const inspectDormantStreamingItems = (streaming: SerializedStreamingWorldState | undefined): void => {
    if (!streaming) return;
    for (const list of Object.values(streaming.evictedChunkEntities)) {
      for (const rec of list) {
        inspectCompMap(rec.components);
        for (const child of rec.ownedEntities) {
          inspectCompMap(child.components);
        }
      }
    }
  };
  inspectDormantStreamingItems(sState.streamingState);
  for (const [, sArea] of sState.areas) inspectDormantStreamingItems(sArea.streamingState);
  for (const area of rehydratedAreas.values()) {
    for (const comps of area.components.values()) inspectCompMap(comps);
  }

  return Math.max(sState.nextItemInstanceId, maxSeq + 1);
}

/**
 * Strictly validates that a serialized save payload matches the supported schema version window
 * (`[MIN_SUPPORTED_SAVE_SCHEMA_VERSION, CURRENT_SAVE_SCHEMA_VERSION]`), throwing `IncompatibleSaveVersionError`
 * rather than attempting legacy shims across breaking schema boundaries.
 *
 * @param raw Parsed save payload.
 * @throws {IncompatibleSaveVersionError} When `saveSchemaVersion` is missing, outdated, or newer than supported.
 */
export function validateSaveSchemaVersion(raw: Readonly<SerializedGameState>): void {
  const version = typeof raw.saveSchemaVersion === 'number' ? raw.saveSchemaVersion : 0;
  if (version < MIN_SUPPORTED_SAVE_SCHEMA_VERSION || version > CURRENT_SAVE_SCHEMA_VERSION) {
    throw new IncompatibleSaveVersionError(version, CURRENT_SAVE_SCHEMA_VERSION);
  }
}

/**
 * Validates and prepares a `SerializedGameState` DTO at `CURRENT_SAVE_SCHEMA_VERSION`.
 * Rejects breaking-version saves cleanly via `IncompatibleSaveVersionError`.
 *
 * @param raw Parsed save payload.
 * @returns Validated `SerializedGameState` at `CURRENT_SAVE_SCHEMA_VERSION`.
 */
export function migrateSerializedGameState(raw: SerializedGameState): SerializedGameState {
  validateSaveSchemaVersion(raw);
  return raw;
}

/**
 * Measures the serialized UTF-8 byte length of a `SerializedGameState` payload for localStorage budget checks.
 *
 * @param serialized Serialized game state DTO.
 * @returns Exact UTF-8 byte size.
 */
function measureUtf8ByteLength(json: string): number {
  return new TextEncoder().encode(json).length;
}

export function measureSaveSizeBytes(serialized: SerializedGameState): number {
  return measureUtf8ByteLength(JSON.stringify(serialized));
}

function pruneExpiredThoughtsFromComponentRecord(
  comps: Readonly<Record<string, Component>>,
  currentTurn: number
): { readonly next: Readonly<Record<string, Component>>; readonly changed: boolean } {
  const mem = comps[ComponentType.Memory] as MemoryComponent | undefined;
  if (!mem?.thoughts || mem.thoughts.length === 0) {
    return { next: comps, changed: false };
  }
  const filtered = mem.thoughts.filter((t) => t.expiresAtTurn === undefined || t.expiresAtTurn > currentTurn);
  if (filtered.length === mem.thoughts.length) {
    return { next: comps, changed: false };
  }
  return {
    next: {
      ...comps,
      [ComponentType.Memory]: { ...mem, thoughts: filtered }
    },
    changed: true
  };
}

function pruneExpiredThoughtsFromComponentMap(
  components: ReadonlyMap<EntityId, Readonly<Record<string, Component>>>,
  currentTurn: number
): { readonly next: Map<EntityId, Readonly<Record<string, Component>>>; readonly changed: boolean } {
  let changed = false;
  const next = new Map(components);
  for (const [entityId, comps] of next.entries()) {
    const res = pruneExpiredThoughtsFromComponentRecord(comps, currentTurn);
    if (res.changed) {
      changed = true;
      next.set(entityId, res.next);
    }
  }
  return { next, changed };
}

function pruneExpiredThoughtsFromChunkGrid(
  grid: ChunkedWorldGrid | undefined,
  currentTurn: number
): { readonly next: ChunkedWorldGrid | undefined; readonly changed: boolean } {
  if (!grid) return { next: undefined, changed: false };
  let changed = false;
  const nextEvicted: Record<string, ReadonlyArray<DormantChunkEntityRecord>> = {};
  for (const [chunkKey, list] of Object.entries(grid.evictedChunkEntities)) {
    nextEvicted[chunkKey] = list.map((rec) => {
      const rootRes = pruneExpiredThoughtsFromComponentRecord(rec.components, currentTurn);
      let childChanged = false;
      const nextOwned = rec.ownedEntities.map((child) => {
        const cRes = pruneExpiredThoughtsFromComponentRecord(child.components, currentTurn);
        if (cRes.changed) childChanged = true;
        return cRes.changed ? { ...child, components: cRes.next } : child;
      });
      if (rootRes.changed || childChanged) {
        changed = true;
        return { ...rec, components: rootRes.next, ownedEntities: nextOwned };
      }
      return rec;
    });
  }
  return changed
    ? { next: { ...grid, evictedChunkEntities: nextEvicted }, changed: true }
    : { next: grid, changed: false };
}

/**
 * Purely prunes expired timed thoughts from all active, dormant area, persistent, and evicted streaming
 * chunk entities when a save snapshot exceeds the configured byte budget.
 *
 * @param state The current live GameState.
 * @returns A pruned GameState if any expired thoughts were removed, otherwise the original state reference.
 */
export function pruneExpiredThoughtsFromState(state: GameState): GameState {
  const currentTurn = state.globalTurn ?? 0;
  let modified = false;

  const activeRes = pruneExpiredThoughtsFromComponentMap(state.components, currentTurn);
  if (activeRes.changed) modified = true;

  const rootGridRes = pruneExpiredThoughtsFromChunkGrid(state.map.chunkGrid, currentTurn);
  if (rootGridRes.changed) modified = true;

  let areasChanged = false;
  const nextAreas = new Map<string, AreaData>(state.areas);
  for (const [areaId, area] of state.areas.entries()) {
    const areaCompsRes = pruneExpiredThoughtsFromComponentMap(area.components, currentTurn);
    const areaGridRes = pruneExpiredThoughtsFromChunkGrid(area.map.chunkGrid, currentTurn);
    if (areaCompsRes.changed || areaGridRes.changed) {
      areasChanged = true;
      modified = true;
      nextAreas.set(areaId, {
        ...area,
        components: areaCompsRes.changed ? areaCompsRes.next : area.components,
        map: areaGridRes.changed && areaGridRes.next ? { ...area.map, chunkGrid: areaGridRes.next } : area.map
      });
    }
  }

  let persistentChanged = false;
  const nextPersistent = new Map<EntityId, PersistentEntityRecord>(state.persistentEntities);
  for (const [entityId, record] of state.persistentEntities.entries()) {
    const recRes = pruneExpiredThoughtsFromComponentRecord(record.components, currentTurn);
    if (recRes.changed) {
      persistentChanged = true;
      modified = true;
      nextPersistent.set(entityId, { ...record, components: recRes.next });
    }
  }

  if (!modified) return state;

  return {
    ...state,
    components: activeRes.changed ? activeRes.next : state.components,
    map: rootGridRes.changed && rootGridRes.next ? { ...state.map, chunkGrid: rootGridRes.next } : state.map,
    areas: areasChanged ? nextAreas : state.areas,
    persistentEntities: persistentChanged ? nextPersistent : state.persistentEntities
  };
}

/**
 * Purely deserializes a SerializedGameState DTO and its loaded CampaignData back into a live GameState.
 *
 * @param rawState The parsed SerializedGameState DTO.
 * @param campaign The loaded CampaignData.
 * @param campaignIdOverride Optional campaignId fallback.
 * @returns The rehydrated GameState with rebuilt spatialIndex.
 */
export function deserializeGameState(
  rawState: SerializedGameState,
  campaign: GameState['campaign'],
  campaignIdOverride?: string
): GameState {
  const sState = migrateSerializedGameState(rawState);
  const campaignId = campaignIdOverride ?? (sState.campaignId || 'default');

  const rehydratedAreas = new Map<string, AreaData>();
  for (const [areaId, sAreaData] of sState.areas) {
    rehydratedAreas.set(areaId, {
      map: hydrateStreamingMapSync(sAreaData.map, sAreaData.streamingState, campaign, campaignId),
      entities: sAreaData.entities,
      components: new Map(sAreaData.components),
      spatialIndex: new Map(),
      rooms: sAreaData.rooms ?? [],
      lastSpawnTurn: sAreaData.lastSpawnTurn ?? 0,
      lastVisitedTurn: sAreaData.lastVisitedTurn
    });
  }

  const rehydratedPersistentEntities = new Map<EntityId, PersistentEntityRecord>();
  if (sState.persistentEntities) {
    for (const [id, record] of sState.persistentEntities) {
      rehydratedPersistentEntities.set(id, {
        areaId: record.areaId,
        components: record.components
      });
    }
  }

  const stateWithoutIndex: GameState = {
    campaignId,
    campaign,
    entities: sState.entities,
    components: new Map(sState.components),
    map: hydrateStreamingMapSync(sState.map, sState.streamingState, campaign, campaignId),
    fovNeedsUpdate: true,
    cachedFov: new Set(),
    nextEntityId: computeSafeNextEntityId(sState, rehydratedAreas, rehydratedPersistentEntities),
    nextItemInstanceId: computeSafeNextItemInstanceId(sState, rehydratedAreas, rehydratedPersistentEntities),
    nextQuestId: sState.nextQuestId ?? 1,
    dynamicQuests: sState.dynamicQuests ?? {},
    messages: sState.messages,
    events: [],
    currentAreaId: sState.currentAreaId,
    activeRooms: sState.activeRooms ?? [],
    lastSpawnTurn: sState.lastSpawnTurn ?? 0,
    areas: rehydratedAreas,
    persistentEntities: rehydratedPersistentEntities,
    spatialIndex: new Map(),
    isGameOver: sState.isGameOver,
    uiMode: sState.uiMode === UIMode.VerbMenu ? UIMode.Game : sState.uiMode,
    nemesisSlots: sState.nemesisSlots || {},
    vacancyTurns: sState.vacancyTurns || {},
    globalTurn: sState.globalTurn || 0,
    lastCheatDeathTurn: sState.lastCheatDeathTurn || -9999,
    activeDialogue: sState.activeDialogue
      ? {
          treeId: sState.activeDialogue.treeId,
          currentNodeId: sState.activeDialogue.currentNodeId,
          npcEntityId: sState.activeDialogue.npcEntityId as EntityId,
          ...(sState.activeDialogue.textOverride !== undefined
            ? { textOverride: sState.activeDialogue.textOverride }
            : {})
        }
      : undefined,
    identifiedItems: new Set(sState.identifiedItems || []),
    itemUnidentifiedNames: new Map(sState.itemUnidentifiedNames || []),
    engineMode: sState.engineMode || EngineMode.TurnBased,
    rtwpState: sState.rtwpState || { paused: false, speedMultiplier: 1 },
    visualEffects: sState.visualEffects || [],
    isRotated: sState.isRotated || false,
    is3D: sState.is3D || false,
    zoomLevel: sState.zoomLevel ?? DEFAULT_ZOOM_LEVEL,
    playerCommandQueue: [],
    investigation: sState.investigation
      ? {
          knownActors: sState.investigation.knownActors || [],
          exposedAgreements: sState.investigation.exposedAgreements || [],
          lastClueTurn: sState.investigation.lastClueTurn || 0,
          lastStallTriggerTurn: sState.investigation.lastStallTriggerTurn
        }
      : {
          knownActors: [],
          exposedAgreements: [],
          lastClueTurn: 0
        },
    historicalLedger: sState.historicalLedger || [],
    factionEntityIds: sState.factionEntityIds || {},
    areaEntityIds: sState.areaEntityIds || {},
    pendingKnowledge: sState.pendingKnowledge ?? [],
    pendingRumors: sState.pendingRumors ?? [],
    pendingRivalries: sState.pendingRivalries ?? [],
    dramaTracker: sState.dramaTracker || {
      globalBudget: DEFAULT_GLOBAL_DRAMA_BUDGET,
      domainBudgets: {},
      activeCooldowns: {},
      lastMajorEventTurn: 0
    },
    telemetry: sState.telemetry || {
      playerDeaths: 0,
      damageTaken: 0,
      resourcesConsumed: 0,
      questsCompleted: 0
    },
    ...(sState.colonyState !== undefined ? { colonyState: sState.colonyState } : {}),
    ...(sState.macroWorld !== undefined
      ? {
          macroWorld: {
            ...sState.macroWorld,
            lastDispatchedTick: Math.min(sState.macroWorld.lastDispatchedTick, sState.macroWorld.currentTick)
          }
        }
      : {}),
    ...(sState.automapNotes && sState.automapNotes.length > 0 ? { automapNotes: sState.automapNotes } : {}),
    ...(sState.deceasedActors && Object.keys(sState.deceasedActors).length > 0
      ? { deceasedActors: sState.deceasedActors }
      : {}),
    ...(sState.socialSecrets && Object.keys(sState.socialSecrets).length > 0
      ? { socialSecrets: sState.socialSecrets }
      : {}),
    ...(sState.socialHooks && Object.keys(sState.socialHooks).length > 0 ? { socialHooks: sState.socialHooks } : {}),
    ...(sState.bounties && Object.keys(sState.bounties).length > 0 ? { bounties: sState.bounties } : {}),
    ...(sState.households && Object.keys(sState.households).length > 0 ? { households: sState.households } : {}),
    ...(sState.activeCampaignEnding !== undefined ? { activeCampaignEnding: sState.activeCampaignEnding } : {}),
    ...(sState.completedEndConditionIds && sState.completedEndConditionIds.length > 0
      ? { completedEndConditionIds: sState.completedEndConditionIds }
      : {}),
    ...(sState.lineageHistory && sState.lineageHistory.length > 0 ? { lineageHistory: sState.lineageHistory } : {})
  };

  setTelemetryStore(stateWithoutIndex.telemetry);

  return updateSpatialIndex(stateWithoutIndex);
}

/**
 * Serializes the GameState and saves it to localStorage.
 * Converts Map objects to arrays of tuples for JSON compatibility.
 */
export function saveGame(state: GameState): void {
  if (state.isSandbox) return;

  const scopeKey = resolveDefaultChunkScopeKey(state.campaignId);
  const putSync = (grid: ChunkedWorldGrid | undefined): void => {
    if (!grid) return;
    for (const chunk of grid.chunks.values()) {
      if ((chunk.dirtyFlags & CHUNK_DIRTY_PERSIST) !== 0) {
        putWorldChunkDeltaSync(scopeKey, grid.areaId, chunk);
      }
    }
  };
  putSync(state.map.chunkGrid);
  for (const area of state.areas.values()) putSync(area.map.chunkGrid);

  let serializedJson = JSON.stringify(serializeGameState(state));
  let sizeBytes = measureUtf8ByteLength(serializedJson);

  if (sizeBytes > MAX_SAVE_SIZE_BYTES) {
    serializedJson = JSON.stringify(serializeGameState(pruneExpiredThoughtsFromState(state)));
    sizeBytes = measureUtf8ByteLength(serializedJson);
  }

  if (sizeBytes > MAX_SAVE_SIZE_BYTES) {
    console.warn(
      `[Save] Serialized save size (${sizeBytes} bytes) exceeds recommended budget (${MAX_SAVE_SIZE_BYTES} bytes).`
    );
  } else if (sizeBytes > MAX_SAVE_SIZE_BYTES * SAVE_SIZE_WARN_RATIO) {
    console.warn(
      `[Save] Serialized save size (${sizeBytes} bytes) is approaching budget (${MAX_SAVE_SIZE_BYTES} bytes).`
    );
  }

  try {
    localStorage.setItem(SAVE_KEY, serializedJson);
    void flushDirtyChunksToStore(state, scopeKey);
  } catch (err) {
    console.error('Failed to save game to localStorage', err);
  }
}

/**
 * Loads and deserializes the GameState from localStorage and asynchronously overlays
 * persisted WorldChunk deltas from IndexedDB.
 * Reconstructs Map objects and rebuilds the spatial index.
 * @returns The GameState, or null if no save exists or loading fails.
 */
export async function loadGame(): Promise<GameState | null> {
  const data = localStorage.getItem(SAVE_KEY);
  if (!data) return null;

  try {
    const sState: SerializedGameState = JSON.parse(data);
    validateSaveSchemaVersion(sState);

    const campaignId = sState.campaignId || 'default';
    let campaign;
    try {
      campaign = await loadCampaign(campaignId);
    } catch {
      throw new CampaignNotFoundError(
        `Campaign "${campaignId}" could not be loaded. It may have been uninstalled or contains errors.`
      );
    }

    const syncState = deserializeGameState(sState, campaign, campaignId);
    return await rehydrateStreamingWorldAsync(syncState, resolveDefaultChunkScopeKey(campaignId));
  } catch (err) {
    if (err instanceof IncompatibleSaveVersionError) {
      console.warn(`[Save] Refusing to load incompatible save: ${err.message}`);
      throw err;
    }
    if (err instanceof CampaignNotFoundError) {
      throw err;
    }
    console.error('Failed to load game from localStorage', err);
    return null;
  }
}
