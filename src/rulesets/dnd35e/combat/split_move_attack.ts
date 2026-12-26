/**
 * @file Split-Move Attack Eligibility SPOC (`Spring Attack`, `Shot on the Run`, `Ride-By Attack`, `Flyby Attack`).
 * Unifies rule-override gating, total movement budget validation, and attacked-target AoO immunity
 * across melee, ranged, mounted-charge, and flying split-move attack feats.
 */

import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import type { DnD35RuleOverrideEntry } from '../types/system/effect_system.types.ts';

/** Supported D&D 3.5e split-move attack modalities. */
export type SplitMoveAttackModality = 'melee' | 'ranged' | 'mounted_charge' | 'fly';

/** Result returned by {@link evaluateSplitMoveAttackEligibility} and {@link resolveSplitMoveAttackEligibility}. */
export interface SplitMoveAttackEligibilityResult {
  readonly allowed: boolean;
  readonly modality: SplitMoveAttackModality;
  readonly totalDistanceFt: number;
  readonly remainingMoveFt: number;
  readonly provokesAoOFromTarget: boolean;
  readonly provokesAoOFromOthers: boolean;
  readonly requiredRuleKey: string;
  readonly reason?: string | undefined;
}

const RULE_KEY_BY_MODALITY: Readonly<Record<SplitMoveAttackModality, string>> = {
  melee: DND35E_RULE_KEY.SpringAttackSplitMove,
  ranged: DND35E_RULE_KEY.ShotOnTheRunSplitMove,
  mounted_charge: DND35E_RULE_KEY.RideByAttackCharge,
  fly: DND35E_RULE_KEY.FlybySplitMoveStandard
};

const LABEL_BY_MODALITY: Readonly<Record<SplitMoveAttackModality, string>> = {
  melee: 'Spring Attack (spring_attack_split_move)',
  ranged: 'Shot on the Run (shot_on_the_run_split_move)',
  mounted_charge: 'Ride-By Attack (ride_by_attack_charge)',
  fly: 'Flyby Attack (flyby_split_move_standard)'
};

function hasMatchingRuleOverride(
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>,
  ruleKey: string,
  selfTags: ReadonlyArray<string>
): boolean {
  return ruleOverrides.some(
    (entry) =>
      entry.ruleKey === ruleKey &&
      entry.value === true &&
      (!entry.condition || matchesEntityTagCondition(entry.condition, undefined, undefined, selfTags))
  );
}

/**
 * Pure split-move attack evaluator checking rule overrides, condition tags, speed budget,
 * and whether the attacked target's AoO is suppressed.
 */
export function evaluateSplitMoveAttackEligibility(params: {
  readonly modality: SplitMoveAttackModality;
  readonly ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>;
  readonly selfTags: ReadonlyArray<string>;
  readonly movedBeforeFt: number;
  readonly moveAfterFt: number;
  readonly maxSpeedFt: number;
  readonly isMounted?: boolean | undefined;
}): SplitMoveAttackEligibilityResult {
  const requiredRuleKey = RULE_KEY_BY_MODALITY[params.modality];
  const featureLabel = LABEL_BY_MODALITY[params.modality];
  const preFt = Math.max(0, params.movedBeforeFt);
  const postFt = Math.max(0, params.moveAfterFt);
  const totalDistanceFt = preFt + postFt;
  const maxFt = Math.max(0, params.maxSpeedFt);
  const remainingMoveFt = Math.max(0, maxFt - totalDistanceFt);

  if (maxFt <= 0) {
    return {
      allowed: false,
      modality: params.modality,
      totalDistanceFt,
      remainingMoveFt: 0,
      provokesAoOFromTarget: true,
      provokesAoOFromOthers: true,
      requiredRuleKey,
      reason: `No available movement speed for ${featureLabel}.`
    };
  }

  if (params.modality === 'mounted_charge' && params.isMounted === false) {
    return {
      allowed: false,
      modality: params.modality,
      totalDistanceFt,
      remainingMoveFt,
      provokesAoOFromTarget: true,
      provokesAoOFromOthers: true,
      requiredRuleKey,
      reason: 'Ride-By Attack requires an active mount.'
    };
  }

  const hasFeature = hasMatchingRuleOverride(params.ruleOverrides, requiredRuleKey, params.selfTags);
  if (!hasFeature) {
    return {
      allowed: false,
      modality: params.modality,
      totalDistanceFt,
      remainingMoveFt,
      provokesAoOFromTarget: true,
      provokesAoOFromOthers: true,
      requiredRuleKey,
      reason: `Requires ${featureLabel}.`
    };
  }

  if (totalDistanceFt > maxFt) {
    return {
      allowed: false,
      modality: params.modality,
      totalDistanceFt,
      remainingMoveFt: 0,
      provokesAoOFromTarget: true,
      provokesAoOFromOthers: true,
      requiredRuleKey,
      reason: `Total split movement (${totalDistanceFt} ft) exceeds speed limit (${maxFt} ft).`
    };
  }

  let provokesAoOFromTarget: boolean;
  switch (params.modality) {
    case 'melee':
    case 'ranged':
    case 'mounted_charge':
      // Spring Attack, Shot on the Run, and Ride-By Attack explicitly prevent movement AoOs from the target of the attack.
      provokesAoOFromTarget = false;
      break;
    case 'fly':
      // Flyby Attack lets a creature split movement around a standard action, but still provokes AoOs normally.
      provokesAoOFromTarget = true;
      break;
    default:
      return assertNever(params.modality);
  }

  return {
    allowed: true,
    modality: params.modality,
    totalDistanceFt,
    remainingMoveFt,
    provokesAoOFromTarget,
    provokesAoOFromOthers: true,
    requiredRuleKey
  };
}

/**
 * Live-state SPOC resolving whether `actorId` can split movement before and after an attack
 * (Spring Attack, Shot on the Run, Ride-By Attack, or Flyby Attack).
 */
export function resolveSplitMoveAttackEligibility(
  state: Readonly<GameState>,
  actorId: EntityId,
  params: {
    readonly modality: SplitMoveAttackModality;
    readonly movedBeforeFt: number;
    readonly moveAfterFt: number;
    readonly maxSpeedFt: number;
    readonly isMounted?: boolean | undefined;
  }
): SplitMoveAttackEligibilityResult {
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  if (!dag) {
    return {
      allowed: false,
      modality: params.modality,
      totalDistanceFt: 0,
      remainingMoveFt: 0,
      provokesAoOFromTarget: true,
      provokesAoOFromOthers: true,
      requiredRuleKey: RULE_KEY_BY_MODALITY[params.modality],
      reason: 'Actor has no D&D 3.5e entity data.'
    };
  }

  return evaluateSplitMoveAttackEligibility({
    modality: params.modality,
    ruleOverrides: dag.ruleOverrides ?? [],
    selfTags: dag.selfTags,
    movedBeforeFt: params.movedBeforeFt,
    moveAfterFt: params.moveAfterFt,
    maxSpeedFt: params.maxSpeedFt,
    isMounted: params.isMounted ?? dag.selfTags.includes('mounted:true')
  });
}
