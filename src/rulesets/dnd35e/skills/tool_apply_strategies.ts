/**
 * @file Ordered polymorphic `TOOL_APPLY_STRATEGIES` registry for D&D 3.5e `IntentType.Apply` (`verb: 'apply'`).
 * Each self-contained unit owns its supported target types, match predicate, and execution logic.
 */

import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { probeTrapWithReachTool, repairRuinedItem, spikeDoorWithWedge } from '../../../systems/durability.system.ts';
import { ComponentType } from '../../../types/components.types.ts';
import {
  type ApplyFailedEvent,
  type ApplyResolvedEvent,
  type GameEvent,
  GameEventType
} from '../../../types/events.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { ApplyIntent } from '../../../types/intents/interaction.intents.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import {
  deployTacticalFloorHazardItem,
  isDeployableFieldItem,
  resolveCraftAlchemyPotionIdentification
} from '../combat/floor_hazard_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { resolveRigCrossingWithGear } from '../spatial/terrain_traversal_resolver.ts';
import type { DnD35ConditionId, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35ItemDefinition } from '../types/dnd35e_system.types.ts';

const RESTRAINTS_ITEM_TAG = 'restraints';
const STANDARD_MANACLES_ESCAPE_ARTIST_DC = 30;
const MASTERWORK_MANACLES_ESCAPE_ARTIST_DC = 35;
const STANDARD_MANACLES_BREAK_DC = 26;
const MASTERWORK_MANACLES_BREAK_DC = 28;

/** Result returned by a matching `ToolApplyStrategy`. */
export interface ToolApplyResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly events?: ReadonlyArray<GameEvent> | undefined;
}

/** Shared context passed to every `ToolApplyStrategy` unit. */
export interface ToolApplyContext {
  readonly state: GameState;
  readonly intent: ApplyIntent;
  readonly toolEntityId: EntityId;
  readonly itemDef: DnD35ItemDefinition;
  readonly toolTags: ReadonlyArray<string>;
  readonly findTargetEntityWithComponent: (
    state: Readonly<GameState>,
    target: ApplyIntent['target'],
    compType: ComponentType
  ) => EntityId | undefined;
  readonly isTargetEligibleForRestraints: (state: Readonly<GameState>, targetId: EntityId) => boolean;
  readonly resolveEntityDnD35Data: (state: Readonly<GameState>, entityId: EntityId) => DnD35EntityData;
  readonly saveEntityDnD35Data: (state: GameState, entityId: EntityId, data: DnD35EntityData) => GameState;
}

/** Self-contained polymorphic strategy handling one tool-application behavior. */
export interface ToolApplyStrategy {
  readonly id: string;
  readonly targetTypes: ReadonlyArray<ApplyIntent['target']['type']>;
  readonly matches: (ctx: ToolApplyContext) => boolean;
  readonly execute: (ctx: ToolApplyContext) => ToolApplyResult | null;
}

/** Ordered polymorphic registry dispatched by `dungeon_skill_verbs.ts` (`case 'apply'`). */
export const TOOL_APPLY_STRATEGIES: ReadonlyArray<ToolApplyStrategy> = [
  {
    id: 'reach_probe',
    targetTypes: ['tile'],
    matches: (ctx) => ctx.toolTags.includes('reach_probe') || ctx.itemDef.probeReachFt !== undefined,
    execute: (ctx) => {
      if (ctx.intent.target.type !== 'tile') return null;
      const maxRangeTiles =
        ctx.itemDef.probeReachFt !== undefined
          ? Math.max(1, Math.floor(ctx.itemDef.probeReachFt / FEET_PER_GRID_SQUARE))
          : undefined;
      const probeRes = probeTrapWithReachTool(
        ctx.state,
        ctx.intent.entityId,
        ctx.intent.target.x,
        ctx.intent.target.y,
        maxRangeTiles
      );
      return { state: probeRes.state, success: probeRes.success };
    }
  },
  {
    id: 'door_spike',
    targetTypes: ['tile', 'entity'],
    matches: (ctx) => ctx.toolTags.includes('door_spike'),
    execute: (ctx) => {
      const doorId =
        ctx.intent.target.type === 'entity'
          ? ctx.intent.target.entityId
          : ctx.findTargetEntityWithComponent(ctx.state, ctx.intent.target, ComponentType.Structural);
      if (doorId === undefined) return null;
      const spikeRes = spikeDoorWithWedge(ctx.state, ctx.intent.entityId, doorId, ctx.toolEntityId);
      return { state: spikeRes.state, success: spikeRes.success };
    }
  },
  {
    id: 'rig_crossing',
    targetTypes: ['tile'],
    matches: (ctx) =>
      ctx.toolTags.includes('grappling_anchor') ||
      ctx.toolTags.includes('crossing_ladder') ||
      ctx.toolTags.includes('rope'),
    execute: (ctx) => {
      if (ctx.intent.target.type !== 'tile') return null;
      const rigRes = resolveRigCrossingWithGear({
        state: ctx.state,
        entityId: ctx.intent.entityId,
        targetX: ctx.intent.target.x,
        targetY: ctx.intent.target.y,
        crossingKind: ctx.toolTags.includes('crossing_ladder') ? 'ladder_span' : 'rope_line'
      });
      return { state: rigRes.state, success: rigRes.success };
    }
  },
  {
    id: 'deploy_floor_hazard',
    targetTypes: ['tile'],
    matches: (ctx) => isDeployableFieldItem(ctx.itemDef),
    execute: (ctx) => {
      if (ctx.intent.target.type !== 'tile') return null;
      return deployTacticalFloorHazardItem(
        ctx.state,
        ctx.intent.entityId,
        ctx.toolEntityId,
        ctx.intent.target.x,
        ctx.intent.target.y
      );
    }
  },
  {
    id: 'repair_tool',
    targetTypes: ['item', 'entity'],
    matches: (ctx) => ctx.toolTags.includes('repair_tool'),
    execute: (ctx) => {
      const targetId =
        ctx.intent.target.type === 'item'
          ? ctx.intent.target.itemEntityId
          : ctx.intent.target.type === 'entity'
            ? ctx.intent.target.entityId
            : undefined;
      if (targetId === undefined) return null;
      const repairRes = repairRuinedItem(ctx.state, ctx.intent.entityId, targetId);
      return { state: repairRes.state, success: repairRes.success };
    }
  },
  {
    id: 'identify_potion',
    targetTypes: ['item'],
    matches: () => true,
    execute: (ctx) => {
      if (ctx.intent.target.type !== 'item') return null;
      return resolveCraftAlchemyPotionIdentification(ctx.state, ctx.intent.entityId, ctx.intent.target.itemEntityId);
    }
  },
  {
    id: 'apply_restraints',
    targetTypes: ['entity'],
    matches: (ctx) => ctx.toolTags.includes(RESTRAINTS_ITEM_TAG),
    execute: (ctx) => {
      if (ctx.intent.target.type !== 'entity') return null;
      const targetId = ctx.intent.target.entityId;
      if (!ctx.isTargetEligibleForRestraints(ctx.state, targetId)) {
        const failedEvent: ApplyFailedEvent = {
          type: GameEventType.ApplyFailed,
          entityId: ctx.intent.entityId,
          verb: ctx.intent.verb,
          target: ctx.intent.target,
          toolEntityId: ctx.toolEntityId,
          reason: 'Target is not helpless or incapacitated'
        };
        return {
          state: addMessage(
            ctx.state,
            `You can only lock ${ctx.itemDef.name} onto a helpless, sleeping, or incapacitated target!`,
            MessageLogCategory.System
          ),
          success: false,
          events: [failedEvent]
        };
      }

      const isMasterwork = ctx.itemDef.magicalProperties?.isMasterwork === true || ctx.toolTags.includes('masterwork');
      const escapeArtistDc = isMasterwork ? MASTERWORK_MANACLES_ESCAPE_ARTIST_DC : STANDARD_MANACLES_ESCAPE_ARTIST_DC;
      const breakDc = isMasterwork ? MASTERWORK_MANACLES_BREAK_DC : STANDARD_MANACLES_BREAK_DC;

      const targetDnd = ctx.resolveEntityDnD35Data(ctx.state, targetId);
      const conds = targetDnd.conditions ?? [];
      const nextConditions: ReadonlyArray<DnD35ConditionId> = conds.includes('bound') ? conds : [...conds, 'bound'];
      const updatedTarget: DnD35EntityData = {
        ...targetDnd,
        conditions: nextConditions,
        restraintBinding: {
          escapeArtistDc,
          breakDc,
          restraintItemId: ctx.itemDef.id
        }
      };

      const targetName = resolveEntityDisplayName(ctx.state, targetId, 'the captive');
      let nextState = ctx.saveEntityDnD35Data(ctx.state, targetId, updatedTarget);
      nextState = addMessage(
        nextState,
        `You lock ${ctx.itemDef.name} onto ${targetName} (Escape Artist DC ${escapeArtistDc}, Break DC ${breakDc})!`,
        MessageLogCategory.System
      );

      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: ctx.intent.entityId,
        verb: ctx.intent.verb,
        target: ctx.intent.target,
        toolEntityId: ctx.toolEntityId
      };
      return {
        state: nextState,
        success: true,
        events: [resolvedEvent]
      };
    }
  }
];
