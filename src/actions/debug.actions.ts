import type { EntityId } from '../types/game-state.types.ts';
import type {
  DebugAdjustFactionStandingIntent,
  DebugAdjustPietyIntent,
  DebugAdvanceClockIntent,
  DebugClearBountiesIntent,
  DebugClockJumpMode,
  DebugClockPhaseTarget,
  DebugDespawnEntityIntent,
  DebugFastForwardSchemesIntent,
  DebugGodModeIntent,
  DebugGrantCurrencyIntent,
  DebugGrantXpIntent,
  DebugHealAndRestoreIntent,
  DebugMacroActionMode,
  DebugMacroWorldActionIntent,
  DebugManageStatusIntent,
  DebugPromoteIntent,
  DebugResetNeedsMoodIntent,
  DebugRevealMapIntent,
  DebugSpawnEntityIntent,
  DebugSpawnItemIntent,
  DebugStatusActionMode,
  DebugTeleportIntent
} from '../types/intents/debug.intents.ts';
import { IntentType } from '../types/intents/intent.enum.ts';

/** Creates a debug intent to toggle full map exploration. */
export function createDebugRevealMapAction(entityId: EntityId): DebugRevealMapIntent {
  return { type: IntentType.DebugRevealMap, entityId, isImmediate: true };
}

/** Creates a debug intent to toggle god mode on the invoking actor. */
export function createDebugGodModeAction(entityId: EntityId): DebugGodModeIntent {
  return { type: IntentType.DebugGodMode, entityId, isImmediate: true };
}

/** Creates a debug intent to spawn one or more entities from a campaign template. */
export function createDebugSpawnEntityAction(
  entityId: EntityId,
  options?: {
    readonly templateId?: string;
    readonly count?: number;
    readonly targetX?: number;
    readonly targetY?: number;
    readonly targetZ?: number;
  }
): DebugSpawnEntityIntent {
  return {
    type: IntentType.DebugSpawnEntity,
    entityId,
    isImmediate: true,
    ...(options?.templateId !== undefined ? { templateId: options.templateId } : {}),
    ...(options?.count !== undefined ? { count: options.count } : {}),
    ...(options?.targetX !== undefined ? { targetX: options.targetX } : {}),
    ...(options?.targetY !== undefined ? { targetY: options.targetY } : {}),
    ...(options?.targetZ !== undefined ? { targetZ: options.targetZ } : {})
  };
}

/** Creates a debug intent to spawn one or more items into inventory or onto the floor. */
export function createDebugSpawnItemAction(
  entityId: EntityId,
  itemId: string,
  options?: { readonly count?: number; readonly toInventory?: boolean }
): DebugSpawnItemIntent {
  return {
    type: IntentType.DebugSpawnItem,
    entityId,
    isImmediate: true,
    itemId,
    ...(options?.count !== undefined ? { count: options.count } : {}),
    ...(options?.toInventory !== undefined ? { toInventory: options.toInventory } : {})
  };
}

/** Creates a debug intent to teleport an actor across areas or coordinates. */
export function createDebugTeleportAction(
  entityId: EntityId,
  areaId: string,
  coords?: { readonly x?: number; readonly y?: number; readonly z?: number }
): DebugTeleportIntent {
  return {
    type: IntentType.DebugTeleport,
    entityId,
    isImmediate: true,
    areaId,
    ...(coords?.x !== undefined ? { x: coords.x } : {}),
    ...(coords?.y !== undefined ? { y: coords.y } : {}),
    ...(coords?.z !== undefined ? { z: coords.z } : {})
  };
}

/** Creates a debug intent to advance world clock time. */
export function createDebugAdvanceClockAction(
  entityId: EntityId,
  mode: DebugClockJumpMode,
  options?: { readonly hours?: number; readonly phaseId?: DebugClockPhaseTarget }
): DebugAdvanceClockIntent {
  return {
    type: IntentType.DebugAdvanceClock,
    entityId,
    isImmediate: true,
    mode,
    ...(options?.hours !== undefined ? { hours: options.hours } : {}),
    ...(options?.phaseId !== undefined ? { phaseId: options.phaseId } : {})
  };
}

/** Creates a debug intent to tick the macro world simulation or manage weather fronts. */
export function createDebugMacroWorldAction(
  entityId: EntityId,
  mode: DebugMacroActionMode,
  options?: { readonly ticks?: number; readonly weatherKind?: string }
): DebugMacroWorldActionIntent {
  return {
    type: IntentType.DebugMacroWorldAction,
    entityId,
    isImmediate: true,
    mode,
    ...(options?.ticks !== undefined ? { ticks: options.ticks } : {}),
    ...(options?.weatherKind !== undefined ? { weatherKind: options.weatherKind } : {})
  };
}

/** Creates a debug intent to fast-forward mastermind schemes. */
export function createDebugFastForwardSchemesAction(
  entityId: EntityId,
  iterations: number = 10
): DebugFastForwardSchemesIntent {
  return { type: IntentType.DebugFastForwardSchemes, entityId, isImmediate: true, iterations };
}

/** Creates a debug intent to promote a target entity (or first available non-player actor). */
export function createDebugPromoteAction(entityId: EntityId, targetEntityId?: EntityId): DebugPromoteIntent {
  return {
    type: IntentType.DebugPromote,
    entityId,
    isImmediate: true,
    ...(targetEntityId !== undefined ? { targetEntityId } : {})
  };
}

/** Creates a debug intent to heal and restore resource pools / spell slots. */
export function createDebugHealAndRestoreAction(
  entityId: EntityId,
  targetEntityId?: EntityId
): DebugHealAndRestoreIntent {
  return {
    type: IntentType.DebugHealAndRestore,
    entityId,
    isImmediate: true,
    ...(targetEntityId !== undefined ? { targetEntityId } : {})
  };
}

/** Creates a debug intent to grant XP through the active ruleset. */
export function createDebugGrantXpAction(
  entityId: EntityId,
  amount: number,
  options?: { readonly targetEntityId?: EntityId; readonly triggerLevelUp?: boolean }
): DebugGrantXpIntent {
  return {
    type: IntentType.DebugGrantXp,
    entityId,
    isImmediate: true,
    amount,
    ...(options?.targetEntityId !== undefined ? { targetEntityId: options.targetEntityId } : {}),
    ...(options?.triggerLevelUp !== undefined ? { triggerLevelUp: options.triggerLevelUp } : {})
  };
}

/** Creates a debug intent to grant currency in base units or denomination. */
export function createDebugGrantCurrencyAction(
  entityId: EntityId,
  amount: number,
  options?: { readonly targetEntityId?: EntityId; readonly denominationId?: string }
): DebugGrantCurrencyIntent {
  return {
    type: IntentType.DebugGrantCurrency,
    entityId,
    isImmediate: true,
    amount,
    ...(options?.targetEntityId !== undefined ? { targetEntityId: options.targetEntityId } : {}),
    ...(options?.denominationId !== undefined ? { denominationId: options.denominationId } : {})
  };
}

/** Creates a debug intent to apply, clear, or purge status effects. */
export function createDebugManageStatusAction(
  entityId: EntityId,
  action: DebugStatusActionMode,
  options?: { readonly targetEntityId?: EntityId; readonly statusId?: string; readonly duration?: number }
): DebugManageStatusIntent {
  return {
    type: IntentType.DebugManageStatus,
    entityId,
    isImmediate: true,
    action,
    ...(options?.targetEntityId !== undefined ? { targetEntityId: options.targetEntityId } : {}),
    ...(options?.statusId !== undefined ? { statusId: options.statusId } : {}),
    ...(options?.duration !== undefined ? { duration: options.duration } : {})
  };
}

/** Creates a debug intent to reset actor needs, negative thoughts, and mood. */
export function createDebugResetNeedsMoodAction(
  entityId: EntityId,
  targetEntityId?: EntityId
): DebugResetNeedsMoodIntent {
  return {
    type: IntentType.DebugResetNeedsMood,
    entityId,
    isImmediate: true,
    ...(targetEntityId !== undefined ? { targetEntityId } : {})
  };
}

/** Creates a debug intent to adjust faction standing on an actor. */
export function createDebugAdjustFactionStandingAction(
  entityId: EntityId,
  factionId: string,
  delta: number,
  targetEntityId?: EntityId
): DebugAdjustFactionStandingIntent {
  return {
    type: IntentType.DebugAdjustFactionStanding,
    entityId,
    isImmediate: true,
    factionId,
    delta,
    ...(targetEntityId !== undefined ? { targetEntityId } : {})
  };
}

/** Creates a debug intent to adjust patron deity, favor score, penance, or wrath. */
export function createDebugAdjustPietyAction(
  entityId: EntityId,
  options: {
    readonly targetEntityId?: EntityId;
    readonly deityId?: string;
    readonly favorDelta?: number;
    readonly clearPenance?: boolean;
    readonly clearWrath?: boolean;
  }
): DebugAdjustPietyIntent {
  return {
    type: IntentType.DebugAdjustPiety,
    entityId,
    isImmediate: true,
    ...(options.targetEntityId !== undefined ? { targetEntityId: options.targetEntityId } : {}),
    ...(options.deityId !== undefined ? { deityId: options.deityId } : {}),
    ...(options.favorDelta !== undefined ? { favorDelta: options.favorDelta } : {}),
    ...(options.clearPenance !== undefined ? { clearPenance: options.clearPenance } : {}),
    ...(options.clearWrath !== undefined ? { clearWrath: options.clearWrath } : {})
  };
}

/** Creates a debug intent to clear bounties and warrants for an actor. */
export function createDebugClearBountiesAction(
  entityId: EntityId,
  options?: { readonly targetEntityId?: EntityId; readonly jurisdictionId?: string }
): DebugClearBountiesIntent {
  return {
    type: IntentType.DebugClearBounties,
    entityId,
    isImmediate: true,
    ...(options?.targetEntityId !== undefined ? { targetEntityId: options.targetEntityId } : {}),
    ...(options?.jurisdictionId !== undefined ? { jurisdictionId: options.jurisdictionId } : {})
  };
}

/** Creates a debug intent to despawn a non-player entity safely. */
export function createDebugDespawnEntityAction(entityId: EntityId, targetEntityId: EntityId): DebugDespawnEntityIntent {
  return { type: IntentType.DebugDespawnEntity, entityId, isImmediate: true, targetEntityId };
}
