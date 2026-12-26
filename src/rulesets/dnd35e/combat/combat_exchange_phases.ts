import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import {
  evaluateConcealmentAndSenses,
  FLANKING_ATTACK_BONUS,
  resolveTileLightReading
} from '../spatial/cover_senses.ts';
import { evaluateDnD35eElevationCombat } from '../spatial/dnd35e_spatial_3d.ts';
import { evaluateEntityFlankingTarget } from '../spatial/flanking_graph.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import {
  resolveActorEffectiveSensoryProfile,
  resolveEffectiveScentDetectionRangeFt
} from '../spatial/sense_resolver.ts';
import { isActorDusted } from '../spatial/stealth_resolver.ts';
import { resolveDnD35eRulesetOptions } from '../srd_registry.ts';
import { DND35E_GAZE_DEFENSE_KEY, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import type { DnD35DamageType, DnD35EntityData, OnHitRiderDescriptor } from '../types/dnd35e.types.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveAttackRoll } from './attack_roll.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import { exposeActorToAffliction } from '../afflictions/affliction_exposure.ts';
import { resolveCleaveFollowupEligibility } from './cleave_whirlwind.ts';
import { mitigateIncomingDamage, resolveEffectiveDamageReduction } from './damage_vitality.ts';
import { actorEmitsGazeAura } from './gaze_defense.ts';
import { resolveEffectiveEnergyResistance } from './invariant_scaling.ts';
import { resolveSpecialAbilitySaveDc, shouldTriggerOnHitRider } from './maneuvers_conditions.ts';
import { findEquippedRustTargetMetalItem, ON_HIT_RIDER_STRATEGIES } from './on_hit_rider_strategies.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';

/** Standard untyped Charge attack roll bonus (`+2`, PHB p. 154). */
export const CHARGE_ATTACK_BONUS = 2;

/** Standard total concealment miss chance percentage (`50%`). */
const TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT = 50;

/** Context resolved during Phase 1 (`PreAttackPhase`) of a strike exchange. */
export interface PreAttackContext {
  readonly effectiveAttackBonus: number;
  readonly strikeLabel: string;
  readonly concealmentMissChance: number;
  readonly isFlanking: boolean;
}

/**
 * Resolves Phase 1 (`PreAttackPhase`): Spatial flanking, tile illumination, and observer sensory concealment.
 *
 * @param state Immutable GameState.
 * @param attackerId Attacking entity ID.
 * @param defenderId Defending entity ID.
 * @param strike The attack strike being executed.
 * @param strikeIndex Index of strike in routine.
 * @param totalStrikes Total strikes in routine.
 * @param attackerData Attacker entity D&D data.
 * @param defenderData Defender entity D&D data.
 * @param attackerSelfTags Attacker semantic tags.
 * @param defenderSelfTags Defender semantic tags.
 * @param attackerEval Attacker DAG evaluation.
 * @param defenderEval Defender DAG evaluation.
 * @returns PreAttackContext with synthesized attack bonus, label, and concealment.
 */
export function resolveStrikePreAttackContext(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  strike: DnD35ResolvedStrikeProfile,
  strikeIndex: number,
  totalStrikes: number,
  attackerData: DnD35EntityData,
  defenderData: DnD35EntityData,
  attackerSelfTags: ReadonlyArray<string>,
  defenderSelfTags: ReadonlyArray<string>,
  attackerEval: DnD35EntityDAGResult,
  defenderEval: DnD35EntityDAGResult,
  isChargeAttack?: boolean
): PreAttackContext {
  const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  const defenderPos = getComponent(state, defenderId, ComponentType.Position) as PositionComponent | undefined;

  let flankingBonus = 0;
  let isFlanking = false;
  if (attackerPos && defenderPos) {
    isFlanking = evaluateEntityFlankingTarget({
      state,
      attackerId,
      defenderId,
      attackerPos,
      defenderPos,
      attackerData,
      defenderData,
      attackerSelfTags,
      defenderSelfTags
    });
    if (isFlanking) {
      flankingBonus = attackerEval.dagResult.flankingBonus ?? FLANKING_ATTACK_BONUS;
    }
  }

  let concealmentMissChance = defenderEval.dagResult.concealmentMissChancePercent ?? 0;
  if (attackerPos && defenderPos) {
    const tileLight = resolveTileLightReading(state, defenderPos.x, defenderPos.y, undefined, defenderPos.z ?? 0);
    const rawObserverSenses = resolveActorEffectiveSensoryProfile(state, attackerId, attackerEval);
    const effScentRangeFt = resolveEffectiveScentDetectionRangeFt({
      baseScentRangeFt: rawObserverSenses.scentRangeFt,
      targetModifiers: defenderEval.statModifiers,
      targetSelfTags: defenderSelfTags
    });
    const observerSenses = { ...rawObserverSenses, scentRangeFt: effScentRangeFt };
    const targetInvisible = defenderSelfTags.includes(DND35E_TRAIT_TAG.Invisible);
    const targetBlurred = defenderSelfTags.includes(DND35E_TRAIT_TAG.Blurred);
    const targetDusted = isActorDusted(state, defenderId);
    const sensoryConcealment = evaluateConcealmentAndSenses(tileLight.level, attackerPos, defenderPos, observerSenses, {
      ...(targetInvisible ? { targetInvisible: true } : {}),
      ...(targetBlurred ? { targetBlurred: true } : {}),
      ...(targetDusted ? { targetDusted: true } : {}),
      ...(tileLight.isMagicalDarkness === true ? { isMagicalDarkness: true } : {})
    });
    concealmentMissChance = Math.max(concealmentMissChance, sensoryConcealment.missChancePercent);
    if (attackerSelfTags.includes('condition:blinded')) {
      const distFt = Math.max(Math.abs(attackerPos.x - defenderPos.x), Math.abs(attackerPos.y - defenderPos.y)) * 5;
      if (observerSenses.blindsightRangeFt <= 0 || distFt > observerSenses.blindsightRangeFt) {
        concealmentMissChance = Math.max(concealmentMissChance, TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT);
      }
    }
    if (attackerSelfTags.includes(DND35E_GAZE_DEFENSE_KEY.TagAvertingEyes) && actorEmitsGazeAura(state, defenderId)) {
      concealmentMissChance = Math.max(concealmentMissChance, TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT);
    }
  }

  const chargeBonus = isChargeAttack === true ? CHARGE_ATTACK_BONUS : 0;
  const elevationEval = evaluateDnD35eElevationCombat(state, attackerId, defenderId);
  let strikeLabel = strike.label;
  if (totalStrikes > 1 && strike.attackSource === 'manufactured_primary') {
    strikeLabel = `${strikeLabel} (Iterative ${strikeIndex + 1})`;
  }
  if (chargeBonus > 0) {
    strikeLabel = `${strikeLabel} [Charge +${chargeBonus}]`;
  }
  if (elevationEval.attackBonus > 0 && elevationEval.label) {
    strikeLabel = `${strikeLabel} [${elevationEval.label}]`;
  }
  if (isFlanking) {
    strikeLabel = `${strikeLabel} [Flanking +${flankingBonus}]`;
  }

  return {
    effectiveAttackBonus: strike.attackBonus + flankingBonus + chargeBonus + elevationEval.attackBonus,
    strikeLabel,
    concealmentMissChance,
    isFlanking
  };
}

/**
 * Resolves Phase 5 (`OnDropFollowupPhase`): Evaluates Cleave / Great Cleave eligibility and executes
 * a follow-up melee strike against an adjacent hostile opponent if the primary defender was dropped.
 *
 * @param state Current GameState.
 * @param attackerId Attacker entity ID.
 * @param droppedDefenderId Entity ID of the dropped defender.
 * @param strike Base attack strike.
 * @param targetAC Fallback AC if secondary target DAG evaluation is unavailable.
 * @param attackerEval Attacker DAG evaluation.
 * @param cleavesCount Number of cleaves already executed this turn.
 * @param forcedAttackRoll Optional deterministic d20 roll override for testing.
 * @returns Updated GameState and updated cleaves count.
 */
export function resolveOnDropCleaveFollowup(
  state: GameState,
  attackerId: EntityId,
  droppedDefenderId: EntityId,
  strike: DnD35ResolvedStrikeProfile,
  targetAC: number,
  attackerEval: DnD35EntityDAGResult,
  cleavesCount: number,
  forcedAttackRoll?: number
): { state: GameState; cleavesUsed: number } {
  if (!attackerEval.hasCleave) {
    return { state, cleavesUsed: cleavesCount };
  }

  const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  if (!attackerPos) {
    return { state, cleavesUsed: cleavesCount };
  }

  const cleaveEligible = resolveCleaveFollowupEligibility(true, cleavesCount, attackerEval.hasGreatCleave);
  if (!cleaveEligible) {
    return { state, cleavesUsed: cleavesCount };
  }

  let cleaveTargetId: EntityId | undefined;
  let cleaveTargetName = 'foe';
  for (const candId of state.entities) {
    if (candId === droppedDefenderId || candId === attackerId) continue;
    const candFighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!candFighter || candFighter.hp <= 0 || !candPos) continue;

    if (
      canAttackHarmTarget(state, attackerId, candId, AttackDeliveryKind.Cleave, {
        isOffensive: true,
        allowSelfHit: false
      }) &&
      isTargetWithinMeleeReach(state, attackerId, candId, attackerEval).inReach
    ) {
      cleaveTargetId = candId;
      cleaveTargetName = resolveEntityDisplayName(state, candId, 'foe');
      break;
    }
  }

  if (cleaveTargetId === undefined) {
    return { state, cleavesUsed: cleavesCount };
  }

  const cleaveTargetEval = evaluateDnD35eEntityDAG(state, cleaveTargetId);
  const cleaveTargetAC = cleaveTargetEval?.dagResult.acBreakdown.fullAC ?? targetAC;

  let nextState = addMessage(
    state,
    `[Cleave] Dropped foe grants a free follow-up melee strike against ${cleaveTargetName}!`,
    MessageLogCategory.CombatHit
  );

  const cleaveStrike: DnD35ResolvedStrikeProfile = {
    ...strike,
    label: `${strike.label} [Cleave]`
  };
  const cleaveRes = resolveAttackRoll({
    attackBonus: cleaveStrike.attackBonus,
    targetAC: cleaveTargetAC,
    weaponDice: cleaveStrike.weaponDice,
    strModifier: 0,
    handedness: 'one_handed',
    flatDamageBonus: cleaveStrike.strDamageBonus + cleaveStrike.doctrineDamageBonus + cleaveStrike.flatDamageBonus,
    critThreatMin: cleaveStrike.critThreatMin,
    critMultiplier: cleaveStrike.critMultiplier,
    hasBlindFight: attackerEval.hasBlindFight,
    ...(forcedAttackRoll !== undefined ? { forcedAttackRoll } : {})
  });

  if (cleaveRes.hit) {
    const candExistingDmg = getComponent(nextState, cleaveTargetId, ComponentType.Damage) as
      DamageComponent | undefined;
    nextState = addComponent(nextState, cleaveTargetId, {
      type: ComponentType.Damage,
      instances: [
        ...(candExistingDmg?.instances ?? []),
        {
          amount: cleaveRes.totalDamage,
          sourceEntityId: attackerId,
          tags: ['weapon', 'melee', 'physical', strike.weaponDamageType, ...strike.bypassTags]
        }
      ]
    });
    const critStr = cleaveRes.isCriticalConfirmed ? ' CRITICAL HIT!' : '';
    nextState = addMessage(
      nextState,
      `[Cleave] [d20: ${cleaveRes.naturalAttackRoll} + ${cleaveStrike.attackBonus} = ${cleaveRes.totalAttackRoll} vs AC ${cleaveTargetAC}]${critStr} Cleave hits ${cleaveTargetName} for ${cleaveRes.totalDamage} ${strike.weaponDamageType} damage!`,
      MessageLogCategory.CombatHit
    );
  } else {
    nextState = addMessage(
      nextState,
      `[Cleave] [d20: ${cleaveRes.naturalAttackRoll} + ${cleaveStrike.attackBonus} = ${cleaveRes.totalAttackRoll} vs AC ${cleaveTargetAC}] Cleave strike misses ${cleaveTargetName}!`,
      MessageLogCategory.CombatMiss
    );
  }

  return {
    state: nextState,
    cleavesUsed: cleavesCount + 1
  };
}

/**
 * Evaluates natural weapon `OnHitRiderDescriptor` effects (poison, paralysis, disease, curse,
 * energy drain, ability damage/drain, improved grab + constrict/extract, rust, engulf)
 * against post-DR physical damage, tag filters, `hasActorImmunity`, and canonical `resolveActorSavingThrow`.
 */
export function resolveNaturalWeaponOnHitRiders(params: {
  readonly state: GameState;
  readonly attackerId?: EntityId | undefined;
  readonly defenderId: EntityId;
  readonly onHitRiders: ReadonlyArray<OnHitRiderDescriptor>;
  readonly rawPhysicalDamage: number;
  readonly weaponDamageType: DnD35DamageType;
  readonly bypassTags: ReadonlyArray<string>;
  readonly attackerData: DnD35EntityData;
  readonly defenderData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags?: ReadonlyArray<string> | undefined;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly forcedRiderSaveRoll?: number | undefined;
}): GameState {
  let runningState = params.state;
  const { defenderData } = params;
  const effectiveDefenderTags = params.defenderSelfTags ?? params.defenderEval.selfTags ?? [];
  const effectiveDefenderImmunities = params.defenderEval.dndData.immunities ?? defenderData.immunities;
  const effectiveDefenderDr = resolveEffectiveDamageReduction(defenderData);
  const energyResistanceCap = resolveDnD35eRulesetOptions(runningState.campaign).energyResistanceCap;
  const physMitigation = mitigateIncomingDamage({
    rawDamage: params.rawPhysicalDamage,
    damageType: params.weaponDamageType,
    attackBypassTags: params.bypassTags,
    ...(effectiveDefenderDr !== undefined ? { damageReduction: effectiveDefenderDr } : {}),
    energyResistance: resolveEffectiveEnergyResistance(
      defenderData,
      params.defenderEval.statModifiers,
      effectiveDefenderTags
    ),
    ...(energyResistanceCap !== undefined ? { energyResistanceCap } : {}),
    immunities: effectiveDefenderImmunities,
    vulnerabilities: defenderData.vulnerabilities,
    ...(defenderData.incomingDamageMultipliers !== undefined
      ? { incomingDamageMultipliers: defenderData.incomingDamageMultipliers }
      : {})
  });
  const defenderConNull = defenderData.abilityScores.con.base === null;
  const activeAttackerMods = params.attackerEval.statModifiers ?? params.attackerData.statModifiers ?? [];

  for (const rider of params.onHitRiders) {
    if (!shouldTriggerOnHitRider(rider, physMitigation.finalDamage, true)) continue;
    if (
      rider.requiredTargetTagsAny &&
      rider.requiredTargetTagsAny.length > 0 &&
      !rider.requiredTargetTagsAny.some((t) => effectiveDefenderTags.includes(t))
    ) {
      continue;
    }
    if (rider.excludedTargetTagsAny && rider.excludedTargetTagsAny.some((t) => effectiveDefenderTags.includes(t))) {
      continue;
    }

    const declarativeAfflictionId = rider.afflictionId ?? rider.poisonId ?? rider.diseaseId;
    if (declarativeAfflictionId !== undefined) {
      runningState = exposeActorToAffliction({
        state: runningState,
        targetId: params.defenderId,
        afflictionId: declarativeAfflictionId,
        ...(rider.dc !== undefined ? { dcOverride: rider.dc } : {}),
        sourcePath: `rider:${rider.riderId}`,
        applySourceAbilityFocus: true,
        ...(params.attackerId !== undefined ? { sourceEntityId: params.attackerId } : {}),
        ...(params.forcedRiderSaveRoll !== undefined ? { forcedSaveRoll: params.forcedRiderSaveRoll } : {})
      }).state;
      continue;
    }

    const isImmune =
      hasActorImmunity(effectiveDefenderImmunities, effectiveDefenderTags, rider.type) ||
      hasActorImmunity(effectiveDefenderImmunities, effectiveDefenderTags, rider.riderId) ||
      (rider.appliedConditionId !== undefined &&
        hasActorImmunity(effectiveDefenderImmunities, effectiveDefenderTags, rider.appliedConditionId)) ||
      (rider.saveType === 'fort' && defenderConNull);
    if (isImmune) {
      runningState = addMessage(
        runningState,
        `[${rider.initialEffectDescription}] Target is immune to ${rider.type}!`,
        MessageLogCategory.CombatMiss
      );
      continue;
    }

    let skipSaveForRust = false;
    if (rider.type === 'rust_equipment') {
      const rustTarget = findEquippedRustTargetMetalItem(runningState, params.defenderId);
      if (!rustTarget) continue;
      // SRD 3.5e Rust Monster: nonmagical ferrous metal corrodes automatically; magical items get a Ref save.
      skipSaveForRust = !rustTarget.isMagical;
    }

    if (!skipSaveForRust && rider.saveType !== undefined && rider.dc !== undefined) {
      const baseDc = resolveSpecialAbilitySaveDc(rider.dc, rider.type, activeAttackerMods, params.attackerSelfTags);
      const effectiveDc =
        rider.riderId !== rider.type
          ? Math.max(
              baseDc,
              resolveSpecialAbilitySaveDc(rider.dc, rider.riderId, activeAttackerMods, params.attackerSelfTags)
            )
          : baseDc;

      const riderEffectTags = [rider.type, rider.riderId, ...(rider.grantedTags ?? [])];
      const contextualDefDag =
        evaluateDnD35eEntityDAG(runningState, params.defenderId, {
          effectTags: riderEffectTags,
          targetTags: params.attackerSelfTags
        }) ?? params.defenderEval;
      const saveBonus = contextualDefDag.dagResult.saves[rider.saveType];
      const saveRes = resolveActorSavingThrow({
        state: runningState,
        entityId: params.defenderId,
        saveType: rider.saveType,
        saveModifier: saveBonus,
        dc: effectiveDc,
        saveEffect: 'negates',
        effectId: rider.riderId,
        effectTags: riderEffectTags,
        ...(params.attackerId !== undefined ? { sourceEntityId: params.attackerId } : {}),
        ...(params.forcedRiderSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedRiderSaveRoll } : {})
      });
      runningState = saveRes.state;

      if (saveRes.success) {
        runningState = addMessage(
          runningState,
          `[${rider.saveType.toUpperCase()} Save vs ${rider.initialEffectDescription} (DC ${effectiveDc}): d20(${saveRes.naturalRoll}) + ${saveBonus} = ${saveRes.total} — SAVED!]`,
          MessageLogCategory.CombatMiss
        );
        continue;
      }

      runningState = addMessage(
        runningState,
        `[${rider.saveType.toUpperCase()} Save vs ${rider.initialEffectDescription} (DC ${effectiveDc}): d20(${saveRes.naturalRoll}) + ${saveBonus} = ${saveRes.total} — FAILED!]`,
        MessageLogCategory.CombatHit
      );
    }

    const handler = ON_HIT_RIDER_STRATEGIES[rider.type];
    runningState = handler({
      state: runningState,
      attackerId: params.attackerId,
      defenderId: params.defenderId,
      rider,
      attackerEval: params.attackerEval,
      defenderEval: params.defenderEval,
      defenderSelfTags: effectiveDefenderTags
    });
  }

  return runningState;
}
