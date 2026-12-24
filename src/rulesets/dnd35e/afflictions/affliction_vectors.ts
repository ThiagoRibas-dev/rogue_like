import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getTileAt } from '../../../map/map_accessor.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import type { FieldDefinition } from '../../../types/campaign/world.ts';
import {
  ComponentType,
  type FieldComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_TAINT_METADATA_KEY } from '../constants/protocol_keys.constants.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { exposeActorToAffliction } from './affliction_exposure.ts';
import type { DnD35AfflictionVector } from './affliction_schemas.ts';

const FT_PER_TILE = 5;
const VALID_VECTORS: ReadonlySet<string> = new Set<DnD35AfflictionVector>([
  'injury',
  'contact',
  'inhaled',
  'ingested',
  'spell',
  'swarm',
  'environmental',
  'aura'
]);
const TAINTABLE_ITEM_TAGS: ReadonlySet<string> = new Set<string>([
  'food',
  'ration',
  'water',
  'beverage',
  'drink',
  'liquid',
  'organic'
]);

const TAINT_METADATA_KEYS: ReadonlyArray<string> = [
  DND35E_TAINT_METADATA_KEY.AfflictionId,
  DND35E_TAINT_METADATA_KEY.Vector,
  DND35E_TAINT_METADATA_KEY.DcOverride,
  DND35E_TAINT_METADATA_KEY.Qualities,
  DND35E_TAINT_METADATA_KEY.SourceEntityId
];

function asAfflictionVector(raw: unknown): DnD35AfflictionVector | undefined {
  if (typeof raw === 'string' && VALID_VECTORS.has(raw)) {
    return raw as DnD35AfflictionVector;
  }
  return undefined;
}

function measureChebyshevDistanceFt(a: PositionComponent, b: PositionComponent): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const dz = Math.abs((a.z ?? 0) - (b.z ?? 0));
  return Math.max(dx, dy, dz) * FT_PER_TILE;
}

function stripTaintMetadata(itemComp: ItemComponent): ItemComponent | null {
  const meta = itemComp.customMetadata;
  if (!meta) return null;
  const hasAny = TAINT_METADATA_KEYS.some((k) => k in meta);
  if (!hasAny) return null;

  const cleaned: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (!TAINT_METADATA_KEYS.includes(k)) {
      cleaned[k] = v;
    }
  }
  if (Object.keys(cleaned).length === 0) {
    const { customMetadata: _removed, ...rest } = itemComp;
    return rest;
  }
  return { ...itemComp, customMetadata: cleaned };
}

/**
 * Checks whether an item entity represents food, water, beverage, or another consumable
 * eligible to be tainted by an ingested poison or purified by *Purify Food and Drink*.
 */
export function isTaintableConsumableItem(state: GameState, itemEntityId: EntityId): boolean {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return false;
  const def = state.campaign.items[itemComp.itemId];
  if (!def) return false;
  const tags = def.tags ?? [];
  if (tags.some((t) => TAINTABLE_ITEM_TAGS.has(t))) return true;
  if (def.consumable !== undefined && !tags.includes('potion') && !tags.includes('poison')) return true;
  return false;
}

/**
 * Contaminates a single consumable item entity with a declarative affliction stored in
 * `ItemComponent.customMetadata` using canonical `DND35E_TAINT_METADATA_KEY` entries.
 */
export function contaminateConsumableItem(params: {
  readonly state: GameState;
  readonly itemEntityId: EntityId;
  readonly afflictionId: string;
  readonly vector?: DnD35AfflictionVector | undefined;
  readonly dcOverride?: number | undefined;
  readonly qualities?: ReadonlyArray<string> | undefined;
  readonly sourceEntityId?: EntityId | undefined;
}): { readonly state: GameState; readonly contaminated: boolean } {
  const itemComp = getComponent(params.state, params.itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return { state: params.state, contaminated: false };

  const nextMeta: Record<string, string | number | boolean> = {
    ...(itemComp.customMetadata ?? {}),
    [DND35E_TAINT_METADATA_KEY.AfflictionId]: params.afflictionId,
    [DND35E_TAINT_METADATA_KEY.Vector]: params.vector ?? 'ingested'
  };
  if (params.dcOverride !== undefined) {
    nextMeta[DND35E_TAINT_METADATA_KEY.DcOverride] = params.dcOverride;
  } else {
    delete nextMeta[DND35E_TAINT_METADATA_KEY.DcOverride];
  }
  if (params.qualities && params.qualities.length > 0) {
    nextMeta[DND35E_TAINT_METADATA_KEY.Qualities] = params.qualities.join(',');
  } else {
    delete nextMeta[DND35E_TAINT_METADATA_KEY.Qualities];
  }
  if (params.sourceEntityId !== undefined) {
    nextMeta[DND35E_TAINT_METADATA_KEY.SourceEntityId] = params.sourceEntityId;
  } else {
    delete nextMeta[DND35E_TAINT_METADATA_KEY.SourceEntityId];
  }

  return {
    state: addComponent(params.state, params.itemEntityId, {
      ...itemComp,
      customMetadata: nextMeta
    }),
    contaminated: true
  };
}

/**
 * Contaminates all taintable food and drink items stored inside a container's `InventoryComponent`.
 */
export function contaminateContainerContents(params: {
  readonly state: GameState;
  readonly containerId: EntityId;
  readonly afflictionId: string;
  readonly vector?: DnD35AfflictionVector | undefined;
  readonly dcOverride?: number | undefined;
  readonly qualities?: ReadonlyArray<string> | undefined;
  readonly sourceEntityId?: EntityId | undefined;
}): { readonly state: GameState; readonly contaminatedCount: number } {
  const inv = getComponent(params.state, params.containerId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv || inv.items.length === 0) return { state: params.state, contaminatedCount: 0 };

  let runningState = params.state;
  let contaminatedCount = 0;
  for (const itemEntityId of inv.items) {
    if (!isTaintableConsumableItem(runningState, itemEntityId)) continue;
    const res = contaminateConsumableItem({
      state: runningState,
      itemEntityId,
      afflictionId: params.afflictionId,
      ...(params.vector !== undefined ? { vector: params.vector } : {}),
      ...(params.dcOverride !== undefined ? { dcOverride: params.dcOverride } : {}),
      ...(params.qualities !== undefined ? { qualities: params.qualities } : {}),
      ...(params.sourceEntityId !== undefined ? { sourceEntityId: params.sourceEntityId } : {})
    });
    runningState = res.state;
    if (res.contaminated) contaminatedCount += 1;
  }

  return { state: runningState, contaminatedCount };
}

/**
 * Strips taint metadata from unattended ground items, non-hostile containers, and caster/allied
 * carried consumable items within `rangeFt` of `casterId` (RAW *Purify Food and Drink*).
 */
export function purifyConsumableItems(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly rangeFt: number;
}): { readonly state: GameState; readonly purifiedCount: number } {
  const casterPos = getComponent(params.state, params.casterId, ComponentType.Position) as
    PositionComponent | undefined;
  let runningState = params.state;
  const candidateItemIds = new Set<EntityId>();

  const casterInv = getComponent(runningState, params.casterId, ComponentType.Inventory) as
    InventoryComponent | undefined;
  for (const itemId of casterInv?.items ?? []) candidateItemIds.add(itemId);

  const hostileOwnedItemIds = new Set<EntityId>();
  for (const entityId of runningState.entities) {
    if (entityId === params.casterId) continue;
    const isLivingCreature = getComponent(runningState, entityId, ComponentType.Actor) !== undefined;
    if (!isLivingCreature || !isHostile(runningState, params.casterId, entityId)) continue;
    const inv = getComponent(runningState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
    for (const itemId of inv?.items ?? []) hostileOwnedItemIds.add(itemId);
  }

  for (const entityId of runningState.entities) {
    const pos = getComponent(runningState, entityId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    if (casterPos && measureChebyshevDistanceFt(casterPos, pos) > params.rangeFt) continue;

    if (
      getComponent(runningState, entityId, ComponentType.Item) !== undefined &&
      !hostileOwnedItemIds.has(entityId)
    ) {
      candidateItemIds.add(entityId);
    }

    const inv = getComponent(runningState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (!inv || inv.items.length === 0) continue;

    // Do not auto-purify items carried by hostile creatures (RAW affects unattended or willing-ally objects).
    const isLivingCreature = getComponent(runningState, entityId, ComponentType.Actor) !== undefined;
    if (entityId !== params.casterId && isLivingCreature && isHostile(runningState, params.casterId, entityId)) {
      continue;
    }
    for (const itemId of inv.items) {
      if (!hostileOwnedItemIds.has(itemId)) candidateItemIds.add(itemId);
    }
  }

  let purifiedCount = 0;
  for (const itemEntityId of candidateItemIds) {
    if (hostileOwnedItemIds.has(itemEntityId)) continue;
    const itemComp = getComponent(runningState, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const cleaned = stripTaintMetadata(itemComp);
    if (!cleaned) continue;
    runningState = addComponent(runningState, itemEntityId, cleaned);
    purifiedCount += 1;
  }

  if (purifiedCount > 0) {
    runningState = addMessage(
      runningState,
      `Purifies ${purifiedCount} contaminated consumable item(s).`,
      MessageLogCategory.System
    );
  }
  return { state: runningState, purifiedCount };
}

/**
 * Cartridge `onItemConsumed` hook exposing consumers of tainted food, drink, or organic items
 * to the stored affliction payload via `exposeActorToAffliction`.
 */
export function onDnD35eItemConsumed(
  state: GameState,
  params: {
    readonly consumerId: EntityId;
    readonly targetId: EntityId;
    readonly itemEntityId: EntityId;
    readonly verb: 'eat' | 'drink' | 'apply';
  }
): GameState {
  const itemComp = getComponent(state, params.itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const meta = itemComp?.customMetadata;
  if (!itemComp || !meta) return state;

  const afflictionId = meta[DND35E_TAINT_METADATA_KEY.AfflictionId];
  if (typeof afflictionId !== 'string' || afflictionId.length === 0) return state;

  const vector = asAfflictionVector(meta[DND35E_TAINT_METADATA_KEY.Vector]) ?? 'ingested';
  const rawDc = meta[DND35E_TAINT_METADATA_KEY.DcOverride];
  const dcOverride = typeof rawDc === 'number' && Number.isFinite(rawDc) ? rawDc : undefined;
  const rawQualities = meta[DND35E_TAINT_METADATA_KEY.Qualities];
  const qualitiesOverride =
    typeof rawQualities === 'string' && rawQualities.length > 0
      ? rawQualities
          .split(',')
          .map((q) => q.trim())
          .filter((q) => q.length > 0)
      : undefined;
  const rawSource = meta[DND35E_TAINT_METADATA_KEY.SourceEntityId];
  const sourceEntityId = typeof rawSource === 'number' ? (rawSource as EntityId) : undefined;

  const itemName = resolveEntityDisplayName(state, params.itemEntityId, itemComp.itemId);
  let runningState = addMessage(state, `The ${itemName} tastes strangely tainted!`, MessageLogCategory.CombatHit);
  runningState = exposeActorToAffliction({
    state: runningState,
    targetId: params.targetId,
    afflictionId,
    vectorOverride: vector,
    ...(dcOverride !== undefined ? { dcOverride } : {}),
    ...(qualitiesOverride !== undefined ? { qualitiesOverride } : {}),
    ...(sourceEntityId !== undefined ? { sourceEntityId } : {}),
    sourcePath: `tainted_item:${itemComp.itemId}:${afflictionId}`
  }).state;
  return runningState;
}

/**
 * Cartridge `onFieldOccupantTick` hook exposing living occupants of passive hazard fields
 * (e.g. biting insect clouds, spore mists) on their configured `hazardIntervalTurns` cadence.
 * Payloads declaring `reactiveSpellTrigger` (e.g. *Psychic Poison* wards) are skipped here
 * because they belong to the reactive spell/psionic trigger cluster.
 */
export function onDnD35eFieldOccupantTick(
  state: GameState,
  params: {
    readonly fieldEntityId: EntityId;
    readonly fieldDef: FieldDefinition;
    readonly fieldComponent: FieldComponent;
    readonly occupantId: EntityId;
  }
): GameState {
  const payloadId = params.fieldDef.hazardPayloadId;
  if (!payloadId || params.fieldDef.hazardTrigger === 'damage_exceeds_con') return state;

  const sysContent = getDnD35SystemContent(state.campaign);
  const affDef = sysContent?.poisons?.[payloadId] ?? sysContent?.diseases?.[payloadId];
  if (affDef?.reactiveSpellTrigger !== undefined) return state;

  const interval = params.fieldDef.hazardIntervalTurns ?? 1;
  const currentTurn = state.globalTurn ?? 0;
  if (interval > 1 && currentTurn % interval !== 0) return state;

  const vector = asAfflictionVector(params.fieldDef.hazardVector) ?? 'environmental';
  return exposeActorToAffliction({
    state,
    targetId: params.occupantId,
    afflictionId: payloadId,
    vectorOverride: vector,
    ...(params.fieldDef.hazardDc !== undefined ? { dcOverride: params.fieldDef.hazardDc } : {}),
    ...(params.fieldComponent.sourceEntityId !== undefined
      ? { sourceEntityId: params.fieldComponent.sourceEntityId }
      : {}),
    sourcePath: `field:${params.fieldComponent.fieldType}:${payloadId}`
  }).state;
}

/**
 * Evaluates SRD unsanitary injury exposure (`hpDamage > effectiveCon`) against the victim's tile,
 * active `damage_exceeds_con` hazard fields, and current area environmental hazard metadata.
 */
export function checkDnD35eUnsanitaryInjuryExposure(state: GameState, victimId: EntityId, hpDamage: number): GameState {
  if (hpDamage <= 0) return state;
  const pos = getComponent(state, victimId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return state;

  const dag = evaluateDnD35eEntityDAG(state, victimId);
  const dndData = dag?.dndData ?? getDnD35EntityData(state, victimId);
  const effectiveCon =
    dag?.dagResult.abilityBreakdowns?.con?.effectiveScore ??
    dag?.dagResult.effectiveAbilities.con.base ??
    dndData.abilityScores?.con?.base;
  if (effectiveCon === null || effectiveCon === undefined || hpDamage <= effectiveCon) {
    return state;
  }

  let runningState = state;
  const candidateHazards: Array<{
    readonly payloadId: string;
    readonly vector: DnD35AfflictionVector;
    readonly dc?: number | undefined;
    readonly sourcePath: string;
    readonly sourceEntityId?: EntityId | undefined;
  }> = [];

  const tile = getTileAt(runningState.map, pos.x, pos.y);
  const tileHazard = tile ? runningState.campaign.tiles[tile.tileId]?.environmentalHazard : undefined;
  if (tileHazard?.trigger === 'damage_exceeds_con') {
    candidateHazards.push({
      payloadId: tileHazard.payloadId,
      vector: asAfflictionVector(tileHazard.vector) ?? 'environmental',
      ...(tileHazard.dc !== undefined ? { dc: tileHazard.dc } : {}),
      sourcePath: `tile:${tile?.tileId ?? 'unknown'}:${tileHazard.payloadId}`
    });
  }

  for (const entId of runningState.entities) {
    const fieldComp = getComponent(runningState, entId, ComponentType.Field) as FieldComponent | undefined;
    if (!fieldComp) continue;
    const fPos = getComponent(runningState, entId, ComponentType.Position) as PositionComponent | undefined;
    if (!fPos || fPos.x !== pos.x || fPos.y !== pos.y || (fPos.z ?? 0) !== (pos.z ?? 0)) continue;
    const fDef = runningState.campaign.fields[fieldComp.fieldType];
    if (!fDef?.hazardPayloadId || fDef.hazardTrigger !== 'damage_exceeds_con') continue;
    candidateHazards.push({
      payloadId: fDef.hazardPayloadId,
      vector: asAfflictionVector(fDef.hazardVector) ?? 'environmental',
      ...(fDef.hazardDc !== undefined ? { dc: fDef.hazardDc } : {}),
      ...(fieldComp.sourceEntityId !== undefined ? { sourceEntityId: fieldComp.sourceEntityId } : {}),
      sourcePath: `field:${fieldComp.fieldType}:${fDef.hazardPayloadId}`
    });
  }

  const areaHazard = runningState.campaign.areas[runningState.currentAreaId]?.environmentalHazard;
  if (areaHazard?.trigger === 'damage_exceeds_con') {
    candidateHazards.push({
      payloadId: areaHazard.payloadId,
      vector: asAfflictionVector(areaHazard.vector) ?? 'environmental',
      ...(areaHazard.dc !== undefined ? { dc: areaHazard.dc } : {}),
      sourcePath: `area:${runningState.currentAreaId}:${areaHazard.payloadId}`
    });
  }

  for (const haz of candidateHazards) {
    runningState = exposeActorToAffliction({
      state: runningState,
      targetId: victimId,
      afflictionId: haz.payloadId,
      vectorOverride: haz.vector,
      ...(haz.dc !== undefined ? { dcOverride: haz.dc } : {}),
      ...(haz.sourceEntityId !== undefined ? { sourceEntityId: haz.sourceEntityId } : {}),
      sourcePath: haz.sourcePath
    }).state;
  }

  return runningState;
}
