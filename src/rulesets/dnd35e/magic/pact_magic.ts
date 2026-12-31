/**
 * @file Tome of Magic Pact Magic & Vestige Binding resolver (`Gap 28`).
 * Handles Soul Binding (standard vs rushed -10, Good vs Poor pact, Suppress Sign, -1 obedience
 * penalties, Pact Augmentation, 24h duration surviving 8h rest, companion grants, and cooldowns).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { runValidatedAction } from '../../../systems/effects/action_transaction.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import { ComponentType, type PositionComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import {
  DND35E_COMPONENT_TAG,
  DND35E_FIELD_TAG,
  DND35E_PACT_KEY,
  DND35E_RULE_KEY
} from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { getCapabilityUnit } from '../modifiers/capability_units.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35BoundVestigeState } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35PactAugmentationId } from '../types/system/pact_magic_system.types.ts';
import {
  applyDeclarativeMagicEffects,
  hasValidDeclarativeMagicTarget,
  isActorUnderSpatialSuppression
} from './alternate_magic_helpers.ts';
import { isEntityInAntimagicZone } from './antimagic_zone.ts';
import {
  actorHasFeatOrClassGrantedTag,
  actorHasFeatOrClassRuleOverride,
  checkVestigeSpecialRequirements,
  resolveEffectiveBinderLevel,
  syncVestigeGrantedCompanion
} from './pact_magic_dag.ts';

const RUSHED_BINDING_PENALTY = -10;
const EXPLOIT_VESTIGE_PENALTY = -5;
const MIN_VESTIGE_COOLDOWN_WHEN_SET = 1;

/** Binds a Vestige via full ritual or rushed full-round binding (`-10` penalty), lasting 24 in-game hours. */
export function bindVestige(
  state: GameState,
  actorId: EntityId,
  vestigeId: string,
  options?: {
    readonly rushed?: boolean | undefined;
    readonly rapidPact?: boolean | undefined;
    readonly suppressSign?: boolean | undefined;
    readonly exploitAbilityId?: string | undefined;
    readonly isPermanent?: boolean | undefined;
    readonly augmentations?: ReadonlyArray<DnD35PactAugmentationId> | undefined;
    readonly forcedBindingRoll?: number | undefined;
  }
): { readonly state: GameState; readonly success: boolean; readonly goodPact: boolean } {
  const sys = getDnD35SystemContent(state.campaign);
  const vestige = sys?.vestiges?.[vestigeId];
  if (!vestige) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Unknown Vestige',
        logMessage: `Unknown vestige "${vestigeId}".`
      }),
      success: false,
      goodPact: false
    };
  }
  if (isActorUnderSpatialSuppression(state, actorId, DND35E_FIELD_TAG.Silence, DND35E_COMPONENT_TAG.Verbal)) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Silenced',
        logMessage: `${vestige.name}: Pact ritual cannot be spoken in silence.`
      }),
      success: false,
      goodPact: false
    };
  }
  const dndData = getDnD35EntityData(state, actorId);
  const binderInfo = resolveEffectiveBinderLevel(dndData, sys);
  if (vestige.isEpic === true && binderInfo.ebl < 21) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Epic Vestige',
        logMessage: 'Epic vestige requires Effective Binder Level 21+.'
      }),
      success: false,
      goodPact: false
    };
  }
  if (vestige.isEpic !== true && vestige.level > binderInfo.maxVestigeLevel) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Level Too Low',
        logMessage: `${vestige.name} (level ${vestige.level}) exceeds max vestige level (${binderInfo.maxVestigeLevel}).`
      }),
      success: false,
      goodPact: false
    };
  }
  const reqErr = checkVestigeSpecialRequirements(dndData, vestige, sys);
  if (reqErr) {
    return {
      state: reportActorActionBlocked(state, actorId, { headText: 'Requirement Unmet', logMessage: reqErr }),
      success: false,
      goodPact: false
    };
  }

  const activeExisting = (dndData.boundVestiges ?? []).filter(
    (b) => b.isPermanent === true || b.expiresAtTurn > state.globalTurn
  );
  const nonTarget = activeExisting.filter((b) => b.vestigeId !== vestigeId);
  if (nonTarget.length >= binderInfo.maxBoundVestiges) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Pact Slots Full',
        logMessage: `${vestige.name}: Max simultaneous vestiges (${binderInfo.maxBoundVestiges}) reached.`
      }),
      success: false,
      goodPact: false
    };
  }

  let runningState = state;
  if (options?.rushed === true && dndData.actionBudget) {
    const cost = consumeActionCostFromBudget(dndData.actionBudget, 'full_round');
    if (!cost.allowed) {
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Full Action',
          logMessage: cost.reason ?? 'Rushed binding requires a full-round action.'
        }),
        success: false,
        goodPact: false
      };
    }
    runningState = setDnD35EntityData(runningState, actorId, { ...dndData, actionBudget: cost.budget });
  }

  const chaScore = computeEffectiveAbilityScore(dndData.abilityScores.cha);
  const chaMod = chaScore === null ? 0 : computeAbilityModifier(chaScore);
  const featCheckBonus = resolveTypedModifiers(
    (dndData.statModifiers ?? []).filter((m) => m.targetStat === DND35E_PACT_KEY.PactBindingCheckStat)
  );
  const hasRapidPact =
    options?.rapidPact === true && actorHasFeatOrClassRuleOverride(dndData, sys, DND35E_RULE_KEY.RapidPactMaking);
  const hasExploit =
    options?.exploitAbilityId !== undefined &&
    vestige.grantedAbilities.some((a) => a.abilityId === options.exploitAbilityId) &&
    actorHasFeatOrClassRuleOverride(dndData, sys, DND35E_RULE_KEY.ExploitVestigeBonusSlot);
  const effectiveRushedPenalty = options?.rushed === true && !hasRapidPact ? RUSHED_BINDING_PENALTY : 0;
  const effectiveExploitPenalty = hasExploit ? EXPLOIT_VESTIGE_PENALTY : 0;
  const checkMod = binderInfo.ebl + chaMod + featCheckBonus + effectiveRushedPenalty + effectiveExploitPenalty;
  const roll = rollD20('caster_level_check', checkMod, options?.forcedBindingRoll);
  const autoSucceedPatron =
    actorHasFeatOrClassRuleOverride(dndData, sys, DND35E_RULE_KEY.AutoSucceedPatronBinding) &&
    (dndData.classFeatureChoiceValues?.['patron_vestige'] === vestigeId ||
      dndData.classFeatureChoiceValues?.['favored_vestige'] === vestigeId ||
      actorHasFeatOrClassGrantedTag(dndData, sys, `patron_vestige:${vestigeId}`));
  const goodPact = autoSucceedPatron || roll.total >= vestige.bindingDc;
  const signSuppressed = goodPact && binderInfo.canSuppressSign && options?.suppressSign === true;
  const expiresAtTurn = runningState.globalTurn + Math.max(1, getTurnsPerDay(runningState));
  const entry: DnD35BoundVestigeState = {
    vestigeId,
    boundTurn: runningState.globalTurn,
    expiresAtTurn,
    goodPact,
    signSuppressed,
    disobedienceCount: 0,
    ...(hasExploit && options?.exploitAbilityId ? { exploitedAbilityId: options.exploitAbilityId } : {}),
    ...(options?.isPermanent === true ? { isPermanent: true } : {}),
    ...(options?.augmentations && options.augmentations.length > 0
      ? { activeAugmentations: [...options.augmentations] }
      : {})
  };
  let nextSpellbooks = getDnD35EntityData(runningState, actorId).spellbooksByClass;
  if (hasExploit && goodPact && nextSpellbooks) {
    for (const [clsId, book] of Object.entries(nextSpellbooks)) {
      if (book.castingTradition !== 'arcane') continue;
      const lvlKey = String(Math.max(1, book.maxCastableSpellLevel));
      const curPerDay = book.spellsPerDay[lvlKey] ?? 0;
      nextSpellbooks = {
        ...nextSpellbooks,
        [clsId]: {
          ...book,
          spellsPerDay: { ...book.spellsPerDay, [lvlKey]: curPerDay + 1 }
        }
      };
      break;
    }
  }
  const latest = getDnD35EntityData(runningState, actorId);
  runningState = setDnD35EntityData(runningState, actorId, {
    ...latest,
    ...(nextSpellbooks !== undefined ? { spellbooksByClass: nextSpellbooks } : {}),
    boundVestiges: [...nonTarget, entry]
  });
  runningState = syncVestigeGrantedCompanion(runningState, actorId, vestige, expiresAtTurn, sys);
  runningState = addMessage(
    runningState,
    `Bound ${vestige.name} (${goodPact ? 'Good Pact' : 'Poor Pact'}: ${roll.total} vs DC ${vestige.bindingDc}${signSuppressed ? ', Sign Suppressed' : ''}).`,
    MessageLogCategory.System
  );
  return { state: runningState, success: true, goodPact };
}

/** Toggles physical vestige sign suppression (swift action; requires Good Pact + Suppress Sign). */
export function toggleVestigeSignSuppression(
  state: GameState,
  actorId: EntityId,
  vestigeId: string,
  suppress: boolean
): { readonly state: GameState; readonly success: boolean } {
  const sys = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, actorId);
  const binderInfo = resolveEffectiveBinderLevel(dndData, sys);
  const active = (dndData.boundVestiges ?? []).filter((b) => b.expiresAtTurn > state.globalTurn);
  const target = active.find((b) => b.vestigeId === vestigeId);
  if (!target || !target.goodPact || !binderInfo.canSuppressSign) {
    return { state, success: false };
  }
  let nextBudget = dndData.actionBudget;
  if (nextBudget) {
    const swift = consumeActionCostFromBudget(nextBudget, 'swift');
    if (!swift.allowed) return { state, success: false };
    nextBudget = swift.budget;
  }
  const updated = active.map((b) => (b.vestigeId === vestigeId ? { ...b, signSuppressed: suppress } : b));
  return {
    state: setDnD35EntityData(state, actorId, {
      ...dndData,
      ...(nextBudget ? { actionBudget: nextBudget } : {}),
      boundVestiges: updated
    }),
    success: true
  };
}

/** Records disobeying a Poor-Pact vestige's influence, adding a stacking `-1` penalty on rolls. */
export function recordVestigeDisobedience(state: GameState, actorId: EntityId, vestigeId: string): GameState {
  const dndData = getDnD35EntityData(state, actorId);
  const updated = (dndData.boundVestiges ?? []).map((b) =>
    b.vestigeId === vestigeId && !b.goodPact && b.expiresAtTurn > state.globalTurn
      ? { ...b, disobedienceCount: b.disobedienceCount + 1 }
      : b
  );
  return setDnD35EntityData(state, actorId, { ...dndData, boundVestiges: updated });
}

/** Executes a granted vestige Supernatural/SLA ability, honoring `vestige_cooldown_rounds`. */
export function executeVestigeGrantedAbility(
  state: GameState,
  actorId: EntityId,
  vestigeId: string,
  abilityId: string,
  targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: { readonly forcedSaveRoll?: number | undefined }
): { readonly state: GameState; readonly success: boolean } {
  const sys = getDnD35SystemContent(state.campaign);
  const vestige = sys?.vestiges?.[vestigeId];
  const ability = vestige?.grantedAbilities.find((a) => a.abilityId === abilityId);
  if (!vestige || !ability) return { state, success: false };

  return runValidatedAction({
    state,
    validate: (cleanState) => {
      const dndData = getDnD35EntityData(cleanState, actorId);
      const bound = (dndData.boundVestiges ?? []).find(
        (b) => b.vestigeId === vestigeId && (b.isPermanent === true || b.expiresAtTurn > cleanState.globalTurn)
      );
      if (!bound) return { ok: false, state: cleanState };
      if (bound.suppressedUntilTurn !== undefined && bound.suppressedUntilTurn > cleanState.globalTurn) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Suppressed',
            logMessage: `${ability.name}: ${vestige.name}'s powers are currently suppressed.`
          })
        };
      }
      if (bound.exploitedAbilityId === abilityId) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Exploited',
            logMessage: `${ability.name}: Foregone via Exploit Vestige.`
          })
        };
      }
      if (
        getCapabilityUnit(ability.abilityType).isSuppressedInAntimagic(isEntityInAntimagicZone(cleanState, actorId))
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Antimagic',
            logMessage: `${ability.name}: Suppressed by an Antimagic Field.`
          })
        };
      }
      const cdUntil = bound.cooldownEndsTurnByAbilityId?.[abilityId] ?? 0;
      if (cdUntil > cleanState.globalTurn) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Recharging',
            logMessage: `${ability.name}: Recharges in ${cdUntil - cleanState.globalTurn} round(s).`
          })
        };
      }
      if (dndData.actionBudget) {
        const res = consumeActionCostFromBudget(dndData.actionBudget, ability.actionCost);
        if (!res.allowed) return { ok: false, state: cleanState };
      }
      const actorPos = getComponent(cleanState, actorId, ComponentType.Position) as PositionComponent | undefined;
      const resolvedPos =
        targetPos ?? (actorPos ? { x: actorPos.x, y: actorPos.y, z: actorPos.z ?? 0 } : { x: 0, y: 0, z: 0 });
      if (
        !hasValidDeclarativeMagicTarget({
          state: cleanState,
          casterId: actorId,
          targetScope: ability.targetScope,
          targetPos: resolvedPos,
          areaRadiusFt: ability.areaRadiusFt,
          units: ability.spellEffectUnits
        })
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'No Target',
            logMessage: `${ability.name}: No valid target at destination.`
          })
        };
      }
      return { ok: true, plan: { resolvedPos } };
    },
    execute: (cleanState, plan) => {
      const dndData = getDnD35EntityData(cleanState, actorId);
      const binder = resolveEffectiveBinderLevel(dndData, sys);
      const chaScore = computeEffectiveAbilityScore(dndData.abilityScores.cha);
      const chaMod = chaScore === null ? 0 : computeAbilityModifier(chaScore);
      const dispatched = applyDeclarativeMagicEffects({
        state: cleanState,
        casterId: actorId,
        effectId: `${vestigeId}_${abilityId}`,
        displayName: ability.name,
        level: vestige.level,
        classification: ability.abilityType,
        duration: ability.duration,
        targetPos: plan.resolvedPos,
        targetScope: ability.targetScope,
        areaRadiusFt: ability.areaRadiusFt,
        saveType: ability.saveType,
        saveEffect: ability.saveEffect,
        saveDc: 10 + Math.floor(binder.ebl / 2) + chaMod,
        casterLevel: binder.ebl,
        casterAbilityMod: chaMod,
        allowsSpellResistance: ability.allowsSpellResistance,
        units: ability.spellEffectUnits,
        effectBundle: ability.effectBundle,
        sysContent: sys ?? undefined,
        sourcePathOverride: `${DND35E_PACT_KEY.SourcePathPrefix}${vestigeId}/${abilityId}`,
        ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {})
      });
      return {
        state: dispatched.state,
        success: !dispatched.noValidTarget
      };
    },
    commit: (executedState) => {
      const latest = getDnD35EntityData(executedState, actorId);
      const nextBudget = latest.actionBudget
        ? consumeActionCostFromBudget(latest.actionBudget, ability.actionCost).budget
        : undefined;
      const cdDelta = resolveTypedModifiers(
        (latest.statModifiers ?? []).filter((m) => m.targetStat === DND35E_PACT_KEY.PactCooldownStat)
      );
      const effCd =
        ability.cooldownRounds > 0 ? Math.max(MIN_VESTIGE_COOLDOWN_WHEN_SET, ability.cooldownRounds + cdDelta) : 0;
      const updatedVestiges =
        effCd > 0
          ? (latest.boundVestiges ?? []).map((b) =>
              b.vestigeId === vestigeId
                ? {
                    ...b,
                    cooldownEndsTurnByAbilityId: {
                      ...(b.cooldownEndsTurnByAbilityId ?? {}),
                      [abilityId]: executedState.globalTurn + effCd
                    }
                  }
                : b
            )
          : latest.boundVestiges;
      return setDnD35EntityData(executedState, actorId, {
        ...latest,
        ...(nextBudget !== undefined ? { actionBudget: nextBudget } : {}),
        ...(updatedVestiges !== undefined ? { boundVestiges: updatedVestiges } : {})
      });
    }
  });
}

/**
 * Temporarily suppresses all passive and active powers of a bound vestige for `durationRounds`
 * (e.g., *Anima Mage* *Vestige Metamagic*, Tome of Magic p. 51). If `vestigeId` is omitted,
 * suppresses the first active unsuppressed bound vestige.
 */
export function suppressBoundVestige(
  state: GameState,
  actorId: EntityId,
  durationRounds: number,
  vestigeId?: string
): { readonly state: GameState; readonly success: boolean; readonly suppressedVestigeId?: string | undefined } {
  if (durationRounds <= 0) return { state, success: false };
  const dndData = getDnD35EntityData(state, actorId);
  const boundList = dndData.boundVestiges ?? [];
  const targetIdx = boundList.findIndex(
    (b) =>
      (b.isPermanent === true || b.expiresAtTurn > state.globalTurn) &&
      (b.suppressedUntilTurn === undefined || b.suppressedUntilTurn <= state.globalTurn) &&
      (vestigeId === undefined || b.vestigeId === vestigeId)
  );
  if (targetIdx < 0) return { state, success: false };
  const target = boundList[targetIdx]!;
  const updated = [...boundList];
  updated[targetIdx] = { ...target, suppressedUntilTurn: state.globalTurn + durationRounds };
  return {
    state: setDnD35EntityData(state, actorId, { ...dndData, boundVestiges: updated }),
    success: true,
    suppressedVestigeId: target.vestigeId
  };
}

/**
 * Attempts to expel a non-permanent bound vestige early (*Expel Vestige* feat, Tome of Magic p. 73).
 * Uses strict Validate → Execute → Commit (`AGENTS.md` Rule #22).
 */
export function expelBoundVestige(
  state: GameState,
  actorId: EntityId,
  vestigeId: string,
  options?: { readonly forcedBindingRoll?: number | undefined }
): { readonly state: GameState; readonly success: boolean; readonly expelled: boolean } {
  const sys = getDnD35SystemContent(state.campaign);
  const vestige = sys?.vestiges?.[vestigeId];
  if (!vestige) return { state, success: false, expelled: false };

  const dndData = getDnD35EntityData(state, actorId);
  const bound = (dndData.boundVestiges ?? []).find(
    (b) => b.vestigeId === vestigeId && (b.isPermanent === true || b.expiresAtTurn > state.globalTurn)
  );
  if (!bound || bound.isPermanent === true) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: bound?.isPermanent ? 'Permanent Bond' : 'Not Bound',
        logMessage: bound?.isPermanent
          ? `${vestige.name} is permanently bound and cannot be expelled.`
          : `${vestige.name} is not currently bound.`
      }),
      success: false,
      expelled: false
    };
  }

  const binderInfo = resolveEffectiveBinderLevel(dndData, sys);
  const chaScore = computeEffectiveAbilityScore(dndData.abilityScores.cha);
  const chaMod = chaScore === null ? 0 : computeAbilityModifier(chaScore);
  const featCheckBonus = resolveTypedModifiers(
    (dndData.statModifiers ?? []).filter((m) => m.targetStat === DND35E_PACT_KEY.PactBindingCheckStat)
  );
  const roll = rollD20('caster_level_check', binderInfo.ebl + chaMod + featCheckBonus, options?.forcedBindingRoll);
  const expelled = roll.total >= vestige.bindingDc;
  if (!expelled) {
    return {
      state: addMessage(
        state,
        `Failed to expel ${vestige.name} (${roll.total} vs DC ${vestige.bindingDc}).`,
        MessageLogCategory.System
      ),
      success: true,
      expelled: false
    };
  }
  const remaining = (dndData.boundVestiges ?? []).filter((b) => b.vestigeId !== vestigeId);
  return {
    state: addMessage(
      setDnD35EntityData(state, actorId, { ...dndData, boundVestiges: remaining }),
      `Expelled ${vestige.name} (${roll.total} vs DC ${vestige.bindingDc}).`,
      MessageLogCategory.System
    ),
    success: true,
    expelled: true
  };
}
