import type { EntityId } from './game-state.types.ts';
import type { PrimitiveMetadataRecord } from './components/world_components.types.ts';

/** Open spatial terrain/object designation identifier (seeded canonical defaults + Tier 3 `job_types.json`). */
export type DesignationKind = string;

/** Open labor job type identifier (seeded canonical defaults + Tier 3 `job_types.json`). */
export type LaborKind = string;

/** Supported workshop crafting bill repeat policies. */
export type BillRepeatMode = 'do_x_times' | 'maintain_stock' | 'forever';

/** Integer 3D grid coordinate (`(x, y, z)`). */
export interface VoxelCoord {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Spatial designation marker instructing colonists/NPCs to work on a voxel or target entity. */
export interface TileDesignation {
  readonly id: string;
  readonly kind: DesignationKind;
  readonly areaId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly priority: number;
  readonly blueprintId?: string | undefined;
  readonly cropId?: string | undefined;
  readonly targetEntityId?: EntityId | undefined;
  readonly createdTurn: number;
}

/** Functional role of a spatial stockpile zone (general storage, shipping liquidation, shop stock, or pasture feed). */
export type StockpileRole = 'general' | 'shipping' | 'shop_stock' | 'feed_trough';

/** Typed item-filter stockpile zone holding destination coordinates and priority rules. */
export interface StockpileZone {
  readonly id: string;
  readonly name: string;
  readonly areaId: string;
  readonly role?: StockpileRole | undefined;
  readonly cells: ReadonlyArray<VoxelCoord>;
  readonly allowedTags: ReadonlyArray<string>;
  readonly deniedTags: ReadonlyArray<string>;
  readonly allowedItemIds?: ReadonlyArray<string> | undefined;
  readonly priority: number;
  readonly maxItemsPerCell: number;
}

/** Atomic lease token preventing concurrent workers from claiming the same voxel, item, or station. */
export interface JobReservationToken {
  readonly tokenId: string;
  readonly resourceKey: string;
  readonly jobId: string;
  readonly workerEntityId: EntityId;
  readonly acquiredTurn: number;
  readonly expiresAtTurn: number;
}

/** Queued crafting production order attached to a workshop entity. */
export interface CraftingBill {
  readonly billId: string;
  readonly recipeId: string;
  readonly repeatMode: BillRepeatMode;
  readonly targetCount: number;
  readonly completedCount: number;
  readonly workProgress: number;
  readonly paused: boolean;
  /** Optional flat ruleset parameters (e.g. target poisonId or crafting options). */
  readonly recipeContext?: PrimitiveMetadataRecord | undefined;
}

/** Runtime workshop state associating a world station entity with its ordered bill queue. */
export interface WorkshopState {
  readonly workshopEntityId: EntityId;
  readonly areaId: string;
  readonly workshopTag: string;
  readonly bills: ReadonlyArray<CraftingBill>;
}

/** Scheduled temporary terrain reversal entry (e.g., expiring *Passwall* tunnel). */
export interface TimedTerrainRevert {
  readonly areaId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly revertTileId: string;
  readonly revertTurn: number;
  readonly sourceId: string;
}

/** Discoverable `place:*` anchor coordinate registered in `ColonySimulationState.placeAnchors`. */
export interface PlaceAnchorEntry {
  readonly entityId?: EntityId | undefined;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly tags: ReadonlyArray<string>;
}

/** Unified micro-level governance & economic ledger for player homesteads and NPC settlements (`§R.1`, `§R.2 #1`). */
export interface SettlementSiteState {
  readonly areaId: string;
  readonly siteId?: string | undefined;
  readonly name: string;
  readonly ownerEntityId?: EntityId | undefined;
  readonly ownerFactionId?: string | undefined;
  readonly taxJurisdictionId?: string | undefined;
  readonly hearthstoneEntityId?: EntityId | undefined;
  readonly rank: number;
  readonly rankProgress: number;
  readonly activePolicies: ReadonlyArray<string>;
  readonly shippingStockpileId?: string | undefined;
  readonly assignedShopkeeperIds: ReadonlyArray<EntityId>;
  readonly assignedInnkeeperIds: ReadonlyArray<EntityId>;
  readonly assignedRoles?: Readonly<Record<string, ReadonlyArray<EntityId>>> | undefined;
  readonly treasuryBaseUnits: number;
  readonly unpaidTaxBaseUnits: number;
  readonly missedTaxCycles: number;
  readonly lastEconomyCatchUpTurn: number;
  readonly lastTaxCycleDay: number;
}

/** Persistent tilled soil & planted crop state keyed by spatial coordinate key (`areaId:x,y,z`). */
export interface CropPlotState {
  readonly plotKey: string;
  readonly areaId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly tilled: boolean;
  readonly cropId?: string | undefined;
  readonly growthProgress: number;
  readonly moisture: number;
  readonly strainQuality: number;
  readonly weedLevel: number;
  readonly isMature: boolean;
  readonly lastUpdatedTurn: number;
  readonly verbWatermarks?: Readonly<Record<string, number>> | undefined;
}

/** Spatial pasture zone managing livestock carrying capacity, species filtering, and forage regeneration. */
export interface PastureZone {
  readonly id: string;
  readonly areaId: string;
  readonly name: string;
  readonly cells: ReadonlyArray<VoxelCoord>;
  readonly carryingCapacity: number;
  readonly speciesTags: ReadonlyArray<string>;
  readonly forageLevel: number;
  readonly assignedEntityIds: ReadonlyArray<EntityId>;
  readonly lastUpdatedTurn: number;
  readonly lastBreedingAttemptDay?: number | undefined;
}

/** Per-area civic Notice-Board rotation ledger tracking deterministic repeatable quest slots. */
export interface NoticeBoardState {
  readonly areaId: string;
  readonly lastRefreshCycle: number;
  readonly activeQuestIds: ReadonlyArray<string>;
}

/** Full JSON-serializable colony labor, stockpile, governance, farming, pasture, and sculpting container (v5). */
export interface ColonySimulationState {
  readonly designations: Readonly<Record<string, TileDesignation>>;
  readonly stockpiles: Readonly<Record<string, StockpileZone>>;
  readonly reservations: Readonly<Record<string, JobReservationToken>>;
  readonly workshops: Readonly<Record<string, WorkshopState>>;
  readonly timedTerrainReverts: ReadonlyArray<TimedTerrainRevert>;
  readonly placeAnchors?:
    Readonly<Record<string, Readonly<Record<string, ReadonlyArray<PlaceAnchorEntry>>>>> | undefined;
  /** Cross-area `place:*` anchor cache keyed by `areaId -> placeTag -> PlaceAnchorEntry[]`. */
  readonly placeAnchorsByArea?:
    Readonly<Record<string, Readonly<Record<string, ReadonlyArray<PlaceAnchorEntry>>>>> | undefined;
  /** Map mutation epoch watermark per area for `placeAnchorsByArea` cache reuse (`M219`). */
  readonly placeAnchorEpochsByArea?: Readonly<Record<string, number>> | undefined;
  readonly settlements: Readonly<Record<string, SettlementSiteState>>;
  readonly cropPlots: Readonly<Record<string, CropPlotState>>;
  readonly pastures: Readonly<Record<string, PastureZone>>;
  readonly noticeBoards: Readonly<Record<string, NoticeBoardState>>;
}
