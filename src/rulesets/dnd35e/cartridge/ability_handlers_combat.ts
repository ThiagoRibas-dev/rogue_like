/**
 * @file Combat Charge, Martial Maneuver, Harrier, Summon Command, Stealth & Shapeshift handlers.
 */

import { CONSOLE_ACTION_EFFECT_ID } from '../../../constants/protocol_keys.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  enterTargetingMode,
  pickLivingTargetAtPosition,
  type TargetPickMode
} from '../../../systems/targeting_primitives.ts';
import { ComponentType } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { executeDnD35eChargeAction, initiateDnD35eChargeTargeting } from '../combat/charge_resolver.ts';
import { executeHarrierHarryCommand, HARRIER_COMMAND_RANGE_FT } from '../combat/harrier_orders.ts';
import { executeDeckRecoveryAction, executeDnD35eManeuverInitiation } from '../combat/maneuver_resolver.ts';
import { executeDnD35eSpecialAttackWithSpells } from '../combat/special_attack_executor.ts';
import { issueControlledSummonCommand } from '../companions/companion_spawning.ts';
import { DND35E_MANEUVER_KEY, DND35E_SPECIAL_ATTACK_KEY } from '../constants/protocol_keys.constants.ts';
import { collectActorSpecialAttackUnits } from '../effect_bundle.ts';
import { type DnD35ShapeshiftFormId, executeDruidShapeshift } from '../shapeshift.ts';
import { resolveActorMeleeReachBand } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { toggleActorFastStealth, toggleActorStealth } from '../spatial/stealth_resolver.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { getEntityMovementModes } from '../../../systems/movement_displacement.ts';
import type { DnD35eUseAbilityHandler } from './ability_handler.types.ts';
import { computeActorTacticalLandSpeedFt } from './action_budget_hydration.ts';

/** Shared target resolver for Charge, Harrier, Maneuver, and Pool Ability targeting confirmation. */
export function pickLivingTargetAtPos(
  state: Readonly<GameState>,
  actorId: EntityId,
  pos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  mode: TargetPickMode
): EntityId | undefined {
  return pickLivingTargetAtPosition(state, actorId, pos, mode);
}

/** Combat Charge handler (`charge`). */
export const chargeUseAbilityHandler: DnD35eUseAbilityHandler<true> = {
  id: 'charge',
  parse: (effectId) => (effectId === CONSOLE_ACTION_EFFECT_ID.Charge ? true : undefined),
  targetingVerbs: ['charge'],
  resolveCostAndPreflight: () => ({
    allowed: true,
    actionCost: 'full_round',
    headText: 'No Full-Round Action',
    reason: '[Charge] Charge requires a Full-Round action (both Standard and Move actions available and 0 ft moved).'
  }),
  execute: (state, actorId) => initiateDnD35eChargeTargeting(state, actorId),
  resolveTargetedActionCost: () => ({ allowed: true, actionCost: 'full_round' }),
  executeTargeted(state, actorId, targetPos) {
    const targetId = pickLivingTargetAtPos(state, actorId, targetPos, 'hostile_first');
    if (targetId === undefined) {
      return {
        state: addMessage(state, '[Charge] Select a living target to Charge.', MessageLogCategory.System),
        success: false
      };
    }
    return executeDnD35eChargeAction(state, actorId, targetId);
  }
};

/** Tome of Battle Martial Maneuver handler (`maneuver:<maneuverId>`). */
export const martialManeuverHandler: DnD35eUseAbilityHandler<string> = {
  id: 'maneuver',
  parse: (effectId) =>
    effectId.startsWith(DND35E_MANEUVER_KEY.EffectPrefixManeuver)
      ? effectId.slice(DND35E_MANEUVER_KEY.EffectPrefixManeuver.length)
      : undefined,
  targetingVerbs: ['initiate_maneuver'],
  resolveCostAndPreflight(state, _actorId, maneuverId) {
    const mDef = getDnD35SystemContent(state.campaign)?.maneuvers?.[maneuverId];
    return {
      allowed: true,
      actionCost: mDef?.actionCost ?? 'standard',
      selfManagedBudget: true,
      ...(mDef ? { reason: `Cannot initiate ${mDef.name}: requires a ${mDef.actionCost} action.` } : {})
    };
  },
  execute(state, actorId, maneuverId) {
    const mDef = getDnD35SystemContent(state.campaign)?.maneuvers?.[maneuverId];
    if (!mDef)
      return {
        state: addMessage(state, `Unknown martial maneuver "${maneuverId}".`, MessageLogCategory.System),
        success: false
      };
    if (mDef.aoeShape === 'cone' || mDef.aoeShape === 'line') {
      const pos = getComponent(state, actorId, ComponentType.Position);
      if (!pos) return { state, success: false };
      return enterTargetingMode(state, actorId, {
        initialPos: pos,
        maxRangeTiles: Math.max(1, Math.floor((mDef.aoeRadiusFt ?? 30) / FEET_PER_GRID_SQUARE)),
        context: { verb: 'initiate_maneuver', convertedSpellId: maneuverId },
        promptMessage: `Aim ${mDef.name} (${mDef.aoeShape}, ${mDef.aoeRadiusFt ?? 30} ft).`
      });
    }
    const boostScope = mDef.boostProfile?.targetScope;
    const utilityScope = mDef.utilityProfile?.targetScope;
    const explicitScope =
      mDef.maneuverType === 'utility' ? utilityScope : mDef.maneuverType === 'boost' ? boostScope : undefined;
    if (
      mDef.range === 'personal' ||
      mDef.maneuverType === 'stance' ||
      mDef.maneuverType === 'counter' ||
      explicitScope === 'self' ||
      explicitScope === 'allies_in_radius'
    ) {
      return executeDnD35eManeuverInitiation(state, actorId, maneuverId);
    }
    const pos = getComponent(state, actorId, ComponentType.Position);
    if (!pos) return { state, success: false };
    const reachBand = resolveActorMeleeReachBand(state, actorId);
    const chargeSpeedFt = mDef.strikeProfile?.chargeProfile
      ? computeActorTacticalLandSpeedFt(state, actorId, getEntityMovementModes(state, actorId)?.land) * 2 +
        FEET_PER_GRID_SQUARE
      : undefined;
    const rangeFt =
      chargeSpeedFt ??
      mDef.utilityProfile?.rangeFt ??
      mDef.boostProfile?.rangeFt ??
      mDef.rangeFt ??
      (mDef.range === 'ranged_attack' || mDef.strikeProfile?.rangedTouchAttack ? 60 : reachBand.maxReachFt);
    const prompt =
      explicitScope === 'ally'
        ? `Select an ally within ${rangeFt} ft for ${mDef.name}.`
        : explicitScope === 'tile'
          ? `Select a destination tile within ${rangeFt} ft for ${mDef.name}.`
          : `Select a target for ${mDef.name}.`;
    return enterTargetingMode(state, actorId, {
      initialPos: pos,
      maxRangeTiles: Math.max(1, Math.floor(rangeFt / FEET_PER_GRID_SQUARE)),
      context: { verb: 'initiate_maneuver', convertedSpellId: maneuverId },
      promptMessage: prompt
    });
  },
  resolveTargetedActionCost: (state, _actorId, context) => ({
    allowed: true,
    actionCost:
      (context.convertedSpellId
        ? getDnD35SystemContent(state.campaign)?.maneuvers?.[context.convertedSpellId]?.actionCost
        : undefined) ?? 'standard'
  }),
  executeTargeted(state, actorId, targetPos, context) {
    if (!context.convertedSpellId) return { state, success: false };
    const mDef = getDnD35SystemContent(state.campaign)?.maneuvers?.[context.convertedSpellId];
    const explicitScope =
      mDef?.maneuverType === 'utility'
        ? mDef.utilityProfile?.targetScope
        : mDef?.maneuverType === 'boost'
          ? mDef.boostProfile?.targetScope
          : undefined;
    if (mDef?.aoeShape === 'cone' || mDef?.aoeShape === 'line' || explicitScope === 'tile') {
      return executeDnD35eManeuverInitiation(state, actorId, context.convertedSpellId, undefined, { targetPos });
    }
    const pickMode: TargetPickMode = explicitScope === 'ally' ? 'ally_only' : 'hostile_or_structural';
    const targetId = pickLivingTargetAtPos(state, actorId, targetPos, pickMode);
    if (targetId === undefined) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Target',
          logMessage: 'Select a valid target to initiate your maneuver.',
          dedupeKey: `${actorId}:maneuver:no_target`
        }),
        success: false
      };
    }
    return executeDnD35eManeuverInitiation(state, actorId, context.convertedSpellId, targetId, { targetPos });
  }
};

/** Tome of Battle Deck Recovery handler (`recover_deck:<deckId>`). */
export const recoverDeckHandler: DnD35eUseAbilityHandler<string> = {
  id: 'recover_deck',
  parse: (effectId) =>
    effectId.startsWith(DND35E_MANEUVER_KEY.EffectPrefixRecoverDeck)
      ? effectId.slice(DND35E_MANEUVER_KEY.EffectPrefixRecoverDeck.length)
      : undefined,
  targetingVerbs: ['recover_deck_attack'],
  resolveCostAndPreflight: () => ({
    allowed: true,
    actionCost: 'swift',
    selfManagedBudget: true
  }),
  execute: (state, actorId, deckId) => executeDeckRecoveryAction(state, actorId, deckId),
  resolveTargetedActionCost: () => ({
    allowed: true,
    actionCost: 'swift'
  }),
  executeTargeted(state, actorId, targetPos, context) {
    const deckId = context.convertedSpellId;
    if (!deckId) return { state, success: false };
    const targetId = pickLivingTargetAtPos(state, actorId, targetPos, 'hostile_first');
    return executeDeckRecoveryAction(state, actorId, deckId, undefined, {
      ...(targetId !== undefined ? { targetEntityId: targetId } : {})
    });
  }
};

/** Tome of Battle Single-Maneuver Recovery handler (`recover_maneuver:<deckId>:<maneuverId>`). */
export const recoverManeuverHandler: DnD35eUseAbilityHandler<{ readonly deckId: string; readonly maneuverId: string }> =
  {
    id: 'recover_maneuver',
    parse(effectId) {
      if (!effectId.startsWith(DND35E_MANEUVER_KEY.EffectPrefixRecoverManeuver)) return undefined;
      const raw = effectId.slice(DND35E_MANEUVER_KEY.EffectPrefixRecoverManeuver.length);
      const sep = raw.indexOf(':');
      if (sep <= 0 || sep >= raw.length - 1) return undefined;
      return { deckId: raw.slice(0, sep), maneuverId: raw.slice(sep + 1) };
    },
    resolveCostAndPreflight: () => ({
      allowed: true,
      actionCost: 'full_round',
      selfManagedBudget: true
    }),
    execute: (state, actorId, parsed) => executeDeckRecoveryAction(state, actorId, parsed.deckId, parsed.maneuverId)
  };

/** Harrier Harry handler (`harrier_harry`). */
export const harrierHarryHandler: DnD35eUseAbilityHandler<true> = {
  id: 'harrier_harry',
  parse: (effectId) => (effectId === 'harrier_harry' ? true : undefined),
  targetingVerbs: ['order_harry'],
  resolveCostAndPreflight: () => ({ allowed: true, actionCost: 'swift' }),
  execute(state, actorId) {
    const pos = getComponent(state, actorId, ComponentType.Position);
    if (!pos) return { state, success: false };
    return enterTargetingMode(state, actorId, {
      initialPos: pos,
      maxRangeTiles: Math.floor(HARRIER_COMMAND_RANGE_FT / FEET_PER_GRID_SQUARE),
      context: { verb: 'order_harry' },
      promptMessage: 'Select a hostile target within 30 ft for your Harrier to Harry.'
    });
  },
  resolveTargetedActionCost: () => ({ allowed: true, actionCost: 'swift' }),
  executeTargeted(state, actorId, targetPos) {
    const targetId = pickLivingTargetAtPos(state, actorId, targetPos, 'hostile_only');
    if (targetId === undefined) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Target',
          logMessage: '[Harry] Select a living hostile target within 30 ft.',
          dedupeKey: `${actorId}:harry:no_target`
        }),
        success: false
      };
    }
    return executeHarrierHarryCommand(state, actorId, targetId);
  }
};

/** Summon command, Stealth toggle, and Shapeshift handlers. */
export const tacticalToggleHandler: DnD35eUseAbilityHandler<string> = {
  id: 'tactical_toggle',
  parse: (effectId) =>
    effectId.startsWith('dnd35e:command_summon:') ||
    effectId === 'skill:stealth' ||
    effectId === 'skill:fast_stealth' ||
    effectId.startsWith('shapeshift:') ||
    effectId.startsWith('shapeshift_')
      ? effectId
      : undefined,
  resolveCostAndPreflight: (_s, _a, effectId) =>
    effectId.startsWith('shapeshift')
      ? { allowed: true, actionCost: 'swift' }
      : { allowed: true, actionCost: 'free', selfManagedBudget: true },
  execute(state, actorId, effectId) {
    if (effectId === 'skill:stealth') {
      const res = toggleActorStealth(state, actorId);
      return { state: res.state, success: res.reason === undefined };
    }
    if (effectId === 'skill:fast_stealth') {
      return { state: toggleActorFastStealth(state, actorId), success: true };
    }
    if (effectId.startsWith('dnd35e:command_summon:')) {
      const parts = effectId.split(':');
      const summonIdNum = Number(parts[2]);
      const stanceRaw = parts[3];
      const validStance =
        stanceRaw === 'aggressive' || stanceRaw === 'defensive' || stanceRaw === 'passive' || stanceRaw === 'hold'
          ? stanceRaw
          : undefined;
      if (!Number.isInteger(summonIdNum) || summonIdNum <= 0) return { state, success: false };
      const res = issueControlledSummonCommand(state, actorId, summonIdNum as EntityId, {
        ...(validStance !== undefined ? { stance: validStance } : {})
      });
      return { state: res.state, success: res.ok };
    }
    const formId = (
      effectId.startsWith('shapeshift:') ? effectId.slice('shapeshift:'.length) : effectId.slice('shapeshift_'.length)
    ) as DnD35ShapeshiftFormId;
    return executeDruidShapeshift(state, actorId, formId);
  }
};

/** Racial and bundle `DnD35SpecialAttackUnit` handler (`special_attack:<unitId>`). */
export const specialAttackUseAbilityHandler: DnD35eUseAbilityHandler<string> = {
  id: 'special_attack',
  parse: (effectId) =>
    effectId.startsWith(DND35E_SPECIAL_ATTACK_KEY.EffectPrefix)
      ? effectId.slice(DND35E_SPECIAL_ATTACK_KEY.EffectPrefix.length)
      : undefined,
  targetingVerbs: [DND35E_SPECIAL_ATTACK_KEY.VerbSpecialAttack],
  resolveCostAndPreflight(state, actorId, unitId) {
    const sys = getDnD35SystemContent(state.campaign) ?? undefined;
    const dndData = getDnD35EntityData(state as GameState, actorId);
    const unit = collectActorSpecialAttackUnits(dndData, sys).find((u) => u.id === unitId);
    if (!unit) {
      return {
        allowed: false,
        actionCost: 'standard',
        headText: 'Unavailable',
        reason: `Special attack "${unitId}" is not available to this actor.`
      };
    }
    const cost = unit.actionCost === 'none' ? 'free' : unit.actionCost;
    return {
      allowed: true,
      actionCost: cost,
      reason: `Cannot use ${unit.name}: requires a ${cost} action.`
    };
  },
  execute(state, actorId, unitId) {
    const sys = getDnD35SystemContent(state.campaign) ?? undefined;
    const dndData = getDnD35EntityData(state, actorId);
    const unit = collectActorSpecialAttackUnits(dndData, sys).find((u) => u.id === unitId);
    if (!unit) {
      return {
        state: addMessage(state, `Unknown special attack "${unitId}".`, MessageLogCategory.System),
        success: false
      };
    }
    if (unit.shape === 'burst' || unit.shape === 'emanation') {
      const res = executeDnD35eSpecialAttackWithSpells(state, actorId, unit);
      return { state: res.state, success: true };
    }
    const pos = getComponent(state, actorId, ComponentType.Position);
    if (!pos) return { state, success: false };
    return enterTargetingMode(state, actorId, {
      initialPos: pos,
      maxRangeTiles: Math.max(1, Math.floor((unit.rangeFt || 30) / FEET_PER_GRID_SQUARE)),
      context: {
        verb: DND35E_SPECIAL_ATTACK_KEY.VerbSpecialAttack,
        convertedSpellId: unit.id,
        isOffensive: true
      },
      promptMessage: `Select a target within ${unit.rangeFt} ft for ${unit.name}.`
    });
  },
  resolveTargetedActionCost(state, actorId, context) {
    const unitId = context.convertedSpellId;
    if (!unitId) return { allowed: true, actionCost: 'standard' };
    const sys = getDnD35SystemContent(state.campaign) ?? undefined;
    const dndData = getDnD35EntityData(state as GameState, actorId);
    const unit = collectActorSpecialAttackUnits(dndData, sys).find((u) => u.id === unitId);
    const cost = unit?.actionCost === 'none' ? 'free' : (unit?.actionCost ?? 'standard');
    return { allowed: unit !== undefined, actionCost: cost };
  },
  executeTargeted(state, actorId, targetPos, context) {
    const unitId = context.convertedSpellId;
    if (!unitId) return { state, success: false };
    const sys = getDnD35SystemContent(state.campaign) ?? undefined;
    const dndData = getDnD35EntityData(state as GameState, actorId);
    const unit = collectActorSpecialAttackUnits(dndData, sys).find((u) => u.id === unitId);
    if (!unit) return { state, success: false };
    const targetId = pickLivingTargetAtPos(state, actorId, targetPos, 'hostile_first');
    if (unit.shape === 'single' && targetId === undefined) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Target',
          logMessage: `Select a living target for ${unit.name}.`,
          dedupeKey: `${actorId}:special_attack:no_target`
        }),
        success: false
      };
    }
    const res = executeDnD35eSpecialAttackWithSpells(state, actorId, unit, {
      ...(targetId !== undefined ? { targetEntityId: targetId } : {})
    });
    return { state: res.state, success: true };
  }
};
