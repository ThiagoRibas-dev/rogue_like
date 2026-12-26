import { rollD20 } from '../math/dice.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers.ts';
import { resolveOpposedCheck } from '../skills.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import {
  applyConditionWithEscalation,
  buildConditionStatModifiers,
  summarizeConditionEffects
} from './condition_registry.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import type { CreatureSizeCategory, OnHitRiderDescriptor, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35RuleOverrideEntry } from '../types/dnd35e_system.types.ts';

export { applyConditionWithEscalation, buildConditionStatModifiers, summarizeConditionEffects };

/** Resolved declarative maneuver behavior overrides projected from actor `ruleOverrides`. */
export interface ResolvedManeuverRuleOverrides {
  readonly provokesAoO: boolean;
  readonly canBeCountered: boolean;
  readonly actionCost: 'standard' | 'move';
  readonly targetCanAvoid: boolean;
  readonly grantsFreeFollowupAttackOnSuccess: boolean;
  readonly canUseAwesomeBlow: boolean;
}

const NO_AOO_RULE_BY_MANEUVER: Readonly<Record<CombatManeuverType, string | undefined>> = {
  bull_rush: DND35E_RULE_KEY.BullRushNoAoo,
  grapple: DND35E_RULE_KEY.GrappleNoAoo,
  disarm: DND35E_RULE_KEY.DisarmNoAoo,
  sunder: DND35E_RULE_KEY.SunderNoAoo,
  trip: DND35E_RULE_KEY.TripNoAoo,
  overrun: undefined,
  feint: undefined
};

/** Projects declarative `RuleOverride` entries into concrete maneuver flags (SPOC replacing inline checks). */
export function resolveManeuverRuleOverrides(
  maneuver: CombatManeuverType,
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> | undefined
): ResolvedManeuverRuleOverrides {
  const hasRule = (key: string | undefined): boolean =>
    key !== undefined && (ruleOverrides ?? []).some((r) => r.ruleKey === key && r.value === true);

  const noAooKey = NO_AOO_RULE_BY_MANEUVER[maneuver];
  return {
    provokesAoO: !hasRule(noAooKey),
    canBeCountered: maneuver === 'disarm' ? !hasRule(DND35E_RULE_KEY.DisarmNoCounter) : true,
    actionCost: maneuver === 'feint' && hasRule(DND35E_RULE_KEY.FeintAsMoveAction) ? 'move' : 'standard',
    targetCanAvoid:
      maneuver === 'overrun'
        ? !hasRule(DND35E_RULE_KEY.OverrunTargetCannotAvoid) && !hasRule(DND35E_RULE_KEY.MountedTrampleOverrun)
        : true,
    grantsFreeFollowupAttackOnSuccess: maneuver === 'trip' && hasRule(DND35E_RULE_KEY.TripFollowupMeleeAttack),
    canUseAwesomeBlow: hasRule(DND35E_RULE_KEY.AwesomeBlowManeuver)
  };
}

/** Resolves the Monster Manual Awesome Blow special attack (knockback 10 ft + prone on Reflex save failure). */
export function resolveAwesomeBlowManeuver(params: {
  readonly attackerSize: CreatureSizeCategory;
  readonly defenderSize: CreatureSizeCategory;
  readonly attackHits: boolean;
  readonly damageDealt: number;
  readonly forcedReflexRoll?: number | undefined;
  readonly defenderReflexBonus: number;
  readonly ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> | undefined;
}): {
  readonly allowed: boolean;
  readonly knockedBackFt: number;
  readonly knockedProne: boolean;
  readonly reflexSaveDc: number;
  readonly reflexSaveTotal: number;
} {
  const overrides = resolveManeuverRuleOverrides('bull_rush', params.ruleOverrides);
  const attackerRank = SIZE_METRICS[params.attackerSize].rankIndex;
  const defenderRank = SIZE_METRICS[params.defenderSize].rankIndex;
  if (!overrides.canUseAwesomeBlow || defenderRank >= attackerRank) {
    return { allowed: false, knockedBackFt: 0, knockedProne: false, reflexSaveDc: 0, reflexSaveTotal: 0 };
  }
  const reflexSaveDc = Math.max(0, params.damageDealt);
  if (!params.attackHits) {
    return { allowed: true, knockedBackFt: 0, knockedProne: false, reflexSaveDc, reflexSaveTotal: 0 };
  }
  const saveRes = rollD20('save', params.defenderReflexBonus, params.forcedReflexRoll);
  const reflexSaveTotal = saveRes.total;
  const failed = reflexSaveTotal < reflexSaveDc;
  return {
    allowed: true,
    knockedBackFt: failed ? 10 : 0,
    knockedProne: failed,
    reflexSaveDc,
    reflexSaveTotal
  };
}

/** Single-limb grapple penalty (`-20`) allowing a monster with Improved Grab to not be considered grappled itself. */
export const SINGLE_LIMB_IMPROVED_GRAB_PENALTY = -20;

/** Canonical D&D 3.5e special combat maneuver types. */
export type CombatManeuverType = 'trip' | 'bull_rush' | 'disarm' | 'sunder' | 'overrun' | 'grapple' | 'feint';

/**
 * Declarative rule overrides parameterizing combat maneuver resolution.
 */
export interface ManeuverRuleOverrides {
  readonly provokesAoO?: boolean | undefined;
  readonly opposedBonus?: number | undefined;
  readonly grantsFreeFollowupAttackOnSuccess?: boolean | undefined;
  readonly bypassesTouchAttack?: boolean | undefined;
  readonly canBeCounterTripped?: boolean | undefined;
}

/** Input parameters for the 4-step special combat maneuver pipeline. */
export interface CombatManeuverParams {
  readonly maneuver: CombatManeuverType;
  readonly attackerSize: CreatureSizeCategory;
  readonly defenderSize: CreatureSizeCategory;
  readonly attackerBab: number;
  readonly defenderBab: number;
  readonly attackerStrMod: number;
  readonly defenderStrOrDexMod: number;
  readonly attackerTouchAttackBonus: number;
  readonly defenderTouchAC: number;
  readonly hasImprovedManeuverFeat?: boolean | undefined;
  readonly singleLimbImprovedGrab?: boolean | undefined;
  readonly defenderStabilityBonus?: number | undefined;
  readonly AoODamageDealtToAttacker?: number | undefined;
  readonly forcedTouchRoll?: number | undefined;
  readonly forcedOpposedRolls?: { readonly rollA: number; readonly rollB: number } | undefined;
  readonly overrides?: ManeuverRuleOverrides | undefined;
  readonly attackerStatModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly defenderStatModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly attackerSelfTags?: ReadonlyArray<string> | undefined;
  readonly defenderSelfTags?: ReadonlyArray<string> | undefined;
  readonly attackerRuleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry> | undefined;
}

/**
 * Resolves typed `StatModifier` bonuses targeting a specific combat maneuver (e.g. `'grapple'`
 * from *Grip of Iron* or `'trip'`/`'bull_rush'` from tactical buffs).
 *
 * @param maneuver Combat maneuver identifier.
 * @param statModifiers Active `StatModifier`s on the actor.
 * @param selfTags Optional active semantic self-tags.
 * @returns Stacked typed maneuver bonus.
 */
export function resolveManeuverStatBonus(
  maneuver: CombatManeuverType,
  statModifiers: ReadonlyArray<StatModifier> = [],
  selfTags: ReadonlyArray<string> = []
): number {
  const matching = statModifiers.filter((m) => m.targetStat === maneuver);
  if (matching.length === 0) return 0;
  return resolveTypedModifiersWithBreakdown(matching, { selfTags }).total;
}

/** Result of resolving a 4-step special combat maneuver. */
export interface CombatManeuverResult {
  readonly provokedAoO: boolean;
  readonly disruptedByAoO: boolean;
  readonly touchAttackHit: boolean;
  readonly opposedSuccess: boolean;
  readonly attackerTotal: number;
  readonly defenderTotal: number;
  readonly attackerRemainsUngrappled: boolean;
  readonly grantedFreeFollowupAttack: boolean;
  readonly counterTripAllowed: boolean;
  readonly counterDisarmAllowed?: boolean | undefined;
  readonly targetCanAvoidOverrun?: boolean | undefined;
}

/**
 * Resolves a 4-step D&D 3.5e Special Combat Maneuver (`Trip`, `Bull Rush`, `Disarm`,
 * `Sunder`, `Overrun`, `Grapple`, `Feint`):
 * 1. Provocation check (unless `hasImprovedManeuverFeat === true`); if AoO deals damage during Grapple, disrupts it.
 * 2. Preliminary Melee Touch Attack (for `trip` and `grapple`).
 * 3. Opposed Check incorporating `SIZE_METRICS[size].specialSizeModifier` (`4 * sizeRank`)
 *    and optional `-20` single-limb `Improved Grab`.
 *
 * @param params Structured `CombatManeuverParams`.
 * @returns Complete `CombatManeuverResult`.
 */
export function resolveCombatManeuver(params: CombatManeuverParams): CombatManeuverResult {
  const declarativeRules = params.attackerRuleOverrides
    ? resolveManeuverRuleOverrides(params.maneuver, params.attackerRuleOverrides)
    : undefined;
  let provokedAoO = params.hasImprovedManeuverFeat !== true && (declarativeRules?.provokesAoO ?? true);
  if (params.overrides?.provokesAoO !== undefined) {
    provokedAoO = params.overrides.provokesAoO;
  }

  const aooDamage = params.AoODamageDealtToAttacker ?? 0;

  if (provokedAoO && aooDamage > 0 && params.maneuver === 'grapple') {
    return {
      provokedAoO,
      disruptedByAoO: true,
      touchAttackHit: false,
      opposedSuccess: false,
      attackerTotal: 0,
      defenderTotal: 0,
      attackerRemainsUngrappled: true,
      grantedFreeFollowupAttack: false,
      counterTripAllowed: false
    };
  }

  const bypassTouch = params.overrides?.bypassesTouchAttack === true;
  const requiresTouchAttack = !bypassTouch && (params.maneuver === 'trip' || params.maneuver === 'grapple');

  if (requiresTouchAttack) {
    const touchRoll = rollD20('attack', params.attackerTouchAttackBonus, params.forcedTouchRoll);
    const hit = !touchRoll.isAutoFailure && (touchRoll.isAutoSuccess || touchRoll.total >= params.defenderTouchAC);
    if (!hit) {
      return {
        provokedAoO,
        disruptedByAoO: false,
        touchAttackHit: false,
        opposedSuccess: false,
        attackerTotal: 0,
        defenderTotal: 0,
        attackerRemainsUngrappled: true,
        grantedFreeFollowupAttack: false,
        counterTripAllowed: false
      };
    }
  }

  const atkSizeMod = SIZE_METRICS[params.attackerSize].specialSizeModifier;
  const defSizeMod = SIZE_METRICS[params.defenderSize].specialSizeModifier;
  const singleLimbPenalty =
    params.maneuver === 'grapple' && params.singleLimbImprovedGrab === true ? SINGLE_LIMB_IMPROVED_GRAB_PENALTY : 0;

  const includeBab = params.maneuver === 'grapple' || params.maneuver === 'disarm' || params.maneuver === 'sunder';
  const baselineFeatBonus = params.hasImprovedManeuverFeat === true ? 4 : 0;
  const overrideOpposedBonus = params.overrides?.opposedBonus ?? 0;

  const atkStatModBonus = resolveManeuverStatBonus(
    params.maneuver,
    params.attackerStatModifiers,
    params.attackerSelfTags
  );
  const defStatModBonus = resolveManeuverStatBonus(
    params.maneuver,
    params.defenderStatModifiers,
    params.defenderSelfTags
  );

  const atkMod =
    (includeBab ? params.attackerBab : 0) +
    params.attackerStrMod +
    atkSizeMod +
    baselineFeatBonus +
    overrideOpposedBonus +
    atkStatModBonus +
    singleLimbPenalty;
  const defMod =
    (includeBab ? params.defenderBab : 0) +
    params.defenderStrOrDexMod +
    defSizeMod +
    (params.defenderStabilityBonus ?? 0) +
    defStatModBonus;

  const opposed = resolveOpposedCheck(atkMod, defMod, params.forcedOpposedRolls);
  const opposedSuccess = opposed.winner === 'A';

  const grantedFreeFollowupAttack =
    opposedSuccess &&
    (params.overrides?.grantsFreeFollowupAttackOnSuccess === true ||
      declarativeRules?.grantsFreeFollowupAttackOnSuccess === true ||
      (params.maneuver === 'trip' && params.hasImprovedManeuverFeat === true));

  const counterTripAllowed =
    params.maneuver === 'trip' &&
    !opposedSuccess &&
    params.overrides?.canBeCounterTripped !== false &&
    params.hasImprovedManeuverFeat !== true;

  const counterDisarmAllowed =
    params.maneuver === 'disarm' && !opposedSuccess && (declarativeRules?.canBeCountered ?? true);

  const targetCanAvoidOverrun = params.maneuver === 'overrun' ? (declarativeRules?.targetCanAvoid ?? true) : undefined;

  return {
    provokedAoO,
    disruptedByAoO: false,
    touchAttackHit: true,
    opposedSuccess,
    attackerTotal: opposed.totalA,
    defenderTotal: opposed.totalB,
    attackerRemainsUngrappled: params.singleLimbImprovedGrab === true || !opposedSuccess,
    grantedFreeFollowupAttack,
    counterTripAllowed,
    ...(params.maneuver === 'disarm' ? { counterDisarmAllowed } : {}),
    ...(targetCanAvoidOverrun !== undefined ? { targetCanAvoidOverrun } : {})
  };
}

/**
 * Evaluates whether an on-hit rider (poison, disease, paralysis) triggers:
 * - Contact delivery: triggers on any hit.
 * - Injury delivery: only triggers if attack hits AND damage dealt penetrates Damage Reduction (> 0).
 *
 * @param rider OnHitRiderDescriptor describing the poison/disease/rider.
 * @param damageDealtAfterDR Effective damage dealt that penetrated DR.
 * @param attackHit Whether the attack successfully connected.
 * @returns True if the rider delivery succeeds and triggers a saving throw.
 */
export function shouldTriggerOnHitRider(
  rider: OnHitRiderDescriptor,
  damageDealtAfterDR: number,
  attackHit: boolean
): boolean {
  if (!attackHit) return false;
  if (rider.delivery === 'contact') return true;
  if (rider.delivery === 'injury') return damageDealtAfterDR > 0;
  return false;
}

/**
 * Resolves the effective saving throw DC for a special attack or on-hit rider by applying
 * any active `special_ability_save_dc` modifiers (e.g. Ability Focus) scoped to `ability:<abilityId>`.
 *
 * @param baseDc Baseline saving throw DC (e.g. `10 + 1/2 HD + ability mod`).
 * @param abilityId Canonical special attack identifier (e.g. `'breath_weapon'`, `'poison'`).
 * @param statModifiers Active `StatModifier`s on the attacking entity.
 * @param selfTags Optional active semantic self-tags on the attacking entity.
 * @returns Effective saving throw DC.
 */
export function resolveSpecialAbilitySaveDc(
  baseDc: number,
  abilityId: string,
  statModifiers: ReadonlyArray<StatModifier> = [],
  selfTags: ReadonlyArray<string> = []
): number {
  const dcMods = statModifiers.filter((m) => m.targetStat === 'special_ability_save_dc');
  if (dcMods.length === 0) return baseDc;
  const breakdown = resolveTypedModifiersWithBreakdown(dcMods, {
    selfTags,
    effectTags: [`ability:${abilityId}`]
  });
  return baseDc + breakdown.total;
}

/** Feet pushed per 5 points by which a Bull Rush check exceeds the defender's opposed check (`5 ft`). */
const BULL_RUSH_BASE_PUSH_FT = 5;
const BULL_RUSH_MARGIN_DIVISOR = 5;

/**
 * Live-State Combat Maneuver Orchestrator (`cartridge:maneuver-state-orchestration`).
 * Resolves a D&D 3.5e combat maneuver (`trip`, `bull_rush`, `disarm`, `sunder`, `overrun`,
 * `grapple`, `feint`) using `resolveCombatManeuver` and applies the resulting conditions
 * (`prone`, `grappled`) and spatial pushback (`pushDistanceFt`) directly onto actor state snapshots.
 *
 * @param params CombatManeuverParams plus live actor condition arrays and coordinates.
 * @returns Resolution object with updated attacker/defender conditions, positions, and `CombatManeuverResult`.
 */
export function executeDnD35eCombatManeuverAction(
  params: CombatManeuverParams & {
    readonly attackerConditions?: ReadonlyArray<string> | undefined;
    readonly defenderConditions?: ReadonlyArray<string> | undefined;
    readonly attackerPos?: { readonly x: number; readonly y: number } | undefined;
    readonly defenderPos?: { readonly x: number; readonly y: number } | undefined;
    readonly defenderEquippedWeaponId?: string | null | undefined;
  }
): {
  readonly maneuverResult: CombatManeuverResult;
  readonly attackerConditions: ReadonlyArray<string>;
  readonly defenderConditions: ReadonlyArray<string>;
  readonly attackerPos: { readonly x: number; readonly y: number };
  readonly defenderPos: { readonly x: number; readonly y: number };
  readonly pushDistanceFt: number;
  readonly disarmedWeaponId: string | null;
  readonly sunderedWeaponBroken: boolean;
} {
  const res = resolveCombatManeuver(params);
  const atkConds = [...(params.attackerConditions ?? [])];
  const defConds = [...(params.defenderConditions ?? [])];
  let atkPos = params.attackerPos ?? { x: 0, y: 0 };
  let defPos = params.defenderPos ?? { x: 1, y: 0 };
  let pushDistanceFt = 0;
  let disarmedWeaponId: string | null = null;
  let sunderedWeaponBroken = false;

  if (!res.opposedSuccess) {
    if (res.counterTripAllowed && !atkConds.includes('prone')) {
      atkConds.push('prone');
    }
    return {
      maneuverResult: res,
      attackerConditions: atkConds,
      defenderConditions: defConds,
      attackerPos: atkPos,
      defenderPos: defPos,
      pushDistanceFt: 0,
      disarmedWeaponId: null,
      sunderedWeaponBroken: false
    };
  }

  switch (params.maneuver) {
    case 'trip':
    case 'overrun': {
      if (!defConds.includes('prone')) {
        defConds.push('prone');
      }
      if (params.maneuver === 'overrun') {
        atkPos = { x: defPos.x, y: defPos.y };
      }
      break;
    }
    case 'bull_rush': {
      const margin = Math.max(0, res.attackerTotal - res.defenderTotal);
      const extraSquares = Math.floor(margin / BULL_RUSH_MARGIN_DIVISOR);
      const pushSquares = 1 + extraSquares;
      pushDistanceFt = pushSquares * BULL_RUSH_BASE_PUSH_FT;
      const dx = Math.sign(defPos.x - atkPos.x) || 1;
      const dy = Math.sign(defPos.y - atkPos.y);
      defPos = { x: defPos.x + dx * pushSquares, y: defPos.y + dy * pushSquares };
      break;
    }
    case 'grapple': {
      if (!defConds.includes('grappled')) {
        defConds.push('grappled');
      }
      if (!res.attackerRemainsUngrappled && !atkConds.includes('grappled')) {
        atkConds.push('grappled');
      }
      break;
    }
    case 'disarm': {
      disarmedWeaponId = params.defenderEquippedWeaponId ?? 'equipped_weapon';
      break;
    }
    case 'sunder': {
      sunderedWeaponBroken = true;
      break;
    }
    case 'feint': {
      if (!defConds.includes('flat_footed')) {
        defConds.push('flat_footed');
      }
      break;
    }
  }

  return {
    maneuverResult: res,
    attackerConditions: atkConds,
    defenderConditions: defConds,
    attackerPos: atkPos,
    defenderPos: defPos,
    pushDistanceFt,
    disarmedWeaponId,
    sunderedWeaponBroken
  };
}
