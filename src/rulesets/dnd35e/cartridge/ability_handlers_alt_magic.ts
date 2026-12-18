/**
 * @file Batch 9 Alternate Magic (Pact/Shadow/Truename) `UseAbility` handlers implementing `DnD35eUseAbilityHandler`.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState, TargetingContext } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { DND35E_PACT_KEY, DND35E_SHADOW_MAGIC_KEY, DND35E_TRUENAME_KEY } from '../constants/protocol_keys.constants.ts';
import {
  bindVestige,
  executeVestigeGrantedAbility,
  recordVestigeDisobedience,
  toggleVestigeSignSuppression
} from '../magic/pact_magic.ts';
import { castShadowMystery, resolveShadowcasterClassState } from '../magic/shadow_magic.ts';
import { reciteTruenameUtterance } from '../magic/truename_magic.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35eUseAbilityHandler } from './ability_handler.types.ts';

function computeMysteryRangeFt(rangeType: string, rangeFt: number | undefined, cl: number): number {
  switch (rangeType) {
    case 'touch':
      return FEET_PER_GRID_SQUARE;
    case 'close':
      return 25 + 5 * Math.floor(Math.max(1, cl) / 2);
    case 'medium':
      return 100 + 10 * Math.max(1, cl);
    case 'long':
      return 400 + 40 * Math.max(1, cl);
    case 'fixed_ft':
      return rangeFt ?? 30;
    default:
      return 0;
  }
}

function enterAbilityTargetingMode(
  state: GameState,
  actorId: EntityId,
  rangeFt: number,
  label: string,
  context: TargetingContext
): { readonly state: GameState; readonly success: boolean } {
  const pos = getComponent(state, actorId, ComponentType.Position);
  if (!pos) return { state, success: false };
  const maxRangeTiles = Math.max(1, Math.floor(rangeFt / FEET_PER_GRID_SQUARE));
  return {
    state: addMessage(
      { ...state, targetingMode: { active: true, x: pos.x, y: pos.y, maxRangeTiles, context } },
      `${label}: Select target within ${maxRangeTiles * FEET_PER_GRID_SQUARE} ft.`,
      MessageLogCategory.System
    ),
    success: true
  };
}

/** Pact Magic vestige binding handler (`bind_vestige:<id>[:rushed]`). */
export const bindVestigeHandler: DnD35eUseAbilityHandler<{ readonly vestigeId: string; readonly rushed: boolean }> = {
  id: 'bind_vestige',
  parse(effectId) {
    const prefix = `${DND35E_PACT_KEY.VerbBindVestige}:`;
    if (!effectId.startsWith(prefix)) return undefined;
    const parts = effectId.slice(prefix.length).split(':');
    return { vestigeId: parts[0] ?? '', rushed: parts[1] === 'rushed' };
  },
  resolveCostAndPreflight: (_s, _a, parsed) => ({
    allowed: Boolean(parsed.vestigeId),
    actionCost: parsed.rushed ? 'full_round' : 'free',
    selfManagedBudget: true
  }),
  execute: (state, actorId, parsed) =>
    parsed.vestigeId
      ? bindVestige(state, actorId, parsed.vestigeId, { rushed: parsed.rushed })
      : { state, success: false }
};

/** Pact Magic Suppress Sign toggle (`suppress_vestige_sign:<id>[:on|:off]`). */
export const suppressVestigeSignHandler: DnD35eUseAbilityHandler<{
  readonly vestigeId: string;
  readonly suppress: boolean;
}> = {
  id: 'suppress_vestige_sign',
  parse(effectId) {
    const prefix = `${DND35E_PACT_KEY.VerbSuppressSign}:`;
    if (!effectId.startsWith(prefix)) return undefined;
    const parts = effectId.slice(prefix.length).split(':');
    return { vestigeId: parts[0] ?? '', suppress: parts[1] !== 'off' };
  },
  resolveCostAndPreflight: (_s, _a, parsed) => ({
    allowed: Boolean(parsed.vestigeId),
    actionCost: 'swift',
    selfManagedBudget: true
  }),
  execute: (state, actorId, parsed) =>
    parsed.vestigeId
      ? toggleVestigeSignSuppression(state, actorId, parsed.vestigeId, parsed.suppress)
      : { state, success: false }
};

/** Pact Magic Poor-Pact disobedience recording (`disobey_vestige:<vestigeId>`). */
export const disobeyVestigeHandler: DnD35eUseAbilityHandler<string> = {
  id: 'disobey_vestige',
  parse: (effectId) =>
    effectId.startsWith(`${DND35E_PACT_KEY.VerbDisobeyVestige}:`)
      ? effectId.slice(`${DND35E_PACT_KEY.VerbDisobeyVestige}:`.length)
      : undefined,
  resolveCostAndPreflight: (_s, _a, vestigeId) => ({
    allowed: Boolean(vestigeId),
    actionCost: 'none',
    selfManagedBudget: true
  }),
  execute: (state, actorId, vestigeId) =>
    vestigeId
      ? { state: recordVestigeDisobedience(state, actorId, vestigeId), success: true }
      : { state, success: false }
};

/** Pact Magic Vestige granted ability handler (`use_vestige_ability:<vestigeId>:<abilityId>`). */
export const useVestigeAbilityHandler: DnD35eUseAbilityHandler<{
  readonly vestigeId: string;
  readonly abilityId: string;
}> = {
  id: 'use_vestige_ability',
  parse(effectId) {
    const prefix = `${DND35E_PACT_KEY.VerbUseVestigeAbility}:`;
    if (!effectId.startsWith(prefix)) return undefined;
    const parts = effectId.slice(prefix.length).split(':');
    return { vestigeId: parts[0] ?? '', abilityId: parts[1] ?? '' };
  },
  targetingVerbs: [DND35E_PACT_KEY.VerbUseVestigeAbility],
  resolveCostAndPreflight(state, _actorId, parsed) {
    const ab = getDnD35SystemContent(state.campaign)?.vestiges?.[parsed.vestigeId]?.grantedAbilities.find(
      (a) => a.abilityId === parsed.abilityId
    );
    return {
      allowed: Boolean(parsed.vestigeId && parsed.abilityId),
      actionCost: ab?.actionCost ?? 'standard',
      selfManagedBudget: true
    };
  },
  execute(state, actorId, parsed) {
    if (!parsed.vestigeId || !parsed.abilityId) return { state, success: false };
    const ab = getDnD35SystemContent(state.campaign)?.vestiges?.[parsed.vestigeId]?.grantedAbilities.find(
      (a) => a.abilityId === parsed.abilityId
    );
    if (!ab || ab.targetScope === 'self') {
      return executeVestigeGrantedAbility(state, actorId, parsed.vestigeId, parsed.abilityId);
    }
    return enterAbilityTargetingMode(state, actorId, ab.rangeFt, ab.name, {
      verb: DND35E_PACT_KEY.VerbUseVestigeAbility,
      spellId: parsed.vestigeId,
      slotId: parsed.abilityId,
      isOffensive: ab.targetScope === 'enemy',
      skipAllies: ab.targetScope === 'enemy'
    });
  },
  resolveTargetedActionCost(state, _actorId, context) {
    const ab =
      context.spellId && context.slotId
        ? getDnD35SystemContent(state.campaign)?.vestiges?.[context.spellId]?.grantedAbilities.find(
            (a) => a.abilityId === context.slotId
          )
        : undefined;
    return { allowed: true, actionCost: ab?.actionCost ?? 'standard' };
  },
  executeTargeted: (state, actorId, targetPos, context) =>
    context.spellId && context.slotId
      ? executeVestigeGrantedAbility(state, actorId, context.spellId, context.slotId, targetPos)
      : { state, success: false }
};

/** Shadow Magic mystery recitation handler (`cast_shadow_mystery:<mysteryId>`). */
export const shadowMysteryHandler: DnD35eUseAbilityHandler<string> = {
  id: 'shadow_mystery',
  parse: (effectId) =>
    effectId.startsWith(`${DND35E_SHADOW_MAGIC_KEY.VerbCastMystery}:`)
      ? effectId.slice(`${DND35E_SHADOW_MAGIC_KEY.VerbCastMystery}:`.length)
      : undefined,
  targetingVerbs: [DND35E_SHADOW_MAGIC_KEY.VerbCastMystery],
  resolveCostAndPreflight(state, _actorId, mysteryId) {
    const mystery = getDnD35SystemContent(state.campaign)?.shadowMysteries?.[mysteryId];
    return { allowed: Boolean(mysteryId), actionCost: mystery?.castingTime ?? 'standard', selfManagedBudget: true };
  },
  execute(state, actorId, mysteryId) {
    if (!mysteryId) return { state, success: false };
    const sys = getDnD35SystemContent(state.campaign);
    const mystery = sys?.shadowMysteries?.[mysteryId];
    if (!mystery || mystery.rangeType === 'personal' || mystery.targetScope === 'self') {
      return castShadowMystery(state, actorId, undefined, { mysteryId });
    }
    const cl = resolveShadowcasterClassState(getDnD35EntityData(state, actorId), sys).shadowcasterLevel;
    return enterAbilityTargetingMode(
      state,
      actorId,
      computeMysteryRangeFt(mystery.rangeType, mystery.rangeFt, cl),
      mystery.name,
      {
        verb: DND35E_SHADOW_MAGIC_KEY.VerbCastMystery,
        spellId: mysteryId,
        isOffensive: mystery.targetScope === 'enemy',
        skipAllies: mystery.targetScope === 'enemy'
      }
    );
  },
  resolveTargetedActionCost: (state, _actorId, context) => ({
    allowed: true,
    actionCost:
      (context.spellId
        ? getDnD35SystemContent(state.campaign)?.shadowMysteries?.[context.spellId]?.castingTime
        : undefined) ?? 'standard'
  }),
  executeTargeted: (state, actorId, targetPos, context) =>
    context.spellId
      ? castShadowMystery(state, actorId, targetPos, { mysteryId: context.spellId })
      : { state, success: false }
};

/** Truename Utterance handler (`recite_truename_utterance:<utteranceId>[:reversed]`). */
export const truenameUtteranceHandler: DnD35eUseAbilityHandler<{
  readonly utteranceId: string;
  readonly reversed: boolean;
}> = {
  id: 'truename_utterance',
  parse(effectId) {
    const prefix = `${DND35E_TRUENAME_KEY.VerbReciteUtterance}:`;
    if (!effectId.startsWith(prefix)) return undefined;
    const parts = effectId.slice(prefix.length).split(':');
    return { utteranceId: parts[0] ?? '', reversed: parts[1] === 'reversed' };
  },
  targetingVerbs: [DND35E_TRUENAME_KEY.VerbReciteUtterance],
  resolveCostAndPreflight(state, _actorId, parsed) {
    const u = getDnD35SystemContent(state.campaign)?.truenameUtterances?.[parsed.utteranceId];
    return { allowed: Boolean(parsed.utteranceId), actionCost: u?.speakingTime ?? 'standard', selfManagedBudget: true };
  },
  execute(state, actorId, parsed) {
    if (!parsed.utteranceId) return { state, success: false };
    const u = getDnD35SystemContent(state.campaign)?.truenameUtterances?.[parsed.utteranceId];
    const mode = parsed.reversed && u?.hasReversedForm && u.reversedEffect ? u.reversedEffect : u?.normalEffect;
    if (!u || !mode || mode.targetScope === 'self') {
      return reciteTruenameUtterance(state, actorId, undefined, {
        utteranceId: parsed.utteranceId,
        reversed: parsed.reversed
      });
    }
    return enterAbilityTargetingMode(state, actorId, u.rangeFt, u.name, {
      verb: DND35E_TRUENAME_KEY.VerbReciteUtterance,
      spellId: parsed.utteranceId,
      slotId: parsed.reversed ? 'reversed' : 'normal',
      isOffensive: mode.targetScope === 'enemy',
      skipAllies: mode.targetScope === 'enemy'
    });
  },
  resolveTargetedActionCost: (state, _actorId, context) => ({
    allowed: true,
    actionCost:
      (context.spellId
        ? getDnD35SystemContent(state.campaign)?.truenameUtterances?.[context.spellId]?.speakingTime
        : undefined) ?? 'standard'
  }),
  executeTargeted(state, actorId, targetPos, context) {
    if (!context.spellId) return { state, success: false };
    const occupants = getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetPos.z ?? 0);
    const targetId =
      occupants.find((id) => {
        const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
        return f && f.hp > 0 && (context.isOffensive ? id !== actorId && isHostile(state, actorId, id) : true);
      }) ?? occupants.find((id) => getComponent(state, id, ComponentType.Fighter) !== undefined);
    const targetItemEntityId =
      context.targetItemEntityId ?? occupants.find((id) => getComponent(state, id, ComponentType.Item) !== undefined);
    return reciteTruenameUtterance(state, actorId, targetPos, {
      utteranceId: context.spellId,
      reversed: context.slotId === 'reversed',
      ...(targetId !== undefined ? { targetId } : {}),
      ...(targetItemEntityId !== undefined ? { targetItemEntityId } : {})
    });
  }
};
