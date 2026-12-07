import { addComponent, getComponent, removeComponent, isPlayerEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { CONSOLE_DAMAGE_TAG } from '../../../constants/protocol_keys.constants.ts';
import { absorbDamageIntoDelayedBuffer } from '../../../systems/delayed_damage.system.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import {
  appendInteractionFrame,
  createInteractionChain,
  resolveInteractionOriginator
} from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type InteractionChain,
  type PropertyOverlayComponent,
  type StructuralComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import { GameEventType } from '../../../types/events.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import type { MeleeAttackIntent } from '../../../types/intents/combat.intents.ts';
import { consumeStandardActionFromBudget } from '../action_economy.ts';
import { executeCombatStrikeExchange, type StrikeManeuverOverlay } from '../combat/combat_exchange_pipeline.ts';
import {
  evaluateVitalityStatus,
  mitigateIncomingDamage,
  PHYSICAL_DAMAGE_TYPES,
  resolveEffectiveDamageReduction
} from '../combat/damage_vitality.ts';
import { dndFloor } from '../math/multipliers.ts';
import { resolveEffectiveEnergyResistance } from '../combat/invariant_scaling.ts';
import { evaluateOffTurnImmediateReactions } from '../combat/immediate_reactions.ts';
import { evaluateLethalDamageInterception } from '../combat/lethal_interception.ts';
import { applySrdObjectAttackDamage } from '../combat/object_durability_resolver.ts';
import {
  DND35E_MANEUVER_KEY,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG,
  DR_BYPASS_KEY,
  hasBypassTag
} from '../constants/protocol_keys.constants.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { isRiderInFullMountCover } from '../ride_mount_resolver.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, resolveDamageTypeFromTags, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from './dnd35e_turn_budget.ts';

/** Maximum distance in feet (`5`) moved in a round that still allows a Full-Attack action (PHB p. 144). */
const FIVE_FOOT_STEP_MAX_DISTANCE_FT = 5;

/**
 * Resolves a melee attack intent in the `dnd35e` ruleset cartridge using the 5-phase
 * Composable `executeCombatStrikeExchange` pipeline (PreAttack, StrikeRoll, OnHitRiders,
 * PostStrikeReaction, and OnDropFollowup), or routes attacks against inanimate `StructuralComponent`
 * objects/doors through `applySrdObjectAttackDamage`.
 *
 * @param state The current GameState.
 * @param intent The MeleeAttackIntent to resolve.
 * @returns Updated GameState and success boolean.
 */
export function resolveDnD35eMeleeAttack(
  state: GameState,
  intent: MeleeAttackIntent,
  options?: {
    readonly isChargeAttack?: boolean | undefined;
    readonly interaction?: InteractionChain | undefined;
    readonly skipActionBudgetCheck?: boolean | undefined;
    readonly forceSingleStrike?: boolean | undefined;
    readonly strikeOverlay?: StrikeManeuverOverlay | undefined;
    readonly allowStructuralTarget?: boolean | undefined;
    readonly forcedAttackRoll?: number | undefined;
    readonly enforceReach?: boolean | undefined;
    readonly skipOffTurnReactions?: boolean | undefined;
  }
): { state: GameState; success: boolean } {
  const { entityId: attackerId, defenderId } = intent;
  const attackerFighter = getComponent(state, attackerId, ComponentType.Fighter);
  const targetFighter = getComponent(state, defenderId, ComponentType.Fighter);
  const targetStructural = getComponent(state, defenderId, ComponentType.Structural) as StructuralComponent | undefined;

  if (!attackerFighter) {
    return { state, success: false };
  }

  if (isRiderInFullMountCover(state, attackerId)) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'In Mount Cover',
        logMessage:
          'You cannot attack while hanging alongside your mount for Cover (Ride DC 15). Emerge from cover or use Epic Attack from Cover (Ride DC 60).'
      }),
      success: false
    };
  }

  if (options?.enforceReach === true) {
    const reachCheck = isTargetWithinMeleeReach(state, attackerId, defenderId);
    if (!reachCheck.inReach) {
      return {
        state: reportActorActionBlocked(state, attackerId, {
          headText: 'Out of Reach',
          logMessage: `Target is out of melee reach (${reachCheck.distanceFt} ft; reach ${reachCheck.band.maxReachFt} ft).`
        }),
        success: false
      };
    }
  }

  const preAttackerEval = evaluateDnD35eEntityDAG(state, attackerId);
  if (preAttackerEval && !preAttackerEval.canAttack) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'Total Defense',
        logMessage: 'Cannot attack while in Total Defense stance!',
        logCategory: MessageLogCategory.CombatMiss
      }),
      success: false
    };
  }

  const preAttackerData = getDnD35EntityData(state, attackerId);
  const preActionBudget =
    preAttackerData.actionBudget ??
    (state.engineMode === EngineMode.RTwP ? hydrateEntityRoundActionBudget(state, attackerId) : undefined);
  if (options?.skipActionBudgetCheck !== true && preActionBudget && preActionBudget.standardRemaining < 1) {
    return {
      state: reportActorActionBlocked(state, attackerId, {
        headText: 'No Standard Action',
        logMessage: 'No Standard action remaining to attack this round.'
      }),
      success: false
    };
  }

  if (!targetFighter && targetStructural) {
    if (options?.allowStructuralTarget === false) {
      return {
        state: reportActorActionBlocked(state, attackerId, {
          headText: 'Invalid Target',
          logMessage: 'Cannot target inanimate objects with this strike.'
        }),
        success: false
      };
    }
    const primaryStrike = preAttackerEval?.attackRoutine.strikes[0];
    const diceTotal = primaryStrike ? Math.max(1, evaluateDiceExpression(primaryStrike.weaponDice).total) : 1;
    const extraManeuverDice = options?.strikeOverlay?.extraDamageDice
      ? Math.max(0, evaluateDiceExpression(options.strikeOverlay.extraDamageDice).total)
      : 0;
    const rawDamage = Math.max(
      1,
      diceTotal +
        extraManeuverDice +
        (primaryStrike
          ? primaryStrike.strDamageBonus + primaryStrike.doctrineDamageBonus + primaryStrike.flatDamageBonus
          : 0)
    );
    const dmgType = resolveDamageTypeFromTags(
      primaryStrike?.weaponDamageType ? [primaryStrike.weaponDamageType] : ['slashing']
    );
    const strikeTags = primaryStrike?.bypassTags ?? [];
    const weaponMaterialTag =
      hasBypassTag(strikeTags, DR_BYPASS_KEY.Adamantine) || hasBypassTag(strikeTags, DR_BYPASS_KEY.Hardness20)
        ? DR_BYPASS_KEY.Adamantine
        : undefined;
    const bypassAllHardness = hasBypassTag(options?.strikeOverlay?.extraBypassTags ?? [], DR_BYPASS_KEY.All);
    const objRes = applySrdObjectAttackDamage(state, defenderId, {
      rawDamage,
      damageType: dmgType,
      bypassAllHardness,
      ...(weaponMaterialTag !== undefined ? { weaponMaterialTag } : {})
    });
    let structuralNextState = objRes.state;
    if (options?.skipActionBudgetCheck !== true && preActionBudget) {
      const stdRes = consumeStandardActionFromBudget(preActionBudget);
      structuralNextState = setDnD35EntityData(structuralNextState, attackerId, {
        ...getDnD35EntityData(structuralNextState, attackerId),
        actionBudget: stdRes.budget
      });
    }
    const atkName = resolveEntityDisplayName(structuralNextState, attackerId, 'Attacker');
    const objName = resolveEntityDisplayName(structuralNextState, defenderId, 'the object');
    const maneuverSuffix = options?.strikeOverlay?.maneuverName ? ` with ${options.strikeOverlay.maneuverName}` : '';
    const msg = `${atkName} strikes ${objName}${maneuverSuffix} for ${objRes.evaluation.netDamage} structural damage (${objRes.remainingHp}/${objRes.evaluation.effectiveMaxHp} HP remaining, hardness ${objRes.evaluation.effectiveHardness}).`;
    return {
      state: addMessage(structuralNextState, msg, MessageLogCategory.CombatHit),
      success: true
    };
  }

  if (!targetFighter) {
    return { state, success: false };
  }

  const baseInteraction =
    options?.interaction ??
    intent.interaction ??
    createInteractionChain(attackerId, {
      kind: 'intent',
      intentType: intent.type,
      actorId: attackerId
    });
  const actionInteraction = appendInteractionFrame(baseInteraction, {
    kind: 'action',
    actionId: options?.isChargeAttack === true ? 'charge_attack' : 'melee_attack',
    actorId: attackerId
  });

  const reactionRes =
    options?.skipOffTurnReactions === true
      ? { state, triggered: false, defenderTeleportedOutOfReach: false, promptedForReaction: false }
      : evaluateOffTurnImmediateReactions(state, 'before_melee_attack', attackerId, defenderId, {
          ...(options?.isChargeAttack !== undefined ? { isChargeAttack: options.isChargeAttack } : {}),
          ...(options?.skipActionBudgetCheck !== undefined
            ? { skipActionBudgetCheck: options.skipActionBudgetCheck }
            : {}),
          interaction: actionInteraction
        });
  let activeState = reactionRes.state;
  if (reactionRes.promptedForReaction) {
    return { state: activeState, success: true };
  }
  const attackerData = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(activeState, attackerId),
    getComponent(activeState, attackerId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );

  if (reactionRes.defenderTeleportedOutOfReach) {
    const budget = attackerData.actionBudget;
    if (options?.skipActionBudgetCheck !== true && budget && budget.standardRemaining >= 1) {
      const stdRes = consumeStandardActionFromBudget(budget);
      activeState = setDnD35EntityData(activeState, attackerId, {
        ...attackerData,
        actionBudget: stdRes.budget
      });
    }
    return {
      state: addMessage(
        activeState,
        'Melee attack swings through empty space as defender blinks away!',
        MessageLogCategory.CombatMiss
      ),
      success: true
    };
  }

  const defenderData = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(activeState, defenderId),
    getComponent(activeState, defenderId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );

  const sysContent = getDnD35SystemContent(activeState.campaign);
  const attackerSituational = resolveEntitySituationalTagContext(activeState, attackerId, attackerData);
  const defenderSituational = resolveEntitySituationalTagContext(activeState, defenderId, defenderData);
  const atkRawTags =
    (getComponent(activeState, attackerId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const defRawTags =
    (getComponent(activeState, defenderId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];

  const attackerSelfTags = projectDnD35ActorSemanticTags(
    attackerData,
    atkRawTags,
    attackerSituational,
    sysContent?.classes,
    sysContent?.skills,
    sysContent?.domains,
    sysContent?.feats
  );
  const defenderSelfTags = projectDnD35ActorSemanticTags(
    defenderData,
    defRawTags,
    defenderSituational,
    sysContent?.classes,
    sysContent?.skills,
    sysContent?.domains,
    sysContent?.feats
  );

  const attackerEval = evaluateDnD35eEntityDAG(
    activeState,
    attackerId,
    { targetTags: defenderSelfTags },
    { dndData: attackerData, selfTags: attackerSelfTags }
  );
  const defenderEval = evaluateDnD35eEntityDAG(
    activeState,
    defenderId,
    { targetTags: attackerSelfTags },
    { dndData: defenderData, selfTags: defenderSelfTags }
  );

  if (!attackerEval || !defenderEval) {
    return { state: activeState, success: false };
  }

  if (!attackerEval.canAttack) {
    return {
      state: reportActorActionBlocked(activeState, attackerId, {
        headText: 'Total Defense',
        logMessage: 'Cannot attack while in Total Defense stance!',
        logCategory: MessageLogCategory.CombatMiss
      }),
      success: false
    };
  }

  const actionBudget =
    attackerData.actionBudget ??
    (activeState.engineMode === EngineMode.RTwP ? hydrateEntityRoundActionBudget(activeState, attackerId) : undefined);
  if (options?.skipActionBudgetCheck !== true && actionBudget && actionBudget.standardRemaining < 1) {
    return {
      state: reportActorActionBlocked(activeState, attackerId, {
        headText: 'No Standard Action',
        logMessage: 'No Standard action remaining to attack this round.'
      }),
      success: false
    };
  }

  const distanceMovedFt = actionBudget?.distanceMovedThisRoundFt ?? 0;
  const hasPounce =
    attackerSelfTags.includes('special_attack:pounce') ||
    attackerSelfTags.includes(DND35E_TRAIT_TAG.Pounce) ||
    attackerData.hasPounce === true;
  const isChargeAttack = options?.isChargeAttack === true;
  const isFullAttack =
    options?.forceSingleStrike === true
      ? false
      : isChargeAttack
        ? hasPounce
        : distanceMovedFt <= FIVE_FOOT_STEP_MAX_DISTANCE_FT && (actionBudget ? actionBudget.moveRemaining >= 1 : true);
  const strikes = isFullAttack ? attackerEval.attackRoutine.strikes : attackerEval.attackRoutine.strikes.slice(0, 1);

  if (strikes.length === 0) {
    return { state: activeState, success: false };
  }

  // Consume Standard (or Full-Round) action in actionBudget if present and not pre-consumed by caller
  let updatedAttackerData = attackerData;
  if (actionBudget && options?.skipActionBudgetCheck !== true) {
    const consumesFullRound = isFullAttack || isChargeAttack;
    const nextStd = consumesFullRound ? 0 : Math.max(0, actionBudget.standardRemaining - 1);
    const nextMove = consumesFullRound ? 0 : actionBudget.moveRemaining;
    const movedBeforeAttack = distanceMovedFt > 0;
    const nextRemainingFt = consumesFullRound || movedBeforeAttack ? 0 : actionBudget.movementRemainingFt;
    updatedAttackerData = {
      ...attackerData,
      actionBudget: {
        ...actionBudget,
        standardRemaining: nextStd,
        moveRemaining: nextMove,
        movementRemainingFt: nextRemainingFt,
        fiveFootStepAvailable: false,
        canMoveFurtherThisRound:
          !consumesFullRound && (nextMove > 0 || !movedBeforeAttack) && (nextMove > 0 || nextStd > 0),
        hasActedThisRound: true
      }
    };
  }

  let runningState =
    actionBudget && options?.skipActionBudgetCheck !== true
      ? setDnD35EntityData(activeState, attackerId, updatedAttackerData)
      : activeState;
  let anyStrikeAttempted = false;
  let defenderHpRemaining = targetFighter.hp;
  let cleavesUsedThisTurn = 0;

  for (let sIdx = 0; sIdx < strikes.length; sIdx++) {
    const strike = strikes[sIdx]!;
    if (options?.enforceReach === true || isFullAttack) {
      const strikeReachCheck = isTargetWithinMeleeReach(runningState, attackerId, defenderId, attackerEval, {
        strikeReachFtOverride: strike.reachFt,
        strikesAdjacentOverride: strike.strikesAdjacent
      });
      if (!strikeReachCheck.inReach) {
        continue;
      }
    }
    anyStrikeAttempted = true;

    const exchangeRes = executeCombatStrikeExchange({
      state: runningState,
      attackerId,
      defenderId,
      strike,
      strikeIndex: sIdx,
      totalStrikes: strikes.length,
      attackerData,
      defenderData,
      attackerSelfTags,
      defenderSelfTags,
      attackerEval,
      defenderEval,
      defenderHpRemaining,
      cleavesUsedThisTurn,
      isChargeAttack,
      interaction: actionInteraction,
      ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
      ...(options?.strikeOverlay !== undefined ? { strikeOverlay: options.strikeOverlay } : {})
    });

    runningState = exchangeRes.state;
    defenderHpRemaining = exchangeRes.defenderHpRemaining;
    cleavesUsedThisTurn = exchangeRes.cleavesUsedThisTurn;

    if (defenderHpRemaining <= 0) {
      break;
    }
  }

  if (anyStrikeAttempted && attackerData.ephemeralWeapon) {
    const postData = getDnD35EntityData(runningState, attackerId);
    if (postData.ephemeralWeapon) {
      const { ephemeralWeapon: _expired, ...cleanedData } = postData;
      runningState = setDnD35EntityData(runningState, attackerId, cleanedData);
    }
  }

  return {
    state: runningState,
    success: anyStrikeAttempted
  };
}

/**
 * Processes queued `DamageComponent` instances on entities for the `dnd35e` cartridge,
 * applying `mitigateIncomingDamage` (`DR`, Energy Resistance, Immunity/Vulnerability) and
 * `evaluateVitalityStatus` (`0 HP` Disabled, `-1..-9 HP` Dying, `-10 HP` Dead, or `0 HP`
 * immediate destruction for `CON: null` Undead/Constructs).
 *
 * @param state The current GameState.
 * @returns Updated GameState.
 */
export function processDnD35eDamage(state: GameState): GameState {
  let nextState = state;
  for (const entityId of state.entities) {
    const damageComp = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
    if (!damageComp || damageComp.instances.length === 0) continue;

    nextState = removeComponent(nextState, entityId, ComponentType.Damage);
    const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter) {
      const structural = getComponent(nextState, entityId, ComponentType.Structural) as StructuralComponent | undefined;
      if (structural) {
        for (const inst of damageComp.instances) {
          const dmgType = resolveDamageTypeFromTags(inst.tags);
          const isRanged = inst.tags.includes('ranged') || inst.tags.includes('throw');
          const weaponMaterialTag =
            hasBypassTag(inst.tags, DR_BYPASS_KEY.Adamantine) || hasBypassTag(inst.tags, DR_BYPASS_KEY.Hardness20)
              ? DR_BYPASS_KEY.Adamantine
              : undefined;
          const objRes = applySrdObjectAttackDamage(nextState, entityId, {
            rawDamage: Math.max(0, inst.amount),
            damageType: dmgType,
            isRangedWeapon: isRanged,
            bypassAllHardness: hasBypassTag(inst.tags, DR_BYPASS_KEY.All),
            ...(weaponMaterialTag !== undefined ? { weaponMaterialTag } : {})
          });
          nextState = objRes.state;
        }
      }
      continue;
    }

    const defenderDag = evaluateDnD35eEntityDAG(nextState, entityId);
    const defenderData = defenderDag?.dndData ?? getDnD35EntityData(nextState, entityId);
    const halvesWeaponDamage =
      defenderDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.HalvesWeaponDamage && r.value === true) ??
      false;
    let bufferableDamage = 0;
    let unbufferableDrainDamage = 0;
    let lastAttackerId: EntityId | undefined;
    let lastInteraction: InteractionChain | undefined;

    for (const inst of damageComp.instances) {
      if (
        inst.tags.includes(DND35E_MANEUVER_KEY.DamageTagDelayedDrain) ||
        inst.tags.includes(CONSOLE_DAMAGE_TAG.DelayedBufferDrain)
      ) {
        unbufferableDrainDamage += Math.max(0, inst.amount);
        continue;
      }
      const dmgType = resolveDamageTypeFromTags(inst.tags);
      const isPhysicalAttack =
        PHYSICAL_DAMAGE_TYPES.includes(dmgType) &&
        (inst.tags.includes('melee') ||
          inst.tags.includes('ranged') ||
          inst.tags.includes('weapon') ||
          inst.tags.includes('natural'));
      const preHalvedDamage = Math.max(0, inst.amount);
      const effectiveRawDamage =
        halvesWeaponDamage && isPhysicalAttack ? dndFloor(preHalvedDamage / 2) : preHalvedDamage;
      const effectiveDefenderDr = resolveEffectiveDamageReduction(defenderData);
      const mitigated = mitigateIncomingDamage({
        rawDamage: effectiveRawDamage,
        damageType: dmgType,
        attackBypassTags: inst.tags,
        ...(effectiveDefenderDr !== undefined ? { damageReduction: effectiveDefenderDr } : {}),
        energyResistance: resolveEffectiveEnergyResistance(defenderData),
        immunities: defenderData.immunities,
        vulnerabilities: defenderData.vulnerabilities
      });
      bufferableDamage += mitigated.finalDamage;
      if (inst.interaction !== undefined) lastInteraction = inst.interaction;
      const instOriginator =
        inst.interaction !== undefined ? resolveInteractionOriginator(inst.interaction) : inst.sourceEntityId;
      if (instOriginator !== undefined) lastAttackerId = instOriginator;
    }

    const bufRes = absorbDamageIntoDelayedBuffer(nextState, entityId, bufferableDamage);
    nextState = bufRes.state;
    const totalDamage = bufRes.overflowDamage + unbufferableDrainDamage;

    const latestFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent;
    const newHp = latestFighter.hp - totalDamage;
    nextState = addComponent(nextState, entityId, { ...latestFighter, hp: newHp });
    if (bufRes.absorbed > 0) {
      nextState = addFloatingText(nextState, entityId, `${bufRes.absorbed} DELAYED`, '#fbbf24');
    }
    nextState = {
      ...nextState,
      events: [
        ...nextState.events,
        {
          type: GameEventType.EntityDamaged,
          entityId,
          amount: totalDamage,
          ...(lastAttackerId !== undefined ? { sourceEntityId: lastAttackerId } : {}),
          ...(lastInteraction !== undefined ? { interaction: lastInteraction } : {})
        }
      ]
    };

    if (totalDamage > 0) {
      nextState = addFloatingText(nextState, entityId, `-${totalDamage}`, '#ff4757');
    }

    const isPlayer = isPlayerEntity(nextState, entityId);
    const conIsNull = defenderData.abilityScores.con.base === null;
    const postDag = evaluateDnD35eEntityDAG(nextState, entityId) ?? defenderDag;
    const suppressDeathThreshold =
      postDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SuppressHpDeathThreshold && r.value === true) ??
      false;
    const hasDiehard =
      postDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ActWhileNegativeHp && r.value === true) ??
      false;
    const autoStabilize =
      postDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.AutoStabilizeNegativeHp && r.value === true) ??
      false;

    let effectiveIsStable = defenderData.isStable;
    if (newHp < 0 && !effectiveIsStable && autoStabilize) {
      const latestDnd = getDnD35EntityData(nextState, entityId);
      nextState = setDnD35EntityData(nextState, entityId, { ...latestDnd, isStable: true });
      effectiveIsStable = true;
    }

    const vitality = evaluateVitalityStatus(
      newHp,
      defenderData.nonlethalDamage,
      effectiveIsStable,
      conIsNull,
      postDag?.dagResult.deathHpThreshold,
      { suppressDeathThreshold, hasDiehard }
    );

    if (vitality.status === 'dead' || (!isPlayer && newHp <= 0 && !suppressDeathThreshold)) {
      const interception = evaluateLethalDamageInterception({
        state: nextState,
        entityId,
        newHp,
        ...(lastAttackerId !== undefined ? { killerId: lastAttackerId } : {}),
        ...(lastInteraction !== undefined ? { interaction: lastInteraction } : {}),
        ...(postDag !== undefined ? { defenderDag: postDag } : {})
      });
      nextState = interception.state;
      if (!interception.deathPrevented) {
        nextState = addComponent(nextState, entityId, {
          type: ComponentType.Death,
          ...(lastAttackerId !== undefined ? { killerId: lastAttackerId } : {}),
          ...(lastInteraction !== undefined ? { interaction: lastInteraction } : {})
        });
      }
    }
  }
  return nextState;
}
