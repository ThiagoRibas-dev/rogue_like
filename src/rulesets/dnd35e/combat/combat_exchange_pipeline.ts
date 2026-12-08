import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type DamageInstance,
  type InteractionChain
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import {
  DND35E_FEATURE_TAG,
  DND35E_IMMUNITY_KEY,
  DND35E_MANEUVER_KEY,
  DND35E_STATUS_TAG,
  DND35E_TAG_PREFIX,
  DND35E_TRAIT_TAG,
  DR_BYPASS_KEY,
  hasBypassTag
} from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent, type DnD35ManeuverStrikeProfile } from '../types/dnd35e_system.types.ts';
import type { DnD35ConditionId, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { AbilityId } from '../types/stats.types.ts';
import type { DnD35WeaponStrikeRider } from '../types/system/effect_system.types.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { dischargeChanneledSpellOnHit } from '../magic/channel_spell.ts';
import { resolveAttackRoll } from './attack_roll.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import {
  resolveNaturalWeaponOnHitRiders,
  resolveOnDropCleaveFollowup,
  resolveStrikePreAttackContext
} from './combat_exchange_phases.ts';
import {
  finalizeStrikeAcfStateUpdates,
  resolvePrecisionDamageOnHit,
  resolveSmiteAndChargeContext,
  resolveSneakAttackDiceCount
} from './combat_acf_riders.ts';
import { applyAndConsumeWeaponCoatingOnHit } from './floor_hazard_resolver.ts';
import { resolveMeleeHitExaltedAndAuraTriggers } from './invariant_enforcement.ts';
import { resolveItemOverlayContactTriggers } from './item_overlay_triggers.ts';
import { summarizeConditionEffects } from './maneuvers_conditions.ts';
import {
  applyDnD35eHealingToActor,
  resolveActiveMartialStanceOnHitHeal,
  selectBestHealingRecipient
} from './maneuver_healing.ts';
import { applyPostStrikeRetaliationPhase } from './retaliation_resolver.ts';
import { breakActorStealth } from '../spatial/stealth_resolver.ts';

/** Optional Martial Strike maneuver overlay injected when resolving a Tome of Battle strike. */
export interface StrikeManeuverOverlay {
  readonly maneuverId: string;
  readonly maneuverName: string;
  readonly initiatorLevel: number;
  readonly extraDamageDice?: string | undefined;
  readonly extraBypassTags?: ReadonlyArray<string> | undefined;
  readonly onHitTargetStatus?: DnD35ManeuverStrikeProfile['onHitTargetStatus'] | undefined;
  readonly onHitHeal?: DnD35ManeuverStrikeProfile['onHitHeal'] | undefined;
  readonly preferredHealRecipientId?: EntityId | undefined;
}

/** Parameters for executing a single strike exchange through the 5-phase combat pipeline. */
export interface StrikeExchangeParams {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly strikeIndex: number;
  readonly totalStrikes: number;
  readonly attackerData: DnD35EntityData;
  readonly defenderData: DnD35EntityData;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerEval: DnD35EntityDAGResult;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly defenderHpRemaining: number;
  readonly cleavesUsedThisTurn: number;
  readonly forcedAttackRoll?: number | undefined;
  readonly forcedRiderSaveRoll?: number | undefined;
  readonly isChargeAttack?: boolean | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly strikeOverlay?: StrikeManeuverOverlay | undefined;
}

/** Result of executing a single strike exchange. */
export interface StrikeExchangeResult {
  readonly state: GameState;
  readonly hit: boolean;
  readonly defenderHpRemaining: number;
  readonly cleavesUsedThisTurn: number;
  readonly foeDropped: boolean;
}

/**
 * Executes a single melee strike through the 5-phase Composable Combat Exchange Pipeline:
 * - Phase 1 (`PreAttackPhase`): Spatial flanking, tile illumination, and observer sensory concealment.
 * - Phase 2 (`StrikeRollPhase`): Attack roll, critical confirmation, and fortification.
 * - Phase 3 (`OnHitRidersPhase`): Weapon damage riders and defender damage queueing.
 * - Phase 4 (`PostStrikeReactionPhase`): Active retaliation riders and attacker damage queueing.
 * - Phase 5 (`OnDropFollowupPhase`): Cleave follow-up bonus melee strike execution on dropped foe.
 *
 * @param params StrikeExchangeParams configuring the strike and actors.
 * @returns StrikeExchangeResult with updated state, HP remaining, and cleave count.
 */
export function executeCombatStrikeExchange(params: StrikeExchangeParams): StrikeExchangeResult {
  const {
    state,
    attackerId,
    defenderId,
    strike,
    strikeIndex,
    totalStrikes,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    cleavesUsedThisTurn
  } = params;

  let runningState = breakActorStealth(state, attackerId, 'attacked');
  let currentDefenderHp = params.defenderHpRemaining;
  let cleavesCount = cleavesUsedThisTurn;

  const baseChain =
    params.interaction ??
    createInteractionChain(attackerId, [
      {
        kind: 'action',
        actionId: params.isChargeAttack ? 'charge' : 'melee_attack',
        actorId: attackerId
      }
    ]);
  const strikeChain = appendInteractionFrame(baseChain, {
    kind: 'strike',
    attackerId,
    defenderId,
    strikeIndex,
    attackSource: strike.attackSource
  });
  const hitChain =
    !strike.isNaturalOrUnarmed && strike.weaponEntityId !== undefined
      ? appendInteractionFrame(strikeChain, {
          kind: 'item',
          itemEntityId: strike.weaponEntityId,
          itemId: strike.weaponId ?? strike.baseWeaponId ?? 'weapon',
          role: 'weapon',
          ...(strike.weaponSlotId !== undefined ? { slotId: strike.weaponSlotId } : {})
        })
      : strikeChain;

  // Phase 1: PreAttackPhase (Spatial, Flanking, Illumination & Concealment)
  const preContext = resolveStrikePreAttackContext(
    runningState,
    attackerId,
    defenderId,
    strike,
    strikeIndex,
    totalStrikes,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    params.isChargeAttack
  );

  const sysContent = getDnD35SystemContent(runningState.campaign);
  const attackerWeaponRiders: DnD35WeaponStrikeRider[] = [];
  if (sysContent?.feats) {
    for (const rawFeatId of attackerData.feats ?? []) {
      const baseFeatId = rawFeatId.split(':')[0] ?? rawFeatId;
      const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
      if (featDef?.weaponStrikeRiders) {
        attackerWeaponRiders.push(...featDef.weaponStrikeRiders);
      }
    }
  }
  const strikeWeaponTags = [
    strike.weaponId ?? '',
    strike.baseWeaponId ?? '',
    strike.isNaturalOrUnarmed ? 'natural' : 'manufactured'
  ].filter(Boolean);
  const riderBypassTags: string[] = [];
  for (const r of attackerWeaponRiders) {
    if (
      r.kind === 'dr_penetration' &&
      (!r.weaponCondition ||
        matchesEntityTagCondition(r.weaponCondition, defenderSelfTags, strikeWeaponTags, attackerSelfTags))
    ) {
      for (const bTag of r.bypassTags) {
        if (!riderBypassTags.includes(bTag)) riderBypassTags.push(bTag);
      }
    }
  }

  const bypassTags =
    params.strikeOverlay?.extraBypassTags?.length || riderBypassTags.length
      ? Array.from(
          new Set([...strike.bypassTags, ...(params.strikeOverlay?.extraBypassTags ?? []), ...riderBypassTags])
        )
      : strike.bypassTags;
  const isBrilliantEnergy = bypassTags.includes(DR_BYPASS_KEY.BrilliantEnergy);
  const isDefenderNonliving =
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}undead`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}construct`) ||
    getComponent(runningState, defenderId, ComponentType.Structural) !== undefined;
  const weaponDamageType = strike.weaponDamageType;
  const strikeDmgMult =
    strike.damageMultiplier ?? (attackerSelfTags.includes(DND35E_STATUS_TAG.DecisiveStrikeAooActive) ? 2 : 1);
  const isDecisiveStrike = strikeDmgMult > 1;
  const smiteCtx = resolveSmiteAndChargeContext({
    attackerData,
    attackerSelfTags,
    defenderSelfTags,
    attackerChaMod:
      attackerEval.dagResult.effectiveAbilityModifiers?.cha ??
      Math.floor(((attackerData.abilityScores?.cha?.base ?? 10) - 10) / 2),
    isChargeAttack: params.isChargeAttack === true || attackerSelfTags.includes('stance:charge'),
    abilityModifiers: attackerEval.dagResult.effectiveAbilityModifiers,
    sysContent
  });

  if (isBrilliantEnergy && isDefenderNonliving) {
    runningState = addMessage(
      runningState,
      `${preContext.strikeLabel} (Brilliant Energy) passes harmlessly through nonliving matter!`,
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
    return {
      state: runningState,
      hit: false,
      defenderHpRemaining: currentDefenderHp,
      cleavesUsedThisTurn: cleavesCount,
      foeDropped: false
    };
  }

  const brilliantAdjustedDefenderEval =
    isBrilliantEnergy && !strike.isTouchAttack
      ? (evaluateDnD35eEntityDAG(
          runningState,
          defenderId,
          { targetTags: attackerSelfTags, effectTags: [DR_BYPASS_KEY.BrilliantEnergy] },
          { dndData: defenderData, selfTags: defenderSelfTags }
        ) ?? defenderEval)
      : defenderEval;

  const targetAC = strike.isTouchAttack
    ? defenderEval.dagResult.acBreakdown.touchAC
    : brilliantAdjustedDefenderEval.dagResult.acBreakdown.fullAC;

  const isIncorporealWithoutGhostTouch =
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Subtype}incorporeal`) &&
    !bypassTags.includes('ghost_touch') &&
    !hasBypassTag(bypassTags, DR_BYPASS_KEY.Incorporeal);
  const targetImmuneToCrits =
    defenderData.abilityScores?.con?.base === null ||
    (defenderData.immunities?.includes(DND35E_IMMUNITY_KEY.CriticalHits) ?? false) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}elemental`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}ooze`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Type}plant`) ||
    defenderSelfTags.includes(`${DND35E_TAG_PREFIX.Subtype}swarm`) ||
    isIncorporealWithoutGhostTouch;

  // Phase 2: StrikeRollPhase (Attack Roll, Confirmation & Fortification)
  const rollResult = resolveAttackRoll({
    attackBonus: preContext.effectiveAttackBonus + smiteCtx.smiteAttackBonus,
    targetAC,
    weaponDice: strike.weaponDice,
    strModifier: 0,
    handedness: 'one_handed',
    flatDamageBonus:
      strike.strDamageBonus + strike.doctrineDamageBonus + strike.flatDamageBonus + smiteCtx.smiteDamageBonus,
    critThreatMin: strike.critThreatMin,
    critMultiplier: strike.critMultiplier,
    targetImmuneToCrits,
    hasBlindFight:
      attackerEval.hasBlindFight || (smiteCtx.rerollIncorporealMissChance && isIncorporealWithoutGhostTouch),
    ...(defenderEval.dagResult.fortificationPercent !== undefined
      ? { fortificationPercent: defenderEval.dagResult.fortificationPercent }
      : {}),
    ...(preContext.concealmentMissChance > 0 ? { concealmentMissChancePercent: preContext.concealmentMissChance } : {}),
    ...(params.forcedAttackRoll !== undefined ? { forcedAttackRoll: params.forcedAttackRoll } : {})
  });

  if (!rollResult.hit) {
    const missReason = rollResult.missedDueToConcealment ? ' (Missed due to Concealment!)' : '';
    runningState = addMessage(
      runningState,
      `[d20: ${rollResult.naturalAttackRoll} + ${preContext.effectiveAttackBonus + smiteCtx.smiteAttackBonus} = ${rollResult.totalAttackRoll} vs AC ${targetAC}] ${preContext.strikeLabel} misses${missReason}!`,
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
    return {
      state: runningState,
      hit: false,
      defenderHpRemaining: currentDefenderHp,
      cleavesUsedThisTurn: cleavesCount,
      foeDropped: false
    };
  }

  // Phase 3: OnHitRidersPhase (Weapon Damage Riders & Damage Queueing)
  const existingDamage = getComponent(runningState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
  const nat20SmiteBonus =
    smiteCtx.doubleBonusDamageOnNat20WithoutConfirm &&
    rollResult.naturalAttackRoll === 20 &&
    !rollResult.isCriticalConfirmed
      ? smiteCtx.smiteDamageBonus
      : 0;
  const multipliedBaseDamage = rollResult.totalDamage * strikeDmgMult + nat20SmiteBonus;
  const newInstances: DamageInstance[] = [
    {
      amount: multipliedBaseDamage,
      sourceEntityId: attackerId,
      tags: ['melee', strike.isEnergyAttack ? 'touch' : 'physical', weaponDamageType, ...bypassTags],
      interaction: hitChain
    }
  ];

  let riderText = smiteCtx.smiteDamageBonus > 0 ? ` [Smite +${smiteCtx.smiteDamageBonus}]` : '';
  let totalRiderDamage = 0;

  if (params.strikeOverlay?.extraDamageDice) {
    const maneuverExtra = Math.max(0, evaluateDiceExpression(params.strikeOverlay.extraDamageDice).total);
    if (maneuverExtra > 0) {
      newInstances.push({
        amount: maneuverExtra,
        sourceEntityId: attackerId,
        tags: ['melee', 'physical', weaponDamageType, ...bypassTags],
        interaction: hitChain
      });
      totalRiderDamage += maneuverExtra;
      riderText += ` + ${maneuverExtra} (${params.strikeOverlay.maneuverName})`;
    }
  }

  const defenderCond = summarizeConditionEffects(defenderData.conditions ?? []);
  const defenderHasUncanny =
    defenderSelfTags.includes(DND35E_FEATURE_TAG.UncannyDodge) ||
    defenderSelfTags.includes(DND35E_FEATURE_TAG.ImprovedUncannyDodge);
  const nonFlatFootedDeniedDex = (defenderData.conditions ?? []).some(
    (c) => c === 'blinded' || c === 'stunned' || c === 'helpless' || c === 'paralyzed' || c === 'unconscious'
  );
  const isTargetDeniedDex =
    attackerSelfTags.includes(DND35E_TRAIT_TAG.Invisible) ||
    nonFlatFootedDeniedDex ||
    (defenderCond.losesDexToAC && !defenderHasUncanny);

  const sneakRes = resolvePrecisionDamageOnHit({
    sneakAttackDice: resolveSneakAttackDiceCount(attackerData, attackerSelfTags),
    isFlanking: preContext.isFlanking,
    isTargetDeniedDex,
    targetImmuneToCrits,
    fortificationNegated: rollResult.precisionNegated === true,
    concealmentMissChance: preContext.concealmentMissChance,
    attackerSelfTags
  });
  if (sneakRes.damage > 0) {
    newInstances.push({
      amount: sneakRes.damage,
      sourceEntityId: attackerId,
      tags: ['melee', 'physical', 'precision', weaponDamageType, ...bypassTags],
      interaction: hitChain
    });
    totalRiderDamage += sneakRes.damage;
    riderText += ` + ${sneakRes.damage} ${sneakRes.usedPenetratingStrike ? 'Penetrating' : 'Sneak'} (${sneakRes.diceUsed}d6)`;
  }

  if (strike.damageRiders && strike.damageRiders.length > 0) {
    for (const rider of strike.damageRiders) {
      if (
        rider.condition &&
        !matchesEntityTagCondition(rider.condition, defenderSelfTags, ['melee', rider.damageType], attackerSelfTags)
      ) {
        continue;
      }
      if (rider.trigger !== 'on_hit' && !(rider.trigger === 'on_crit' && rollResult.isCriticalConfirmed)) continue;
      const diceExpr =
        rider.trigger === 'on_crit' && rider.diceByCritMultiplier
          ? (rider.diceByCritMultiplier[String(strike.critMultiplier)] ?? rider.diceByCritMultiplier['2'] ?? rider.dice)
          : rider.dice;
      const riderAmount = diceExpr ? Math.max(0, evaluateDiceExpression(diceExpr).total) : 0;
      if (riderAmount > 0) {
        const isEnergy = ['fire', 'cold', 'electricity', 'acid', 'sonic'].includes(rider.damageType);
        const riderChain = appendInteractionFrame(hitChain, {
          kind: 'effect',
          effectId: rider.id,
          effectKind: 'rider',
          ...(strike.weaponEntityId !== undefined ? { sourcePath: `item:${strike.weaponEntityId}` } : {})
        });
        newInstances.push({
          amount: riderAmount,
          sourceEntityId: attackerId,
          tags: ['melee', isEnergy ? 'energy' : 'physical', rider.damageType, ...bypassTags],
          interaction: riderChain
        });
        totalRiderDamage += riderAmount;
        riderText += ` + ${riderAmount} ${rider.damageType}`;
      }
    }
  }

  if (attackerWeaponRiders.length > 0) {
    const attackerHdTotal = Math.max(
      1,
      attackerData.tracks.reduce((sum, t) => sum + t.levels, 0)
    );
    const priorHitsOnTarget = attackerData.encounterHitCountsByTarget?.[String(defenderId)] ?? 0;
    const riderEval = evaluateDeclarativeWeaponStrikeRiders({
      riders: attackerWeaponRiders,
      isCriticalConfirmed: rollResult.isCriticalConfirmed,
      attackerHd: attackerHdTotal,
      attackerAbilityMods: attackerEval.dagResult.effectiveAbilityModifiers,
      defenderSaveMods: defenderEval.dagResult.saves,
      defenderTags: defenderSelfTags,
      weaponTags: strikeWeaponTags,
      priorHitsOnTarget,
      currentRound: runningState.globalTurn ?? 1,
      ...(params.forcedRiderSaveRoll !== undefined ? { forcedSaveRoll: params.forcedRiderSaveRoll } : {})
    });

    const curAtkNow = getDnD35EntityData(runningState, attackerId);
    runningState = setDnD35EntityData(runningState, attackerId, {
      ...curAtkNow,
      encounterHitCountsByTarget: {
        ...(curAtkNow.encounterHitCountsByTarget ?? {}),
        [String(defenderId)]: priorHitsOnTarget + 1
      }
    });

    if (riderEval.bonusAlignedDamage > 0) {
      const dmgTag = riderEval.alignedDamageTypes[0] ?? 'untyped';
      newInstances.push({
        amount: riderEval.bonusAlignedDamage,
        sourceEntityId: attackerId,
        tags: ['melee', dmgTag, ...bypassTags],
        interaction: hitChain
      });
      totalRiderDamage += riderEval.bonusAlignedDamage;
      riderText += ` + ${riderEval.bonusAlignedDamage} ${dmgTag}`;
    }

    if (riderEval.appliedConditions.length > 0) {
      const curDefNow = getDnD35EntityData(runningState, defenderId);
      const nextDefConds = [...(curDefNow.conditions ?? [])];
      for (const cond of riderEval.appliedConditions) {
        const condId = cond.conditionId as DnD35ConditionId;
        if (!nextDefConds.includes(condId)) {
          nextDefConds.push(condId);
        }
      }
      runningState = setDnD35EntityData(runningState, defenderId, {
        ...curDefNow,
        conditions: nextDefConds
      });
      for (const cond of riderEval.appliedConditions) {
        riderText += ` [${cond.conditionId.toUpperCase()}]`;
      }
    }

    for (const qSave of riderEval.queuedDelayedSaves) {
      runningState = applyStatusEffect(runningState, defenderId, qSave.id, 10, attackerId, undefined, {
        displayName: `Delayed Save (${qSave.onFailConditionId})`,
        polarity: 'debuff',
        pendingSecondarySave: {
          triggerAtRoundOffset: Math.max(1, qSave.triggerAtRound - (runningState.globalTurn ?? 1)),
          saveType: qSave.saveType,
          dc: qSave.saveDc,
          conditionId: qSave.onFailConditionId
        }
      });
    }

    for (const qBurn of riderEval.queuedSustainedDamage) {
      runningState = applyStatusEffect(
        runningState,
        defenderId,
        qBurn.id,
        qBurn.remainingRounds,
        attackerId,
        undefined,
        {
          displayName: `Ongoing ${qBurn.damageType}`,
          polarity: 'debuff',
          ongoingBurn: {
            damageDice: String(qBurn.damagePerRound),
            damageType: qBurn.damageType
          }
        }
      );
    }
  }

  runningState = addComponent(runningState, defenderId, {
    type: ComponentType.Damage,
    instances: existingDamage ? [...existingDamage.instances, ...newInstances] : newInstances
  });

  if (!strike.isNaturalOrUnarmed && strike.weaponEntityId !== undefined) {
    const coatingOutcome = applyAndConsumeWeaponCoatingOnHit(
      runningState,
      attackerId,
      defenderId,
      defenderSelfTags,
      strike.weaponEntityId,
      hitChain
    );
    runningState = coatingOutcome.state;
    totalRiderDamage += coatingOutcome.bonusDamage;
    riderText += coatingOutcome.riderText;

    const channeledOutcome = dischargeChanneledSpellOnHit(runningState, attackerId, defenderId, strike.weaponEntityId);
    runningState = channeledOutcome.state;
    riderText += channeledOutcome.riderText;

    const overlayContactOutcome = resolveItemOverlayContactTriggers(
      runningState,
      strike.weaponEntityId,
      attackerId,
      defenderId,
      defenderSelfTags,
      attackerSelfTags,
      hitChain
    );
    runningState = overlayContactOutcome.state;
    totalRiderDamage += overlayContactOutcome.bonusDamage;
    riderText += overlayContactOutcome.riderText;
  }

  // Active Martial Stance passive on-hit healing (e.g. Martial Spirit: +2 HP within 30 ft)
  const stanceHealOutcome = resolveActiveMartialStanceOnHitHeal(
    runningState,
    attackerId,
    sysContent ?? undefined,
    params.strikeOverlay?.preferredHealRecipientId
  );
  runningState = stanceHealOutcome.state;
  riderText += stanceHealOutcome.riderText;

  // Strike Maneuver on-hit target riders (suppress AoO or apply flat_footed until target turn start)
  const onHitStatus = params.strikeOverlay?.onHitTargetStatus;
  if (onHitStatus?.kind === 'suppress_aoo') {
    const defDndNow = getDnD35EntityData(runningState, defenderId);
    if (defDndNow.actionBudget) {
      runningState = setDnD35EntityData(runningState, defenderId, {
        ...defDndNow,
        actionBudget: { ...defDndNow.actionBudget, aooRemaining: 0 }
      });
    }
    runningState = applyStatusEffect(
      runningState,
      defenderId,
      DND35E_MANEUVER_KEY.StatusSuppressAoO,
      onHitStatus.durationRounds,
      attackerId,
      undefined,
      {
        displayName: `${params.strikeOverlay!.maneuverName} (No AoO)`,
        sourcePath: `maneuver:${params.strikeOverlay!.maneuverId}/no_aoo`,
        replaceExisting: true,
        polarity: 'debuff'
      }
    );
    riderText += ' [No AoOs 1 rd]';
  } else if (onHitStatus?.kind === 'apply_condition_until_target_turn_start') {
    const defDndNow = getDnD35EntityData(runningState, defenderId);
    const conds = defDndNow.conditions ?? [];
    const condId = onHitStatus.conditionId;
    if (!conds.includes(condId)) {
      runningState = setDnD35EntityData(runningState, defenderId, {
        ...defDndNow,
        conditions: [...conds, condId]
      });
    }
    runningState = applyStatusEffect(
      runningState,
      defenderId,
      DND35E_MANEUVER_KEY.StatusFlatFootedUntilTurnStart,
      2,
      attackerId,
      undefined,
      {
        displayName: `${params.strikeOverlay!.maneuverName} (${condId.replace(/_/g, ' ')})`,
        sourcePath: `maneuver:${params.strikeOverlay!.maneuverId}/${condId}`,
        linkedConditionId: condId,
        replaceExisting: true,
        polarity: 'debuff'
      }
    );
    riderText += ` [${condId.toUpperCase()}]`;
  }

  // Strike Maneuver on-hit healing (e.g. Revitalizing Strike: 3d6 + min(IL, 10) within 10 ft)
  const onHitHeal = params.strikeOverlay?.onHitHeal;
  if (onHitHeal) {
    const isInanimate =
      getComponent(runningState, defenderId, ComponentType.Structural) !== undefined &&
      getComponent(runningState, defenderId, ComponentType.Fighter) === undefined;
    if (!onHitHeal.blockInanimateTargets || !isInanimate) {
      const baseHeal = onHitHeal.dice ? Math.max(0, evaluateDiceExpression(onHitHeal.dice).total) : 0;
      const ilBonus =
        onHitHeal.initiatorLevelBonusCap !== undefined
          ? Math.min(onHitHeal.initiatorLevelBonusCap, params.strikeOverlay!.initiatorLevel)
          : 0;
      const totalHeal = Math.max(0, baseHeal + onHitHeal.flatBonus + ilBonus);
      if (totalHeal > 0) {
        const recId = selectBestHealingRecipient(
          runningState,
          attackerId,
          onHitHeal.rangeFt,
          onHitHeal.targetScope,
          params.strikeOverlay?.preferredHealRecipientId
        );
        if (recId !== undefined) {
          const healRes = applyDnD35eHealingToActor(runningState, recId, totalHeal);
          runningState = healRes.state;
          const recName = resolveEntityDisplayName(runningState, recId, 'ally');
          riderText += ` [${params.strikeOverlay!.maneuverName}: heals ${recName} ${totalHeal} HP]`;
        }
      }
    }
  }

  currentDefenderHp -= multipliedBaseDamage + totalRiderDamage;
  const critText = rollResult.isCriticalConfirmed ? ' CRITICAL HIT!' : '';
  runningState = addMessage(
    runningState,
    `[d20: ${rollResult.naturalAttackRoll} + ${preContext.effectiveAttackBonus + smiteCtx.smiteAttackBonus} = ${rollResult.totalAttackRoll} vs AC ${targetAC}]${critText} ${preContext.strikeLabel} deals ${multipliedBaseDamage} ${weaponDamageType}${riderText} damage!`,
    MessageLogCategory.CombatHit
  );
  runningState = finalizeStrikeAcfStateUpdates({
    state: runningState,
    attackerId,
    defenderId,
    attackerSelfTags,
    hit: true,
    smiteCtx,
    isDecisiveStrike
  });

  if (strike.onHitRiders && strike.onHitRiders.length > 0) {
    runningState = resolveNaturalWeaponOnHitRiders({
      state: runningState,
      defenderId,
      onHitRiders: strike.onHitRiders,
      rawPhysicalDamage: rollResult.totalDamage,
      weaponDamageType,
      bypassTags,
      attackerData,
      defenderData,
      attackerSelfTags,
      attackerEval,
      defenderEval,
      ...(params.forcedRiderSaveRoll !== undefined ? { forcedRiderSaveRoll: params.forcedRiderSaveRoll } : {})
    });
  }

  runningState = applyPostStrikeRetaliationPhase(runningState, attackerId, defenderId, attackerData, defenderSelfTags);
  runningState = resolveMeleeHitExaltedAndAuraTriggers({
    state: runningState,
    attackerId,
    defenderId,
    isUnarmed: strike.weaponId === 'unarmed_strike' || strike.baseWeaponId === 'unarmed_strike',
    isNaturalWeapon: strike.naturalWeaponId !== undefined,
    ...(strike.weaponEntityId !== undefined ? { weaponEntityId: strike.weaponEntityId } : {}),
    totalDamageDealt: multipliedBaseDamage + totalRiderDamage,
    isLethalDamage: strike.weaponId !== 'sap',
    ...(params.forcedRiderSaveRoll !== undefined ? { forcedSaveRoll: params.forcedRiderSaveRoll } : {})
  });

  // Phase 5: OnDropFollowupPhase (Cleave Follow-up Strikes)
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
      params.forcedAttackRoll
    );
    runningState = cleaveResult.state;
    cleavesCount = cleaveResult.cleavesUsed;
  }

  return {
    state: runningState,
    hit: true,
    defenderHpRemaining: currentDefenderHp,
    cleavesUsedThisTurn: cleavesCount,
    foeDropped
  };
}

/**
 * Parameters for evaluating the 7 declarative weapon strike rider kinds on hit
 * (`cartridge:crit-gated-on-hit-save-rider`, `cartridge:delayed-secondary-save-rider`,
 * `cartridge:encounter-state-on-hit-riders`, `cartridge:feat-granted-aligned-weapon-damage-riders`,
 * `cartridge:per-weapon-extra-attack-rider`, `cartridge:sustained-weapon-damage-riders`,
 * `cartridge:weapon-scoped-damage-reduction-penetration`).
 */
export interface EvaluateDeclarativeWeaponStrikeRidersParams {
  readonly riders: ReadonlyArray<DnD35WeaponStrikeRider>;
  readonly isCriticalConfirmed: boolean;
  readonly attackerHd: number;
  readonly attackerAbilityMods: Readonly<Record<AbilityId, number>>;
  readonly defenderSaveMods: Readonly<Record<'fort' | 'ref' | 'will', number>>;
  readonly defenderTags: ReadonlyArray<string>;
  readonly weaponTags: ReadonlyArray<string>;
  readonly priorHitsOnTarget: number;
  readonly currentRound: number;
  readonly forcedSaveRoll?: number;
}

/**
 * Pending delayed secondary save entry queued onto a target after initial hit.
 */
export interface QueuedDelayedSecondarySaveRider {
  readonly id: string;
  readonly triggerAtRound: number;
  readonly saveType: 'fort' | 'ref' | 'will';
  readonly saveDc: number;
  readonly onFailConditionId: string;
  readonly onFailDurationRounds: number;
}

/**
 * Pending sustained damage-over-time entry queued onto a target after initial hit.
 */
export interface QueuedSustainedWeaponDamageRider {
  readonly id: string;
  readonly remainingRounds: number;
  readonly damagePerRound: number;
  readonly damageType: string;
}

/**
 * Summary of evaluating all declarative weapon strike riders on a weapon hit.
 */
export interface DeclarativeWeaponStrikeRiderEvaluationResult {
  readonly appliedConditions: ReadonlyArray<{
    readonly conditionId: string;
    readonly durationRounds: number;
  }>;
  readonly bonusAlignedDamage: number;
  readonly alignedDamageTypes: ReadonlyArray<string>;
  readonly extraWeaponAttacksGranted: number;
  readonly extraWeaponAttackPenalty: number;
  readonly bypassDrTagsGranted: ReadonlyArray<string>;
  readonly queuedDelayedSaves: ReadonlyArray<QueuedDelayedSecondarySaveRider>;
  readonly queuedSustainedDamage: ReadonlyArray<QueuedSustainedWeaponDamageRider>;
}

/**
 * Evaluates all 7 declarative `DnD35WeaponStrikeRider` entries attached to a weapon or feat
 * during a melee/ranged strike without hardcoded weapon or feat ID branches.
 *
 * @param params - Strike context and declarative riders.
 * @returns Evaluated conditions, bonus damage, extra attack grants, DR tags, and queued effects.
 */
export function evaluateDeclarativeWeaponStrikeRiders(
  params: EvaluateDeclarativeWeaponStrikeRidersParams
): DeclarativeWeaponStrikeRiderEvaluationResult {
  const appliedConditions: Array<{ readonly conditionId: string; readonly durationRounds: number }> = [];
  let bonusAlignedDamage = 0;
  const alignedDamageTypes: string[] = [];
  let extraWeaponAttacksGranted = 0;
  let extraWeaponAttackPenalty = 0;
  const bypassDrTagsGranted: string[] = [];
  const queuedDelayedSaves: QueuedDelayedSecondarySaveRider[] = [];
  const queuedSustainedDamage: QueuedSustainedWeaponDamageRider[] = [];

  const totalHitsAfterThis = params.priorHitsOnTarget + 1;

  for (let i = 0; i < params.riders.length; i++) {
    const rider = params.riders[i];
    if (!rider) continue;

    switch (rider.kind) {
      case 'crit_gated_save': {
        if (!params.isCriticalConfirmed) break;
        const abilityMod = rider.dcAbility !== undefined ? (params.attackerAbilityMods[rider.dcAbility] ?? 0) : 0;
        const halfHd = rider.dcHalfHd === true ? Math.floor(params.attackerHd / 2) : 0;
        const saveDc = rider.dcBase + abilityMod + halfHd;
        const saveRes = rollD20('save', params.defenderSaveMods[rider.saveType] ?? 0, params.forcedSaveRoll);
        if (saveRes.total < saveDc) {
          appliedConditions.push({
            conditionId: rider.conditionId,
            durationRounds: rider.durationRounds ?? 1
          });
        }
        break;
      }
      case 'delayed_secondary_save': {
        queuedDelayedSaves.push({
          id: `delayed_save_${params.currentRound}_${i}`,
          triggerAtRound: params.currentRound + rider.delayRounds,
          saveType: rider.saveType,
          saveDc: rider.dc,
          onFailConditionId: rider.conditionId ?? 'poisoned',
          onFailDurationRounds: 1
        });
        break;
      }
      case 'encounter_hit_milestone': {
        if (totalHitsAfterThis >= rider.hitThreshold && rider.conditionId !== undefined) {
          appliedConditions.push({
            conditionId: rider.conditionId,
            durationRounds: rider.durationRounds ?? 1
          });
        }
        break;
      }
      case 'aligned_damage': {
        const matchesTags =
          rider.requiredTargetTagsAny.length === 0 ||
          rider.requiredTargetTagsAny.some((t: string) => params.defenderTags.includes(t));
        if (matchesTags) {
          const rollTotal = evaluateDiceExpression(rider.damageDice).total;
          bonusAlignedDamage += rollTotal;
          alignedDamageTypes.push(rider.alignmentTag);
        }
        break;
      }
      case 'per_weapon_extra_attack': {
        extraWeaponAttacksGranted += rider.extraAttacks;
        extraWeaponAttackPenalty = Math.min(extraWeaponAttackPenalty, rider.attackPenaltyAll);
        break;
      }
      case 'sustained_damage': {
        const tickTotal = evaluateDiceExpression(rider.damageDice).total;
        queuedSustainedDamage.push({
          id: `sustained_dmg_${params.currentRound}_${i}`,
          remainingRounds: 1,
          damagePerRound: tickTotal,
          damageType: rider.damageType
        });
        break;
      }
      case 'dr_penetration': {
        for (const tag of rider.bypassTags) {
          if (!bypassDrTagsGranted.includes(tag)) {
            bypassDrTagsGranted.push(tag);
          }
        }
        break;
      }
    }
  }

  return {
    appliedConditions,
    bonusAlignedDamage,
    alignedDamageTypes,
    extraWeaponAttacksGranted,
    extraWeaponAttackPenalty,
    bypassDrTagsGranted,
    queuedDelayedSaves,
    queuedSustainedDamage
  };
}

/**
 * Ticks queued delayed secondary save riders at `currentRound`, resolving saves that have
 * reached `triggerAtRound` (`cartridge:delayed-secondary-save-rider`).
 *
 * @param queuedSaves - Currently pending delayed secondary save entries.
 * @param currentRound - Current combat round number.
 * @param defenderSaveMods - Defender save modifiers (`fort`, `ref`, `will`).
 * @param forcedSaveRoll - Optional deterministic d20 roll override.
 * @returns Remaining queued saves and newly triggered failed-save conditions.
 */
export function tickDelayedSecondarySaveRiders(
  queuedSaves: ReadonlyArray<QueuedDelayedSecondarySaveRider>,
  currentRound: number,
  defenderSaveMods: Readonly<Record<'fort' | 'ref' | 'will', number>>,
  forcedSaveRoll?: number
): {
  readonly remainingQueuedSaves: ReadonlyArray<QueuedDelayedSecondarySaveRider>;
  readonly triggeredConditions: ReadonlyArray<{
    readonly conditionId: string;
    readonly durationRounds: number;
  }>;
} {
  const remainingQueuedSaves: QueuedDelayedSecondarySaveRider[] = [];
  const triggeredConditions: Array<{ readonly conditionId: string; readonly durationRounds: number }> = [];

  for (const entry of queuedSaves) {
    if (currentRound < entry.triggerAtRound) {
      remainingQueuedSaves.push(entry);
      continue;
    }
    const saveRes = rollD20('save', defenderSaveMods[entry.saveType] ?? 0, forcedSaveRoll);
    if (saveRes.total < entry.saveDc) {
      triggeredConditions.push({
        conditionId: entry.onFailConditionId,
        durationRounds: entry.onFailDurationRounds
      });
    }
  }

  return {
    remainingQueuedSaves,
    triggeredConditions
  };
}
