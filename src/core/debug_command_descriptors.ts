import { z } from 'zod';
import {
  createDebugAdjustFactionStandingAction,
  createDebugAdjustPietyAction,
  createDebugClearBountiesAction,
  createDebugDespawnEntityAction,
  createDebugGrantCurrencyAction,
  createDebugGrantXpAction,
  createDebugHealAndRestoreAction,
  createDebugManageStatusAction,
  createDebugPromoteAction,
  createDebugResetNeedsMoodAction
} from '../actions/debug.actions.ts';
import { zRef } from '../types/editor_metadata.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { DebugStatusActionMode } from '../types/intents/debug.intents.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { Intent } from '../types/intents/intent.union.ts';

/** Logical grouping category for Dev Console commands. */
export type DebugCommandCategory = 'world' | 'spawners' | 'time' | 'actor' | 'social';

/** Target Dev Console tab hosting a command card. */
export type DebugCommandTab = 'commands' | 'social';

/** Declarative descriptor driving both Dev Console form UI and `audit-dev-tools` parity checks (`M228`). */
export interface DebugCommandDescriptor {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly category: DebugCommandCategory;
  readonly tab: DebugCommandTab;
  readonly intentType: IntentType;
  readonly shortcutCommandId?: string | undefined;
  readonly paramsSchema?: z.ZodObject<z.ZodRawShape> | undefined;
  readonly isActive?: ((state: Readonly<GameState>, playerId: EntityId) => boolean) | undefined;
  readonly buildIntent: (playerId: EntityId, params: Readonly<Record<string, unknown>>) => Intent;
}

/** Reads a trimmed non-empty string param value, or `undefined`. */
export function readDebugParamStr(params: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const val = params[key];
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Reads a finite numeric param value, or `undefined`. */
export function readDebugParamNum(params: Readonly<Record<string, unknown>>, key: string): number | undefined {
  const val = params[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

/** Reads a boolean param value, or `undefined`. */
export function readDebugParamBool(params: Readonly<Record<string, unknown>>, key: string): boolean | undefined {
  const val = params[key];
  return typeof val === 'boolean' ? val : undefined;
}

/** Actor progression, status, needs, despawn, and social/piety/crime Dev Console command descriptors. */
export const DEBUG_ACTOR_AND_SOCIAL_COMMANDS: ReadonlyArray<DebugCommandDescriptor> = [
  {
    id: 'debug_heal_restore',
    label: 'Heal & Restore Resources',
    description: 'Restore HP, refresh resource pools, and run full ruleset debug recovery.',
    category: 'actor',
    tab: 'commands',
    intentType: IntentType.DebugHealAndRestore,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional()
    }),
    buildIntent: (playerId, params) =>
      createDebugHealAndRestoreAction(playerId, readDebugParamNum(params, 'targetEntityId') as EntityId | undefined)
  },
  {
    id: 'debug_grant_xp',
    label: 'Grant XP',
    description: 'Award XP through the active ruleset progression engine.',
    category: 'actor',
    tab: 'commands',
    intentType: IntentType.DebugGrantXp,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional(),
      amount: z.number().int().min(0).default(1000),
      triggerLevelUp: z.boolean().default(false)
    }),
    buildIntent: (playerId, params) => {
      const targetEntityId = readDebugParamNum(params, 'targetEntityId') as EntityId | undefined;
      const triggerLevelUp = readDebugParamBool(params, 'triggerLevelUp');
      return createDebugGrantXpAction(playerId, readDebugParamNum(params, 'amount') ?? 1000, {
        ...(targetEntityId !== undefined ? { targetEntityId } : {}),
        ...(triggerLevelUp !== undefined ? { triggerLevelUp } : {})
      });
    }
  },
  {
    id: 'debug_grant_currency',
    label: 'Grant Currency',
    description: 'Add currency in base units or a named campaign denomination.',
    category: 'actor',
    tab: 'commands',
    intentType: IntentType.DebugGrantCurrency,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional(),
      amount: z.number().int().min(1).default(100),
      denominationId: zRef('currency').describe('Denomination').optional()
    }),
    buildIntent: (playerId, params) => {
      const targetEntityId = readDebugParamNum(params, 'targetEntityId') as EntityId | undefined;
      const denominationId = readDebugParamStr(params, 'denominationId');
      return createDebugGrantCurrencyAction(playerId, readDebugParamNum(params, 'amount') ?? 100, {
        ...(targetEntityId !== undefined ? { targetEntityId } : {}),
        ...(denominationId !== undefined ? { denominationId } : {})
      });
    }
  },
  {
    id: 'debug_manage_status',
    label: 'Manage Status Effects',
    description: 'Apply, clear, or purge status effects on an actor.',
    category: 'actor',
    tab: 'commands',
    intentType: IntentType.DebugManageStatus,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional(),
      action: z.enum(['apply', 'clear', 'clear_all']).default('apply'),
      statusId: zRef('status').describe('Status Effect').optional(),
      duration: z.number().int().min(1).max(1000).default(20)
    }),
    buildIntent: (playerId, params) => {
      const targetEntityId = readDebugParamNum(params, 'targetEntityId') as EntityId | undefined;
      const action = (readDebugParamStr(params, 'action') ?? 'apply') as DebugStatusActionMode;
      const statusId = readDebugParamStr(params, 'statusId');
      const duration = readDebugParamNum(params, 'duration');
      return createDebugManageStatusAction(playerId, action, {
        ...(targetEntityId !== undefined ? { targetEntityId } : {}),
        ...(statusId !== undefined ? { statusId } : {}),
        ...(duration !== undefined ? { duration } : {})
      });
    }
  },
  {
    id: 'debug_reset_needs_mood',
    label: 'Reset Needs & Mood',
    description: 'Satisfy all needs, clear negative thoughts & mental breaks, and recompute mood.',
    category: 'actor',
    tab: 'commands',
    intentType: IntentType.DebugResetNeedsMood,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional()
    }),
    buildIntent: (playerId, params) =>
      createDebugResetNeedsMoodAction(playerId, readDebugParamNum(params, 'targetEntityId') as EntityId | undefined)
  },
  {
    id: 'debug_despawn_entity',
    label: 'Despawn Entity',
    description: 'Safely remove a non-player entity and its owned items across all world buckets.',
    category: 'actor',
    tab: 'commands',
    intentType: IntentType.DebugDespawnEntity,
    paramsSchema: z.object({
      targetEntityId: z.number().int()
    }),
    buildIntent: (playerId, params) =>
      createDebugDespawnEntityAction(playerId, (readDebugParamNum(params, 'targetEntityId') ?? 0) as EntityId)
  },
  {
    id: 'debug_promote',
    label: 'Promote Actor',
    description: 'Promote a target actor (or first eligible non-player actor) into the faction hierarchy.',
    category: 'social',
    tab: 'social',
    intentType: IntentType.DebugPromote,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional()
    }),
    buildIntent: (playerId, params) =>
      createDebugPromoteAction(playerId, readDebugParamNum(params, 'targetEntityId') as EntityId | undefined)
  },
  {
    id: 'debug_adjust_faction_standing',
    label: 'Adjust Faction Standing',
    description: 'Shift an actor standing value toward a campaign faction.',
    category: 'social',
    tab: 'social',
    intentType: IntentType.DebugAdjustFactionStanding,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional(),
      factionId: zRef('faction').describe('Faction'),
      delta: z.number().int().default(25)
    }),
    buildIntent: (playerId, params) =>
      createDebugAdjustFactionStandingAction(
        playerId,
        readDebugParamStr(params, 'factionId') ?? '',
        readDebugParamNum(params, 'delta') ?? 0,
        readDebugParamNum(params, 'targetEntityId') as EntityId | undefined
      )
  },
  {
    id: 'debug_adjust_piety',
    label: 'Adjust Piety & Religion',
    description: 'Switch patron deity, adjust favor score, and clear penance debt or divine wrath.',
    category: 'social',
    tab: 'social',
    intentType: IntentType.DebugAdjustPiety,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional(),
      deityId: zRef('deity').describe('Deity').optional(),
      favorDelta: z.number().int().default(0),
      clearPenance: z.boolean().default(false),
      clearWrath: z.boolean().default(false)
    }),
    buildIntent: (playerId, params) => {
      const targetEntityId = readDebugParamNum(params, 'targetEntityId') as EntityId | undefined;
      const deityId = readDebugParamStr(params, 'deityId');
      const favorDelta = readDebugParamNum(params, 'favorDelta');
      const clearPenance = readDebugParamBool(params, 'clearPenance');
      const clearWrath = readDebugParamBool(params, 'clearWrath');
      return createDebugAdjustPietyAction(playerId, {
        ...(targetEntityId !== undefined ? { targetEntityId } : {}),
        ...(deityId !== undefined ? { deityId } : {}),
        ...(favorDelta !== undefined ? { favorDelta } : {}),
        ...(clearPenance !== undefined ? { clearPenance } : {}),
        ...(clearWrath !== undefined ? { clearWrath } : {})
      });
    }
  },
  {
    id: 'debug_clear_bounties',
    label: 'Clear Bounties & Warrants',
    description: 'Delete active bounty/warrant entries for an actor (optionally in one jurisdiction).',
    category: 'social',
    tab: 'social',
    intentType: IntentType.DebugClearBounties,
    paramsSchema: z.object({
      targetEntityId: z.number().int().optional(),
      jurisdictionId: zRef('lawProfile').describe('Jurisdiction').optional()
    }),
    buildIntent: (playerId, params) => {
      const targetEntityId = readDebugParamNum(params, 'targetEntityId') as EntityId | undefined;
      const jurisdictionId = readDebugParamStr(params, 'jurisdictionId');
      return createDebugClearBountiesAction(playerId, {
        ...(targetEntityId !== undefined ? { targetEntityId } : {}),
        ...(jurisdictionId !== undefined ? { jurisdictionId } : {})
      });
    }
  }
];
