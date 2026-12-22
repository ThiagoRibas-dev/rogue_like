import type { EntityId } from '../game-state.types.ts';
import type { BaseIntent } from './core.intents.ts';
import type { IntentType } from './intent.enum.ts';

/** Supported jump modes for `DebugAdvanceClockIntent`. */
export type DebugClockJumpMode = 'hours' | 'phase' | 'next_day' | 'next_season' | 'next_festival';

/** Supported day-phase targets when jumping clock by phase. */
export type DebugClockPhaseTarget = 'dawn' | 'day' | 'dusk' | 'night';

/** Supported modes for `DebugMacroWorldActionIntent`. */
export type DebugMacroActionMode = 'advance_ticks' | 'spawn_weather' | 'clear_weather';

/** Supported modes for `DebugManageStatusIntent`. */
export type DebugStatusActionMode = 'apply' | 'clear' | 'clear_all';

/** Intent to debug-reveal or hide the entire map. */
export interface DebugRevealMapIntent extends BaseIntent {
  readonly type: IntentType.DebugRevealMap;
  readonly isImmediate: true;
}

/** Intent to toggle god mode (invincibility/no damage) on the invoking actor. */
export interface DebugGodModeIntent extends BaseIntent {
  readonly type: IntentType.DebugGodMode;
  readonly isImmediate: true;
}

/** Intent to debug-spawn one or more entities from a campaign template. */
export interface DebugSpawnEntityIntent extends BaseIntent {
  readonly type: IntentType.DebugSpawnEntity;
  readonly isImmediate: true;
  readonly templateId?: string;
  readonly count?: number;
  readonly targetX?: number;
  readonly targetY?: number;
  readonly targetZ?: number;
}

/** Intent to debug-spawn one or more campaign items into inventory or onto the floor. */
export interface DebugSpawnItemIntent extends BaseIntent {
  readonly type: IntentType.DebugSpawnItem;
  readonly isImmediate: true;
  readonly itemId: string;
  readonly count?: number;
  readonly toInventory?: boolean;
}

/** Intent to teleport an actor across areas or to explicit coordinates. */
export interface DebugTeleportIntent extends BaseIntent {
  readonly type: IntentType.DebugTeleport;
  readonly isImmediate: true;
  readonly areaId: string;
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
}

/** Intent to advance world clock time via `advanceWorldTimeBulk`. */
export interface DebugAdvanceClockIntent extends BaseIntent {
  readonly type: IntentType.DebugAdvanceClock;
  readonly isImmediate: true;
  readonly mode: DebugClockJumpMode;
  readonly hours?: number;
  readonly phaseId?: DebugClockPhaseTarget;
}

/** Intent to tick the Ring-2 macro world simulation or create/clear weather fronts. */
export interface DebugMacroWorldActionIntent extends BaseIntent {
  readonly type: IntentType.DebugMacroWorldAction;
  readonly isImmediate: true;
  readonly mode: DebugMacroActionMode;
  readonly ticks?: number;
  readonly weatherKind?: string;
}

/** Intent to debug-advance villain mastermind schemes by a given number of turns. */
export interface DebugFastForwardSchemesIntent extends BaseIntent {
  readonly type: IntentType.DebugFastForwardSchemes;
  readonly isImmediate: true;
  readonly iterations: number;
}

/** Intent to debug-promote a target actor (or first non-player actor) into the faction hierarchy. */
export interface DebugPromoteIntent extends BaseIntent {
  readonly type: IntentType.DebugPromote;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
}

/** Intent to fully restore HP, refresh resource pools, and invoke ruleset rest recovery. */
export interface DebugHealAndRestoreIntent extends BaseIntent {
  readonly type: IntentType.DebugHealAndRestore;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
}

/** Intent to award XP via the active ruleset progression engine. */
export interface DebugGrantXpIntent extends BaseIntent {
  readonly type: IntentType.DebugGrantXp;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
  readonly amount: number;
  readonly triggerLevelUp?: boolean;
}

/** Intent to grant currency in base units or a named campaign denomination. */
export interface DebugGrantCurrencyIntent extends BaseIntent {
  readonly type: IntentType.DebugGrantCurrency;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
  readonly amount: number;
  readonly denominationId?: string;
}

/** Intent to apply, clear, or purge status effects on an actor. */
export interface DebugManageStatusIntent extends BaseIntent {
  readonly type: IntentType.DebugManageStatus;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
  readonly action: DebugStatusActionMode;
  readonly statusId?: string;
  readonly duration?: number;
}

/** Intent to satisfy needs, clear negative thoughts, and recompute mood on an actor. */
export interface DebugResetNeedsMoodIntent extends BaseIntent {
  readonly type: IntentType.DebugResetNeedsMood;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
}

/** Intent to adjust an actor's standing with a faction. */
export interface DebugAdjustFactionStandingIntent extends BaseIntent {
  readonly type: IntentType.DebugAdjustFactionStanding;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
  readonly factionId: string;
  readonly delta: number;
}

/** Intent to switch deity, adjust favor score, and optionally clear penance or wrath. */
export interface DebugAdjustPietyIntent extends BaseIntent {
  readonly type: IntentType.DebugAdjustPiety;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
  readonly deityId?: string;
  readonly favorDelta?: number;
  readonly clearPenance?: boolean;
  readonly clearWrath?: boolean;
}

/** Intent to clear active bounties/warrants for an actor (optionally scoped to one jurisdiction). */
export interface DebugClearBountiesIntent extends BaseIntent {
  readonly type: IntentType.DebugClearBounties;
  readonly isImmediate: true;
  readonly targetEntityId?: EntityId;
  readonly jurisdictionId?: string;
}

/** Intent to safely despawn a non-player entity across all world buckets and scheduler. */
export interface DebugDespawnEntityIntent extends BaseIntent {
  readonly type: IntentType.DebugDespawnEntity;
  readonly isImmediate: true;
  readonly targetEntityId: EntityId;
}
