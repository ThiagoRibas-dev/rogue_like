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

/** Single-limb grapple penalty (`-20`) allowing a monster with Improved Grab to not be considered grappled itself. */
export const SINGLE_LIMB_IMPROVED_GRAB_PENALTY = -20;

/** Feet pushed per 5 points by which a Bull Rush check exceeds the defender's opposed check (`5 ft`). */
const BULL_RUSH_BASE_PUSH_FT = 5;
const BULL_RUSH_MARGIN_DIVISOR = 5;

/** Canonical D&D 3.5e special combat maneuver types. */
export type CombatManeuverType = 'trip' | 'bull_rush' | 'disarm' | 'sunder' | 'overrun' | 'grapple' | 'feint';

/** Resolved declarative maneuver behavior overrides projected from actor `ruleOverrides`. */
export interface ResolvedManeuverRuleOverrides {
  readonly provokesAoO: boolean;
  readonly canBeCountered: boolean;
  readonly actionCost: 'standard' | 'move';
  readonly targetCanAvoid: boolean;
  readonly grantsFreeFollowupAttackOnSuccess: boolean;
  readonly canUseAwesomeBlow: boolean;
}

/** Declarative rule overrides parameterizing combat maneuver resolution. */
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

/** Mutable outcome snapshot passed into a polymorphic `CombatManeuverUnit.applySuccessOutcome`. */
interface ManeuverOutcomeDraft {
  readonly atkConds: string[];
  readonly defConds: string[];
  atkPos: { readonly x: number; readonly y: number };
  defPos: { readonly x: number; readonly y: number };
  pushDistanceFt: number;
  disarmedWeaponId: string | null;
  sunderedWeaponBroken: boolean;
}

interface ManeuverPostOpposedContext {
  readonly params: CombatManeuverParams;
  readonly opposedSuccess: boolean;
  readonly declarativeRules: ResolvedManeuverRuleOverrides | undefined;
}

interface ManeuverPostOpposedFlags {
  readonly grantedFreeFollowupAttack: boolean;
  readonly counterTripAllowed: boolean;
  readonly counterDisarmAllowed?: boolean | undefined;
  readonly targetCanAvoidOverrun?: boolean | undefined;
}

/** Self-contained polymorphic unit bundling all D&D 3.5e rules for one combat maneuver. */
export interface CombatManeuverUnit {
  readonly maneuver: CombatManeuverType;
  readonly noAooRuleKey: string | undefined;
  readonly aooDisruptsManeuver: boolean;
  readonly requiresTouchAttack: boolean;
  readonly includeBabInOpposed: boolean;
  readonly extraAttackerPenalty: (params: CombatManeuverParams) => number;
  readonly projectRuleOverrides: (
    hasRule: (key: string | undefined) => boolean
  ) => Partial<Omit<ResolvedManeuverRuleOverrides, 'provokesAoO' | 'canUseAwesomeBlow'>>;
  readonly resolvePostOpposedFlags: (ctx: ManeuverPostOpposedContext) => ManeuverPostOpposedFlags;
  readonly applySuccessOutcome: (
    draft: ManeuverOutcomeDraft,
    res: CombatManeuverResult,
    defenderEquippedWeaponId: string | null | undefined
  ) => void;
}

const DEFAULT_POST_OPPOSED = (ctx: ManeuverPostOpposedContext): ManeuverPostOpposedFlags => ({
  grantedFreeFollowupAttack:
    ctx.opposedSuccess &&
    (ctx.params.overrides?.grantsFreeFollowupAttackOnSuccess === true ||
      ctx.declarativeRules?.grantsFreeFollowupAttackOnSuccess === true),
  counterTripAllowed: false
});

const pushUniqueCondition = (list: string[], conditionId: string): void => {
  if (!list.includes(conditionId)) {
    list.push(conditionId);
  }
};

/** Exhaustive polymorphic registry where each D&D 3.5e combat maneuver brings its own logic. */
export const COMBAT_MANEUVER_UNITS: Readonly<Record<CombatManeuverType, CombatManeuverUnit>> = {
  trip: {
    maneuver: 'trip',
    noAooRuleKey: DND35E_RULE_KEY.TripNoAoo,
    aooDisruptsManeuver: false,
    requiresTouchAttack: true,
    includeBabInOpposed: false,
    extraAttackerPenalty: () => 0,
    projectRuleOverrides: (hasRule) => ({
      grantsFreeFollowupAttackOnSuccess: hasRule(DND35E_RULE_KEY.TripFollowupMeleeAttack)
    }),
    resolvePostOpposedFlags: (ctx) => ({
      grantedFreeFollowupAttack:
        ctx.opposedSuccess &&
        (ctx.params.overrides?.grantsFreeFollowupAttackOnSuccess === true ||
          ctx.declarativeRules?.grantsFreeFollowupAttackOnSuccess === true ||
          ctx.params.hasImprovedManeuverFeat === true),
      counterTripAllowed:
        !ctx.opposedSuccess &&
        ctx.params.overrides?.canBeCounterTripped !== false &&
        ctx.params.hasImprovedManeuverFeat !== true
    }),
    applySuccessOutcome: (draft) => {
      pushUniqueCondition(draft.defConds, 'prone');
    }
  },
  bull_rush: {
    maneuver: 'bull_rush',
    noAooRuleKey: DND35E_RULE_KEY.BullRushNoAoo,
    aooDisruptsManeuver: false,
    requiresTouchAttack: false,
    includeBabInOpposed: false,
    extraAttackerPenalty: () => 0,
    projectRuleOverrides: () => ({}),
    resolvePostOpposedFlags: DEFAULT_POST_OPPOSED,
    applySuccessOutcome: (draft, res) => {
      const margin = Math.max(0, res.attackerTotal - res.defenderTotal);
      const pushSquares = 1 + Math.floor(margin / BULL_RUSH_MARGIN_DIVISOR);
      draft.pushDistanceFt = pushSquares * BULL_RUSH_BASE_PUSH_FT;
      const dx = Math.sign(draft.defPos.x - draft.atkPos.x) || 1;
      const dy = Math.sign(draft.defPos.y - draft.atkPos.y);
      draft.defPos = { x: draft.defPos.x + dx * pushSquares, y: draft.defPos.y + dy * pushSquares };
    }
  },
  disarm: {
    maneuver: 'disarm',
    noAooRuleKey: DND35E_RULE_KEY.DisarmNoAoo,
    aooDisruptsManeuver: false,
    requiresTouchAttack: false,
    includeBabInOpposed: true,
    extraAttackerPenalty: () => 0,
    projectRuleOverrides: (hasRule) => ({
      canBeCountered: !hasRule(DND35E_RULE_KEY.DisarmNoCounter)
    }),
    resolvePostOpposedFlags: (ctx) => ({
      ...DEFAULT_POST_OPPOSED(ctx),
      counterDisarmAllowed: !ctx.opposedSuccess && (ctx.declarativeRules?.canBeCountered ?? true)
    }),
    applySuccessOutcome: (draft, _res, defenderEquippedWeaponId) => {
      draft.disarmedWeaponId = defenderEquippedWeaponId ?? 'equipped_weapon';
    }
  },
  sunder: {
    maneuver: 'sunder',
    noAooRuleKey: DND35E_RULE_KEY.SunderNoAoo,
    aooDisruptsManeuver: false,
    requiresTouchAttack: false,
    includeBabInOpposed: true,
    extraAttackerPenalty: () => 0,
    projectRuleOverrides: () => ({}),
    resolvePostOpposedFlags: DEFAULT_POST_OPPOSED,
    applySuccessOutcome: (draft) => {
      draft.sunderedWeaponBroken = true;
    }
  },
  overrun: {
    maneuver: 'overrun',
    noAooRuleKey: undefined,
    aooDisruptsManeuver: false,
    requiresTouchAttack: false,
    includeBabInOpposed: false,
    extraAttackerPenalty: () => 0,
    projectRuleOverrides: (hasRule) => ({
      targetCanAvoid:
        !hasRule(DND35E_RULE_KEY.OverrunTargetCannotAvoid) && !hasRule(DND35E_RULE_KEY.MountedTrampleOverrun)
    }),
    resolvePostOpposedFlags: (ctx) => ({
      ...DEFAULT_POST_OPPOSED(ctx),
      targetCanAvoidOverrun: ctx.declarativeRules?.targetCanAvoid ?? true
    }),
    applySuccessOutcome: (draft) => {
      pushUniqueCondition(draft.defConds, 'prone');
      draft.atkPos = { x: draft.defPos.x, y: draft.defPos.y };
    }
  },
  grapple: {
    maneuver: 'grapple',
    noAooRuleKey: DND35E_RULE_KEY.GrappleNoAoo,
    aooDisruptsManeuver: true,
    requiresTouchAttack: true,
    includeBabInOpposed: true,
    extraAttackerPenalty: (params) => (params.singleLimbImprovedGrab === true ? SINGLE_LIMB_IMPROVED_GRAB_PENALTY : 0),
    projectRuleOverrides: () => ({}),
    resolvePostOpposedFlags: DEFAULT_POST_OPPOSED,
    applySuccessOutcome: (draft, res) => {
      pushUniqueCondition(draft.defConds, 'grappled');
      if (!res.attackerRemainsUngrappled) {
        pushUniqueCondition(draft.atkConds, 'grappled');
      }
    }
  },
  feint: {
    maneuver: 'feint',
    noAooRuleKey: undefined,
    aooDisruptsManeuver: false,
    requiresTouchAttack: false,
    includeBabInOpposed: false,
    extraAttackerPenalty: () => 0,
    projectRuleOverrides: (hasRule) => ({
      actionCost: hasRule(DND35E_RULE_KEY.FeintAsMoveAction) ? 'move' : 'standard'
    }),
    resolvePostOpposedFlags: DEFAULT_POST_OPPOSED,
    applySuccessOutcome: (draft) => {
      pushUniqueCondition(draft.defConds, 'flat_footed');
    }
  }
};

/** Projects declarative `RuleOverride` entries into concrete maneuver flags (SPOC replacing inline checks). */
export function resolveManeuverRuleOverrides(
  maneuver: CombatManeuverType,
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> | undefined
): ResolvedManeuverRuleOverrides {
  const unit = COMBAT_MANEUVER_UNITS[maneuver];
  const hasRule = (key: string | undefined): boolean =>
    key !== undefined && (ruleOverrides ?? []).some((r) => r.ruleKey === key && r.value === true);

  return {
    provokesAoO: !hasRule(unit.noAooRuleKey),
    canBeCountered: true,
    actionCost: 'standard',
    targetCanAvoid: true,
    grantsFreeFollowupAttackOnSuccess: false,
    canUseAwesomeBlow: hasRule(DND35E_RULE_KEY.AwesomeBlowManeuver),
    ...unit.projectRuleOverrides(hasRule)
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

/**
 * Resolves a 4-step D&D 3.5e Special Combat Maneuver (`Trip`, `Bull Rush`, `Disarm`,
 * `Sunder`, `Overrun`, `Grapple`, `Feint`) by dispatching onto `COMBAT_MANEUVER_UNITS`.
 *
 * @param params Structured `CombatManeuverParams`.
 * @returns Complete `CombatManeuverResult`.
 */
export function resolveCombatManeuver(params: CombatManeuverParams): CombatManeuverResult {
  const unit = COMBAT_MANEUVER_UNITS[params.maneuver];
  const declarativeRules = params.attackerRuleOverrides
    ? resolveManeuverRuleOverrides(params.maneuver, params.attackerRuleOverrides)
    : undefined;
  let provokedAoO = params.hasImprovedManeuverFeat !== true && (declarativeRules?.provokesAoO ?? true);
  if (params.overrides?.provokesAoO !== undefined) {
    provokedAoO = params.overrides.provokesAoO;
  }

  const aooDamage = params.AoODamageDealtToAttacker ?? 0;
  if (provokedAoO && aooDamage > 0 && unit.aooDisruptsManeuver) {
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

  const requiresTouchAttack = params.overrides?.bypassesTouchAttack !== true && unit.requiresTouchAttack;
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
    (unit.includeBabInOpposed ? params.attackerBab : 0) +
    params.attackerStrMod +
    atkSizeMod +
    baselineFeatBonus +
    overrideOpposedBonus +
    atkStatModBonus +
    unit.extraAttackerPenalty(params);
  const defMod =
    (unit.includeBabInOpposed ? params.defenderBab : 0) +
    params.defenderStrOrDexMod +
    defSizeMod +
    (params.defenderStabilityBonus ?? 0) +
    defStatModBonus;

  const opposed = resolveOpposedCheck(atkMod, defMod, params.forcedOpposedRolls);
  const opposedSuccess = opposed.winner === 'A';
  const flags = unit.resolvePostOpposedFlags({ params, opposedSuccess, declarativeRules });

  return {
    provokedAoO,
    disruptedByAoO: false,
    touchAttackHit: true,
    opposedSuccess,
    attackerTotal: opposed.totalA,
    defenderTotal: opposed.totalB,
    attackerRemainsUngrappled: params.singleLimbImprovedGrab === true || !opposedSuccess,
    grantedFreeFollowupAttack: flags.grantedFreeFollowupAttack,
    counterTripAllowed: flags.counterTripAllowed,
    ...(flags.counterDisarmAllowed !== undefined ? { counterDisarmAllowed: flags.counterDisarmAllowed } : {}),
    ...(flags.targetCanAvoidOverrun !== undefined ? { targetCanAvoidOverrun: flags.targetCanAvoidOverrun } : {})
  };
}

/**
 * Evaluates whether an on-hit rider (poison, disease, paralysis) triggers:
 * - Contact delivery: triggers on any hit.
 * - Injury delivery: only triggers if attack hits AND damage dealt penetrates Damage Reduction (> 0).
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

/**
 * Live-State Combat Maneuver Orchestrator (`cartridge:maneuver-state-orchestration`).
 * Resolves a D&D 3.5e combat maneuver using `COMBAT_MANEUVER_UNITS` and applies resulting
 * conditions and spatial pushback directly onto actor state snapshots.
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
  const draft: ManeuverOutcomeDraft = {
    atkConds: [...(params.attackerConditions ?? [])],
    defConds: [...(params.defenderConditions ?? [])],
    atkPos: params.attackerPos ?? { x: 0, y: 0 },
    defPos: params.defenderPos ?? { x: 1, y: 0 },
    pushDistanceFt: 0,
    disarmedWeaponId: null,
    sunderedWeaponBroken: false
  };

  if (!res.opposedSuccess) {
    if (res.counterTripAllowed) {
      pushUniqueCondition(draft.atkConds, 'prone');
    }
    return {
      maneuverResult: res,
      attackerConditions: draft.atkConds,
      defenderConditions: draft.defConds,
      attackerPos: draft.atkPos,
      defenderPos: draft.defPos,
      pushDistanceFt: 0,
      disarmedWeaponId: null,
      sunderedWeaponBroken: false
    };
  }

  COMBAT_MANEUVER_UNITS[params.maneuver].applySuccessOutcome(draft, res, params.defenderEquippedWeaponId);

  return {
    maneuverResult: res,
    attackerConditions: draft.atkConds,
    defenderConditions: draft.defConds,
    attackerPos: draft.atkPos,
    defenderPos: draft.defPos,
    pushDistanceFt: draft.pushDistanceFt,
    disarmedWeaponId: draft.disarmedWeaponId,
    sunderedWeaponBroken: draft.sunderedWeaponBroken
  };
}
