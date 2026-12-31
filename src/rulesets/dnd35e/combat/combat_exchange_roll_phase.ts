import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getFeaturePhaseState, setFeaturePhaseState } from '../../../systems/stance.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_FEATURE_TAG,
  DND35E_RULE_KEY,
  DND35E_TAG_PREFIX,
  DR_BYPASS_KEY,
  hasBypassTag
} from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { applyNegativeLevelsToActor } from '../progression/ledger_level_drain.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { DnD35DamageType, DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveAttackRoll, type AttackResolutionResult } from './attack_roll.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import { finalizeStrikeAcfStateUpdates, type resolveSmiteAndChargeContext } from './combat_acf_riders.ts';
import { resolveNaturalWeaponOnHitRiders, resolveOnDropCleaveFollowup } from './combat_exchange_phases.ts';
import { executeDnD35eGrappleAction } from './grapple_resolver.ts';
import { resolveMeleeHitExaltedAndAuraTriggers } from './invariant_enforcement.ts';
import { summarizeConditionEffects } from './maneuvers_conditions.ts';
import { applyPostStrikeRetaliationPhase } from './retaliation_resolver.ts';
import { tryApplyPostRollSubstitution, tryConsumePreRollSubstitution } from './roll_intervention.ts';
import { collectActorReactiveCombatTriggers, resolveOnMissReactiveTriggers } from './stance_reactive_triggers.ts';
import { REACTIVE_COMBAT_TRIGGER_UNITS } from './stance_reactive_units.ts';
import {
  isTargetImmuneToCriticalHits,
  queueAndProcessStrikeDamage,
  resolveStrikeTargetAndDeclaredBonuses,
  runAttackRollWithDeclarativeReroll,
  runDecoyInterceptionPhase
} from './strike_shared_phases.ts';

type SmiteAndChargeContext = ReturnType<typeof resolveSmiteAndChargeContext>;

/** Result of evaluating Phase 2 strike roll (or early miss/incorporeal/brilliant-energy termination). */
export type StrikeRollPhaseOutcome =
  | {
      readonly hit: false;
      readonly state: GameState;
    }
  | {
      readonly hit: true;
      readonly state: GameState;
      readonly targetAC: number;
      readonly targetImmuneToCrits: boolean;
      readonly rollResult: AttackResolutionResult;
      readonly dualD20BonusTriggered?: boolean | undefined;
    };

/**
 * Resolves Phase 2 of the combat exchange: Brilliant Energy nonliving check, critical immunity,
 * attack roll, miss logging, and ACF state finalization on misses.
 */
export function resolveStrikeExchangeRollPhase(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly bypassTags: ReadonlyArray<string>;
  readonly strikeLabel: string;
  readonly effectiveAttackBonus: number;
  readonly concealmentMissChance: number;
  readonly nonVisualMissChance?: number | undefined;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly defenderData: DnD35EntityData;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly smiteCtx: SmiteAndChargeContext;
  readonly isDecisiveStrike: boolean;
  readonly forcedAttackRoll: number | undefined;
  readonly forcedDecoyRoll?: number | undefined;
  readonly touchAttackOnly?: boolean | undefined;
  readonly dealsNoHpDamage?: boolean | undefined;
  readonly targetFlatFootedForStrike?: boolean | undefined;
  readonly attackerUnseenByDefender?: boolean | undefined;
  readonly attackBonusOffset?: number | undefined;
  readonly critConfirmBonusOffset?: number | undefined;
  readonly attackEffectTags?: ReadonlyArray<string> | undefined;
  readonly isFlanking?: boolean | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly extraDefenderAcBonus?: number | undefined;
  readonly isReactiveFollowup?: boolean | undefined;
  readonly noStrengthBonus?: boolean | undefined;
  readonly forcedDamageRolls?: ReadonlyArray<number> | undefined;
  readonly dualD20ChoiceBonus?:
    | {
        readonly bonusDice: string;
        readonly damageType: string;
      }
    | undefined;
}): StrikeRollPhaseOutcome {
  const {
    attackerId,
    defenderId,
    strike,
    bypassTags,
    strikeLabel,
    effectiveAttackBonus,
    concealmentMissChance,
    nonVisualMissChance,
    attackerSelfTags,
    defenderSelfTags,
    defenderData,
    attackerEval,
    defenderEval,
    smiteCtx,
    isDecisiveStrike,
    forcedAttackRoll,
    forcedDecoyRoll,
    touchAttackOnly,
    dealsNoHpDamage,
    targetFlatFootedForStrike,
    attackerUnseenByDefender,
    attackBonusOffset,
    critConfirmBonusOffset,
    attackEffectTags,
    isFlanking,
    defenseAcFloor,
    extraDefenderAcBonus,
    isReactiveFollowup,
    noStrengthBonus,
    forcedDamageRolls
  } = params;
  let runningState = params.state;

  const isBrilliantEnergy = bypassTags.includes(DR_BYPASS_KEY.BrilliantEnergy);
  const isDefenderNonliving =
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}undead`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}construct`) ||
    getComponent(runningState, defenderId, ComponentType.Structural) !== undefined;

  if (isBrilliantEnergy && isDefenderNonliving) {
    runningState = addMessage(
      runningState,
      `${strikeLabel} (Brilliant Energy) passes harmlessly through nonliving matter!`,
      MessageLogCategory.CombatMiss
    );
    runningState = finalizeStrikeAcfStateUpdates({
      state: runningState,
      attackerId,
      defenderId,
      attackerSelfTags,
      hit: false,
      smiteCtx,
      isDecisiveStrike
    });
    return { hit: false, state: runningState };
  }

  const effectiveIsTouch = strike.isTouchAttack || touchAttackOnly === true;
  const brilliantAdjustedDefenderEval =
    isBrilliantEnergy && !effectiveIsTouch
      ? (evaluateDnD35eEntityDAG(
          runningState,
          defenderId,
          { targetTags: attackerSelfTags, effectTags: [DR_BYPASS_KEY.BrilliantEnergy] },
          { dndData: defenderData, selfTags: defenderSelfTags }
        ) ?? defenderEval)
      : defenderEval;

  const baseTargetAC = effectiveIsTouch
    ? defenderEval.dagResult.acBreakdown.touchAC
    : brilliantAdjustedDefenderEval.dagResult.acBreakdown.fullAC;
  const flatFootedTargetAC = effectiveIsTouch
    ? Math.min(defenderEval.dagResult.acBreakdown.touchAC, defenderEval.dagResult.acBreakdown.flatFootedAC)
    : brilliantAdjustedDefenderEval.dagResult.acBreakdown.flatFootedAC;
  const denyDefenderDexForStrike = targetFlatFootedForStrike === true || attackerUnseenByDefender === true;
  let sharedSquareCoverBonus = 0;
  const defStatuses = getComponent(runningState, defenderId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const defPos = getComponent(runningState, defenderId, ComponentType.Position) as PositionComponent | undefined;
  if (defStatuses && defPos) {
    const hasActiveOverlapHost = defStatuses.activeEffects.some((eff) => {
      if (eff.duration <= 0 && eff.isPermanent !== true) return false;
      if (eff.sharedSquareAnchorEntityId === undefined) return false;
      if (eff.effectId !== 'status:shared_square_cover' && !eff.grantedTags?.includes('status:shared_square_cover')) {
        return false;
      }
      const hostId = eff.sharedSquareAnchorEntityId;
      if (getComponent(runningState, hostId, ComponentType.Death) !== undefined) return false;
      const hostFighter = getComponent(runningState, hostId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!hostFighter || hostFighter.hp <= 0) return false;
      const hostPos = getComponent(runningState, hostId, ComponentType.Position) as PositionComponent | undefined;
      if (!hostPos) return false;
      const dW = Math.max(1, defPos.footprintWidth ?? 1);
      const dH = Math.max(1, defPos.footprintHeight ?? 1);
      const hW = Math.max(1, hostPos.footprintWidth ?? 1);
      const hH = Math.max(1, hostPos.footprintHeight ?? 1);
      return (
        defPos.x < hostPos.x + hW && defPos.x + dW > hostPos.x && defPos.y < hostPos.y + hH && defPos.y + dH > hostPos.y
      );
    });
    if (hasActiveOverlapHost) {
      sharedSquareCoverBonus = 4;
    }
  }
  const computedTargetAC =
    (denyDefenderDexForStrike ? Math.min(baseTargetAC, flatFootedTargetAC) : baseTargetAC) +
    (extraDefenderAcBonus ?? 0) +
    sharedSquareCoverBonus;
  const targetAC = defenseAcFloor !== undefined ? Math.max(computedTargetAC, defenseAcFloor) : computedTargetAC;

  const isIncorporealWithoutGhostTouch =
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Subtype}incorporeal`) &&
    !bypassTags.includes('ghost_touch') &&
    !hasBypassTag(bypassTags, DR_BYPASS_KEY.Incorporeal);
  const targetImmuneToCrits = isTargetImmuneToCriticalHits(defenderData, defenderSelfTags, {
    isIncorporealWithoutGhostTouch,
    attackerSelfTags
  });

  const strikeBonuses = resolveStrikeTargetAndDeclaredBonuses({
    state: runningState,
    attackerId,
    attackerSelfTags,
    defenderModifiers: defenderEval.statModifiers,
    defenderSelfTags
  });
  runningState = strikeBonuses.state;
  const targetGrantedAtkBonus = strikeBonuses.targetGrantedAttackBonus;
  const targetGrantedDmgBonus = strikeBonuses.targetGrantedDamageBonus;

  const critConfirmMods = (attackerEval.statModifiers ?? []).filter(
    (m) => m.targetStat === 'crit_confirm' && m.excludeSourceEntityId !== defenderId
  );
  const critConfirmBonus =
    (critConfirmMods.length > 0
      ? resolveTypedModifiers(critConfirmMods, {
          selfTags: attackerSelfTags,
          targetTags: defenderSelfTags,
          ...(attackEffectTags !== undefined ? { effectTags: attackEffectTags } : {})
        })
      : 0) +
    strikeBonuses.targetGrantedCritConfirmBonus +
    (critConfirmBonusOffset ?? 0);

  // Marginal flanked / flat-footed damage bonus (e.g., Warblade Battle Cunning): evaluate delta against
  // contextual combat tags not already present on defenderSelfTags so pre-tagged flat-footed targets never double-count.
  const defenderHasUncanny =
    defenderSelfTags.includes(DND35E_FEATURE_TAG.UncannyDodge) ||
    defenderSelfTags.includes(DND35E_FEATURE_TAG.ImprovedUncannyDodge);
  const contextualTargetTags: string[] = [...defenderSelfTags];
  if (isFlanking === true) {
    if (!contextualTargetTags.includes('target:flanked')) contextualTargetTags.push('target:flanked');
    if (!contextualTargetTags.includes('status:flanked')) contextualTargetTags.push('status:flanked');
  }
  if (denyDefenderDexForStrike && !defenderHasUncanny) {
    if (!contextualTargetTags.includes('condition:flat_footed')) contextualTargetTags.push('condition:flat_footed');
  }
  let marginalContextualDamageBonus = 0;
  if (contextualTargetTags.length > defenderSelfTags.length) {
    const damageMods = (attackerEval.statModifiers ?? []).filter(
      (m) => m.targetStat === 'damage' && m.excludeSourceEntityId !== defenderId
    );
    if (damageMods.length > 0) {
      const baseDmg = resolveTypedModifiers(damageMods, {
        selfTags: attackerSelfTags,
        targetTags: defenderSelfTags,
        ...(attackEffectTags !== undefined ? { effectTags: attackEffectTags } : {})
      });
      const contextDmg = resolveTypedModifiers(damageMods, {
        selfTags: attackerSelfTags,
        targetTags: contextualTargetTags,
        ...(attackEffectTags !== undefined ? { effectTags: attackEffectTags } : {})
      });
      marginalContextualDamageBonus += contextDmg - baseDmg;
    }
    const strikeDamageMods = (attackerEval.statModifiers ?? []).filter(
      (m) => m.targetStat === 'strike_damage' && m.excludeSourceEntityId !== defenderId
    );
    if (strikeDamageMods.length > 0) {
      const baseStrikeDmg = resolveTypedModifiers(strikeDamageMods, {
        selfTags: attackerSelfTags,
        targetTags: defenderSelfTags,
        ...(attackEffectTags !== undefined ? { effectTags: attackEffectTags } : {})
      });
      const contextStrikeDmg = resolveTypedModifiers(strikeDamageMods, {
        selfTags: attackerSelfTags,
        targetTags: contextualTargetTags,
        ...(attackEffectTags !== undefined ? { effectTags: attackEffectTags } : {})
      });
      marginalContextualDamageBonus += contextStrikeDmg - baseStrikeDmg;
    }
  }

  const atkStatMods = (attackerEval.statModifiers ?? []).filter(
    (m) => m.targetStat === 'attack' || m.targetStat === 'melee_attack'
  );
  let excludedSourceAttackDelta = 0;
  if (atkStatMods.some((m) => m.excludeSourceEntityId === defenderId)) {
    const atkEvalCtx = {
      selfTags: attackerSelfTags,
      targetTags: defenderSelfTags,
      ...(attackEffectTags !== undefined ? { effectTags: attackEffectTags } : {})
    };
    const withAllAtk = resolveTypedModifiers(atkStatMods, atkEvalCtx);
    const withoutExcludedAtk = resolveTypedModifiers(
      atkStatMods.filter((m) => m.excludeSourceEntityId !== defenderId),
      atkEvalCtx
    );
    excludedSourceAttackDelta = withoutExcludedAtk - withAllAtk;
  }

  const hasMutualBlindAdvantage =
    (attackerEval.ruleOverrides ?? []).some(
      (r) => r.ruleKey === DND35E_RULE_KEY.SelfBlindCounterBlind && r.value === true
    ) &&
    attackerSelfTags.includes('condition:blinded') &&
    defenderSelfTags.includes('condition:blinded');
  const effectiveConcealmentMissChance = hasMutualBlindAdvantage ? 0 : concealmentMissChance;
  const effectiveRollAttackBonus =
    effectiveAttackBonus +
    excludedSourceAttackDelta +
    smiteCtx.smiteAttackBonus +
    strikeBonuses.armedDeclaredAttackBonus +
    targetGrantedAtkBonus +
    (attackBonusOffset ?? 0) +
    (hasMutualBlindAdvantage ? 4 : 0);
  const effectiveFlatDamageBonus =
    (noStrengthBonus === true ? 0 : strike.strDamageBonus) +
    strike.doctrineDamageBonus +
    strike.flatDamageBonus +
    smiteCtx.smiteDamageBonus +
    targetGrantedDmgBonus +
    marginalContextualDamageBonus +
    (hasMutualBlindAdvantage ? 4 : 0);
  const hasBlindFight = attackerEval.hasBlindFight;
  const effectiveNonVisualMiss = nonVisualMissChance ?? 0;
  const canRerollNonVisualMissChance = smiteCtx.rerollIncorporealMissChance && isIncorporealWithoutGhostTouch;

  const explodingMaxDamageDice = (attackerEval.ruleOverrides ?? []).some(
    (r) => r.ruleKey === DND35E_RULE_KEY.ExplodingMaxDamageDice && r.value === true
  );
  let preSubFixedRoll: number | undefined;
  let preSubSuppressCrit = true;
  if (forcedAttackRoll === undefined) {
    const preSub = tryConsumePreRollSubstitution({
      state: runningState,
      entityId: attackerId,
      rollKind: 'attack',
      ...(attackEffectTags !== undefined ? { effectTags: attackEffectTags } : {}),
      selfTags: attackerSelfTags
    });
    runningState = preSub.state;
    if (preSub.substituted && preSub.substitutedValue !== undefined) {
      preSubFixedRoll = preSub.substitutedValue;
      preSubSuppressCrit = preSub.suppressCriticalThreat !== false;
    }
  }

  let effectiveForcedAttackRoll = forcedAttackRoll;
  let dualD20BonusTriggered = false;
  if (params.dualD20ChoiceBonus && effectiveForcedAttackRoll === undefined && preSubFixedRoll === undefined) {
    const d1 = rollD20('attack', 0).naturalRoll;
    const d2 = rollD20('attack', 0).naturalRoll;
    const d1Hits = d1 === 20 || (d1 !== 1 && d1 + effectiveRollAttackBonus >= targetAC);
    const d2Hits = d2 === 20 || (d2 !== 1 && d2 + effectiveRollAttackBonus >= targetAC);
    if (d1Hits && d2Hits) {
      effectiveForcedAttackRoll = Math.min(d1, d2);
      dualD20BonusTriggered = true;
    } else {
      effectiveForcedAttackRoll = Math.max(d1, d2);
    }
  }

  let rollResult = resolveAttackRoll({
    attackBonus: effectiveRollAttackBonus,
    ...(critConfirmBonus !== 0 ? { critConfirmBonus } : {}),
    targetAC,
    weaponDice: strike.weaponDice,
    strModifier: 0,
    handedness: 'one_handed',
    flatDamageBonus: effectiveFlatDamageBonus,
    critThreatMin: strike.critThreatMin,
    critMultiplier: strike.critMultiplier,
    targetImmuneToCrits,
    hasBlindFight,
    ...(canRerollNonVisualMissChance ? { canRerollNonVisualMissChance: true } : {}),
    ...(defenderEval.dagResult.fortificationPercent !== undefined
      ? { fortificationPercent: defenderEval.dagResult.fortificationPercent }
      : {}),
    ...(effectiveConcealmentMissChance > 0 ? { concealmentMissChancePercent: effectiveConcealmentMissChance } : {}),
    ...(effectiveNonVisualMiss > 0 ? { nonVisualMissChancePercent: effectiveNonVisualMiss } : {}),
    ...(attackerEval.dagResult.outgoingMissChancePercent !== undefined &&
    attackerEval.dagResult.outgoingMissChancePercent > 0
      ? { outgoingMissChancePercent: attackerEval.dagResult.outgoingMissChancePercent }
      : {}),
    ...(strike.autoHit === true ? { autoHit: true } : {}),
    ...(strike.dealsNoHpDamage === true || dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
    ...(explodingMaxDamageDice ? { explodingMaxDamageDice: true } : {}),
    ...(forcedDamageRolls !== undefined ? { forcedDamageRolls } : {}),
    ...(preSubFixedRoll !== undefined
      ? { fixedNaturalRoll: preSubFixedRoll, suppressCriticalThreatOnFixedRoll: preSubSuppressCrit }
      : {}),
    ...(effectiveForcedAttackRoll !== undefined ? { forcedAttackRoll: effectiveForcedAttackRoll } : {})
  });

  if (
    !rollResult.missedDueToConcealment &&
    strike.autoHit !== true &&
    preSubFixedRoll === undefined &&
    effectiveForcedAttackRoll === undefined
  ) {
    const postSub = tryApplyPostRollSubstitution({
      state: runningState,
      entityId: attackerId,
      rollKind: 'attack',
      ...(attackEffectTags !== undefined ? { effectTags: attackEffectTags } : {}),
      selfTags: attackerSelfTags,
      initialNaturalRoll: rollResult.naturalAttackRoll
    });
    runningState = postSub.state;
    if (postSub.substituted) {
      rollResult = resolveAttackRoll({
        attackBonus: effectiveRollAttackBonus,
        ...(critConfirmBonus !== 0 ? { critConfirmBonus } : {}),
        targetAC,
        weaponDice: strike.weaponDice,
        strModifier: 0,
        handedness: 'one_handed',
        flatDamageBonus: effectiveFlatDamageBonus,
        critThreatMin: strike.critThreatMin,
        critMultiplier: strike.critMultiplier,
        targetImmuneToCrits,
        hasBlindFight,
        ...(strike.dealsNoHpDamage === true || dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
        ...(explodingMaxDamageDice ? { explodingMaxDamageDice: true } : {}),
        ...(forcedDamageRolls !== undefined ? { forcedDamageRolls } : {}),
        fixedNaturalRoll: postSub.naturalRoll,
        suppressCriticalThreatOnFixedRoll: postSub.suppressCriticalThreat !== false
      });
    }
  }

  const rerollPhase = runAttackRollWithDeclarativeReroll({
    state: runningState,
    attackerId,
    rollLabel: strikeLabel,
    initialResult: rollResult,
    retryRoll: (bonusDelta) =>
      resolveAttackRoll({
        attackBonus: effectiveRollAttackBonus + bonusDelta,
        ...(critConfirmBonus !== 0 ? { critConfirmBonus } : {}),
        targetAC,
        weaponDice: strike.weaponDice,
        strModifier: 0,
        handedness: 'one_handed',
        flatDamageBonus: effectiveFlatDamageBonus,
        critThreatMin: strike.critThreatMin,
        critMultiplier: strike.critMultiplier,
        targetImmuneToCrits,
        hasBlindFight,
        ...(strike.dealsNoHpDamage === true || dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
        ...(defenderEval.dagResult.fortificationPercent !== undefined
          ? { fortificationPercent: defenderEval.dagResult.fortificationPercent }
          : {})
      })
  });
  runningState = rerollPhase.state;
  rollResult = rerollPhase.rollResult;

  const decoyPhase = runDecoyInterceptionPhase({
    state: runningState,
    attackerId,
    defenderId,
    rollResult,
    autoHit: strike.autoHit === true,
    attackerEval,
    defenderEval,
    attackerSelfTags,
    defenderSelfTags,
    ...(forcedDecoyRoll !== undefined ? { forcedDecoyRoll } : {})
  });
  runningState = decoyPhase.state;
  if (decoyPhase.intercepted) {
    runningState = finalizeStrikeAcfStateUpdates({
      state: runningState,
      attackerId,
      defenderId,
      attackerSelfTags,
      hit: false,
      smiteCtx,
      isDecisiveStrike
    });
    return { hit: false, state: runningState };
  }

  if (!rollResult.hit) {
    const missedByMissChance = rollResult.missedDueToConcealment === true || rollResult.missedDueToNonVisual === true;
    if (missedByMissChance && !isReactiveFollowup) {
      const defCond = summarizeConditionEffects(defenderData.conditions ?? []);
      if (!defCond.losesDexToAC) {
        const sysContent = getDnD35SystemContent(runningState.campaign);
        const triggers = collectActorReactiveCombatTriggers(runningState, defenderId, sysContent);
        const redirectTrigger = triggers.find((t) => t.kind === 'on_miss_chance_redirect');
        if (redirectTrigger && redirectTrigger.kind === 'on_miss_chance_redirect') {
          runningState = REACTIVE_COMBAT_TRIGGER_UNITS.on_miss_chance_redirect.execute(redirectTrigger, {
            state: runningState,
            ownerId: defenderId,
            attackerId,
            defenderId,
            sysContent: sysContent ?? undefined,
            executeFreeAttack: (s: GameState, atkId: EntityId, redirectTargetId: EntityId): GameState => {
              const redirEval = evaluateDnD35eEntityDAG(s, redirectTargetId);
              const redirAC = redirEval
                ? effectiveIsTouch
                  ? redirEval.dagResult.acBreakdown.touchAC
                  : redirEval.dagResult.acBreakdown.fullAC
                : targetAC;
              const redirRoll = resolveAttackRoll({
                attackBonus: effectiveRollAttackBonus,
                ...(critConfirmBonus !== 0 ? { critConfirmBonus } : {}),
                targetAC: redirAC,
                weaponDice: strike.weaponDice,
                strModifier: 0,
                handedness: 'one_handed',
                flatDamageBonus: effectiveFlatDamageBonus,
                critThreatMin: strike.critThreatMin,
                critMultiplier: strike.critMultiplier,
                hasBlindFight,
                ...(strike.dealsNoHpDamage === true || dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {})
              });
              if (redirRoll.hit && redirRoll.totalDamage > 0) {
                return queueAndProcessStrikeDamage({
                  state: s,
                  attackerId: atkId,
                  defenderId: redirectTargetId,
                  entries: [
                    {
                      baseAmount: redirRoll.totalDamage,
                      tags: [
                        'melee',
                        strike.isEnergyAttack ? 'energy' : 'physical',
                        strike.weaponDamageType,
                        ...bypassTags
                      ]
                    }
                  ],
                  processImmediately: true
                }).state;
              }
              return addMessage(s, `${strikeLabel} redirected attack misses!`, MessageLogCategory.CombatMiss);
            }
          });
        }
      }
    }
    const missReason = rollResult.missedDueToNonVisual
      ? ' (Missed due to Incorporeality!)'
      : rollResult.missedDueToConcealment
        ? ' (Missed due to Concealment!)'
        : '';
    runningState = addMessage(
      runningState,
      `[d20: ${rollResult.naturalAttackRoll} + ${effectiveRollAttackBonus} = ${rollResult.totalAttackRoll} vs AC ${targetAC}] ${strikeLabel} misses${missReason}!`,
      MessageLogCategory.CombatMiss
    );
    runningState = finalizeStrikeAcfStateUpdates({
      state: runningState,
      attackerId,
      defenderId,
      attackerSelfTags,
      hit: false,
      smiteCtx,
      isDecisiveStrike
    });
    runningState = resolveOnMissReactiveTriggers({
      state: runningState,
      attackerId,
      defenderId,
      isReactiveFollowup
    });
    return { hit: false, state: runningState };
  }

  return {
    hit: true,
    state: runningState,
    targetAC,
    targetImmuneToCrits,
    rollResult,
    ...(dualD20BonusTriggered ? { dualD20BonusTriggered: true } : {})
  };
}

/**
 * Executes Phase 4 & 5 post-hit followups: natural-weapon riders, active retaliation,
 * exalted/aura hit triggers, and Cleave followup strikes when the defender drops.
 */
export function finalizePostHitStrikeFollowup(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly weaponDamageType: DnD35DamageType;
  readonly bypassTags: ReadonlyArray<string>;
  readonly rawPhysicalDamage: number;
  readonly totalDamageDealt: number;
  readonly targetAC: number;
  readonly currentDefenderHp: number;
  readonly cleavesCount: number;
  readonly attackerData: DnD35EntityData;
  readonly defenderData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly forcedAttackRoll: number | undefined;
  readonly forcedRiderSaveRoll: number | undefined;
}): { readonly state: GameState; readonly cleavesCount: number; readonly foeDropped: boolean } {
  const {
    attackerId,
    defenderId,
    strike,
    weaponDamageType,
    bypassTags,
    rawPhysicalDamage,
    totalDamageDealt,
    targetAC,
    currentDefenderHp,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    forcedAttackRoll,
    forcedRiderSaveRoll
  } = params;
  let runningState = params.state;
  let cleavesCount = params.cleavesCount;

  if (strike.onHitRiders && strike.onHitRiders.length > 0) {
    runningState = resolveNaturalWeaponOnHitRiders({
      state: runningState,
      attackerId,
      defenderId,
      onHitRiders: strike.onHitRiders,
      rawPhysicalDamage,
      weaponDamageType,
      bypassTags,
      attackerData,
      defenderData,
      attackerSelfTags,
      defenderSelfTags,
      attackerEval,
      defenderEval,
      ...(forcedRiderSaveRoll !== undefined ? { forcedRiderSaveRoll } : {})
    });
  }

  runningState = applyPostStrikeRetaliationPhase(
    runningState,
    attackerId,
    defenderId,
    attackerData,
    defenderSelfTags,
    attackerEval.statModifiers,
    attackerSelfTags
  );
  runningState = resolveMeleeHitExaltedAndAuraTriggers({
    state: runningState,
    attackerId,
    defenderId,
    isUnarmed: strike.weaponId === 'unarmed_strike' || strike.baseWeaponId === 'unarmed_strike',
    isNaturalWeapon: strike.naturalWeaponId !== undefined,
    ...(strike.weaponEntityId !== undefined ? { weaponEntityId: strike.weaponEntityId } : {}),
    totalDamageDealt,
    isLethalDamage: strike.weaponId !== 'sap',
    ...(forcedRiderSaveRoll !== undefined ? { forcedSaveRoll: forcedRiderSaveRoll } : {})
  });

  if (
    attackerSelfTags.includes('effect:on_hit_negative_level') &&
    currentDefenderHp > 0 &&
    !defenderSelfTags.includes('type:undead') &&
    !defenderSelfTags.includes('type:construct')
  ) {
    const prevDefenderNegLevels = getDnD35EntityData(runningState, defenderId).negativeLevels ?? 0;
    runningState = applyNegativeLevelsToActor(runningState, defenderId, prevDefenderNegLevels + 1);
    const atkStatuses = getComponent(runningState, attackerId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const trackedFeatureIds = (atkStatuses?.activeEffects ?? [])
      .filter((e) => (e.duration > 0 || e.isPermanent === true) && e.onExpireStoredPhaseAbilityLoss !== undefined)
      .map((e) => e.onExpireStoredPhaseAbilityLoss!.featureId);
    if (trackedFeatureIds.length > 0) {
      let atkDoctrine = getComponent(runningState, attackerId, ComponentType.TacticalDoctrine) as
        TacticalDoctrineComponent | undefined;
      for (const fid of trackedFeatureIds) {
        const curPhase = getFeaturePhaseState(atkDoctrine, fid);
        atkDoctrine = setFeaturePhaseState(atkDoctrine, fid, {
          ...(curPhase ?? { phase: 'active', armedTurn: runningState.globalTurn || 0 }),
          storedValue: (curPhase?.storedValue ?? 0) + 1
        });
      }
      if (atkDoctrine) {
        runningState = addComponent(runningState, attackerId, atkDoctrine);
      }
    }
  }

  const hasSnatch =
    attackerEval.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SnatchImprovedGrab && r.value === true) ===
    true;
  const isClawOrBiteStrike =
    strike.naturalWeaponId === 'claw' ||
    strike.naturalWeaponId === 'bite' ||
    strike.baseWeaponId === 'claw' ||
    strike.baseWeaponId === 'bite';
  if (hasSnatch && isClawOrBiteStrike && currentDefenderHp > 0 && !defenderData.conditions.includes('grappled')) {
    const attackerSize = attackerEval.dagResult.effectiveSize ?? attackerData.sizeCategory ?? 'medium';
    const defenderSize = defenderEval.dagResult.effectiveSize ?? defenderData.sizeCategory ?? 'medium';
    const attackerSizeRank = SIZE_METRICS[attackerSize].rankIndex;
    const defenderSizeRank = SIZE_METRICS[defenderSize].rankIndex;
    if (attackerSizeRank - defenderSizeRank >= 3) {
      runningState = executeDnD35eGrappleAction({
        state: runningState,
        attackerId,
        defenderId,
        bypassesTouchAttack: true,
        singleLimbImprovedGrab: true
      }).state;
    }
  }

  const foeDropped = currentDefenderHp <= 0;
  if (foeDropped) {
    const cleaveResult = resolveOnDropCleaveFollowup(
      runningState,
      attackerId,
      defenderId,
      strike,
      targetAC,
      attackerEval,
      cleavesCount,
      forcedAttackRoll
    );
    runningState = cleaveResult.state;
    cleavesCount = cleaveResult.cleavesUsed;
  }

  return { state: runningState, cleavesCount, foeDropped };
}
