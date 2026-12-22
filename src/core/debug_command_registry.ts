import { z } from 'zod';
import {
  createDebugAdvanceClockAction,
  createDebugFastForwardSchemesAction,
  createDebugGodModeAction,
  createDebugMacroWorldAction,
  createDebugRevealMapAction,
  createDebugSpawnEntityAction,
  createDebugSpawnItemAction,
  createDebugTeleportAction
} from '../actions/debug.actions.ts';
import { MACRO_WEATHER_KINDS } from '../constants/macro_world.constants.ts';
import { ComponentType } from '../types/components.types.ts';
import { zRef } from '../types/editor_metadata.types.ts';
import type {
  DebugClockJumpMode,
  DebugClockPhaseTarget,
  DebugMacroActionMode
} from '../types/intents/debug.intents.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import {
  DEBUG_ACTOR_AND_SOCIAL_COMMANDS,
  type DebugCommandCategory,
  type DebugCommandDescriptor,
  type DebugCommandTab,
  readDebugParamBool,
  readDebugParamNum,
  readDebugParamStr
} from './debug_command_descriptors.ts';
import { getComponent } from './ecs/ecs_core.ts';

export type { DebugCommandCategory, DebugCommandDescriptor, DebugCommandTab };

/** Display labels for Dev Console command categories. */
export const DEBUG_COMMAND_CATEGORY_LABELS: Readonly<Record<DebugCommandCategory, string>> = {
  world: 'World & Visibility',
  spawners: 'Spawners & Teleport',
  time: 'Time, Weather & Simulation',
  actor: 'Actor State & Progression',
  social: 'Social, Piety & Crime'
};

const DEBUG_WORLD_AND_TIME_COMMANDS: ReadonlyArray<DebugCommandDescriptor> = [
  {
    id: 'debug_reveal_map',
    label: 'Reveal / Hide Map',
    description: 'Toggle full exploration visibility across the current area.',
    category: 'world',
    tab: 'commands',
    intentType: IntentType.DebugRevealMap,
    shortcutCommandId: 'debug.reveal_map',
    isActive: (state) => state.map.isFullyExplored === true,
    buildIntent: (playerId) => createDebugRevealMapAction(playerId)
  },
  {
    id: 'debug_god_mode',
    label: 'Toggle God Mode',
    description: 'Grant or revoke invincibility on the player actor.',
    category: 'world',
    tab: 'commands',
    intentType: IntentType.DebugGodMode,
    shortcutCommandId: 'debug.god_mode',
    isActive: (state, playerId) => getComponent(state, playerId, ComponentType.GodMode) !== undefined,
    buildIntent: (playerId) => createDebugGodModeAction(playerId)
  },
  {
    id: 'debug_spawn_entity',
    label: 'Spawn Entity',
    description: 'Spawn one or more actors from campaign entity templates near the player.',
    category: 'spawners',
    tab: 'commands',
    intentType: IntentType.DebugSpawnEntity,
    shortcutCommandId: 'debug.spawn_entity',
    paramsSchema: z.object({
      templateId: zRef('entity').describe('Entity Template').optional(),
      count: z.number().int().min(1).max(20).default(1)
    }),
    buildIntent: (playerId, params) => {
      const templateId = readDebugParamStr(params, 'templateId');
      const count = readDebugParamNum(params, 'count');
      return createDebugSpawnEntityAction(playerId, {
        ...(templateId !== undefined ? { templateId } : {}),
        ...(count !== undefined ? { count } : {})
      });
    }
  },
  {
    id: 'debug_spawn_item',
    label: 'Spawn Item',
    description: 'Spawn campaign items directly into inventory or onto the floor tile.',
    category: 'spawners',
    tab: 'commands',
    intentType: IntentType.DebugSpawnItem,
    paramsSchema: z.object({
      itemId: zRef('item').describe('Item Template'),
      count: z.number().int().min(1).max(20).default(1),
      toInventory: z.boolean().default(true)
    }),
    buildIntent: (playerId, params) => {
      const itemId = readDebugParamStr(params, 'itemId') ?? '';
      const count = readDebugParamNum(params, 'count');
      const toInventory = readDebugParamBool(params, 'toInventory');
      return createDebugSpawnItemAction(playerId, itemId, {
        ...(count !== undefined ? { count } : {}),
        ...(toInventory !== undefined ? { toInventory } : {})
      });
    }
  },
  {
    id: 'debug_teleport',
    label: 'Teleport',
    description: 'Jump to any campaign area and optional (x, y, z) coordinates.',
    category: 'spawners',
    tab: 'commands',
    intentType: IntentType.DebugTeleport,
    paramsSchema: z.object({
      areaId: zRef('area').describe('Area'),
      x: z.number().int().optional(),
      y: z.number().int().optional(),
      z: z.number().int().optional()
    }),
    buildIntent: (playerId, params) => {
      const areaId = readDebugParamStr(params, 'areaId') ?? '';
      const x = readDebugParamNum(params, 'x');
      const y = readDebugParamNum(params, 'y');
      const z = readDebugParamNum(params, 'z');
      return createDebugTeleportAction(playerId, areaId, {
        ...(x !== undefined ? { x } : {}),
        ...(y !== undefined ? { y } : {}),
        ...(z !== undefined ? { z } : {})
      });
    }
  },
  {
    id: 'debug_advance_clock',
    label: 'Advance World Clock',
    description: 'Fast-forward calendar time by hours, day phase, next day, season, or festival.',
    category: 'time',
    tab: 'commands',
    intentType: IntentType.DebugAdvanceClock,
    paramsSchema: z.object({
      mode: z.enum(['hours', 'phase', 'next_day', 'next_season', 'next_festival']).default('hours'),
      hours: z.number().int().min(1).max(720).default(1),
      phaseId: z.enum(['dawn', 'day', 'dusk', 'night']).optional()
    }),
    buildIntent: (playerId, params) => {
      const mode = (readDebugParamStr(params, 'mode') ?? 'hours') as DebugClockJumpMode;
      const hours = readDebugParamNum(params, 'hours');
      const phaseId = readDebugParamStr(params, 'phaseId') as DebugClockPhaseTarget | undefined;
      return createDebugAdvanceClockAction(playerId, mode, {
        ...(hours !== undefined ? { hours } : {}),
        ...(phaseId !== undefined ? { phaseId } : {})
      });
    }
  },
  {
    id: 'debug_macro_world',
    label: 'Macro World & Weather',
    description: 'Advance Ring-2 macro world ticks or spawn/clear regional weather fronts.',
    category: 'time',
    tab: 'commands',
    intentType: IntentType.DebugMacroWorldAction,
    paramsSchema: z.object({
      mode: z.enum(['advance_ticks', 'spawn_weather', 'clear_weather']).default('advance_ticks'),
      ticks: z.number().int().min(1).max(30).default(1),
      weatherKind: z.enum(MACRO_WEATHER_KINDS).optional()
    }),
    buildIntent: (playerId, params) => {
      const mode = (readDebugParamStr(params, 'mode') ?? 'advance_ticks') as DebugMacroActionMode;
      const ticks = readDebugParamNum(params, 'ticks');
      const weatherKind = readDebugParamStr(params, 'weatherKind');
      return createDebugMacroWorldAction(playerId, mode, {
        ...(ticks !== undefined ? { ticks } : {}),
        ...(weatherKind !== undefined ? { weatherKind } : {})
      });
    }
  },
  {
    id: 'debug_fast_forward_schemes',
    label: 'Fast-Forward Schemes',
    description: 'Advance active villain mastermind schemes and rivalries.',
    category: 'time',
    tab: 'commands',
    intentType: IntentType.DebugFastForwardSchemes,
    paramsSchema: z.object({
      iterations: z.number().int().min(1).max(100).default(10)
    }),
    buildIntent: (playerId, params) =>
      createDebugFastForwardSchemesAction(playerId, readDebugParamNum(params, 'iterations') ?? 10)
  }
];

/** Single source of truth registry for all 18 in-game Dev Console commands (`M228`). */
export const DEBUG_COMMAND_REGISTRY: ReadonlyArray<DebugCommandDescriptor> = [
  ...DEBUG_WORLD_AND_TIME_COMMANDS,
  ...DEBUG_ACTOR_AND_SOCIAL_COMMANDS
];
