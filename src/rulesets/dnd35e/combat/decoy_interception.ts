/**
 * @file Canonical Tier 2 SPOC for illusory decoy pool attack interception (*Mirror Image*,
 * *Gift of the Spider Queen*, *Mislead*, *Project Image* — PHB p. 254).
 * Shared uniformly by melee, ranged, and ray/touch spell strikes.
 */

import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { rng } from '../../../core/rng.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_GAZE_DEFENSE_KEY,
  DND35E_RULE_KEY,
  DND35E_STATUS_TAG,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import { resolveActorEffectiveSensoryProfile } from '../spatial/sense_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';

/** Base AC of an illusory figment decoy before adding caster Dex and size modifiers (PHB p. 254). */
const DECOY_BASE_AC = 10;

/** Natural d20 value that automatically misses an attack roll (PHB p. 140). */
const NATURAL_ONE_AUTO_MISS = 1;

/** Roll value representing the real defender in the uniform `[1, 1 + N]` target selection pool. */
const REAL_DEFENDER_ROLL_VALUE = 1;

/** Parameters for evaluating incoming attack interception against a defender's active illusory decoy pool. */
export interface DecoyInterceptionParams {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly attackTotal: number;
  readonly naturalAttackRoll?: number | undefined;
  readonly autoHit?: boolean | undefined;
  readonly attackerEval?: DnD35EntityDAGResult | null | undefined;
  readonly defenderEval?: DnD35EntityDAGResult | null | undefined;
  readonly attackerSelfTags?: ReadonlyArray<string> | undefined;
  readonly defenderSelfTags?: ReadonlyArray<string> | undefined;
  readonly attackerBlindsightActive?: boolean | undefined;
  readonly forcedDecoyRoll?: number | undefined;
}

/** Result of evaluating an incoming attack against a defender's active illusory decoy pool. */
export interface DecoyInterceptionResult {
  readonly state: GameState;
  readonly intercepted: boolean;
  readonly decoyDestroyed: boolean;
  readonly remainingDecoys?: number | undefined;
  readonly logMessage?: string | undefined;
}

function hasRuleOverrideTrue(evalResult: DnD35EntityDAGResult | null | undefined, ruleKey: string): boolean {
  return evalResult?.ruleOverrides?.some((r) => r.ruleKey === ruleKey && r.value === true) ?? false;
}

function canAttackerBypassVisualDecoys(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly attackerEval: DnD35EntityDAGResult | null;
  readonly defenderEval: DnD35EntityDAGResult | null;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerBlindsightActive?: boolean | undefined;
}): boolean {
  const {
    state,
    attackerId,
    defenderId,
    attackerEval,
    defenderEval,
    attackerSelfTags,
    defenderSelfTags,
    attackerBlindsightActive
  } = params;

  if (attackerBlindsightActive === true) return true;
  if (hasRuleOverrideTrue(attackerEval, DND35E_RULE_KEY.PierceMagicalConcealment)) return true;

  const attackerBlinded =
    attackerSelfTags.includes(DND35E_STATUS_TAG.ConditionBlinded) ||
    attackerSelfTags.includes(DND35E_GAZE_DEFENSE_KEY.TagEyesClosed) ||
    (attackerEval?.dndData.conditions.includes('blinded') ?? false);
  if (attackerBlinded) return true;

  const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const defenderPos = getComponent(state, defenderId, ComponentType.Position) as PositionComponent | undefined;
  const distanceFt =
    attackerPos && defenderPos
      ? measureFootprintToFootprintDistanceFt(
          attackerPos.x,
          attackerPos.y,
          attackerPos.footprintWidth ?? 1,
          attackerPos.footprintHeight ?? 1,
          defenderPos.x,
          defenderPos.y,
          defenderPos.footprintWidth ?? 1,
          defenderPos.footprintHeight ?? 1
        )
      : 0;

  const attackerSenses = resolveActorEffectiveSensoryProfile(state, attackerId, attackerEval);
  const trueSeeingRangeFt = attackerSenses.trueSeeingRangeFt ?? 0;
  const hasTrueSeeing =
    (trueSeeingRangeFt > 0 && distanceFt <= trueSeeingRangeFt) ||
    attackerSelfTags.includes(DND35E_STATUS_TAG.SenseTrueSeeing) ||
    attackerSelfTags.includes(DND35E_TRAIT_TAG.TrueSeeing);
  if (hasTrueSeeing) return true;

  if (attackerSenses.blindsightRangeFt > 0 && distanceFt <= attackerSenses.blindsightRangeFt) {
    return true;
  }

  // PHB p. 254: If the defender is invisible and the attacker cannot see invisibility, visual figments cannot fool them.
  const defenderInvisible =
    defenderSelfTags.includes(DND35E_TRAIT_TAG.Invisible) ||
    defenderSelfTags.includes(DND35E_STATUS_TAG.ConditionInvisible) ||
    defenderSelfTags.includes(DND35E_STATUS_TAG.Invisible) ||
    hasRuleOverrideTrue(defenderEval, DND35E_RULE_KEY.Invisible);
  const defenderInvisibilitySuppressed =
    hasRuleOverrideTrue(defenderEval, DND35E_RULE_KEY.SuppressTargetInvisibility) ||
    hasRuleOverrideTrue(defenderEval, DND35E_RULE_KEY.NegateInvisibilityConcealment);
  const attackerSeesInvisibility = attackerSenses.seeInvisibility === true;
  const defenderUnseenByAttacker = defenderInvisible && !defenderInvisibilitySuppressed && !attackerSeesInvisibility;
  return defenderUnseenByAttacker;
}

/**
 * Resolves whether an incoming targeted attack (melee, ranged, or ray/touch spell strike)
 * strikes one of `defenderId`'s active illusory decoys (`decoyPool`) instead of the real defender.
 *
 * When a decoy is targeted and `attackTotal >= decoyAc` (or `autoHit === true`), decrements
 * `remainingDecoys` (removing the status effect and revoking `sourcePath` modifiers when depleted).
 *
 * @param params Structured interception parameters.
 * @returns Updated `GameState`, interception flag, destruction flag, and remaining decoy count.
 */
export function resolveIncomingDecoyInterception(params: DecoyInterceptionParams): DecoyInterceptionResult {
  const { state, attackerId, defenderId } = params;
  const statusComp = getComponent(state, defenderId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) {
    return { state, intercepted: false, decoyDestroyed: false };
  }

  const suspended = collectSuspendedStatusSets(statusComp.activeEffects);
  const decoyEffectIndex = statusComp.activeEffects.findIndex((eff) => {
    if (eff.duration <= 0 && eff.isPermanent !== true) return false;
    if (!eff.decoyPool || eff.decoyPool.remainingDecoys <= 0) return false;
    const statusDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
    return !isStatusEffectSuspended(eff, statusDef, suspended);
  });

  if (decoyEffectIndex < 0) {
    return { state, intercepted: false, decoyDestroyed: false };
  }

  const decoyEffect = statusComp.activeEffects[decoyEffectIndex]!;
  const decoyPool = decoyEffect.decoyPool!;

  const attackerEval: DnD35EntityDAGResult | null =
    params.attackerEval !== undefined ? params.attackerEval : (evaluateDnD35eEntityDAG(state, attackerId) ?? null);
  const defenderEval: DnD35EntityDAGResult | null =
    params.defenderEval !== undefined ? params.defenderEval : (evaluateDnD35eEntityDAG(state, defenderId) ?? null);
  const attackerSelfTags = params.attackerSelfTags ?? attackerEval?.selfTags ?? [];
  const defenderSelfTags = params.defenderSelfTags ?? defenderEval?.selfTags ?? [];

  if (
    decoyPool.piercedByVisualSight &&
    canAttackerBypassVisualDecoys({
      state,
      attackerId,
      defenderId,
      attackerEval,
      defenderEval,
      attackerSelfTags,
      defenderSelfTags,
      attackerBlindsightActive: params.attackerBlindsightActive
    })
  ) {
    return { state, intercepted: false, decoyDestroyed: false };
  }

  const totalTargets = 1 + decoyPool.remainingDecoys;
  const targetRoll = params.forcedDecoyRoll ?? 1 + Math.floor(rng.getUniform() * totalTargets);
  if (targetRoll <= REAL_DEFENDER_ROLL_VALUE) {
    return {
      state,
      intercepted: false,
      decoyDestroyed: false,
      remainingDecoys: decoyPool.remainingDecoys
    };
  }

  const dexMod = defenderEval?.dagResult.effectiveAbilityModifiers.dex ?? 0;
  const effectiveSize = defenderEval?.dagResult.effectiveSize ?? defenderEval?.dndData.sizeCategory ?? 'medium';
  const sizeAcMod = SIZE_METRICS[effectiveSize].attackAndAcModifier;
  const decoyAc = DECOY_BASE_AC + dexMod + sizeAcMod;

  const isNaturalOneMiss = params.autoHit !== true && params.naturalAttackRoll === NATURAL_ONE_AUTO_MISS;
  const decoyDestroyed = !isNaturalOneMiss && (params.autoHit === true || params.attackTotal >= decoyAc);

  let nextState = state;
  let nextRemaining = decoyPool.remainingDecoys;
  const defenderName = resolveEntityDisplayName(state, defenderId, 'Target');
  const effectLabel = decoyEffect.displayName ?? decoyEffect.effectId;

  if (decoyDestroyed) {
    nextRemaining = Math.max(0, decoyPool.remainingDecoys - 1);
    if (nextRemaining <= 0) {
      const surviving: ActiveStatusEffect[] = statusComp.activeEffects.filter((_, idx) => idx !== decoyEffectIndex);
      nextState =
        surviving.length === 0
          ? removeComponent(nextState, defenderId, ComponentType.StatusEffects)
          : addComponent(nextState, defenderId, { ...statusComp, activeEffects: surviving });
      if (decoyEffect.sourcePath) {
        const defenderDnd = getDnD35EntityData(nextState, defenderId);
        const cleanedMods = revokeModifiersByPathPrefix(defenderDnd.statModifiers ?? [], decoyEffect.sourcePath);
        nextState = setDnD35EntityData(nextState, defenderId, {
          ...defenderDnd,
          statModifiers: cleanedMods
        });
      }
    } else {
      const updatedEffects: ActiveStatusEffect[] = statusComp.activeEffects.map((eff, idx) =>
        idx === decoyEffectIndex
          ? {
              ...eff,
              decoyPool: {
                ...decoyPool,
                remainingDecoys: nextRemaining
              }
            }
          : eff
      );
      nextState = addComponent(nextState, defenderId, { ...statusComp, activeEffects: updatedEffects });
    }
  }

  const imageNoun = nextRemaining === 1 ? 'image' : 'images';
  const logMessage = decoyDestroyed
    ? `Attack strikes an illusory decoy of ${defenderName} (${effectLabel}, AC ${decoyAc}) and destroys it (${nextRemaining} ${imageNoun} remaining)!`
    : `Attack targets an illusory decoy of ${defenderName} (${effectLabel}, AC ${decoyAc}) and misses (${nextRemaining} ${imageNoun} remaining)!`;

  nextState = addMessage(nextState, logMessage, MessageLogCategory.CombatMiss);

  return {
    state: nextState,
    intercepted: true,
    decoyDestroyed,
    remainingDecoys: nextRemaining,
    logMessage
  };
}
