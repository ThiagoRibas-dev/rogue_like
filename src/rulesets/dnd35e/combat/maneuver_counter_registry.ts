/**
 * @file Polymorphic Tome of Battle Martial Counter unit registry (`MARTIAL_COUNTER_UNITS`).
 * Pure leaf registry receiving optional higher-level hooks (`MartialCounterExecutionHooks`)
 * so `maneuver_counter_units.ts`, `immediate_reactions.ts`, and `pending_reaction_resolver.ts`
 * compose cleanly with zero circular imports (`lint:arch`).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { displaceEntityStep } from '../../../systems/movement_displacement.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { ComponentType, type PositionComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_FEATURE_TAG, DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { SaveType, StatModifier } from '../types/dnd35e.types.ts';
import type {
  DnD35CounterKind,
  DnD35ManeuverCounterProfile,
  DnD35ManeuverDefinition
} from '../types/dnd35e_system.types.ts';
import { computeLeafCounterMeleeAttackBonus, computeLeafCounterSkillBonus } from './maneuver_counter_context.ts';

/** Optional lazy execution hooks supplied by higher-level callers to avoid circular dependencies. */
export interface MartialCounterExecutionHooks {
  readonly findBestEvadeTile?:
    | ((
        state: GameState,
        defenderId: EntityId,
        defenderPos: PositionComponent,
        threatPos: PositionComponent,
        maxTiles: number
      ) => { readonly x: number; readonly y: number } | undefined)
    | undefined;
  readonly resolveSkillBonus?: ((state: GameState, actorId: EntityId, skillId: string) => number) | undefined;
  readonly resolveMeleeAttackBonus?: ((state: GameState, actorId: EntityId) => number) | undefined;
  readonly executeCounterAttack?:
    | ((
        state: GameState,
        reactorId: EntityId,
        targetId: EntityId
      ) => { readonly state: GameState; readonly success: boolean })
    | undefined;
  readonly applyImmediateBuffEffect?:
    | ((params: {
        readonly state: GameState;
        readonly reactorId: EntityId;
        readonly maneuverDef: DnD35ManeuverDefinition;
        readonly counterProfile: DnD35ManeuverCounterProfile;
        readonly initiatorLevel: number;
        readonly selfTags: ReadonlyArray<string>;
        readonly statModifiers: ReadonlyArray<StatModifier>;
      }) => GameState)
    | undefined;
}

/** Normalized execution context passed to a `MartialCounterUnit`. */
export interface MartialCounterUnitContext {
  readonly state: GameState;
  readonly reactorId: EntityId;
  readonly maneuverDef: DnD35ManeuverDefinition;
  readonly counterProfile: DnD35ManeuverCounterProfile;
  readonly initiatorLevel: number;
  readonly selfTags: ReadonlyArray<string>;
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly isOnTurn: boolean;
  readonly saveType?: SaveType | undefined;
  readonly attackerId?: EntityId | undefined;
  readonly forcedNaturalRoll?: number | undefined;
  readonly hooks?: MartialCounterExecutionHooks | undefined;
}

/** Outcome returned by a polymorphic `MartialCounterUnit.execute` call. */
export interface MartialCounterExecuteResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly saveBonus?: number | undefined;
  readonly replacementSaveTotal?: number | undefined;
  readonly replacementSaveNaturalRoll?: number | undefined;
  readonly replacementAllowAutoFailOnOne?: boolean | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly defenderTeleportedOutOfReach?: boolean | undefined;
  readonly attackNegated?: boolean | undefined;
}

/** Self-contained polymorphic unit for one Tome of Battle Counter kind (`AGENTS.md` Rule #21). */
export interface MartialCounterUnit {
  readonly kind: DnD35CounterKind;
  readonly canTrigger: (ctx: MartialCounterUnitContext) => boolean;
  readonly execute: (ctx: MartialCounterUnitContext) => MartialCounterExecuteResult;
}

/** Aggregate result returned by `evaluateSaveMartialCounters` / `evaluateAttackMartialCounters`. */
export interface MartialCounterEvaluationResult {
  readonly state: GameState;
  readonly triggered: boolean;
  readonly promptedForReaction: boolean;
  readonly triggeredManeuverName?: string | undefined;
  readonly saveBonus: number;
  readonly replacementSaveTotal?: number | undefined;
  readonly replacementSaveNaturalRoll?: number | undefined;
  readonly replacementAllowAutoFailOnOne?: boolean | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly defenderTeleportedOutOfReach: boolean;
  readonly attackNegated: boolean;
}

function isFlatFootedWithoutUncanny(ctx: MartialCounterUnitContext): boolean {
  if (
    ctx.selfTags.includes(DND35E_FEATURE_TAG.UncannyDodge) ||
    ctx.selfTags.includes(DND35E_FEATURE_TAG.ImprovedUncannyDodge)
  ) {
    return false;
  }
  const dnd = getDnD35EntityData(ctx.state, ctx.reactorId);
  return dnd.actionBudget?.isFlatFooted === true || ctx.selfTags.includes('condition:flat_footed');
}

function resolveCounterSkillBonus(ctx: MartialCounterUnitContext, skillId: string): number {
  const base =
    ctx.hooks?.resolveSkillBonus?.(ctx.state, ctx.reactorId, skillId) ??
    computeLeafCounterSkillBonus(ctx.state, ctx.reactorId, skillId, ctx.statModifiers);
  return base + ctx.counterProfile.flatBonus;
}

/** Exhaustive polymorphic registry of all 8 Tome of Battle counter execution families. */
export const MARTIAL_COUNTER_UNITS: Readonly<Record<DnD35CounterKind, MartialCounterUnit>> = {
  skill_replaces_save: {
    kind: 'skill_replaces_save',
    canTrigger: (ctx) =>
      ctx.counterProfile.skillId !== undefined &&
      ctx.saveType !== undefined &&
      (ctx.counterProfile.replacesSaveType === undefined || ctx.counterProfile.replacesSaveType === ctx.saveType),
    execute: (ctx) => {
      const skillId = ctx.counterProfile.skillId;
      if (!skillId) return { state: ctx.state, success: false };
      const bonus = resolveCounterSkillBonus(ctx, skillId);
      const roll = rollD20('skill_check', bonus, ctx.forcedNaturalRoll);
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const next = addMessage(
        ctx.state,
        `[Counter] ${actorName} uses ${ctx.maneuverDef.name} (${skillId} check ${roll.naturalRoll} + ${bonus} = ${roll.total}) in place of ${ctx.saveType?.toUpperCase() ?? 'save'}!`,
        MessageLogCategory.System
      );
      return {
        state: next,
        success: true,
        replacementSaveTotal: roll.total,
        replacementSaveNaturalRoll: roll.naturalRoll,
        replacementAllowAutoFailOnOne: ctx.counterProfile.allowAutoFailOnOne
      };
    }
  },
  attack_replaces_ac: {
    kind: 'attack_replaces_ac',
    canTrigger: (ctx) => ctx.attackerId !== undefined && !isFlatFootedWithoutUncanny(ctx),
    execute: (ctx) => {
      const atkBonus =
        (ctx.hooks?.resolveMeleeAttackBonus?.(ctx.state, ctx.reactorId) ??
          computeLeafCounterMeleeAttackBonus(ctx.state, ctx.reactorId, ctx.statModifiers)) +
        ctx.counterProfile.flatBonus;
      const roll = rollD20('attack', atkBonus, ctx.forcedNaturalRoll);
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const next = addMessage(
        ctx.state,
        `[Counter] ${actorName} uses ${ctx.maneuverDef.name} (attack roll ${roll.naturalRoll} + ${atkBonus} = ${roll.total}) as AC floor!`,
        MessageLogCategory.System
      );
      return { state: next, success: true, defenseAcFloor: roll.total };
    }
  },
  skill_replaces_ac: {
    kind: 'skill_replaces_ac',
    canTrigger: (ctx) =>
      ctx.attackerId !== undefined && ctx.counterProfile.skillId !== undefined && !isFlatFootedWithoutUncanny(ctx),
    execute: (ctx) => {
      const skillId = ctx.counterProfile.skillId;
      if (!skillId) return { state: ctx.state, success: false };
      const bonus = resolveCounterSkillBonus(ctx, skillId);
      const roll = rollD20('skill_check', bonus, ctx.forcedNaturalRoll);
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const next = addMessage(
        ctx.state,
        `[Counter] ${actorName} uses ${ctx.maneuverDef.name} (${skillId} check ${roll.total}) as AC floor!`,
        MessageLogCategory.System
      );
      return { state: next, success: true, defenseAcFloor: roll.total };
    }
  },
  evade_step_or_teleport: {
    kind: 'evade_step_or_teleport',
    canTrigger: (ctx) => {
      if (!ctx.attackerId || !ctx.hooks?.findBestEvadeTile) return false;
      const defPos = getComponent(ctx.state, ctx.reactorId, ComponentType.Position) as PositionComponent | undefined;
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      const maxTiles = Math.max(1, Math.floor(ctx.counterProfile.extraStepFt / 5));
      return Boolean(
        defPos && atkPos && ctx.hooks.findBestEvadeTile(ctx.state, ctx.reactorId, defPos, atkPos, maxTiles)
      );
    },
    execute: (ctx) => {
      if (!ctx.attackerId || !ctx.hooks?.findBestEvadeTile) return { state: ctx.state, success: false };
      const defPos = getComponent(ctx.state, ctx.reactorId, ComponentType.Position) as PositionComponent | undefined;
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      const maxTiles = Math.max(1, Math.floor(ctx.counterProfile.extraStepFt / 5));
      const tile =
        defPos && atkPos ? ctx.hooks.findBestEvadeTile(ctx.state, ctx.reactorId, defPos, atkPos, maxTiles) : undefined;
      if (!tile) return { state: ctx.state, success: false };
      const movedRes = displaceEntityStep({
        state: ctx.state,
        entityId: ctx.reactorId,
        targetX: tile.x,
        targetY: tile.y,
        context: { mode: 'teleport', isForced: false, provokesAoO: false, sourceEntityId: ctx.reactorId }
      });
      if (!movedRes.moved) return { state: ctx.state, success: false };
      const name = resolveEntityDisplayName(movedRes.state, ctx.reactorId, 'Initiator');
      let next = addFloatingText(movedRes.state, ctx.reactorId, 'EVADE!', '#74b9ff');
      next = addMessage(
        next,
        `[Counter] ${name} evades via ${ctx.maneuverDef.name} to (${tile.x}, ${tile.y})!`,
        MessageLogCategory.System
      );
      return { state: next, success: true, defenderTeleportedOutOfReach: true };
    }
  },
  immediate_buff_or_effect: {
    kind: 'immediate_buff_or_effect',
    canTrigger: () => true,
    execute: (ctx) => {
      if (ctx.hooks?.applyImmediateBuffEffect) {
        return { state: ctx.hooks.applyImmediateBuffEffect(ctx), success: true };
      }
      const sourcePath = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${ctx.maneuverDef.id}`;
      const next = applyStatusEffect(
        ctx.state,
        ctx.reactorId,
        sourcePath,
        ctx.counterProfile.statusDurationRounds,
        ctx.reactorId,
        undefined,
        {
          displayName: ctx.maneuverDef.name,
          sourcePath,
          casterLevel: ctx.initiatorLevel,
          replaceExisting: true,
          polarity: 'buff'
        }
      );
      return { state: next, success: true };
    }
  },
  counter_melee_strike: {
    kind: 'counter_melee_strike',
    canTrigger: (ctx) => ctx.attackerId !== undefined && ctx.hooks?.executeCounterAttack !== undefined,
    execute: (ctx) => {
      if (!ctx.attackerId || !ctx.hooks?.executeCounterAttack) return { state: ctx.state, success: false };
      const res = ctx.hooks.executeCounterAttack(ctx.state, ctx.reactorId, ctx.attackerId);
      return { state: res.state, success: res.success };
    }
  },
  reroll_attack_or_save: {
    kind: 'reroll_attack_or_save',
    canTrigger: () => true,
    execute: (ctx) => ({
      state: ctx.state,
      success: true,
      ...(ctx.counterProfile.flatBonus !== 0 ? { saveBonus: ctx.counterProfile.flatBonus } : {})
    })
  },
  deflect_or_redirect_attack: {
    kind: 'deflect_or_redirect_attack',
    canTrigger: (ctx) => ctx.attackerId !== undefined,
    execute: (ctx) => {
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const next = addMessage(
        ctx.state,
        `[Counter] ${actorName} deflects the incoming attack with ${ctx.maneuverDef.name}!`,
        MessageLogCategory.CombatMiss
      );
      return { state: next, success: true, attackNegated: true };
    }
  }
};
