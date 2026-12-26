/**
 * @file Pure Tier 2 environmental cold/heat exposure resolver (SRD DMG p. 302–303).
 * Evaluates live voxel temperature via `getTemperatureAt`, applies hourly Fortitude saves
 * with escalating DC (`15 + priorChecks`), nonlethal damage (cold `1d6`, heat `1d4`),
 * `fatigued` escalation, `endure_elements` protection (`-45°C` to `60°C`), and energy
 * immunity/resistance exemptions.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getTemperatureAt } from '../../../map/map_accessor.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type FighterComponent, type PositionComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { applyConditionWithEscalation } from '../combat/condition_registry.ts';
import { resolveEffectiveEnergyResistance } from '../combat/invariant_scaling.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import {
  DND35E_CONDITION_ID,
  DND35E_IMMUNITY_KEY,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Ambient cold exposure threshold in Celsius (~40°F, DMG p. 302). */
export const ENV_COLD_THRESHOLD_C = 4;

/** Ambient heat exposure threshold in Celsius (~90°F, DMG p. 303). */
export const ENV_HEAT_THRESHOLD_C = 32;

/** Lower comfortable bound for *Endure Elements* in Celsius (~-50°F, PHB p. 226). */
export const ENV_ENDURE_ELEMENTS_MIN_C = -45;

/** Upper comfortable bound for *Endure Elements* in Celsius (~140°F, PHB p. 226). */
export const ENV_ENDURE_ELEMENTS_MAX_C = 60;

/** Starting Fortitude save DC for environmental cold/heat exposure (DMG p. 302–303). */
export const ENV_EXPOSURE_BASE_DC = 15;

/** Nonlethal damage dice dealt on failed cold exposure Fortitude save. */
const ENV_COLD_NONLETHAL_DICE = '1d6';

/** Nonlethal damage dice dealt on failed heat exposure Fortitude save. */
const ENV_HEAT_NONLETHAL_DICE = '1d4';

/** Canonical semantic effect tags emitted for cold exposure saves. */
const COLD_EXPOSURE_EFFECT_TAGS: ReadonlyArray<string> = ['env:cold', 'cold', 'nonlethal'];

/** Canonical semantic effect tags emitted for heat exposure saves. */
const HEAT_EXPOSURE_EFFECT_TAGS: ReadonlyArray<string> = ['env:heat', 'heat', 'nonlethal'];

/** Result of evaluating hourly environmental cold/heat exposure for one actor. */
export interface EnvironmentalExposureResult {
  readonly state: GameState;
  /** True when the actor remained in an unprotected harsh cold/heat environment (suppresses hourly nonlethal healing). */
  readonly inHarshEnvironment: boolean;
}

function clearEnvironmentalExposure(state: GameState, entityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, entityId);
  if (dndData.environmentalExposure === undefined) return state;
  const { environmentalExposure: _cleared, ...withoutExposure } = dndData;
  return setDnD35EntityData(state, entityId, withoutExposure);
}

/**
 * Evaluates hourly environmental cold/heat exposure for `entityId` at its current tile temperature.
 * Fast-paths any cell within `[4°C, 32°C]` with zero RNG or DAG evaluation cost.
 *
 * @param state Current immutable GameState.
 * @param entityId Living actor entity to evaluate.
 * @param hoursElapsed Positive count of whole game hours elapsed.
 * @returns Updated GameState and whether the actor is exposed to unprotected harsh weather.
 */
export function processActorEnvironmentalTemperatureExposure(
  state: GameState,
  entityId: EntityId,
  hoursElapsed: number
): EnvironmentalExposureResult {
  if (hoursElapsed <= 0) {
    return { state, inHarshEnvironment: false };
  }
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) {
    return { state, inHarshEnvironment: false };
  }

  const tempC = getTemperatureAt(state.map, pos.x, pos.y, pos.z ?? 0);
  const kind: 'cold' | 'heat' | undefined =
    tempC < ENV_COLD_THRESHOLD_C ? 'cold' : tempC > ENV_HEAT_THRESHOLD_C ? 'heat' : undefined;

  if (kind === undefined) {
    return { state: clearEnvironmentalExposure(state, entityId), inHarshEnvironment: false };
  }

  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const initialDnd = getDnD35EntityData(state, entityId);
  if (!fighter || fighter.hp <= 0 || initialDnd.abilityScores?.con?.base === null) {
    return { state, inHarshEnvironment: false };
  }

  const dag = evaluateDnD35eEntityDAG(state, entityId);
  if (!dag || dag.dagResult.abilityBreakdowns?.con?.effectiveScore === null) {
    return { state, inHarshEnvironment: false };
  }

  const hasEnvironmentalAdapted = dag.selfTags.includes(DND35E_TRAIT_TAG.EnvironmentalAdapted);
  if (hasEnvironmentalAdapted) {
    return { state: clearEnvironmentalExposure(state, entityId), inHarshEnvironment: false };
  }

  const hasEndureElements =
    dag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ImmuneEnvironmentalHeatCold && r.value === true) ??
    false;
  if (hasEndureElements && tempC >= ENV_ENDURE_ELEMENTS_MIN_C && tempC <= ENV_ENDURE_ELEMENTS_MAX_C) {
    return { state: clearEnvironmentalExposure(state, entityId), inHarshEnvironment: false };
  }

  const energyKey = kind === 'cold' ? 'cold' : 'fire';
  if (hasActorImmunity(dag.dndData.immunities, dag.selfTags, energyKey)) {
    return { state: clearEnvironmentalExposure(state, entityId), inHarshEnvironment: false };
  }

  const sysContent = getDnD35SystemContent(state.campaign);
  const effectTags = kind === 'cold' ? COLD_EXPOSURE_EFFECT_TAGS : HEAT_EXPOSURE_EFFECT_TAGS;
  const damageDice = kind === 'cold' ? ENV_COLD_NONLETHAL_DICE : ENV_HEAT_NONLETHAL_DICE;
  const energyResistance =
    resolveEffectiveEnergyResistance(dag.dndData, dag.statModifiers, dag.selfTags)[energyKey] ?? 0;
  const immuneNonlethal = hasActorImmunity(dag.dndData.immunities, dag.selfTags, DND35E_IMMUNITY_KEY.Nonlethal);
  const immuneFatigue = hasActorImmunity(dag.dndData.immunities, dag.selfTags, DND35E_IMMUNITY_KEY.Fatigue);

  let runningState = state;
  const actorName = resolveEntityDisplayName(runningState, entityId, `Actor #${entityId}`);

  for (let h = 0; h < hoursElapsed; h++) {
    const preDnd = getDnD35EntityData(runningState, entityId);
    const priorChecks = preDnd.environmentalExposure?.kind === kind ? preDnd.environmentalExposure.checks : 0;
    const dc = ENV_EXPOSURE_BASE_DC + priorChecks;

    const saveRes = resolveActorSavingThrow({
      state: runningState,
      entityId,
      saveType: 'fort',
      saveModifier: dag.dagResult.saves.fort,
      dc,
      saveEffect: 'negates',
      effectTags
    });
    runningState = saveRes.state;

    const postDnd = getDnD35EntityData(runningState, entityId);
    const nextExposure = { kind, checks: priorChecks + 1 } as const;

    if (saveRes.success) {
      runningState = setDnD35EntityData(runningState, entityId, {
        ...postDnd,
        environmentalExposure: nextExposure
      });
      continue;
    }

    const rawDamage = evaluateDiceExpression(damageDice).total;
    const mitigatedDamage = immuneNonlethal ? 0 : Math.max(0, rawDamage - energyResistance);
    const nextNonlethal = postDnd.nonlethalDamage + mitigatedDamage;
    const nextConditions =
      mitigatedDamage > 0 && !immuneFatigue
        ? applyConditionWithEscalation(postDnd.conditions, DND35E_CONDITION_ID.Fatigued, sysContent?.conditionEffects)
        : postDnd.conditions;

    runningState = setDnD35EntityData(runningState, entityId, {
      ...postDnd,
      nonlethalDamage: nextNonlethal,
      conditions: nextConditions,
      environmentalExposure: nextExposure
    });

    if (mitigatedDamage > 0) {
      runningState = addMessage(
        runningState,
        `${actorName} suffers ${mitigatedDamage} nonlethal damage from severe ${kind} exposure (Fort ${saveRes.total} vs DC ${dc})!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  return { state: runningState, inHarshEnvironment: true };
}
