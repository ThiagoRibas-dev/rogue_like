/**
 * @file Reusable Tier 2 D&D 3.5e item utility resolvers (`M250`):
 * - Spell-storing triggered seals (*Glyph Seal*, *Greater Glyph Seal*)
 * - Bound weapon recall (*Crystal of Return*, Lesser/Greater)
 * - Psychoreactive matter shaping (*Shapesand*)
 */

import { addComponent, createEntity, getComponent, removeComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ItemOverlayEntry,
  type ItemOverlayStoredSpellPayload,
  type PositionComponent,
  type TrapComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { consumeMoveActionFromBudget, createRoundActionBudget } from '../action_economy.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { executeDnD35eSpellCast } from '../magic/spell_cast_resolver.ts';
import { rollD20 } from '../math/dice.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ItemDefinition } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveItemDefinition } from './item_inheritance.ts';

/** Default range in feet granted by the legacy `crystal:call_30ft` tag. */
const DEFAULT_CRYSTAL_CALL_RANGE_FT = 30;

/** Default overlay ID used when a spell is stored inside a glyph seal item. */
const GLYPH_SEAL_OVERLAY_ID = 'glyph_seal:stored_spell';

/** Base Search/Disable DC for Glyph of Warding / Glyph Seal (`25 + spell level`, MIC p. 161). */
const DEFAULT_GLYPH_SEAL_BASE_DC = 25;

/** Categories whose items are inherently magical and excluded by `forbidMagical`. */
const INHERENTLY_MAGICAL_ITEM_CATEGORIES: ReadonlySet<string> = new Set(['potion', 'scroll', 'wand']);

/** Item tags identifying magical or spell-completion items excluded by `forbidMagical`. */
const MAGICAL_ITEM_TAGS: ReadonlySet<string> = new Set([
  'magic',
  'magical',
  'wondrous',
  'potion',
  'scroll',
  'wand',
  'staff',
  'rod',
  'ring'
]);

function isItemDefinitionMagical(itemDef: DnD35ItemDefinition): boolean {
  if (itemDef.isArtifact === true) return true;
  if (INHERENTLY_MAGICAL_ITEM_CATEGORIES.has(itemDef.category)) return true;
  if ((itemDef.tags ?? []).some((tag) => MAGICAL_ITEM_TAGS.has(tag))) return true;
  if ((itemDef.magicalProperties?.enhancementBonus ?? 0) > 0) return true;
  if ((itemDef.magicalProperties?.enhancements?.length ?? 0) > 0) return true;
  if ((itemDef.enhancements?.length ?? 0) > 0) return true;
  if (itemDef.effectBundle !== undefined) return true;
  if (itemDef.zappable !== undefined) return true;
  if (itemDef.spellStorageProfile !== undefined) return true;
  if (itemDef.metamagicRodDescriptor !== undefined) return true;
  if (itemDef.socketDescriptor !== undefined) return true;
  if (itemDef.relicGate !== undefined) return true;
  if (itemDef.casterLevel !== undefined) return true;
  return false;
}

/** Parameters passed by Tier 1 `processTraps` when a `TrapComponent` carrying a stored spell triggers. */
export interface TriggerStoredSpellTrapParams {
  readonly trapEntityId: EntityId;
  readonly trap: TrapComponent;
  readonly payload: ItemOverlayStoredSpellPayload;
  readonly triggererId: EntityId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Resolves a stored spell payload inside a `glyph_seal` / `spellStorageProfile` item overlay.
 */
function findStoredSpellOverlay(itemComp: ItemComponent): ItemOverlayEntry | undefined {
  return (itemComp.itemOverlays ?? []).find((o) => o.storedSpellPayload !== undefined);
}

/**
 * Stores a spell into an item declaring `spellStorageProfile` (e.g., *Glyph Seal* or *Greater Glyph Seal*),
 * validating that `spellPayload.spellLevel <= profile.maxSpellLevel`.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor storing the spell.
 * @param sealItemEntityId Entity ID of the glyph seal item.
 * @param spellPayload Spell payload metadata to store.
 * @returns Updated GameState and success flag.
 */
export function storeSpellInGlyphSeal(
  state: GameState,
  actorId: EntityId,
  sealItemEntityId: EntityId,
  spellPayload: ItemOverlayStoredSpellPayload
): { readonly state: GameState; readonly success: boolean; readonly reason?: string | undefined } {
  const itemComp = getComponent(state, sealItemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return { state, success: false, reason: 'Glyph seal item not found.' };
  }

  const registry = getDnD35ItemsRegistry(state.campaign);
  const rawDef = registry[itemComp.itemId];
  const itemDef = rawDef ? resolveEffectiveItemDefinition(rawDef, registry, itemComp) : undefined;
  const profile = itemDef?.spellStorageProfile;
  if (!itemDef || !profile) {
    return { state, success: false, reason: 'That item cannot store a glyph ward spell.' };
  }

  if (spellPayload.spellLevel > profile.maxSpellLevel) {
    return {
      state: addMessage(
        state,
        `${itemDef.name} can only store spells up to level ${profile.maxSpellLevel}.`,
        MessageLogCategory.System
      ),
      success: false,
      reason: `Spell level ${spellPayload.spellLevel} exceeds ${itemDef.name} maximum (${profile.maxSpellLevel}).`
    };
  }

  const overlay: ItemOverlayEntry = {
    overlayId: GLYPH_SEAL_OVERLAY_ID,
    sourceId: itemDef.id,
    sourcePath: `item:${itemDef.id}/glyph_seal`,
    applierId: actorId,
    remainingTurns: 0,
    isPermanent: true,
    storedSpellPayload: spellPayload
  };

  const nextOverlays = [...(itemComp.itemOverlays ?? []).filter((o) => o.overlayId !== GLYPH_SEAL_OVERLAY_ID), overlay];
  const nextState = addComponent(state, sealItemEntityId, {
    ...itemComp,
    itemOverlays: nextOverlays
  });

  return {
    state: addMessage(
      nextState,
      `You bind ${spellPayload.spellId.replace(/_/g, ' ')} into the ${itemDef.name}.`,
      MessageLogCategory.System
    ),
    success: true
  };
}

/**
 * Affixes a charged glyph seal onto a world tile `(x, y, z)` or existing target entity,
 * arming a one-shot `TrapComponent` carrying the stored spell payload and consuming the seal item.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor affixing the seal.
 * @param sealItemEntityId Entity ID of the glyph seal item.
 * @param x World tile X coordinate.
 * @param y World tile Y coordinate.
 * @param z Optional world tile Z coordinate (defaults to `0`).
 * @param targetEntityId Optional existing entity to affix the trap component onto.
 * @returns Updated GameState, success flag, and created/modified trap entity ID.
 */
export function affixGlyphSeal(
  state: GameState,
  actorId: EntityId,
  sealItemEntityId: EntityId,
  x: number,
  y: number,
  z = 0,
  targetEntityId?: EntityId
): { readonly state: GameState; readonly success: boolean; readonly trapEntityId?: EntityId | undefined } {
  const itemComp = getComponent(state, sealItemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return { state, success: false };

  const registry = getDnD35ItemsRegistry(state.campaign);
  const rawDef = registry[itemComp.itemId];
  const itemDef = rawDef ? resolveEffectiveItemDefinition(rawDef, registry, itemComp) : undefined;
  const profile = itemDef?.spellStorageProfile;
  const storedOverlay = findStoredSpellOverlay(itemComp);
  const payload = storedOverlay?.storedSpellPayload;
  if (!itemDef || !profile || !payload) {
    return {
      state: addMessage(state, 'That glyph seal does not hold a bound spell.', MessageLogCategory.System),
      success: false
    };
  }

  let nextState = state;
  let trapEntityId: EntityId;

  if (targetEntityId !== undefined) {
    trapEntityId = targetEntityId;
  } else {
    const [createdState, createdTrapId] = createEntity(nextState);
    nextState = createdState;
    trapEntityId = createdTrapId;
    nextState = addComponent(nextState, trapEntityId, {
      type: ComponentType.Position,
      x,
      y,
      ...(z !== 0 ? { z } : {})
    });
  }

  const searchDc = (profile.defaultSearchDc ?? DEFAULT_GLYPH_SEAL_BASE_DC) + payload.spellLevel;
  const disableDc = (profile.defaultDisableDc ?? DEFAULT_GLYPH_SEAL_BASE_DC) + payload.spellLevel;

  const trapComp: TrapComponent = {
    type: ComponentType.Trap,
    triggerId: profile.triggerKind,
    triggered: false,
    armed: true,
    canReset: false,
    resetByEntityId: actorId,
    searchDc,
    disableDc,
    storedSpellPayload: payload
  };
  nextState = addComponent(nextState, trapEntityId, trapComp);

  // Remove the consumed seal from the actor's inventory/equipment and delete the item entity.
  const inv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv && inv.items.includes(sealItemEntityId)) {
    nextState = addComponent(nextState, actorId, {
      ...inv,
      items: inv.items.filter((id) => id !== sealItemEntityId)
    });
  }
  const equip = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equip && equip.slots.some((s) => s.equippedItem === sealItemEntityId)) {
    nextState = addComponent(nextState, actorId, {
      ...equip,
      slots: equip.slots.map((s) => (s.equippedItem === sealItemEntityId ? { ...s, equippedItem: null } : s))
    });
  }
  nextState = removeEntity(nextState, sealItemEntityId);

  return {
    state: addMessage(nextState, `You affix the charged ${itemDef.name}.`, MessageLogCategory.System),
    success: true,
    trapEntityId
  };
}

/**
 * Discharges a `TrapComponent`'s `storedSpellPayload` through the canonical `executeDnD35eSpellCast`
 * pipeline when triggered by a creature, then clears the payload so one-shot seals cannot re-fire.
 *
 * @param state Current immutable GameState.
 * @param params Spell-trap trigger parameters supplied by `processTraps`.
 * @returns Updated GameState.
 */
export function triggerStoredSpellTrap(state: GameState, params: TriggerStoredSpellTrapParams): GameState {
  const casterId =
    params.trap.resetByEntityId !== undefined && state.entities.includes(params.trap.resetByEntityId)
      ? params.trap.resetByEntityId
      : params.triggererId;
  const castResult = executeDnD35eSpellCast(
    state,
    casterId,
    { x: params.x, y: params.y, ...(params.z !== 0 ? { z: params.z } : {}) },
    {
      classId: params.payload.classId,
      spellId: params.payload.spellId,
      spellLevel: params.payload.spellLevel,
      casterLevelOverride: params.payload.casterLevel,
      fixedSaveDcOverride: params.payload.saveDc,
      isSpellLikeAbility: true,
      allowSelfTarget: true,
      bypassSlotSpend: true,
      bypassActionCost: true
    }
  );

  let nextState = castResult.state;
  const latestTrap = getComponent(nextState, params.trapEntityId, ComponentType.Trap) as TrapComponent | undefined;
  if (latestTrap) {
    const { storedSpellPayload: _cleared, ...restTrap } = latestTrap;
    nextState = addComponent(nextState, params.trapEntityId, {
      ...restTrap,
      triggered: true,
      armed: false
    });
  }
  return nextState;
}

/**
 * Resolves the maximum weapon-recall range in feet granted by any socket attached to `itemComp`
 * (e.g., *Crystal of Return (Lesser)* or *(Greater)* via `socketDescriptor.callRangeFt` or `crystal:call_30ft`).
 */
export function getSocketCallRangeFt(state: Readonly<GameState>, itemComp: ItemComponent): number {
  const registry = getDnD35ItemsRegistry(state.campaign);
  let maxRangeFt = 0;
  for (const socketId of itemComp.attachedSockets ?? []) {
    const sComp = getComponent(state, socketId, ComponentType.Item) as ItemComponent | undefined;
    if (!sComp) continue;
    const sDef = registry[sComp.itemId] as DnD35ItemDefinition | undefined;
    if (!sDef) continue;
    if (sDef.socketDescriptor?.callRangeFt !== undefined && sDef.socketDescriptor.callRangeFt > maxRangeFt) {
      maxRangeFt = sDef.socketDescriptor.callRangeFt;
    } else if (sDef.effectBundle?.grantedTags?.includes('crystal:call_30ft')) {
      maxRangeFt = Math.max(maxRangeFt, DEFAULT_CRYSTAL_CALL_RANGE_FT);
    }
  }
  return maxRangeFt;
}

/**
 * Recalls a dropped/unattended weapon carrying a recall crystal (`socketDescriptor.callRangeFt`)
 * directly into `actorId`'s hand (or inventory if hands are occupied), consuming a Move action in TurnBased mode.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor recalling the weapon.
 * @param weaponEntityId Dropped weapon entity ID.
 * @returns Updated GameState and success flag.
 */
export function recallBoundWeaponToHand(
  state: GameState,
  actorId: EntityId,
  weaponEntityId: EntityId
): { readonly state: GameState; readonly success: boolean; readonly reason?: string | undefined } {
  const weaponComp = getComponent(state, weaponEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!weaponComp) {
    return { state, success: false, reason: 'Weapon not found.' };
  }

  if (weaponComp.boundOwnerId !== undefined && weaponComp.boundOwnerId !== actorId) {
    return {
      state: addMessage(state, 'That weapon is bound to another wielder.', MessageLogCategory.System),
      success: false,
      reason: 'Weapon is bound to a different owner.'
    };
  }

  const callRangeFt = getSocketCallRangeFt(state, weaponComp);
  if (callRangeFt <= 0) {
    return { state, success: false, reason: 'That weapon has no recall crystal attached.' };
  }

  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const weaponPos = getComponent(state, weaponEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!actorPos || !weaponPos) {
    return { state, success: false, reason: 'Weapon is not unattended on the ground.' };
  }

  const distFt = measureDnD35Distance3DFt(
    actorPos.x,
    actorPos.y,
    actorPos.z ?? 0,
    weaponPos.x,
    weaponPos.y,
    weaponPos.z ?? 0
  );
  if (distFt > callRangeFt) {
    return {
      state: addMessage(
        state,
        `That weapon is beyond your ${callRangeFt}-foot recall range.`,
        MessageLogCategory.System
      ),
      success: false,
      reason: `Distance ${distFt} ft exceeds recall range ${callRangeFt} ft.`
    };
  }

  // Validate action budget in both TurnBased and RTwP before mutating state
  const dndData = getDnD35EntityData(state, actorId);
  let committedBudget = dndData.actionBudget;
  if (state.engineMode === EngineMode.TurnBased || state.engineMode === EngineMode.RTwP) {
    const activeBudget =
      dndData.actionBudget ??
      (state.engineMode === EngineMode.RTwP
        ? hydrateEntityRoundActionBudget(state, actorId)
        : createRoundActionBudget({ dexModifier: 0 }));
    const moveRes = consumeMoveActionFromBudget(activeBudget);
    if (!moveRes.allowed) {
      return {
        state: addMessage(state, 'No move action available to call your weapon.', MessageLogCategory.System),
        success: false,
        reason: 'No move action available.'
      };
    }
    committedBudget = moveRes.budget;
  }

  let nextState = state;
  if (committedBudget !== undefined) {
    nextState = setDnD35EntityData(nextState, actorId, {
      ...dndData,
      actionBudget: committedBudget
    });
  }

  nextState = removeComponent(nextState, weaponEntityId, ComponentType.Position);

  const equip = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const openHandIdx = equip?.slots.findIndex(
    (s) => (s.slotType === 'main_hand' || s.slotType === 'off_hand') && s.equippedItem === null
  );
  if (equip && openHandIdx !== undefined && openHandIdx >= 0) {
    const nextSlots = equip.slots.map((s, idx) => (idx === openHandIdx ? { ...s, equippedItem: weaponEntityId } : s));
    nextState = addComponent(nextState, actorId, {
      ...equip,
      slots: nextSlots
    });
  } else {
    const inv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (inv && !inv.items.includes(weaponEntityId)) {
      nextState = addComponent(nextState, actorId, {
        ...inv,
        items: [...inv.items, weaponEntityId]
      });
    }
  }

  return {
    state: addMessage(nextState, 'Your bound weapon leaps back into your grasp!', MessageLogCategory.System),
    success: true
  };
}

/**
 * Shapes a psychoreactive matter item declaring `matterShaping` (e.g., *Shapesand*) into a non-magical
 * mundane target item within `maxWeightLbs` upon passing the configured ability check (`checkDc`).
 *
 * @param state Current immutable GameState.
 * @param actorId Actor shaping the item.
 * @param itemEntityId Entity ID of the shapeable item.
 * @param targetItemId Definition ID of the target mundane item to mimic.
 * @param forcedD20 Optional deterministic d20 roll for tests.
 * @returns Updated GameState, success flag, check roll total, and optional failure reason.
 */
export function shapeMatterItem(
  state: GameState,
  actorId: EntityId,
  itemEntityId: EntityId,
  targetItemId: string,
  forcedD20?: number
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly totalRoll: number;
  readonly reason?: string | undefined;
} {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return { state, success: false, totalRoll: 0, reason: 'Item not found.' };
  }

  const registry = getDnD35ItemsRegistry(state.campaign);
  const rawDef = registry[itemComp.itemId];
  const shaping = rawDef?.matterShaping;
  if (!rawDef || !shaping) {
    return { state, success: false, totalRoll: 0, reason: 'That item cannot be reshaped.' };
  }

  const targetDef = registry[targetItemId];
  if (!targetDef) {
    return { state, success: false, totalRoll: 0, reason: `Unknown target item: ${targetItemId}.` };
  }

  if (shaping.forbidMagical && isItemDefinitionMagical(targetDef)) {
    return {
      state: addMessage(state, `${rawDef.name} cannot be shaped into magical items.`, MessageLogCategory.System),
      success: false,
      totalRoll: 0,
      reason: 'Target item is magical.'
    };
  }

  if (targetDef.weight > shaping.maxWeightLbs) {
    return {
      state: addMessage(
        state,
        `${targetDef.name} (${targetDef.weight} lbs) exceeds ${rawDef.name} limit (${shaping.maxWeightLbs} lbs).`,
        MessageLogCategory.System
      ),
      success: false,
      totalRoll: 0,
      reason: `Weight ${targetDef.weight} lbs exceeds limit ${shaping.maxWeightLbs} lbs.`
    };
  }

  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const abilityMod = dag?.dagResult.effectiveAbilityModifiers[shaping.checkAbility] ?? 0;
  const totalRoll = rollD20('ability_check', abilityMod, forcedD20).total;
  if (totalRoll < shaping.checkDc) {
    return {
      state: addMessage(
        state,
        `You fail to shape ${rawDef.name} into a ${targetDef.name} (${totalRoll} vs DC ${shaping.checkDc}).`,
        MessageLogCategory.System
      ),
      success: false,
      totalRoll,
      reason: `Ability check ${totalRoll} < DC ${shaping.checkDc}.`
    };
  }

  const nextState = addComponent(state, itemEntityId, {
    ...itemComp,
    shapedAsItemId: targetItemId
  });
  return {
    state: addMessage(
      nextState,
      `You will the ${rawDef.name} into a functional ${targetDef.name} (${totalRoll} vs DC ${shaping.checkDc}).`,
      MessageLogCategory.System
    ),
    success: true,
    totalRoll
  };
}

/**
 * Reverts a shaped psychoreactive item (`ItemComponent.shapedAsItemId`) back to its base form.
 *
 * @param state Current immutable GameState.
 * @param itemEntityId Entity ID of the shaped item.
 * @returns Updated GameState.
 */
export function revertShapedMatterItem(state: GameState, itemEntityId: EntityId): GameState {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp || itemComp.shapedAsItemId === undefined) return state;

  const { shapedAsItemId: _cleared, ...rest } = itemComp;
  return addComponent(state, itemEntityId, rest);
}
