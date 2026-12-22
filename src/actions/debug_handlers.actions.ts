import { addComponent, getComponent, removeComponent } from '../core/ecs/ecs_core.ts';
import { spawnItem } from '../core/ecs/ecs_item_promoter.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../core/ecs/ecs_spawner.ts';
import { addActor } from '../core/scheduler.ts';
import { getTileDefAt, isInMapBounds } from '../map/map_accessor.ts';
import { processChangeAreaIntent } from '../systems/map.system.ts';
import { addMessage, MessageLogCategory } from '../systems/message.system.ts';
import { displaceEntityStep } from '../systems/movement_displacement.ts';
import { ComponentType, type GodModeComponent, type PositionComponent } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type {
  DebugSpawnEntityIntent,
  DebugSpawnItemIntent,
  DebugTeleportIntent
} from '../types/intents/debug.intents.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import { resolveCampaignDefaults } from '../utils/campaign_defaults.ts';

const MAX_SPAWN_COUNT = 20;
const MAX_SPAWN_SEARCH_RADIUS = 5;

function sysMsg(state: GameState, msg: string): { state: GameState; success: boolean } {
  return { state: addMessage(state, msg, MessageLogCategory.System), success: false };
}

function findWalkableSpawnSlot(
  state: GameState,
  x: number,
  y: number,
  z: number
): { readonly x: number; readonly y: number } | null {
  for (let radius = 1; radius <= MAX_SPAWN_SEARCH_RADIUS; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const cx = x + dx;
        const cy = y + dy;
        if (!isInMapBounds(state.map, cx, cy, z)) continue;
        if (getTileDefAt(state, cx, cy, z)?.walkable && getEntitiesAtPosition(state, cx, cy, z).length === 0) {
          return { x: cx, y: cy };
        }
      }
    }
  }
  return null;
}

/** Toggles full map exploration visibility for debugging. */
export function processDebugRevealMap(state: GameState): { state: GameState; success: boolean } {
  const nextMap = { ...state.map, isFullyExplored: !state.map.isFullyExplored };
  return sysMsg({ ...state, map: nextMap }, nextMap.isFullyExplored ? '[DEBUG] Map Revealed.' : '[DEBUG] Map Hidden.');
}

/** Toggles God Mode on an entity. */
export function processDebugGodMode(state: GameState, entityId: EntityId): { state: GameState; success: boolean } {
  if (getComponent(state, entityId, ComponentType.GodMode) !== undefined) {
    return sysMsg(removeComponent(state, entityId, ComponentType.GodMode), '[DEBUG] God Mode Disabled.');
  }
  const godCmp: GodModeComponent = { type: ComponentType.GodMode };
  return sysMsg(addComponent(state, entityId, godCmp), '[DEBUG] God Mode Enabled.');
}

/** Spawns one or more entities from a campaign template (or campaign default hostile template). */
export function processDebugSpawnEntity(
  state: GameState,
  entityId: EntityId,
  intent?: DebugSpawnEntityIntent
): { state: GameState; success: boolean } {
  const pos = getComponent(state, entityId, ComponentType.Position);
  if (!pos) return { state, success: false };

  const defaults = resolveCampaignDefaults(state.campaign);
  const templateId =
    intent?.templateId?.trim() ||
    defaults.hostileTemplateId ||
    Object.keys(state.campaign.entities).find((id) => id !== defaults.playerTemplateId);
  if (!templateId || !state.campaign.entities[templateId]) {
    return sysMsg(state, `[DEBUG] Spawn failed: unknown entity template '${templateId ?? ''}'.`);
  }

  const count = Math.max(1, Math.min(MAX_SPAWN_COUNT, Math.trunc(intent?.count ?? 1)));
  const baseZ = intent?.targetZ ?? pos.z ?? 0;
  let nextState = state;
  let spawned = 0;

  if (intent?.targetX !== undefined && intent?.targetY !== undefined) {
    if (
      !isInMapBounds(nextState.map, intent.targetX, intent.targetY, baseZ) ||
      !getTileDefAt(nextState, intent.targetX, intent.targetY, baseZ)?.walkable
    ) {
      return sysMsg(
        state,
        `[DEBUG] Spawn failed: target tile (${intent.targetX},${intent.targetY},${baseZ}) is out of bounds or blocked.`
      );
    }
  }

  for (let i = 0; i < count; i++) {
    let spawnX: number;
    let spawnY: number;
    if (i === 0 && intent?.targetX !== undefined && intent?.targetY !== undefined) {
      spawnX = intent.targetX;
      spawnY = intent.targetY;
    } else {
      const slot = findWalkableSpawnSlot(nextState, pos.x, pos.y, baseZ);
      if (!slot) break;
      spawnX = slot.x;
      spawnY = slot.y;
    }
    const [afterSpawn, newId] = spawnEntity(nextState, templateId, spawnX, spawnY, undefined, undefined, baseZ);
    nextState = afterSpawn;
    if (getComponent(nextState, newId, ComponentType.Actor)) addActor(newId);
    spawned += 1;
  }

  return sysMsg(
    nextState,
    spawned > 0 ? `[DEBUG] Spawned ${spawned}x '${templateId}'.` : '[DEBUG] No room to spawn entity.'
  );
}

/** Spawns one or more campaign items into actor inventory or onto the floor tile. */
export function processDebugSpawnItem(
  state: GameState,
  intent: DebugSpawnItemIntent
): { state: GameState; success: boolean } {
  if (!state.campaign.items[intent.itemId]) {
    return sysMsg(state, `[DEBUG] Unknown item template '${intent.itemId}'.`);
  }
  const pos = getComponent(state, intent.entityId, ComponentType.Position);
  if (!pos) return { state, success: false };

  const count = Math.max(1, Math.min(MAX_SPAWN_COUNT, Math.trunc(intent.count ?? 1)));
  const toInventory = intent.toInventory ?? true;
  let nextState = state;
  let placedInInv = 0;

  for (let i = 0; i < count; i++) {
    const [afterSpawn, itemEntityId] = spawnItem(nextState, intent.itemId, pos.x, pos.y, pos.z ?? 0);
    nextState = afterSpawn;
    if (toInventory) {
      const inv = getComponent(nextState, intent.entityId, ComponentType.Inventory);
      if (inv) {
        nextState = removeComponent(nextState, itemEntityId, ComponentType.Position);
        nextState = addComponent(nextState, intent.entityId, { ...inv, items: [...inv.items, itemEntityId] });
        placedInInv += 1;
      }
    }
  }

  const loc = placedInInv === count ? 'into inventory' : 'onto map';
  return sysMsg(nextState, `[DEBUG] Spawned ${count}x '${intent.itemId}' ${loc}.`);
}

/** Teleports an actor to another campaign area (using safe portal/center spawn when omitted) or explicit coordinates. */
export function processDebugTeleport(
  state: GameState,
  intent: DebugTeleportIntent
): { state: GameState; success: boolean } {
  if (!state.campaign.areas[intent.areaId]) {
    return sysMsg(state, `[DEBUG] Unknown area '${intent.areaId}'.`);
  }
  if (intent.areaId !== state.currentAreaId) {
    const changeRes = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: intent.entityId,
      targetAreaId: intent.areaId,
      ...(intent.x !== undefined ? { targetX: intent.x } : {}),
      ...(intent.y !== undefined ? { targetY: intent.y } : {}),
      ...(intent.z !== undefined ? { targetZ: intent.z } : {})
    });
    const landedPos = getComponent(changeRes.state, intent.entityId, ComponentType.Position) as
      PositionComponent | undefined;
    const coordLabel = landedPos ? `(${landedPos.x},${landedPos.y},${landedPos.z ?? 0})` : '(default spawn)';
    return sysMsg(changeRes.state, `[DEBUG] Teleported to area '${intent.areaId}' ${coordLabel}.`);
  }

  const pos = getComponent(state, intent.entityId, ComponentType.Position);
  if (!pos) return { state, success: false };
  const targetZ = intent.z ?? pos.z ?? 0;
  const disp = displaceEntityStep({
    state,
    entityId: intent.entityId,
    targetX: intent.x ?? pos.x,
    targetY: intent.y ?? pos.y,
    targetZ,
    context: { mode: 'teleport', isForced: false, provokesAoO: false },
    skipOccupancyCheck: true
  });
  return sysMsg(
    disp.state,
    `[DEBUG] Teleported to (${disp.finalPos.x},${disp.finalPos.y},${targetZ}) [${disp.stopReason}].`
  );
}
