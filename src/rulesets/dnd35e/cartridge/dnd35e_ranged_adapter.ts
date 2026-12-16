import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { ComponentType, type DamageComponent, type ItemComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { resolveAttackRoll, type AttackResolutionResult } from '../combat/attack_roll.ts';
import { consumeOneChargeOrDestroyActorItem } from '../combat/floor_hazard_resolver.ts';
import { consumeArmedDeclaredRollBonus, tryExecuteDeclarativeRollReroll } from '../combat/roll_intervention.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from './dnd35e_damage_processor.ts';

/** Range increment penalty per full range increment (`-2`, PHB p. 114). */
const RANGE_INCREMENT_PENALTY_STEP = -2;
/** Maximum range increments for projectile weapons (`10`). */
const MAX_PROJECTILE_RANGE_INCREMENTS = 10;
/** Maximum range increments for thrown weapons (`5`). */
const MAX_THROWN_RANGE_INCREMENTS = 5;
/** Firing into melee penalty without Precise Shot (`-4`, PHB p. 140). */
const FIRING_INTO_MELEE_PENALTY = -4;
/** Point-blank range threshold in feet (`30 ft`, PHB p. 98). */
const POINT_BLANK_RANGE_MAX_FT = 30;

/** Resolution outcome returned by `resolveDnD35eRangedAttack`. */
export interface DnD35eRangedAttackResult {
  readonly state: GameState;
  readonly allowed: boolean;
  readonly hit: boolean;
  readonly isCriticalConfirmed: boolean;
  readonly rangePenalty: number;
  readonly firingIntoMeleePenalty: number;
  readonly effectiveCoverAcBonus: number;
  readonly effectiveConcealmentPercent: number;
  readonly pointBlankBonusApplied: boolean;
  readonly effectiveStrDamageBonus: number;
  readonly totalAttackBonus: number;
  readonly totalDamage: number;
  readonly ammoRemainingAfter: number;
  readonly weaponReturned: boolean;
  readonly rerolledMiss: boolean;
  readonly reason?: string | undefined;
}

/**
 * Resolves a D&D 3.5e Ranged or Thrown Weapon Attack (`cartridge:ranged-weapon-attack-pipeline`,
 * `cartridge:attacker-specific-cover-denial`):
 * - Validates maximum range (`10` increments for projectile weapons, `5` for thrown weapons) and applies
 *   `-2 * floor(distanceFt / rangeIncrementFt)` range increment penalty.
 * - Applies `-4` firing-into-melee penalty when `targetEngagedInMelee === true` unless negated by
 *   `'precise_shot'`, `'improved_precise_shot'`, or `'ignore_firing_into_melee_penalty'` rule override.
 * - Applies cover AC bonus (`coverAcBonus`) and concealment miss chance (`concealmentMissChancePercent`),
 *   ignoring non-total cover/concealment when the attacker has `'improved_precise_shot'` or
 *   `'deny_cover_ac_bonus'` (`attackerIgnoresCover`).
 * - Projects `'range:point_blank'` effect tag within `<= 30 ft` so conditional `StatModifier`s (e.g., *Point Blank Shot*)
 *   and precision damage (*Sneak Attack* within 30 ft) apply automatically.
 * - Enforces composite bow `maxStrengthBonus` (and applies negative STR modifier to bows/thrown weapons;
 *   non-composite crossbows/bows do not add positive STR to damage).
 * - Consumes 1 ammunition (or expends a non-returning thrown weapon).
 */
export function resolveDnD35eRangedAttack(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  options: {
    readonly distanceFt: number;
    readonly rangeIncrementFt: number;
    readonly weaponCategory: 'projectile' | 'thrown' | 'crossbow';
    readonly weaponDice: string;
    readonly critThreatMin?: number | undefined;
    readonly critMultiplier?: number | undefined;
    readonly maxStrengthBonus?: number | undefined;
    readonly isCompositeBow?: boolean | undefined;
    readonly returning?: boolean | undefined;
    readonly targetEngagedInMelee?: boolean | undefined;
    readonly coverAcBonus?: number | undefined;
    readonly isTotalCover?: boolean | undefined;
    readonly concealmentMissChancePercent?: number | undefined;
    readonly isTotalConcealment?: boolean | undefined;
    readonly attackerIgnoresCover?: boolean | undefined;
    readonly ammoItemEntityId?: EntityId | undefined;
    readonly ammoRemaining?: number | undefined;
    readonly forcedAttackRoll?: number | undefined;
    readonly forcedConfirmRoll?: number | undefined;
    readonly rerollOnMiss?:
      { readonly bonusDelta?: number | undefined; readonly forcedReroll?: number | undefined } | undefined;
    readonly take10OnAttackRoll?: boolean | undefined;
  }
): DnD35eRangedAttackResult {
  const makeAbortResult = (
    reason: string,
    ammoRemainingAfter = options.ammoRemaining ?? 0
  ): DnD35eRangedAttackResult => ({
    state,
    allowed: false,
    hit: false,
    isCriticalConfirmed: false,
    rangePenalty: 0,
    firingIntoMeleePenalty: 0,
    effectiveCoverAcBonus: 0,
    effectiveConcealmentPercent: 0,
    pointBlankBonusApplied: false,
    effectiveStrDamageBonus: 0,
    totalAttackBonus: 0,
    totalDamage: 0,
    ammoRemainingAfter,
    weaponReturned: false,
    rerolledMiss: false,
    reason
  });

  const maxIncrements =
    options.weaponCategory === 'thrown' ? MAX_THROWN_RANGE_INCREMENTS : MAX_PROJECTILE_RANGE_INCREMENTS;
  const maxRangeFt = Math.max(5, options.rangeIncrementFt) * maxIncrements;
  if (options.distanceFt > maxRangeFt) {
    return makeAbortResult(`Target at ${options.distanceFt} ft exceeds maximum weapon range (${maxRangeFt} ft).`);
  }

  if (options.isTotalCover === true) {
    return makeAbortResult('Target has Total Cover — no line of effect.');
  }

  let effectiveAmmoRemaining = options.ammoRemaining;
  if (options.ammoItemEntityId !== undefined) {
    const ammoItem = getComponent(state, options.ammoItemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (!ammoItem || (ammoItem.charges !== undefined && ammoItem.charges < 1)) {
      return makeAbortResult('Out of ammunition.', 0);
    }
    effectiveAmmoRemaining = ammoItem.charges ?? 1;
  }

  if (effectiveAmmoRemaining !== undefined && effectiveAmmoRemaining < 1) {
    return makeAbortResult('Out of ammunition.', 0);
  }

  const defenderData = getDnD35EntityData(state, defenderId);
  const isPointBlank = options.distanceFt <= POINT_BLANK_RANGE_MAX_FT;
  const rangedEffectTags = ['ranged', 'attack:ranged', ...(isPointBlank ? ['range:point_blank', 'point_blank'] : [])];
  const isDesignatedOpponent = defenderData.designatedOpponentIds?.includes(attackerId) === true;

  const attackerEval = evaluateDnD35eEntityDAG(state, attackerId, {
    effectTags: rangedEffectTags
  });
  const defenderEval = evaluateDnD35eEntityDAG(state, defenderId, {
    isDesignatedOpponent
  });

  if (!attackerEval || !defenderEval) {
    return makeAbortResult('Failed to evaluate attacker or defender DAG.', effectiveAmmoRemaining ?? 0);
  }

  const rules = attackerEval.ruleOverrides ?? [];
  const hasImprovedPreciseShot = rules.some(
    (r) =>
      (r.ruleKey === 'ignore_partial_cover_and_concealment' ||
        r.ruleKey === 'ignore_less_than_total_cover_concealment') &&
      r.value === true
  );
  const hasPreciseShot =
    hasImprovedPreciseShot ||
    rules.some(
      (r) =>
        (r.ruleKey === 'ignore_shooting_into_melee_penalty' || r.ruleKey === 'ignore_firing_into_melee_penalty') &&
        r.value === true
    );
  const deniesCover =
    options.attackerIgnoresCover === true ||
    hasImprovedPreciseShot ||
    rules.some((r) => r.ruleKey === 'deny_cover_ac_bonus' && r.value === true);
  const pointBlankRuleBonus = rules.reduce((acc, r) => {
    if (r.ruleKey === 'point_blank_shot_bonus' && typeof r.value === 'number') {
      return Math.max(acc, r.value);
    }
    return acc;
  }, 0);

  const incrementsBeyondFirst = Math.floor(Math.max(0, options.distanceFt - 1) / Math.max(5, options.rangeIncrementFt));
  const rangePenalty = incrementsBeyondFirst * RANGE_INCREMENT_PENALTY_STEP;
  const firingIntoMeleePenalty =
    options.targetEngagedInMelee === true && !hasPreciseShot ? FIRING_INTO_MELEE_PENALTY : 0;
  const effectiveCoverAcBonus = deniesCover ? 0 : Math.max(0, options.coverAcBonus ?? 0);
  const effectiveConcealmentPercent =
    hasImprovedPreciseShot && options.isTotalConcealment !== true
      ? 0
      : Math.max(0, options.concealmentMissChancePercent ?? 0);

  const strMod = attackerEval.dagResult.effectiveAbilityModifiers.str;
  const dexMod = attackerEval.dagResult.effectiveAbilityModifiers.dex;
  const baseRangedAttackBonus = attackerEval.dagResult.attackBonus - strMod + dexMod;
  const pbsBonus = isPointBlank ? pointBlankRuleBonus : 0;
  const totalAttackBonus = baseRangedAttackBonus + pbsBonus + rangePenalty + firingIntoMeleePenalty;

  let effectiveStrDamageBonus = 0;
  if (options.weaponCategory === 'thrown') {
    effectiveStrDamageBonus = strMod;
  } else if (options.weaponCategory === 'projectile') {
    if (strMod < 0) {
      effectiveStrDamageBonus = strMod;
    } else if (options.isCompositeBow === true || options.maxStrengthBonus !== undefined) {
      effectiveStrDamageBonus = Math.min(strMod, options.maxStrengthBonus ?? 0);
    }
  }

  let nextState = state;
  const armedBonus = consumeArmedDeclaredRollBonus(nextState, attackerId, 'attack');
  nextState = armedBonus.state;
  const effectiveAttackBonus = totalAttackBonus + armedBonus.bonusValue;

  const targetAC = defenderEval.dagResult.acBreakdown.fullAC + effectiveCoverAcBonus;
  let rollResult: AttackResolutionResult = resolveAttackRoll({
    attackBonus: effectiveAttackBonus,
    targetAC,
    weaponDice: options.weaponDice,
    strModifier: effectiveStrDamageBonus,
    handedness: 'one_handed',
    flatDamageBonus: pbsBonus,
    critThreatMin: options.critThreatMin ?? 20,
    critMultiplier: options.critMultiplier ?? 2,
    concealmentMissChancePercent: effectiveConcealmentPercent,
    ...(options.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
    ...(options.forcedConfirmRoll !== undefined ? { forcedConfirmRoll: options.forcedConfirmRoll } : {}),
    ...(options.take10OnAttackRoll !== undefined ? { take10OnAttackRoll: options.take10OnAttackRoll } : {}),
    ...(options.rerollOnMiss !== undefined ? { rerollOnMiss: options.rerollOnMiss } : {})
  });

  if (!rollResult.missedDueToConcealment && options.take10OnAttackRoll !== true) {
    let rerolledOutcome: AttackResolutionResult | undefined;
    const rerollRes = tryExecuteDeclarativeRollReroll({
      state: nextState,
      entityId: attackerId,
      rollKind: 'attack',
      initialNaturalRoll: rollResult.naturalAttackRoll,
      initialTotal: rollResult.totalAttackRoll,
      succeeded: rollResult.hit,
      rollLabel: 'ranged attack',
      rerollFn: (bonusDelta) => {
        const retry = resolveAttackRoll({
          attackBonus: effectiveAttackBonus + bonusDelta,
          targetAC,
          weaponDice: options.weaponDice,
          strModifier: effectiveStrDamageBonus,
          handedness: 'one_handed',
          flatDamageBonus: pbsBonus,
          critThreatMin: options.critThreatMin ?? 20,
          critMultiplier: options.critMultiplier ?? 2,
          ...(options.forcedConfirmRoll !== undefined ? { forcedConfirmRoll: options.forcedConfirmRoll } : {})
        });
        rerolledOutcome = retry;
        return {
          naturalRoll: retry.naturalAttackRoll,
          total: retry.totalAttackRoll,
          succeeded: retry.hit
        };
      }
    });
    nextState = rerollRes.state;
    if (
      rerollRes.rerolled &&
      rerolledOutcome &&
      (rerollRes.total !== rollResult.totalAttackRoll || rerollRes.naturalRoll !== rollResult.naturalAttackRoll)
    ) {
      rollResult = { ...rerolledOutcome, rerolledMiss: true };
    }
  }

  const hit = rollResult.hit;
  const totalDamage = hit ? rollResult.totalDamage : 0;
  if (hit && totalDamage > 0) {
    const existingDmg = getComponent(nextState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
    const inst = {
      amount: totalDamage,
      sourceEntityId: attackerId,
      tags: ['ranged', 'physical', 'piercing']
    };
    nextState = addComponent(nextState, defenderId, {
      type: ComponentType.Damage,
      instances: [...(existingDmg?.instances ?? []), inst]
    });
    nextState = processDnD35eDamage(nextState);
  }

  const weaponReturned = options.weaponCategory === 'thrown' && options.returning === true;
  if (options.ammoItemEntityId !== undefined && !weaponReturned) {
    nextState = consumeOneChargeOrDestroyActorItem(nextState, attackerId, options.ammoItemEntityId);
  }
  const ammoRemainingAfter =
    effectiveAmmoRemaining !== undefined
      ? weaponReturned
        ? effectiveAmmoRemaining
        : Math.max(0, effectiveAmmoRemaining - 1)
      : 0;

  return {
    state: nextState,
    allowed: true,
    hit,
    isCriticalConfirmed: rollResult.isCriticalConfirmed,
    rangePenalty,
    firingIntoMeleePenalty,
    effectiveCoverAcBonus,
    effectiveConcealmentPercent,
    pointBlankBonusApplied: isPointBlank && pbsBonus > 0,
    effectiveStrDamageBonus,
    totalAttackBonus: effectiveAttackBonus,
    totalDamage,
    ammoRemainingAfter,
    weaponReturned,
    rerolledMiss: rollResult.rerolledMiss === true
  };
}
