/**
 * @file Core Spell Ray, Channel Spell, Dismiss Effect & Magic State Toggle `UseAbility` handlers.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type StatusEffectsComponent } from '../../../types/components.types.ts';
import { DND35E_LIFECYCLE_KEY, DND35E_SPELL_KEY } from '../constants/protocol_keys.constants.ts';
import {
  buildChannelSpellPickerCandidates,
  channelSpellIntoWeapon,
  findActiveChannelSpellProfile,
  findPrimaryMeleeWeaponEntityId
} from '../magic/channel_spell.ts';
import { voluntarilyReleaseConcentration } from '../magic/concentration_lifecycle.ts';
import { dismissActorEffect } from '../magic/effect_lifecycle_resolver.ts';
import { toggleVoluntarySpellResistance } from '../magic/resistance_resolver.ts';
import { setActorSanctumArea } from '../magic/spell_cast_helpers.ts';
import { executeActiveSpellRayAttack, initiateActiveSpellAbilityTargeting } from '../magic/spell_cast_resolver.ts';
import { findActiveSpellAbilityEntry } from '../magic/spell_effects.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35eUseAbilityHandler } from './ability_handler.types.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';

/** Active spell ray/touch ability handler (`spell_ability:<spellId>:<abilityId>`). */
export const spellAbilityUseHandler: DnD35eUseAbilityHandler<{ readonly spellId: string; readonly abilityId: string }> =
  {
    id: 'spell_ability',
    parse(effectId) {
      if (!effectId.startsWith(DND35E_SPELL_KEY.EffectPrefixSpellAbility)) return undefined;
      const rest = effectId.slice(DND35E_SPELL_KEY.EffectPrefixSpellAbility.length);
      const sep = rest.indexOf(':');
      if (sep <= 0 || sep >= rest.length - 1) return { spellId: '', abilityId: '' };
      return { spellId: rest.slice(0, sep), abilityId: rest.slice(sep + 1) };
    },
    targetingVerbs: [DND35E_SPELL_KEY.VerbSpellRayAttack],
    resolveCostAndPreflight(state, actorId, parsed) {
      if (!parsed.spellId || !parsed.abilityId) {
        return {
          allowed: false,
          actionCost: 'standard',
          headText: 'Cannot Use',
          reason: 'Invalid spell ability identifier.'
        };
      }
      const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      const entry = findActiveSpellAbilityEntry(
        statusComp,
        getDnD35SystemContent(state.campaign) ?? undefined,
        parsed.spellId,
        parsed.abilityId
      );
      if (!entry?.ability.rangedTouchRay) {
        return {
          allowed: false,
          actionCost: 'standard',
          headText: 'Cannot Use',
          reason: 'Active spell ray ability is no longer available.'
        };
      }
      return { allowed: true, actionCost: entry.ability.actionCost };
    },
    execute: (state, actorId, parsed) =>
      initiateActiveSpellAbilityTargeting(
        state,
        actorId,
        `${DND35E_SPELL_KEY.EffectPrefixSpellAbility}${parsed.spellId}:${parsed.abilityId}`
      ),
    resolveTargetedActionCost(state, actorId, context) {
      const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      const entry =
        context.spellId && context.slotId
          ? findActiveSpellAbilityEntry(
              statusComp,
              getDnD35SystemContent(state.campaign) ?? undefined,
              context.spellId,
              context.slotId
            )
          : undefined;
      return { allowed: true, actionCost: entry?.ability.actionCost ?? 'standard' };
    },
    executeTargeted: (state, actorId, targetPos, context) =>
      context.spellId && context.slotId
        ? executeActiveSpellRayAttack(state, actorId, targetPos, context.spellId, context.slotId)
        : { state, success: false }
  };

/** Channel Spell handler (`channel_spell` or `channel_spell:<classId>:<spellId>[:<slotId>]`). */
export const channelSpellUseHandler: DnD35eUseAbilityHandler<string> = {
  id: 'channel_spell',
  parse: (effectId) => (effectId === 'channel_spell' || effectId.startsWith('channel_spell:') ? effectId : undefined),
  targetingVerbs: ['channel_spell'],
  resolveCostAndPreflight: () => ({ allowed: true, actionCost: 'move' }),
  execute(state, actorId, effectId) {
    const sys = getDnD35SystemContent(state.campaign) ?? undefined;
    const match = findActiveChannelSpellProfile(state, actorId, sys);
    if (!match) {
      return {
        state: addMessage(state, 'No active Channel Spell class ability found.', MessageLogCategory.System),
        success: false
      };
    }
    const weaponId = findPrimaryMeleeWeaponEntityId(state, actorId);
    if (weaponId === undefined) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Melee Weapon',
          logMessage: `${match.profile.name}: Equip a melee weapon first.`,
          dedupeKey: `${actorId}:channel_spell:no_weapon`
        }),
        success: false
      };
    }
    if (effectId.startsWith('channel_spell:')) {
      const parts = effectId.split(':');
      const [, classId, spellId, slotId] = parts;
      if (classId && spellId) {
        return channelSpellIntoWeapon(state, actorId, weaponId, classId, spellId, { ...(slotId ? { slotId } : {}) });
      }
    }
    const candidates = buildChannelSpellPickerCandidates(state, actorId, match.profile, sys);
    if (candidates.length === 0) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Spell Slots',
          logMessage: `${match.profile.name}: No eligible creature-targeting spells available to channel.`,
          dedupeKey: `${actorId}:channel_spell:no_slots`
        }),
        success: false
      };
    }
    const actorPos = getComponent(state, actorId, ComponentType.Position) ?? { x: 0, y: 0, z: 0 };
    return {
      state: {
        ...state,
        pendingSubTargetSelection: {
          actorId,
          targetEntityId: actorId,
          targetPos: { x: actorPos.x, y: actorPos.y, ...(actorPos.z !== undefined ? { z: actorPos.z } : {}) },
          promptTitle: `${match.profile.name} — Choose Spell`,
          context: { verb: 'channel_spell' },
          candidates
        }
      },
      success: true
    };
  },
  resolveTargetedActionCost: () => ({ allowed: true, actionCost: 'move' }),
  executeTargeted(state, actorId, _targetPos, context) {
    if (context.subTarget?.kind !== 'spell_choice') return { state, success: false };
    const weaponId = findPrimaryMeleeWeaponEntityId(state, actorId);
    if (weaponId === undefined) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Melee Weapon',
          logMessage: 'Channel Spell: Equip a melee weapon first.',
          dedupeKey: `${actorId}:channel_spell:no_weapon`
        }),
        success: false
      };
    }
    return channelSpellIntoWeapon(state, actorId, weaponId, context.subTarget.classId, context.subTarget.spellId, {
      slotId: context.subTarget.slotId,
      spellLevel: context.subTarget.spellLevel
    });
  }
};

/** Dismiss active `dismissible` status effect handler (`dismiss_effect:<effectId>`). */
export const dismissEffectHandler: DnD35eUseAbilityHandler<string> = {
  id: 'dismiss_effect',
  parse(effectId) {
    const prefix = `${DND35E_LIFECYCLE_KEY.VerbDismissEffect}:`;
    return effectId.startsWith(prefix) ? effectId.slice(prefix.length) : undefined;
  },
  resolveCostAndPreflight: (_s, _a, targetEffId) => ({ allowed: Boolean(targetEffId), actionCost: 'standard' }),
  execute(state, actorId, targetEffId) {
    const res = dismissActorEffect(state, actorId, targetEffId);
    return { state: res.state, success: res.dismissed };
  }
};

/** Minor spell/magic state toggles: SR lower, release concentration, sanctum designation. */
export const spellStateControlHandler: DnD35eUseAbilityHandler<string> = {
  id: 'spell_state_control',
  parse(effectId) {
    if (
      effectId === 'dnd35e:lower_spell_resistance' ||
      effectId === 'dnd35e:release_concentration' ||
      effectId === 'dnd35e:designate_sanctum' ||
      effectId.startsWith('dnd35e:designate_sanctum:') ||
      effectId === 'dnd35e:clear_sanctum'
    ) {
      return effectId;
    }
    return undefined;
  },
  resolveCostAndPreflight: (_s, _a, effectId) =>
    effectId === 'dnd35e:lower_spell_resistance'
      ? { allowed: true, actionCost: 'standard' }
      : { allowed: true, actionCost: 'free', selfManagedBudget: true },
  execute(state, actorId, effectId) {
    if (effectId === 'dnd35e:lower_spell_resistance') {
      const dag = evaluateDnD35eEntityDAG(state, actorId);
      const res = toggleVoluntarySpellResistance(state, actorId, {
        ...(dag?.ruleOverrides !== undefined ? { ruleOverrides: dag.ruleOverrides } : {})
      });
      return { state: res.state, success: res.ok };
    }
    if (effectId === 'dnd35e:release_concentration') {
      const had = getDnD35EntityData(state, actorId).activeConcentration !== undefined;
      return { state: voluntarilyReleaseConcentration(state, actorId), success: had };
    }
    if (effectId === 'dnd35e:clear_sanctum') {
      const nextState = setActorSanctumArea(state, actorId, undefined);
      const actorName = resolveEntityDisplayName(nextState, actorId, 'You');
      return {
        state: addMessage(
          nextState,
          `${actorName} releases their arcane sanctum designation.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }
    const explicitArea = effectId.startsWith('dnd35e:designate_sanctum:')
      ? effectId.slice('dnd35e:designate_sanctum:'.length).trim()
      : '';
    const areaId = explicitArea || state.currentAreaId;
    if (!areaId) return { state, success: false };
    const nextState = setActorSanctumArea(state, actorId, areaId);
    const actorName = resolveEntityDisplayName(nextState, actorId, 'You');
    return {
      state: addMessage(
        nextState,
        `${actorName} designates "${areaId}" as their arcane sanctum.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};
