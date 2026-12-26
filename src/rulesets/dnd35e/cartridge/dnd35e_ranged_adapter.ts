import { addComponent, createEntity, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { rng } from '../../../core/rng.ts';
import {
  ComponentType,
  toItemInstanceId,
  type DamageComponent,
  type EquipmentComponent,
  type ItemComponent,
  type PositionComponent,
  type RenderableComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { resolveAttackRoll, type AttackResolutionResult } from '../combat/attack_roll.ts';
import { consumeOneChargeOrDestroyActorItem } from '../combat/floor_hazard_resolver.ts';
import { evaluateAllyAttackInterceptReactions } from '../combat/immediate_reactions.ts';
import { consumeArmedDeclaredRollBonus, tryExecuteDeclarativeRollReroll } from '../combat/roll_intervention.ts';
import { DND35E_COMBAT_EFFECT_TAG, DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis, getIterativeBabSequence } from '../progression.ts';
import { getDnD35EntityData, getDnD35ItemDefinition } from '../srd_registry.ts';
import type { DnD35DamageType } from '../types/dnd35e.types.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from './dnd35e_damage_processor.ts';

/** Iterative BAB step interval (`5`, PHB p. 139). */
const ITERATIVE_BAB_STEP = 5;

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
  readonly ammoOutcome?: 'destroyed_on_hit' | 'broken_on_miss' | 'recovered_on_floor' | 'none' | undefined;
  readonly recoveredAmmoEntityId?: EntityId | undefined;
  readonly weaponReturned: boolean;
  readonly rerolledMiss: boolean;
  readonly shotsFired: number;
  readonly hitsCount: number;
  readonly rangedPrecisionDiceUsed?: number | undefined;
  readonly deflected?: boolean | undefined;
  readonly reason?: string | undefined;
}

/**
 * Returns `true` if making a ranged weapon attack provokes Attacks of Opportunity
 * (`false` when actor possesses `no_provoke_ranged_aoo`, e.g. Order of the Bow Initiate Close Combat Shot).
 */
export function doesRangedAttackProvokeAoo(state: GameState, actorId: EntityId): boolean {
  const evalRes = evaluateDnD35eEntityDAG(state, actorId);
  if (!evalRes) return true;
  return !(evalRes.ruleOverrides ?? []).some((r) => r.ruleKey === DND35E_RULE_KEY.NoRangedAoo && r.value === true);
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
    readonly damageType?: DnD35DamageType | undefined;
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
    readonly forcedBreakageRollPercent?: number | undefined;
    readonly isFullAttack?: boolean | undefined;
    readonly forceSingleShot?: boolean | undefined;
    readonly isRangedPrecisionShot?: boolean | undefined;
    readonly skipOffTurnReactions?: boolean | undefined;
    readonly incomingDamageMultiplier?: number | undefined;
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
    ammoOutcome: 'none',
    weaponReturned: false,
    rerolledMiss: false,
    shotsFired: 0,
    hitsCount: 0,
    reason
  });

  const preAttackerEval = evaluateDnD35eEntityDAG(state, attackerId, {
    effectTags: [
      DND35E_COMBAT_EFFECT_TAG.Ranged,
      DND35E_COMBAT_EFFECT_TAG.AttackRanged,
      DND35E_COMBAT_EFFECT_TAG.WeaponRanged
    ]
  });
  const farShotMultRule = (preAttackerEval?.ruleOverrides ?? []).reduce((best, r) => {
    if (r.ruleKey === DND35E_RULE_KEY.FarShotRangeMultiplier && typeof r.value === 'number' && r.value > best) {
      return r.value;
    }
    return best;
  }, 1);
  const effectiveFarShotMult =
    farShotMultRule > 1 ? (options.weaponCategory === 'thrown' ? Math.max(farShotMultRule, 2) : farShotMultRule) : 1;
  const effectiveRangeIncrementFt = Math.max(5, options.rangeIncrementFt) * effectiveFarShotMult;

  const maxIncrements =
    options.weaponCategory === 'thrown' ? MAX_THROWN_RANGE_INCREMENTS : MAX_PROJECTILE_RANGE_INCREMENTS;
  const maxRangeFt = effectiveRangeIncrementFt * maxIncrements;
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

  let activeState = state;
  let effectiveDefenderId = defenderId;
  let effectiveIncomingDamageMultiplier = options.incomingDamageMultiplier;
  if (options.skipOffTurnReactions !== true) {
    const interceptRes = evaluateAllyAttackInterceptReactions(activeState, attackerId, effectiveDefenderId, {
      isRangedAttack: true,
      maxRangedRangeFt: maxRangeFt
    });
    activeState = interceptRes.state;
    if (interceptRes.intercepted && interceptRes.redirectedToId !== undefined) {
      effectiveDefenderId = interceptRes.redirectedToId;
      effectiveIncomingDamageMultiplier = interceptRes.incomingDamageMultiplier;
    }
  }

  const defenderData = getDnD35EntityData(activeState, effectiveDefenderId);
  const isPointBlank = options.distanceFt <= POINT_BLANK_RANGE_MAX_FT;
  const rangedEffectTags = [
    DND35E_COMBAT_EFFECT_TAG.Ranged,
    DND35E_COMBAT_EFFECT_TAG.AttackRanged,
    DND35E_COMBAT_EFFECT_TAG.WeaponRanged,
    ...(isPointBlank ? ['range:point_blank', 'point_blank'] : [])
  ];
  const isDesignatedOpponent = defenderData.designatedOpponentIds?.includes(attackerId) === true;

  const attackerEval = evaluateDnD35eEntityDAG(activeState, attackerId, {
    effectTags: rangedEffectTags
  });
  const defenderEval = evaluateDnD35eEntityDAG(activeState, effectiveDefenderId, {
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

  const incrementsBeyondFirst = Math.floor(Math.max(0, options.distanceFt - 1) / effectiveRangeIncrementFt);
  const rangePenalty = incrementsBeyondFirst > 0 ? incrementsBeyondFirst * RANGE_INCREMENT_PENALTY_STEP : 0;
  const firingIntoMeleePenalty =
    options.targetEngagedInMelee === true && !hasPreciseShot ? FIRING_INTO_MELEE_PENALTY : 0;
  const halvesCover =
    !deniesCover && rules.some((r) => r.ruleKey === DND35E_RULE_KEY.HalveCoverAcBonus && r.value === true);
  const rawCoverBonus = Math.max(0, options.coverAcBonus ?? 0);
  const effectiveCoverAcBonus = deniesCover ? 0 : halvesCover ? Math.floor(rawCoverBonus / 2) : rawCoverBonus;
  const effectiveConcealmentPercent =
    hasImprovedPreciseShot && options.isTotalConcealment !== true
      ? 0
      : Math.max(0, options.concealmentMissChancePercent ?? 0);

  const strMod = attackerEval.dagResult.effectiveAbilityModifiers.str;
  const dexMod = attackerEval.dagResult.effectiveAbilityModifiers.dex;
  const baseRangedAttackBonus = attackerEval.dagResult.attackBonus - strMod + dexMod;
  const pbsBonus = isPointBlank ? pointBlankRuleBonus : 0;
  const totalAttackBonus = baseRangedAttackBonus + pbsBonus + rangePenalty + firingIntoMeleePenalty;
  const flatRangedDamageBonus = pbsBonus + (attackerEval.dagResult.damageBonus - strMod);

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

  const maxPrecisionRangeFt = rules.reduce((acc, r) => {
    if (r.ruleKey === DND35E_RULE_KEY.RangedPrecisionRangeFt && typeof r.value === 'number') {
      return Math.max(acc, r.value);
    }
    return acc;
  }, POINT_BLANK_RANGE_MAX_FT);
  const rangedPrecisionActive =
    options.isRangedPrecisionShot === true &&
    options.isFullAttack !== true &&
    options.distanceFt <= maxPrecisionRangeFt;
  const rangedPrecisionPoolDice = attackerEval.dndData.scalingPools?.['ranged_precision_dice'] ?? 0;
  const defenderCritImmune =
    defenderEval.selfTags.includes('immune:critical_hits') ||
    (defenderEval.dndData.immunities ?? []).includes('critical_hits');
  const canApplyRangedPrecision =
    rangedPrecisionActive && rangedPrecisionPoolDice > 0 && !defenderCritImmune && effectiveConcealmentPercent === 0;

  const extraFullBabMods = (attackerEval.statModifiers ?? []).filter((m) => m.targetStat === 'extra_full_bab_attacks');
  const extraFullBabAttacks =
    options.forceSingleShot === true || rangedPrecisionActive
      ? 0
      : Math.max(
          0,
          resolveTypedModifiers(extraFullBabMods, {
            selfTags: attackerEval.selfTags,
            targetTags: defenderEval.selfTags,
            effectTags: rangedEffectTags
          })
        );
  const totalBab =
    attackerEval.dagResult.effectiveBab ?? aggregateProgressionChassis(attackerEval.dndData.tracks, 0).totalBab;
  const iterativeCount =
    options.isFullAttack === true && options.forceSingleShot !== true && !rangedPrecisionActive
      ? getIterativeBabSequence(totalBab).length
      : 1;
  const shotPenalties: number[] = [];
  for (let i = 0; i < extraFullBabAttacks; i++) {
    shotPenalties.push(0);
  }
  for (let i = 0; i < iterativeCount; i++) {
    shotPenalties.push(-i * ITERATIVE_BAB_STEP);
  }

  let nextState = activeState;
  const armedBonus = consumeArmedDeclaredRollBonus(nextState, attackerId, 'attack');
  nextState = armedBonus.state;
  const effectiveAttackBonus = totalAttackBonus + armedBonus.bonusValue;
  const targetAC = defenderEval.dagResult.acBreakdown.fullAC + effectiveCoverAcBonus;
  const weaponReturned = options.weaponCategory === 'thrown' && options.returning === true;

  let remainingAmmoCounter = effectiveAmmoRemaining;
  let shotsFired = 0;
  let hitsCount = 0;
  let anyCritConfirmed = false;
  let anyRerolledMiss = false;
  let anyDeflected = false;
  let cumulativeDamage = 0;
  let rangedPrecisionDiceUsed = 0;
  let ammoOutcome: 'destroyed_on_hit' | 'broken_on_miss' | 'recovered_on_floor' | 'none' = 'none';
  let recoveredAmmoEntityId: EntityId | undefined;

  const defenderHasDeflectArrows = (defenderEval.ruleOverrides ?? []).some(
    (r) => r.ruleKey === DND35E_RULE_KEY.DeflectRangedOncePerRound && r.value === true
  );
  const defenderIsFlatFooted =
    defenderEval.selfTags.includes('condition:flat_footed') ||
    (defenderEval.dndData.conditions ?? []).includes('flat_footed');
  const defenderHasFreeHand = (() => {
    const eq = getComponent(activeState, effectiveDefenderId, ComponentType.Equipment) as
      EquipmentComponent | undefined;
    if (!eq) return true;
    const occupiedMain = eq.slots.some(
      (s) => (s.id === 'main_hand' || s.slotType === 'main_hand') && s.equippedItem !== null && s.suppressed !== true
    );
    const occupiedOff = eq.slots.some(
      (s) => (s.id === 'off_hand' || s.slotType === 'off_hand') && s.equippedItem !== null && s.suppressed !== true
    );
    return !(occupiedMain && occupiedOff);
  })();

  for (let shotIdx = 0; shotIdx < shotPenalties.length; shotIdx++) {
    if (remainingAmmoCounter !== undefined && remainingAmmoCounter < 1 && !weaponReturned) {
      break;
    }
    const shotAttackBonus =
      effectiveAttackBonus + (shotIdx === 0 ? 0 : -armedBonus.bonusValue) + shotPenalties[shotIdx]!;
    let rollResult: AttackResolutionResult = resolveAttackRoll({
      attackBonus: shotAttackBonus,
      targetAC,
      weaponDice: options.weaponDice,
      strModifier: effectiveStrDamageBonus,
      handedness: 'one_handed',
      flatDamageBonus: flatRangedDamageBonus,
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
            attackBonus: shotAttackBonus + bonusDelta,
            targetAC,
            weaponDice: options.weaponDice,
            strModifier: effectiveStrDamageBonus,
            handedness: 'one_handed',
            flatDamageBonus: flatRangedDamageBonus,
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

    shotsFired++;
    let shotHit = rollResult.hit;
    if (shotHit && defenderHasDeflectArrows && !defenderIsFlatFooted && defenderHasFreeHand) {
      const defDoctrine = getComponent(nextState, effectiveDefenderId, ComponentType.TacticalDoctrine) as
        TacticalDoctrineComponent | undefined;
      if (canUseTriggeredReactionThisRound(defDoctrine, DND35E_RULE_KEY.DeflectRangedOncePerRound, 1)) {
        nextState = addComponent(
          nextState,
          effectiveDefenderId,
          incrementTriggeredReactionUse(defDoctrine, DND35E_RULE_KEY.DeflectRangedOncePerRound)
        );
        shotHit = false;
        anyDeflected = true;
        nextState = addMessage(
          nextState,
          'Incoming ranged weapon attack is deflected away!',
          MessageLogCategory.CombatMiss
        );
      }
    }
    let precisionBonus = 0;
    if (shotHit && canApplyRangedPrecision && shotIdx === 0) {
      precisionBonus = Math.max(0, evaluateDiceExpression(`${rangedPrecisionPoolDice}d8`).total);
      rangedPrecisionDiceUsed = rangedPrecisionPoolDice;
    }
    const rawShotDamage = shotHit ? rollResult.totalDamage + precisionBonus : 0;
    const shotDamage =
      effectiveIncomingDamageMultiplier !== undefined && effectiveIncomingDamageMultiplier !== 1
        ? Math.max(0, Math.floor(rawShotDamage * effectiveIncomingDamageMultiplier))
        : rawShotDamage;
    if (shotHit) {
      hitsCount++;
      cumulativeDamage += shotDamage;
    }
    if (rollResult.isCriticalConfirmed) anyCritConfirmed = true;
    if (rollResult.rerolledMiss === true) anyRerolledMiss = true;

    if (shotHit && shotDamage > 0) {
      const existingDmg = getComponent(nextState, effectiveDefenderId, ComponentType.Damage) as
        DamageComponent | undefined;
      const inst = {
        amount: shotDamage,
        sourceEntityId: attackerId,
        tags: [DND35E_COMBAT_EFFECT_TAG.Ranged, 'physical', options.damageType ?? 'piercing']
      };
      nextState = addComponent(nextState, effectiveDefenderId, {
        type: ComponentType.Damage,
        instances: [...(existingDmg?.instances ?? []), inst]
      });
      nextState = processDnD35eDamage(nextState);
    }

    if (options.ammoItemEntityId !== undefined && !weaponReturned) {
      const ammoComp = getComponent(nextState, options.ammoItemEntityId, ComponentType.Item) as
        ItemComponent | undefined;
      const ammoDef = ammoComp ? getDnD35ItemDefinition(nextState.campaign, ammoComp.itemId) : undefined;
      const ammoRenderable = getComponent(nextState, options.ammoItemEntityId, ComponentType.Renderable) as
        RenderableComponent | undefined;
      const breakage = ammoDef?.ammunitionBreakage;
      nextState = consumeOneChargeOrDestroyActorItem(nextState, attackerId, options.ammoItemEntityId);

      if (ammoComp && breakage) {
        if (shotHit && breakage.destroyOnHit) {
          ammoOutcome = 'destroyed_on_hit';
        } else if (!shotHit) {
          const rollPct = options.forcedBreakageRollPercent ?? Math.floor(rng.getUniform() * 100) + 1;
          const breaksOnMiss = rollPct <= breakage.missBreakChancePercent;
          if (breaksOnMiss || !breakage.recoverableOnMissSurvive) {
            ammoOutcome = 'broken_on_miss';
          } else {
            const defPos = getComponent(nextState, effectiveDefenderId, ComponentType.Position) as
              PositionComponent | undefined;
            const [afterSpawn, floorAmmoId] = createEntity(nextState);
            nextState = addComponent(afterSpawn, floorAmmoId, {
              type: ComponentType.Position,
              x: defPos?.x ?? 0,
              y: defPos?.y ?? 0,
              ...(defPos?.z !== undefined ? { z: defPos.z } : {})
            });
            nextState = addComponent(nextState, floorAmmoId, {
              type: ComponentType.Item,
              itemId: ammoComp.itemId,
              instanceId: toItemInstanceId(`${ammoComp.itemId}_recovered_${floorAmmoId}`),
              charges: 1,
              ...(ammoComp.casterLevel !== undefined ? { casterLevel: ammoComp.casterLevel } : {}),
              ...(ammoComp.enhancements !== undefined ? { enhancements: [...ammoComp.enhancements] } : {})
            });
            if (ammoRenderable) {
              nextState = addComponent(nextState, floorAmmoId, ammoRenderable);
            } else if (ammoDef) {
              nextState = addComponent(nextState, floorAmmoId, {
                type: ComponentType.Renderable,
                glyph: ammoDef.glyph,
                fg: ammoDef.fg,
                bg: ammoDef.bg
              });
            }
            ammoOutcome = 'recovered_on_floor';
            recoveredAmmoEntityId = floorAmmoId;
          }
        }
      } else if (ammoComp) {
        ammoOutcome = shotHit ? 'destroyed_on_hit' : 'broken_on_miss';
      }
    }

    if (remainingAmmoCounter !== undefined && !weaponReturned) {
      remainingAmmoCounter = Math.max(0, remainingAmmoCounter - 1);
    }
  }

  const ammoRemainingAfter = remainingAmmoCounter ?? 0;

  return {
    state: nextState,
    allowed: true,
    hit: hitsCount > 0,
    isCriticalConfirmed: anyCritConfirmed,
    rangePenalty,
    firingIntoMeleePenalty,
    effectiveCoverAcBonus,
    effectiveConcealmentPercent,
    pointBlankBonusApplied: isPointBlank && pbsBonus > 0,
    effectiveStrDamageBonus,
    totalAttackBonus: effectiveAttackBonus,
    totalDamage: cumulativeDamage,
    ammoRemainingAfter,
    ammoOutcome,
    ...(recoveredAmmoEntityId !== undefined ? { recoveredAmmoEntityId } : {}),
    weaponReturned,
    rerolledMiss: anyRerolledMiss,
    shotsFired,
    hitsCount,
    ...(rangedPrecisionDiceUsed > 0 ? { rangedPrecisionDiceUsed } : {}),
    ...(anyDeflected ? { deflected: true } : {})
  };
}
