import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { appendInteractionFrame, createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type InteractionChain,
  type ItemComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_COMBAT_EFFECT_TAG, DND35E_RULE_KEY, DND35E_STATUS_TAG } from '../constants/protocol_keys.constants.ts';
import { isAttackBlockedByPlanarPhase } from '../magic/planar_transit_resolver.ts';
import { resolveFocusRiderBypassTags, resolvePsionicFocusRiders } from '../magic/metapsionic_resolver.ts';
import { expendPsionicFocus } from '../magic/psionic_focus.ts';
import { getDnD35ItemDefinition, getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { breakActorStealth } from '../spatial/stealth_resolver.ts';
import { resolveOpportunistFollowups } from './opportunist_reaction.ts';
import { extractActorTacticalDials, resolveDoctrineTempHpGrant } from './tactical_doctrine.ts';
import { syncTacticalOptionLedgerForStrike } from './tactical_options.ts';
import { combineAbstractMultipliers } from '../math/multipliers.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import { executeUnifiedCapabilityEffects } from '../capabilities/capability_effect_bridge.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveManeuverSaveAbilityMod, resolveManeuverStatBonus } from './maneuver_initiation_helpers.ts';
import { resolveAttackRoll } from './attack_roll.ts';
import { executeManeuverPostHitAoe } from './maneuver_strike_modes.ts';
import { evaluateAttackMartialCounters } from './maneuver_counter_units.ts';
import {
  resolveOnCritReactiveTriggers,
  resolveOnDropReactiveTriggers,
  resolveOnHitAllyStepTriggers
} from './stance_reactive_triggers.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import {
  collectMountedChargeDamageMultipliers,
  finalizeStrikeAcfStateUpdates,
  resolveSmiteAndChargeContext
} from './combat_acf_riders.ts';
import { resolveStrikePreAttackContext } from './combat_exchange_phases.ts';
import { finalizePostHitStrikeFollowup, resolveStrikeExchangeRollPhase } from './combat_exchange_roll_phase.ts';
import { queueAndProcessStrikeDamage, runHostileWardBreakAndIncomingWardGate } from './strike_shared_phases.ts';
import {
  evaluateDeclarativeWeaponStrikeRiders,
  tickDelayedSecondarySaveRiders,
  type DeclarativeWeaponStrikeRiderEvaluationResult,
  type EvaluateDeclarativeWeaponStrikeRidersParams,
  type QueuedDelayedSecondarySaveRider,
  type QueuedSustainedWeaponDamageRider
} from './declarative_strike_riders.ts';
import { applyMissOnlyDeclarativeWeaponRiders } from './strike_declarative_rider_apply.ts';
import {
  applyOnHitDamageAndDeclarativeRiders,
  collectAttackerWeaponStrikeRidersAndBypassTags
} from './strike_on_hit_damage.ts';
import { applyStrikeWeaponAndManeuverOnHitEffects, type StrikeManeuverOverlay } from './strike_on_hit_effects.ts';

export {
  evaluateDeclarativeWeaponStrikeRiders,
  tickDelayedSecondarySaveRiders,
  type DeclarativeWeaponStrikeRiderEvaluationResult,
  type EvaluateDeclarativeWeaponStrikeRidersParams,
  type QueuedDelayedSecondarySaveRider,
  type QueuedSustainedWeaponDamageRider,
  type StrikeManeuverOverlay
};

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
  readonly forcedDecoyRoll?: number | undefined;
  readonly forcedRiderSaveRoll?: number | undefined;
  readonly isChargeAttack?: boolean | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly strikeOverlay?: StrikeManeuverOverlay | undefined;
  readonly isOpportunistReaction?: boolean | undefined;
  readonly incomingDamageMultiplier?: number | undefined;
  readonly attackEffectTags?: ReadonlyArray<string> | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly extraDefenderAcBonus?: number | undefined;
  readonly attackBonusOffset?: number | undefined;
  readonly forcedDamageRolls?: ReadonlyArray<number> | undefined;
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
  if (!strike.isNaturalOrUnarmed && strike.weaponEntityId !== undefined) {
    const wpnItem = getComponent(runningState, strike.weaponEntityId, ComponentType.Item) as ItemComponent | undefined;
    const wpnDef = wpnItem ? getDnD35ItemDefinition(runningState.campaign, wpnItem.itemId) : undefined;
    const isNonBucklerShieldBash =
      wpnDef?.armorStats !== undefined &&
      (wpnDef.armorStats.armorCategory === 'shield' || wpnDef.armorStats.armorCategory === 'tower_shield') &&
      wpnDef.id !== 'buckler' &&
      !(wpnDef.tags ?? []).includes('buckler');
    const retainsShieldAc =
      attackerEval.ruleOverrides?.some(
        (r) => r.ruleKey === DND35E_RULE_KEY.RetainShieldAcOnBash && r.value === true
      ) === true;
    if (isNonBucklerShieldBash && !retainsShieldAc) {
      runningState = applyStatusEffect(
        runningState,
        attackerId,
        DND35E_COMBAT_EFFECT_TAG.ShieldBashAcSuppressed,
        1,
        attackerId,
        undefined,
        {
          displayName: 'Shield Bash (AC Suppressed)',
          replaceExisting: true,
          polarity: 'debuff'
        }
      );
    }
  }
  let currentDefenderHp = params.defenderHpRemaining;
  const cleavesCount = cleavesUsedThisTurn;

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

  const liveAttackerEval =
    strikeIndex > 0
      ? (evaluateDnD35eEntityDAG(runningState, attackerId, {
          targetTags: defenderSelfTags,
          ...(params.attackEffectTags !== undefined && params.attackEffectTags.length > 0
            ? { effectTags: params.attackEffectTags }
            : {})
        }) ?? attackerEval)
      : attackerEval;
  const liveAttackerData = strikeIndex > 0 ? liveAttackerEval.dndData : attackerData;
  const liveAttackerSelfTags = strikeIndex > 0 ? liveAttackerEval.selfTags : attackerSelfTags;

  const sysContent = getDnD35SystemContent(runningState.campaign);
  const mergedExtraBypassTags = Array.from(
    new Set([
      ...(params.strikeOverlay?.extraBypassTags ?? []),
      ...(params.strikeOverlay?.bypassDamageReductionTypes ?? [])
    ])
  );
  const { attackerWeaponRiders, strikeWeaponTags, bypassTags, casterLevelByRiderId } =
    collectAttackerWeaponStrikeRidersAndBypassTags({
      state: runningState,
      attackerId,
      attackerData: liveAttackerData,
      attackerSelfTags: liveAttackerSelfTags,
      defenderSelfTags,
      strike,
      extraBypassTags: mergedExtraBypassTags.length > 0 ? mergedExtraBypassTags : undefined,
      strikeOverlay: params.strikeOverlay,
      sysContent
    });

  // PHB p. 245: Resolve pre-attack unseen advantage BEFORE breaking `breaksOnHostileAction` statuses
  // (e.g., Invisibility), so strike #1 retains its unseen bonus/Dex-denial while iterative strikes #2+ do not.
  const preContext = resolveStrikePreAttackContext(
    runningState,
    attackerId,
    defenderId,
    strike,
    strikeIndex,
    totalStrikes,
    liveAttackerData,
    defenderData,
    liveAttackerSelfTags,
    defenderSelfTags,
    liveAttackerEval,
    defenderEval,
    params.isChargeAttack,
    bypassTags
  );
  const planarCheck = isAttackBlockedByPlanarPhase(liveAttackerData, defenderData, bypassTags);
  if (planarCheck.blocked) {
    return {
      state: addMessage(
        runningState,
        planarCheck.reason ?? 'Planar phase prevents contact.',
        MessageLogCategory.CombatMiss
      ),
      hit: false,
      defenderHpRemaining: currentDefenderHp,
      cleavesUsedThisTurn: cleavesCount,
      foeDropped: false
    };
  }

  const wardActionKinds: ReadonlyArray<'melee_contact' | 'attack'> = strike.isNaturalOrUnarmed
    ? ['melee_contact', 'attack']
    : ['attack'];
  const meleeEffectTags = ['melee', ...strikeWeaponTags, ...bypassTags];
  const wardPhase = runHostileWardBreakAndIncomingWardGate({
    state: runningState,
    attackerId,
    defenderId,
    breakWardsFirst: true,
    actionKinds: wardActionKinds,
    effectTags: meleeEffectTags
  });
  runningState = wardPhase.state;
  if (wardPhase.blocked) {
    return {
      state: runningState,
      hit: false,
      defenderHpRemaining: currentDefenderHp,
      cleavesUsedThisTurn: cleavesCount,
      foeDropped: false
    };
  }

  const weaponDamageType = strike.weaponDamageType;
  const isCharge = params.isChargeAttack === true || attackerSelfTags.includes('stance:charge');
  const mountedChargeFactors = isCharge
    ? collectMountedChargeDamageMultipliers(
        attackerEval.ruleOverrides,
        attackerSelfTags,
        strike.mountedChargeDamageMultiplier
      )
    : [];
  const baseStrikeDmgMult =
    strike.damageMultiplier ?? (attackerSelfTags.includes(DND35E_STATUS_TAG.DecisiveStrikeAooActive) ? 2 : 1);
  const overlayDmgMult = params.strikeOverlay?.damageMultiplier ?? 1;
  const strikeDmgMult = combineAbstractMultipliers([...mountedChargeFactors, baseStrikeDmgMult, overlayDmgMult]);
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
    sysContent,
    ruleOverrides: attackerEval.ruleOverrides
  });

  let psionicStrikeBonusDice: string | undefined;
  let psionicStrikeDamageType: string | undefined;
  let psionicResolveAsTouch = false;
  let psionicConDamageOnHit = 0;
  let psionicExtraBypassTags: ReadonlyArray<string> = [];
  if ((attackerData.armedPsionicFocusRiderFeatIds?.length ?? 0) > 0) {
    const strikeRider = resolvePsionicFocusRiders(
      attackerData,
      sysContent,
      'on_weapon_strike',
      attackerData.armedPsionicFocusRiderFeatIds
    );
    const remainingArmed = attackerData.armedPsionicFocusRiderFeatIds!.filter(
      (id) => !strikeRider.appliedFeatIds.includes(id)
    );
    runningState = setDnD35EntityData(runningState, attackerId, {
      ...attackerData,
      armedPsionicFocusRiderFeatIds: remainingArmed.length > 0 ? remainingArmed : undefined
    });
    if (strikeRider.totalFocusCost > 0) {
      const expFocus = expendPsionicFocus(runningState, attackerId, strikeRider.totalFocusCost);
      if (expFocus.success) {
        runningState = expFocus.state;
        psionicStrikeBonusDice = strikeRider.bonusDamageDice;
        psionicStrikeDamageType = strikeRider.damageType;
        psionicResolveAsTouch = strikeRider.resolveAsTouchAttack;
        psionicConDamageOnHit = strikeRider.conDamageOnHit;
        psionicExtraBypassTags = resolveFocusRiderBypassTags(strikeRider, attackerData.alignment);
      }
    }
  }
  const effectiveBypassTags =
    psionicExtraBypassTags.length > 0 ? Array.from(new Set([...bypassTags, ...psionicExtraBypassTags])) : bypassTags;

  const attackerDoctrine = getComponent(runningState, attackerId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (attackerDoctrine && (attackerData.feats?.length ?? 0) > 0) {
    const activeDials = extractActorTacticalDials(
      attackerData.feats,
      sysContent?.feats,
      attackerData.suppressedBundleIds ?? [],
      attackerSelfTags
    );
    const doctrineStrikeTags = [
      'melee',
      ...strikeWeaponTags,
      ...(params.strikeOverlay
        ? [
            'maneuver:strike',
            ...(params.strikeOverlay.disciplineId ? [`discipline:${params.strikeOverlay.disciplineId}`] : [])
          ]
        : [])
    ];
    const tempHpGrant = resolveDoctrineTempHpGrant(
      attackerDoctrine,
      attackerEval.dagResult.effectiveBab ?? 0,
      activeDials,
      attackerSelfTags,
      doctrineStrikeTags
    );
    if (tempHpGrant) {
      const attackerStatuses = getComponent(runningState, attackerId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      const alreadyGrantedThisCycle =
        attackerStatuses?.activeEffects.some((e) => e.effectId === tempHpGrant.statusId) ?? false;
      if (!alreadyGrantedThisCycle) {
        const latestAttackerDnd = getDnD35EntityData(runningState, attackerId);
        const prevTempHp = latestAttackerDnd.tempHp ?? 0;
        const nextTempHp = Math.max(prevTempHp, tempHpGrant.amount);
        const trackedGranted = Math.max(0, nextTempHp - prevTempHp);
        if (trackedGranted > 0) {
          runningState = setDnD35EntityData(runningState, attackerId, {
            ...latestAttackerDnd,
            tempHp: nextTempHp
          });
        }
        runningState = applyStatusEffect(
          runningState,
          attackerId,
          tempHpGrant.statusId,
          tempHpGrant.durationRounds,
          attackerId,
          undefined,
          {
            displayName: tempHpGrant.dialName,
            polarity: 'buff',
            replaceExisting: true,
            ...(trackedGranted > 0 ? { grantedTempHpAmount: trackedGranted } : {})
          }
        );
      }
    }
  }

  const rollPhase = resolveStrikeExchangeRollPhase({
    state: runningState,
    attackerId,
    defenderId,
    strike,
    bypassTags: effectiveBypassTags,
    strikeLabel: preContext.strikeLabel,
    effectiveAttackBonus: preContext.effectiveAttackBonus,
    concealmentMissChance: preContext.concealmentMissChance,
    nonVisualMissChance: preContext.nonVisualMissChance,
    attackerSelfTags: liveAttackerSelfTags,
    defenderSelfTags,
    defenderData,
    attackerEval: liveAttackerEval,
    defenderEval,
    smiteCtx,
    isDecisiveStrike,
    forcedAttackRoll: params.forcedAttackRoll,
    ...(params.forcedDecoyRoll !== undefined ? { forcedDecoyRoll: params.forcedDecoyRoll } : {}),
    ...(params.strikeOverlay?.touchAttackOnly === true || psionicResolveAsTouch ? { touchAttackOnly: true } : {}),
    ...(params.strikeOverlay?.dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
    ...(params.strikeOverlay?.targetFlatFootedForStrike === true ? { targetFlatFootedForStrike: true } : {}),
    ...(preContext.attackerUnseenByDefender === true ? { attackerUnseenByDefender: true } : {}),
    ...(params.strikeOverlay?.attackBonusOffset !== undefined || params.attackBonusOffset !== undefined
      ? {
          attackBonusOffset: (params.strikeOverlay?.attackBonusOffset ?? 0) + (params.attackBonusOffset ?? 0)
        }
      : {}),
    ...(params.strikeOverlay?.critConfirmBonusOffset !== undefined
      ? { critConfirmBonusOffset: params.strikeOverlay.critConfirmBonusOffset }
      : {}),
    ...(params.attackEffectTags !== undefined ? { attackEffectTags: params.attackEffectTags } : {}),
    ...(params.defenseAcFloor !== undefined ? { defenseAcFloor: params.defenseAcFloor } : {}),
    ...(params.extraDefenderAcBonus !== undefined ? { extraDefenderAcBonus: params.extraDefenderAcBonus } : {}),
    ...(params.isOpportunistReaction === true ? { isReactiveFollowup: true } : {}),
    ...(params.strikeOverlay?.noStrengthBonus === true ? { noStrengthBonus: true } : {}),
    ...(params.strikeOverlay?.dualD20ChoiceBonus !== undefined
      ? { dualD20ChoiceBonus: params.strikeOverlay.dualD20ChoiceBonus }
      : {}),
    ...(params.forcedDamageRolls !== undefined ? { forcedDamageRolls: params.forcedDamageRolls } : {}),
    isFlanking: preContext.isFlanking
  });

  if (!rollPhase.hit) {
    const missRiderState =
      attackerWeaponRiders.length > 0
        ? applyMissOnlyDeclarativeWeaponRiders({
            state: rollPhase.state,
            attackerId,
            defenderId,
            attackerSelfTags: liveAttackerSelfTags,
            defenderSelfTags,
            strikeWeaponTags,
            ...(params.attackEffectTags !== undefined ? { effectTags: params.attackEffectTags } : {}),
            attackerWeaponRiders
          })
        : rollPhase.state;
    return {
      state: syncTacticalOptionLedgerForStrike({
        state: missRiderState,
        attackerId,
        defenderId,
        hit: false,
        isChargeAttack: params.isChargeAttack === true || liveAttackerSelfTags.includes('stance:charge'),
        selfTags: liveAttackerSelfTags,
        sysContent
      }),
      hit: false,
      defenderHpRemaining: currentDefenderHp,
      cleavesUsedThisTurn: cleavesCount,
      foeDropped: false
    };
  }

  runningState = rollPhase.state;
  const { rollResult, targetAC, targetImmuneToCrits } = rollPhase;

  const dmgRes = applyOnHitDamageAndDeclarativeRiders({
    state: runningState,
    attackerId,
    defenderId,
    strike,
    strikeDmgMult,
    weaponDamageType,
    bypassTags: effectiveBypassTags,
    hitChain,
    attackerData: liveAttackerData,
    defenderData,
    attackerSelfTags: liveAttackerSelfTags,
    defenderSelfTags,
    attackerEval: liveAttackerEval,
    defenderEval,
    currentDefenderHp,
    rollResult,
    smiteCtx,
    isFlanking: preContext.isFlanking,
    attackerUnseenByDefender: preContext.attackerUnseenByDefender === true,
    concealmentMissChance: preContext.concealmentMissChance,
    targetImmuneToCrits,
    strikeOverlay: params.strikeOverlay,
    attackerWeaponRiders,
    strikeWeaponTags,
    casterLevelByRiderId,
    forcedRiderSaveRoll: params.forcedRiderSaveRoll,
    psionicStrikeBonusDice,
    psionicStrikeDamageType,
    ...(psionicConDamageOnHit > 0 ? { psionicConDamageOnHit } : {}),
    ...(rollPhase.dualD20BonusTriggered === true ? { dualD20BonusTriggered: true } : {}),
    ...(params.strikeOverlay?.dualD20ChoiceBonus !== undefined
      ? { dualD20ChoiceBonus: params.strikeOverlay.dualD20ChoiceBonus }
      : {}),
    ...(params.incomingDamageMultiplier !== undefined
      ? { incomingDamageMultiplier: params.incomingDamageMultiplier }
      : {})
  });
  runningState = dmgRes.state;

  const fxRes = applyStrikeWeaponAndManeuverOnHitEffects({
    state: runningState,
    attackerId,
    defenderId,
    strike,
    attackerSelfTags,
    defenderSelfTags,
    hitChain,
    sysContent,
    strikeOverlay: params.strikeOverlay,
    ...(params.forcedRiderSaveRoll !== undefined ? { forcedRiderSaveRoll: params.forcedRiderSaveRoll } : {})
  });
  runningState = fxRes.state;

  const strikeOv = params.strikeOverlay;
  if (strikeOv && (strikeOv.effectUnits?.length || strikeOv.postHitAoe)) {
    const strikeTags = ['maneuver:strike', ...(strikeOv.disciplineId ? [`discipline:${strikeOv.disciplineId}`] : [])];
    const saveMod = resolveManeuverSaveAbilityMod(liveAttackerEval, strikeOv.saveDcAbility);
    const saveDc =
      10 +
      (strikeOv.level ?? 1) +
      saveMod +
      resolveManeuverStatBonus(liveAttackerEval, 'maneuver_save_dc', strikeTags) +
      (strikeOv.saveDcBonus ?? 0);
    if (strikeOv.effectUnits?.length) {
      const defPos = getComponent(runningState, defenderId, ComponentType.Position) ?? { x: 0, y: 0 };
      runningState = executeUnifiedCapabilityEffects({
        state: runningState,
        casterId: attackerId,
        casterLevel: strikeOv.initiatorLevel,
        targetPos: defPos,
        targetIds: [defenderId],
        descriptor: {
          id: strikeOv.maneuverId,
          name: strikeOv.maneuverName,
          sourceOrigin: 'non_srd',
          description: strikeOv.maneuverName,
          level: strikeOv.level ?? 1,
          school: strikeOv.disciplineId ?? 'martial',
          classification: strikeOv.classification ?? 'ex',
          actionCost: 'standard',
          rangeType: 'touch',
          ...(strikeOv.saveType !== undefined ? { saveType: strikeOv.saveType } : {}),
          ...(strikeOv.saveEffect !== undefined ? { saveEffect: strikeOv.saveEffect } : {}),
          effectUnits: strikeOv.effectUnits,
          tags: strikeTags
        },
        castId: `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${strikeOv.maneuverId}:${runningState.globalTurn}:${strikeIndex}`,
        effectiveSaveDc: saveDc,
        casterAbilityMod: saveMod,
        totalBab: liveAttackerEval.dagResult.effectiveBab ?? 0,
        casterSelfTags: liveAttackerSelfTags,
        ...(strikeOv.forcedSaveRoll !== undefined ? { forcedSaveRoll: strikeOv.forcedSaveRoll } : {}),
        ...(sysContent ? { sysContent } : {})
      }).state;
    }
    if (strikeOv.postHitAoe) {
      runningState = executeManeuverPostHitAoe({
        state: runningState,
        attackerId,
        centerTargetId: defenderId,
        maneuverId: strikeOv.maneuverId,
        maneuverName: strikeOv.maneuverName,
        ...(strikeOv.disciplineId !== undefined ? { disciplineId: strikeOv.disciplineId } : {}),
        ...(strikeOv.level !== undefined ? { level: strikeOv.level } : {}),
        initiatorLevel: strikeOv.initiatorLevel,
        ...(strikeOv.classification !== undefined ? { classification: strikeOv.classification } : {}),
        saveDc,
        casterAbilityMod: saveMod,
        totalBab: liveAttackerEval.dagResult.effectiveBab ?? 0,
        casterSelfTags: liveAttackerSelfTags,
        postHitAoe: strikeOv.postHitAoe,
        ...(sysContent ? { sysContent } : {}),
        ...(strikeOv.forcedSaveRoll !== undefined ? { forcedSaveRoll: strikeOv.forcedSaveRoll } : {})
      });
    }
  }

  const totalDealt = dmgRes.multipliedBaseDamage + dmgRes.totalRiderDamage + fxRes.bonusDamage;
  currentDefenderHp -= dmgRes.multipliedBaseDamage + dmgRes.totalRiderDamage;
  const critText = rollResult.isCriticalConfirmed ? ' CRITICAL HIT!' : '';
  runningState = addMessage(
    runningState,
    `[d20: ${rollResult.naturalAttackRoll} + ${preContext.effectiveAttackBonus + smiteCtx.smiteAttackBonus} = ${rollResult.totalAttackRoll} vs AC ${targetAC}]${critText} ${preContext.strikeLabel} deals ${dmgRes.multipliedBaseDamage} ${weaponDamageType}${dmgRes.riderText}${fxRes.riderText} damage!`,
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

  if (rollResult.isCriticalConfirmed) {
    runningState = resolveOnCritReactiveTriggers({
      state: runningState,
      attackerId,
      isReactiveFollowup: params.isOpportunistReaction,
      extraTriggers: params.strikeOverlay?.reactiveTriggers
    });
  }
  const runFreeSingleStrike = (s: GameState, actorId: EntityId, targetId: EntityId): GameState => {
    const atkEval = evaluateDnD35eEntityDAG(s, actorId);
    const defEval = evaluateDnD35eEntityDAG(s, targetId);
    const freeStrike = atkEval?.attackRoutine.strikes[0];
    if (!atkEval || !defEval || !freeStrike) return s;
    return executeCombatStrikeExchange({
      state: s,
      attackerId: actorId,
      defenderId: targetId,
      strike: freeStrike,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: atkEval.dndData,
      defenderData: defEval.dndData,
      attackerSelfTags: atkEval.selfTags,
      defenderSelfTags: defEval.selfTags,
      attackerEval: atkEval,
      defenderEval: defEval,
      defenderHpRemaining: (getComponent(s, targetId, ComponentType.Fighter) as { hp: number } | undefined)?.hp ?? 1,
      cleavesUsedThisTurn: 0,
      isOpportunistReaction: true
    }).state;
  };
  runningState = resolveOnHitAllyStepTriggers({
    state: runningState,
    attackerId,
    defenderId,
    isReactiveFollowup: params.isOpportunistReaction,
    extraTriggers: params.strikeOverlay?.reactiveTriggers,
    executeFreeAttack: runFreeSingleStrike
  });

  const followup = finalizePostHitStrikeFollowup({
    state: runningState,
    attackerId,
    defenderId,
    strike,
    weaponDamageType,
    bypassTags,
    rawPhysicalDamage: rollResult.totalDamage,
    totalDamageDealt: totalDealt,
    targetAC,
    currentDefenderHp,
    cleavesCount,
    attackerData,
    defenderData,
    attackerSelfTags,
    defenderSelfTags,
    attackerEval,
    defenderEval,
    forcedAttackRoll: params.forcedAttackRoll,
    forcedRiderSaveRoll: params.forcedRiderSaveRoll
  });

  let postHitState = followup.state;
  if (!params.isOpportunistReaction && currentDefenderHp > 0) {
    const afterHitCounterRes = evaluateAttackMartialCounters({
      state: postHitState,
      defenderId,
      attackerId,
      triggerWindow: 'after_melee_hit',
      allowAutoPausePrompt: false,
      hooks: {
        executeCounterAttack: (s, rId, tId, counterOpts) => {
          const atkEval = evaluateDnD35eEntityDAG(s, rId);
          const defEval = evaluateDnD35eEntityDAG(s, tId);
          const freeStrike = atkEval?.attackRoutine.strikes[0];
          if (!atkEval || !defEval || !freeStrike) return { state: s, success: false, hit: false };
          const res = executeCombatStrikeExchange({
            state: s,
            attackerId: rId,
            defenderId: tId,
            strike: freeStrike,
            strikeIndex: 0,
            totalStrikes: 1,
            attackerData: atkEval.dndData,
            defenderData: defEval.dndData,
            attackerSelfTags: atkEval.selfTags,
            defenderSelfTags: defEval.selfTags,
            attackerEval: atkEval,
            defenderEval: defEval,
            defenderHpRemaining: (getComponent(s, tId, ComponentType.Fighter) as { hp: number } | undefined)?.hp ?? 1,
            cleavesUsedThisTurn: 0,
            isOpportunistReaction: true,
            ...(counterOpts?.attackBonusOffset !== undefined
              ? { attackBonusOffset: counterOpts.attackBonusOffset }
              : {})
          });
          return { state: res.state, success: true, hit: res.hit };
        },
        executeTouchCounterAttack: (s, rId, tId, damageDice, damageType) => {
          const rEval = evaluateDnD35eEntityDAG(s, rId);
          const tEval = evaluateDnD35eEntityDAG(s, tId);
          if (!rEval || !tEval) return { state: s, success: false };
          const atkBonus = rEval.attackRoutine.strikes[0]?.attackBonus ?? rEval.dagResult.effectiveBab ?? 0;
          const touchRoll = resolveAttackRoll({
            attackBonus: atkBonus,
            targetAC: tEval.dagResult.acBreakdown.touchAC,
            weaponDice: damageDice,
            strModifier: 0,
            handedness: 'one_handed',
            flatDamageBonus: 0,
            critThreatMin: 20,
            critMultiplier: 2
          });
          if (!touchRoll.hit) {
            return {
              state: addMessage(
                s,
                `Touch counter misses (${touchRoll.totalAttackRoll} vs Touch AC ${tEval.dagResult.acBreakdown.touchAC})!`,
                MessageLogCategory.CombatMiss
              ),
              success: true
            };
          }
          const touchDmg = queueAndProcessStrikeDamage({
            state: s,
            attackerId: rId,
            defenderId: tId,
            entries: [
              { baseAmount: Math.max(1, touchRoll.totalDamage), tags: ['melee', 'touch', 'energy', damageType] }
            ]
          });
          return {
            state: addMessage(
              touchDmg.state,
              `Touch counter hits for ${touchDmg.totalScaledAmount} ${damageType} damage!`,
              MessageLogCategory.CombatHit
            ),
            success: true
          };
        }
      }
    });
    postHitState = afterHitCounterRes.state;
  }

  const opp =
    !params.isOpportunistReaction && currentDefenderHp > 0 && totalDealt > 0
      ? resolveOpportunistFollowups({
          state: postHitState,
          primaryAttackerId: attackerId,
          defenderId,
          defenderHpRemaining: currentDefenderHp,
          defenderSelfTags,
          defenderEval,
          forcedAttackRoll: params.forcedAttackRoll,
          strikeReactiveTriggers: params.strikeOverlay?.reactiveTriggers,
          executeStrike: executeCombatStrikeExchange
        })
      : { state: postHitState, defenderHpRemaining: currentDefenderHp };
  const foeDroppedNow = followup.foeDropped || opp.defenderHpRemaining <= 0;
  let postDropState = opp.state;
  if (foeDroppedNow && !params.isOpportunistReaction) {
    postDropState = resolveOnDropReactiveTriggers({
      state: postDropState,
      attackerId,
      defenderId,
      extraTriggers: params.strikeOverlay?.reactiveTriggers,
      executeFreeAttack: runFreeSingleStrike
    });
  }
  const ledgerState = syncTacticalOptionLedgerForStrike({
    state: postDropState,
    attackerId,
    defenderId,
    hit: true,
    isChargeAttack: params.isChargeAttack === true || attackerSelfTags.includes('stance:charge'),
    selfTags: attackerSelfTags,
    sysContent
  });
  return {
    state: ledgerState,
    hit: true,
    defenderHpRemaining: opp.defenderHpRemaining,
    cleavesUsedThisTurn: followup.cleavesCount,
    foeDropped: foeDroppedNow
  };
}
