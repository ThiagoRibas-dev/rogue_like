import { rng } from '../../../core/rng.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { combineAbstractMultipliers, dndFloor } from '../math/multipliers.ts';

/** Percentage roll modulus (`100`). */
const PERCENT_ROLL_MODULUS = 100;

/** Strength multiplier for a weapon wielded in two hands (`1.5x`). */
const TWO_HANDED_STR_MULTIPLIER = 1.5;

/** Strength multiplier for an off-hand or secondary natural weapon (`0.5x`). */
const OFF_HAND_STR_MULTIPLIER = 0.5;

/** Hard cap on consecutive exploding max-die rerolls (Aura of Chaos). */
const MAX_EXPLODING_DIE_REROLLS = 10;

/** Evaluates a dice expression with exploding maximum rolls (capped at `MAX_EXPLODING_DIE_REROLLS`). */
export function evaluateExplodingDiceExpression(expr: string, forcedRolls?: ReadonlyArray<number>): number {
  const match = expr.trim().match(/^(\d*)d(\d+)([+-]\d+)?$/i);
  if (!match) return evaluateDiceExpression(expr).total;
  const count = match[1] ? Number.parseInt(match[1], 10) : 1;
  const sides = Number.parseInt(match[2]!, 10);
  const flat = match[3] ? Number.parseInt(match[3], 10) : 0;
  if (!Number.isFinite(count) || !Number.isFinite(sides) || sides < 2) {
    return evaluateDiceExpression(expr).total;
  }
  let total = flat;
  let rollIdx = 0;
  const nextDie = (): number => {
    if (forcedRolls && rollIdx < forcedRolls.length) {
      return forcedRolls[rollIdx++]!;
    }
    return Math.floor(rng.getUniform() * sides) + 1;
  };
  for (let i = 0; i < count; i++) {
    let val = nextDie();
    total += val;
    let rerolls = 0;
    while (val === sides && rerolls < MAX_EXPLODING_DIE_REROLLS) {
      rerolls += 1;
      val = nextDie();
      total += val;
    }
  }
  return total;
}

/** Input parameters for a single D&D 3.5e attack roll and critical confirmation. */
export interface AttackRollParams {
  readonly attackBonus: number;
  readonly critConfirmBonus?: number | undefined;
  readonly targetAC: number;
  readonly weaponDice: string;
  readonly strModifier: number;
  readonly handedness: 'light' | 'one_handed' | 'two_handed' | 'off_hand' | 'primary_natural_sole';
  readonly flatDamageBonus: number;
  readonly critThreatMin: number;
  readonly critMultiplier: number;
  readonly extraCritMultipliers?: ReadonlyArray<number>;
  readonly bonusUnmultipliedDice?: ReadonlyArray<string>;
  readonly precisionDice?: ReadonlyArray<string>;
  readonly concealmentMissChancePercent?: number;
  /** Independent non-visual miss chance % (e.g., *Incorporeal* 50%), never bypassed by visual senses or plain Blind-Fight. */
  readonly nonVisualMissChancePercent?: number;
  /** Attacker-side outgoing miss chance % (e.g., *Blink* 20%). */
  readonly outgoingMissChancePercent?: number;
  readonly fortificationPercent?: number;
  readonly hasBlindFight?: boolean;
  /** True only when an ability explicitly allows rerolling non-visual miss chance (e.g., Smite vs. Incorporeal). */
  readonly canRerollNonVisualMissChance?: boolean;
  readonly targetImmuneToCrits?: boolean;
  readonly forcedAttackRoll?: number;
  readonly forcedConfirmRoll?: number;
  readonly forcedFortificationRoll?: number;
  readonly take10OnAttackRoll?: boolean | undefined;
  /** Generic fixed d20 natural roll substitution (e.g., 10, 11, 15). */
  readonly fixedNaturalRoll?: number | undefined;
  /** When `fixedNaturalRoll` is used, suppresses natural critical threats (default `true`). */
  readonly suppressCriticalThreatOnFixedRoll?: boolean | undefined;
  readonly explodingMaxDamageDice?: boolean | undefined;
  readonly forcedDamageRolls?: ReadonlyArray<number> | undefined;
  readonly autoHit?: boolean | undefined;
  readonly dealsNoHpDamage?: boolean | undefined;
  readonly rerollOnMiss?:
    | {
        readonly bonusDelta?: number | undefined;
        readonly forcedReroll?: number | undefined;
      }
    | undefined;
}

/** Result of resolving a single attack roll, concealment check, and critical confirmation. */
export interface AttackResolutionResult {
  readonly missedDueToConcealment: boolean;
  readonly missedDueToNonVisual?: boolean | undefined;
  readonly hit: boolean;
  readonly isThreat: boolean;
  readonly isCriticalConfirmed: boolean;
  readonly naturalAttackRoll: number;
  readonly totalAttackRoll: number;
  readonly rerolledMiss?: boolean | undefined;
  readonly initialNaturalRoll?: number | undefined;
  readonly confirmNaturalRoll?: number;
  readonly confirmTotalRoll?: number;
  readonly totalDamage: number;
  readonly baseMultipliedDamage: number;
  readonly unmultipliedExtraDamage: number;
  readonly precisionNegated?: boolean;
}

/**
 * Computes the effective Strength damage bonus based on weapon handedness:
 * - Negative `STR` modifier is ALWAYS applied at `1.0x` (never `1.5x` or `0.5x`).
 * - Positive `STR` modifier is multiplied by `1.5x` (two-handed or sole primary natural weapon)
 *   or `0.5x` (off-hand or secondary natural weapon), floored.
 *
 * @param strModifier Raw Strength ability modifier.
 * @param handedness Weapon handedness category.
 * @returns Effective Strength bonus to damage.
 */
export function computeHandednessStrDamage(strModifier: number, handedness: AttackRollParams['handedness']): number {
  if (strModifier <= 0) {
    return strModifier;
  }
  switch (handedness) {
    case 'two_handed':
    case 'primary_natural_sole':
      return dndFloor(strModifier * TWO_HANDED_STR_MULTIPLIER);
    case 'off_hand':
      return dndFloor(strModifier * OFF_HAND_STR_MULTIPLIER);
    case 'light':
    case 'one_handed':
      return strModifier;
  }
}

/**
 * Resolves a single D&D 3.5e attack roll against a target AC (`Full`, `Touch`, or `Flat-Footed`):
 * 1. Rolls Concealment miss-chance % (re-rolling once on a miss if `hasBlindFight === true`).
 * 2. Rolls `1d20 + attackBonus` (Nat 1 = auto-miss, Nat 20 = auto-hit), or uses `10 + attackBonus` when `take10OnAttackRoll === true`.
 *    If the initial roll misses and `rerollOnMiss` is configured, re-rolls once with `attackBonus + (rerollOnMiss.bonusDelta ?? 0)`.
 * 3. Checks if `naturalAttackRoll >= critThreatMin` and hits AC; if so (and `!targetImmuneToCrits`),
 *    rolls a Critical Confirmation (`1d20 + attackBonus + (critConfirmBonus ?? 0) >= targetAC`).
 * 4. Multiplies base weapon dice + flat bonuses using `combineAbstractMultipliers`, while keeping
 *    elemental and precision dice unmultiplied (and stripping precision dice if concealment `> 0%`
 *    or `targetImmuneToCrits`).
 *
 * @param params Structured `AttackRollParams`.
 * @returns Complete `AttackResolutionResult`.
 */
export function resolveAttackRoll(params: AttackRollParams): AttackResolutionResult {
  const missChance = params.concealmentMissChancePercent ?? 0;
  if (missChance > 0) {
    const firstRoll = Math.floor(rng.getUniform() * PERCENT_ROLL_MODULUS) + 1;
    let missed = firstRoll <= missChance;
    if (missed && params.hasBlindFight === true) {
      const reroll = Math.floor(rng.getUniform() * PERCENT_ROLL_MODULUS) + 1;
      missed = reroll <= missChance;
    }
    if (missed) {
      return {
        missedDueToConcealment: true,
        hit: false,
        isThreat: false,
        isCriticalConfirmed: false,
        naturalAttackRoll: 0,
        totalAttackRoll: 0,
        totalDamage: 0,
        baseMultipliedDamage: 0,
        unmultipliedExtraDamage: 0
      };
    }
  }

  const nonVisualMissChance = params.nonVisualMissChancePercent ?? 0;
  if (nonVisualMissChance > 0) {
    const firstRoll = Math.floor(rng.getUniform() * PERCENT_ROLL_MODULUS) + 1;
    let missedNonVisual = firstRoll <= nonVisualMissChance;
    if (missedNonVisual && params.canRerollNonVisualMissChance === true) {
      const reroll = Math.floor(rng.getUniform() * PERCENT_ROLL_MODULUS) + 1;
      missedNonVisual = reroll <= nonVisualMissChance;
    }
    if (missedNonVisual) {
      return {
        missedDueToConcealment: true,
        missedDueToNonVisual: true,
        hit: false,
        isThreat: false,
        isCriticalConfirmed: false,
        naturalAttackRoll: 0,
        totalAttackRoll: 0,
        totalDamage: 0,
        baseMultipliedDamage: 0,
        unmultipliedExtraDamage: 0
      };
    }
  }

  const outgoingMissChance = params.outgoingMissChancePercent ?? 0;
  if (outgoingMissChance > 0) {
    const outRoll = Math.floor(rng.getUniform() * PERCENT_ROLL_MODULUS) + 1;
    if (outRoll <= outgoingMissChance) {
      return {
        missedDueToConcealment: true,
        missedDueToNonVisual: true,
        hit: false,
        isThreat: false,
        isCriticalConfirmed: false,
        naturalAttackRoll: 0,
        totalAttackRoll: 0,
        totalDamage: 0,
        baseMultipliedDamage: 0,
        unmultipliedExtraDamage: 0
      };
    }
  }

  const effectiveFixedRoll =
    params.fixedNaturalRoll !== undefined
      ? params.fixedNaturalRoll
      : params.take10OnAttackRoll === true
        ? 10
        : undefined;
  const effectiveForcedRoll = effectiveFixedRoll ?? params.forcedAttackRoll;
  const isFixedRoll = effectiveFixedRoll !== undefined;
  const suppressCritOnFixed = isFixedRoll && params.suppressCriticalThreatOnFixedRoll !== false;
  let atkRoll =
    params.autoHit === true
      ? { naturalRoll: 0, total: params.targetAC, isAutoFailure: false, isAutoSuccess: true }
      : rollD20('attack', params.attackBonus, effectiveForcedRoll);
  let hit =
    params.autoHit === true
      ? true
      : isFixedRoll
        ? atkRoll.total >= params.targetAC
        : !atkRoll.isAutoFailure && (atkRoll.isAutoSuccess || atkRoll.total >= params.targetAC);
  let rerolledMiss = false;
  let initialNaturalRoll: number | undefined;

  if (!hit && params.rerollOnMiss !== undefined) {
    rerolledMiss = true;
    initialNaturalRoll = atkRoll.naturalRoll;
    const rerollBonus = params.attackBonus + (params.rerollOnMiss.bonusDelta ?? 0);
    atkRoll = rollD20('attack', rerollBonus, params.rerollOnMiss.forcedReroll);
    hit = !atkRoll.isAutoFailure && (atkRoll.isAutoSuccess || atkRoll.total >= params.targetAC);
  }

  if (!hit) {
    return {
      missedDueToConcealment: false,
      hit: false,
      isThreat: false,
      isCriticalConfirmed: false,
      naturalAttackRoll: atkRoll.naturalRoll,
      totalAttackRoll: atkRoll.total,
      ...(rerolledMiss ? { rerolledMiss: true } : {}),
      ...(initialNaturalRoll !== undefined ? { initialNaturalRoll } : {}),
      totalDamage: 0,
      baseMultipliedDamage: 0,
      unmultipliedExtraDamage: 0
    };
  }

  let isThreat =
    params.autoHit !== true &&
    !suppressCritOnFixed &&
    atkRoll.naturalRoll >= params.critThreatMin &&
    params.targetImmuneToCrits !== true;
  let isCriticalConfirmed = false;
  let confirmNaturalRoll: number | undefined;
  let confirmTotalRoll: number | undefined;

  const fortification = params.fortificationPercent ?? 0;
  let fortifiedAgainstCrit = false;
  if (fortification > 0 && isThreat) {
    const fortRoll = params.forcedFortificationRoll ?? Math.floor(rng.getUniform() * PERCENT_ROLL_MODULUS) + 1;
    if (fortRoll <= fortification) {
      fortifiedAgainstCrit = true;
      isThreat = false;
    }
  }

  if (isThreat) {
    const confirmBonus = params.attackBonus + (params.critConfirmBonus ?? 0);
    const confirmRoll = rollD20('attack', confirmBonus, params.forcedConfirmRoll);
    confirmNaturalRoll = confirmRoll.naturalRoll;
    confirmTotalRoll = confirmRoll.total;
    isCriticalConfirmed =
      !confirmRoll.isAutoFailure && (confirmRoll.isAutoSuccess || confirmRoll.total >= params.targetAC);
  }

  const effectiveMultiplier = isCriticalConfirmed
    ? combineAbstractMultipliers([params.critMultiplier, ...(params.extraCritMultipliers ?? [])])
    : 1;

  const noHpDmg = params.dealsNoHpDamage === true || params.weaponDice.trim() === '0';
  let baseMultipliedDamage = 0;
  if (!noHpDmg) {
    const strDmg = computeHandednessStrDamage(params.strModifier, params.handedness);
    for (let i = 0; i < effectiveMultiplier; i++) {
      const dieRoll =
        params.explodingMaxDamageDice === true
          ? evaluateExplodingDiceExpression(params.weaponDice, params.forcedDamageRolls)
          : params.forcedDamageRolls !== undefined && params.forcedDamageRolls.length > 0
            ? params.forcedDamageRolls.reduce((sum, v) => sum + v, 0)
            : evaluateDiceExpression(params.weaponDice).total;
      baseMultipliedDamage += Math.max(1, dieRoll + strDmg + params.flatDamageBonus);
    }
  }

  let unmultipliedExtraDamage = 0;
  for (const expr of params.bonusUnmultipliedDice ?? []) {
    const bonusRoll =
      params.explodingMaxDamageDice === true
        ? evaluateExplodingDiceExpression(expr)
        : evaluateDiceExpression(expr).total;
    unmultipliedExtraDamage += Math.max(0, bonusRoll);
  }

  let precisionNegated = false;
  if (fortification > 0) {
    if (fortifiedAgainstCrit) {
      precisionNegated = true;
    } else {
      const fortRoll = params.forcedFortificationRoll ?? Math.floor(rng.getUniform() * PERCENT_ROLL_MODULUS) + 1;
      if (fortRoll <= fortification) {
        precisionNegated = true;
      }
    }
  }

  if (missChance === 0 && params.targetImmuneToCrits !== true && !precisionNegated) {
    for (const expr of params.precisionDice ?? []) {
      unmultipliedExtraDamage += Math.max(0, evaluateDiceExpression(expr).total);
    }
  }

  return {
    missedDueToConcealment: false,
    hit: true,
    isThreat,
    isCriticalConfirmed,
    naturalAttackRoll: atkRoll.naturalRoll,
    totalAttackRoll: atkRoll.total,
    ...(rerolledMiss ? { rerolledMiss: true } : {}),
    ...(initialNaturalRoll !== undefined ? { initialNaturalRoll } : {}),
    ...(confirmNaturalRoll !== undefined ? { confirmNaturalRoll } : {}),
    ...(confirmTotalRoll !== undefined ? { confirmTotalRoll } : {}),
    totalDamage: noHpDmg ? unmultipliedExtraDamage : Math.max(1, baseMultipliedDamage + unmultipliedExtraDamage),
    baseMultipliedDamage,
    unmultipliedExtraDamage,
    precisionNegated
  };
}

/** Shared ranged touch attack roll helper reusable across spells, rays, SLA, psionics, and martial strikes. */
export function resolveRangedTouchAttackRoll(params: {
  readonly attackBonus: number;
  readonly targetTouchAC: number;
  readonly damageDice: string;
  readonly flatDamageBonus?: number | undefined;
  readonly critThreatMin?: number | undefined;
  readonly critMultiplier?: number | undefined;
  readonly targetImmuneToCrits?: boolean | undefined;
  readonly concealmentMissChancePercent?: number | undefined;
  readonly forcedAttackRoll?: number | undefined;
  readonly forcedConfirmRoll?: number | undefined;
  readonly explodingMaxDamageDice?: boolean | undefined;
  readonly forcedDamageRolls?: ReadonlyArray<number> | undefined;
}): AttackResolutionResult {
  return resolveAttackRoll({
    attackBonus: params.attackBonus,
    targetAC: params.targetTouchAC,
    weaponDice: params.damageDice,
    strModifier: 0,
    handedness: 'one_handed',
    flatDamageBonus: params.flatDamageBonus ?? 0,
    critThreatMin: params.critThreatMin ?? 20,
    critMultiplier: params.critMultiplier ?? 2,
    ...(params.targetImmuneToCrits !== undefined ? { targetImmuneToCrits: params.targetImmuneToCrits } : {}),
    ...(params.concealmentMissChancePercent !== undefined
      ? { concealmentMissChancePercent: params.concealmentMissChancePercent }
      : {}),
    ...(params.forcedAttackRoll !== undefined ? { forcedAttackRoll: params.forcedAttackRoll } : {}),
    ...(params.forcedConfirmRoll !== undefined ? { forcedConfirmRoll: params.forcedConfirmRoll } : {}),
    ...(params.explodingMaxDamageDice !== undefined ? { explodingMaxDamageDice: params.explodingMaxDamageDice } : {}),
    ...(params.forcedDamageRolls !== undefined ? { forcedDamageRolls: params.forcedDamageRolls } : {})
  });
}
