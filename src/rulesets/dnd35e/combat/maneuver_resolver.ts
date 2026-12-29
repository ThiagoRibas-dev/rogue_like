/**
 * @file D&D 3.5e Tome of Battle Maneuver & Stance Execution Resolver.
 * Validates grant status, `initiationCondition` gates, reach (`isTargetWithinMeleeReach`),
 * and `actionBudget`, expends the deck card, and delegates Strike resolution directly to the
 * singular melee orchestrator `resolveDnD35eMeleeAttack` (Rule #23).
 */

import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { toggleConsoleStanceGroup } from '../../../systems/stance.system.ts';
import { expendTacticalDeckCard, recoverSingleTacticalDeckCard } from '../../../systems/tactical_deck.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PropertyOverlayComponent,
  type ResourcePoolComponent,
  type StructuralComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { DND35E_MANEUVER_KEY, DND35E_PSIONICS_KEY, DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import { clearPsionicFocusOnZeroPpOrSleep, expendPsionicFocus } from '../magic/psionic_focus.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { getDnD35eActorSkillModifier } from '../skills/trade_social_checks.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import type { StrikeManeuverOverlay } from './combat_exchange_pipeline.ts';
import { computeActorInitiatorLevel } from './initiator.ts';

/** Optional runtime parameters when initiating a martial maneuver or stance. */
export interface ManeuverInitiationOptions {
  readonly forcedAttackRoll?: number | undefined;
  readonly forcedPreAttackSkillRoll?: number | undefined;
  readonly preferredHealRecipientId?: EntityId | undefined;
  readonly skipActionBudgetCheck?: boolean | undefined;
}

export {
  applyDnD35eHealingToActor,
  resolveActiveMartialStanceDefinition,
  resolveActiveMartialStanceOnHitHeal,
  resolveSteelyResolveHealPriority,
  selectBestHealingRecipient
} from './maneuver_healing.ts';

/**
 * Initiates a granted Martial Maneuver or activates a known Martial Stance for `actorId`.
 * Validates encounter grant status, `initiationCondition` tags (e.g., `terrain:solid_ground`),
 * melee reach (`isTargetWithinMeleeReach`), `Total Defense`, and `actionBudget`, then expends
 * the card and delegates Strike execution to `resolveDnD35eMeleeAttack`.
 */
export function executeDnD35eManeuverInitiation(
  state: GameState,
  actorId: EntityId,
  maneuverId: string,
  targetEntityId?: EntityId,
  options?: ManeuverInitiationOptions
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly deferred?: boolean | undefined;
  readonly reason?: string | undefined;
} {
  const sysContent = getDnD35SystemContent(state.campaign);
  const maneuverDef = sysContent?.maneuvers?.[maneuverId];
  if (!sysContent || !maneuverDef) {
    const msg = `Unknown martial maneuver "${maneuverId}".`;
    return { state: addMessage(state, msg, MessageLogCategory.System), success: false, reason: msg };
  }

  const rawDnd = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(state, actorId),
    getComponent(state, actorId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );
  const situational = resolveEntitySituationalTagContext(state, actorId, rawDnd);
  const rawTags = (getComponent(state, actorId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const selfTags = projectDnD35ActorSemanticTags(
    rawDnd,
    rawTags,
    situational,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats,
    sysContent.conditionEffects
  );

  if (
    maneuverDef.initiationCondition &&
    !matchesEntityTagCondition(maneuverDef.initiationCondition, undefined, undefined, selfTags)
  ) {
    const msg = `Cannot initiate ${maneuverDef.name}: initiation condition not met (e.g. must stand on solid ground).`;
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Condition Unmet',
        logMessage: msg
      }),
      success: false,
      reason: msg
    };
  }

  type ActionCostType = Parameters<typeof consumeActionCostFromBudget>[1];
  const maneuverActionCost = maneuverDef.actionCost as ActionCostType;
  const budget = rawDnd.actionBudget ?? hydrateEntityRoundActionBudget(state, actorId);
  if (options?.skipActionBudgetCheck !== true) {
    const costRes = consumeActionCostFromBudget(budget, maneuverActionCost);
    if (!costRes.allowed) {
      const msg = costRes.reason ?? `Not enough actions for ${maneuverDef.name}.`;
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: costRes.shortLabel ?? 'No Action',
          logMessage: msg
        }),
        success: false,
        reason: msg
      };
    }
  }

  if (maneuverDef.maneuverType === 'stance') {
    const knowsStance = (rawDnd.knownStances ?? []).includes(maneuverId);
    if (!knowsStance) {
      const msg = `${maneuverDef.name} is not a known stance.`;
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Unknown Stance',
          logMessage: msg
        }),
        success: false,
        reason: msg
      };
    }
    const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    let nextState = addComponent(
      state,
      actorId,
      toggleConsoleStanceGroup(doctrine, DND35E_MANEUVER_KEY.StanceGroupMartial, maneuverId, false)
    );
    if (options?.skipActionBudgetCheck !== true) {
      const liveDnd = getDnD35EntityData(nextState, actorId);
      const liveBudget = liveDnd.actionBudget ?? hydrateEntityRoundActionBudget(nextState, actorId);
      const commitRes = consumeActionCostFromBudget(liveBudget, maneuverActionCost);
      nextState = setDnD35EntityData(nextState, actorId, {
        ...liveDnd,
        actionBudget: commitRes.allowed ? commitRes.budget : liveBudget
      });
    }
    const actorName = resolveEntityDisplayName(nextState, actorId, 'Initiator');
    nextState = addMessage(
      nextState,
      `${actorName} assumes the ${maneuverDef.name} stance.`,
      MessageLogCategory.System
    );
    return { state: nextState, success: true };
  }

  const deckComp = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const owningDeckId = deckComp
    ? Object.values(deckComp.decks).find((d) => d.grantedIds.includes(maneuverId))?.deckId
    : undefined;
  if (!owningDeckId) {
    const msg = `${maneuverDef.name} is not currently granted and ready to initiate.`;
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Not Granted',
        logMessage: msg
      }),
      success: false,
      reason: msg
    };
  }

  if (maneuverDef.maneuverType === 'strike') {
    if (targetEntityId === undefined) {
      const msg = `${maneuverDef.name}: requires a target.`;
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Target',
          logMessage: msg
        }),
        success: false,
        reason: msg
      };
    }
    const targetFighter = getComponent(state, targetEntityId, ComponentType.Fighter) as FighterComponent | undefined;
    const targetStructural = getComponent(state, targetEntityId, ComponentType.Structural) as
      StructuralComponent | undefined;
    const strikeProfile = maneuverDef.strikeProfile;

    if (!targetFighter && targetStructural && !strikeProfile?.allowStructuralTarget) {
      const msg = `${maneuverDef.name}: cannot target inanimate objects.`;
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Target',
          logMessage: msg
        }),
        success: false,
        reason: msg
      };
    }
    if (!targetFighter && !targetStructural) {
      return { state, success: false, reason: 'Invalid strike target.' };
    }

    const attackerEval = evaluateDnD35eEntityDAG(state, actorId);
    if (attackerEval && !attackerEval.canAttack) {
      const msg = `Cannot initiate ${maneuverDef.name} while in Total Defense stance!`;
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Total Defense',
          logMessage: msg,
          logCategory: MessageLogCategory.CombatMiss
        }),
        success: false,
        reason: msg
      };
    }

    const reachCheck = isTargetWithinMeleeReach(state, actorId, targetEntityId, attackerEval);
    if (!reachCheck.inReach) {
      const msg = `${maneuverDef.name}: target is out of melee reach (${reachCheck.distanceFt} ft; reach ${reachCheck.band.maxReachFt} ft).`;
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Out of Reach',
          logMessage: msg
        }),
        success: false,
        reason: msg
      };
    }

    if (strikeProfile?.dualWeaponStrike?.requireTwoWeapons) {
      const hasPrimary = attackerEval?.attackRoutine.strikes.some((s) => s.attackSource === 'manufactured_primary');
      const hasOffhand = attackerEval?.attackRoutine.strikes.some((s) => s.attackSource === 'manufactured_offhand');
      if (!hasPrimary || !hasOffhand) {
        const msg = `${maneuverDef.name}: requires wielding a weapon in each hand.`;
        return {
          state: reportActorActionBlocked(state, actorId, {
            headText: 'Two Weapons',
            logMessage: msg
          }),
          success: false,
          reason: msg
        };
      }
    }

    // Validate -> Execute -> Check -> Commit (B9 Site 2): evaluate pre-check and execute strike on clean state.
    let preCheckFlatFooted = false;
    let preCheckExtraDice: string | undefined;
    let preCheckAttackPenalty = 0;
    let preCheckLog: { readonly text: string; readonly category: MessageLogCategory } | undefined;
    const preSkillCheck = strikeProfile?.preAttackSkillCheck;
    if (preSkillCheck) {
      const defenderEval = evaluateDnD35eEntityDAG(state, targetEntityId);
      const targetCheckDc = defenderEval?.dagResult.acBreakdown.fullAC ?? 10;
      const skillMod = getDnD35eActorSkillModifier(state, actorId, preSkillCheck.skillId);
      const skillRoll = rollD20('skill_check', skillMod, options?.forcedPreAttackSkillRoll);
      if (skillRoll.total >= targetCheckDc) {
        preCheckFlatFooted = preSkillCheck.onSuccessFlatFooted;
        preCheckExtraDice = preSkillCheck.onSuccessExtraDamageDice;
        preCheckLog = {
          text: `${maneuverDef.name} (${preSkillCheck.skillId} ${skillRoll.total} vs AC ${targetCheckDc}): Success!`,
          category: MessageLogCategory.CombatHit
        };
      } else {
        preCheckAttackPenalty = preSkillCheck.onFailureAttackPenalty;
        preCheckLog = {
          text: `${maneuverDef.name} (${preSkillCheck.skillId} ${skillRoll.total} vs AC ${targetCheckDc}): Failed (${preCheckAttackPenalty} attack penalty).`,
          category: MessageLogCategory.CombatMiss
        };
      }
    }

    const initiatorLevel = computeActorInitiatorLevel(rawDnd, sysContent);
    const strikeEffectTags = ['maneuver:strike', `discipline:${maneuverDef.discipline}`];
    const extraFlatDamage = attackerEval
      ? resolveTypedModifiers(
          (attackerEval.statModifiers ?? []).filter((m) => m.targetStat === 'maneuver_strike_damage'),
          { selfTags: attackerEval.selfTags, effectTags: strikeEffectTags }
        )
      : 0;
    const saveDcBonus = attackerEval
      ? resolveTypedModifiers(
          (attackerEval.statModifiers ?? []).filter((m) => m.targetStat === 'maneuver_save_dc'),
          { selfTags: attackerEval.selfTags, effectTags: strikeEffectTags }
        )
      : 0;
    const combinedAttackOffset = preCheckAttackPenalty + (strikeProfile?.dualWeaponStrike?.attackPenaltyAll ?? 0);
    const effectiveExtraDamageDice = preCheckExtraDice ?? strikeProfile?.extraDamageDice;
    const strikeOverlay: StrikeManeuverOverlay = {
      maneuverId: maneuverDef.id,
      maneuverName: maneuverDef.name,
      initiatorLevel,
      disciplineId: maneuverDef.discipline,
      ...(effectiveExtraDamageDice !== undefined ? { extraDamageDice: effectiveExtraDamageDice } : {}),
      ...(extraFlatDamage !== 0 ? { extraFlatDamage } : {}),
      ...(saveDcBonus !== 0 ? { saveDcBonus } : {}),
      extraBypassTags: strikeProfile?.bypassesAllDrAndHardness ? [DR_BYPASS_KEY.All] : [],
      ...(strikeProfile?.onHitTargetStatus !== undefined ? { onHitTargetStatus: strikeProfile.onHitTargetStatus } : {}),
      ...(strikeProfile?.onHitHeal !== undefined ? { onHitHeal: strikeProfile.onHitHeal } : {}),
      ...(strikeProfile?.touchAttackOnly === true ? { touchAttackOnly: true } : {}),
      ...(strikeProfile?.dealsNoHpDamage === true ? { dealsNoHpDamage: true } : {}),
      ...(strikeProfile?.weaponStrikeRiders?.length ? { weaponStrikeRiders: strikeProfile.weaponStrikeRiders } : {}),
      ...(preCheckFlatFooted ? { targetFlatFootedForStrike: true } : {}),
      ...(combinedAttackOffset !== 0 ? { attackBonusOffset: combinedAttackOffset } : {}),
      ...(options?.preferredHealRecipientId !== undefined
        ? { preferredHealRecipientId: options.preferredHealRecipientId }
        : {})
    };

    const meleeRes = resolveDnD35eMeleeAttack(
      state,
      {
        type: IntentType.MeleeAttack,
        entityId: actorId,
        defenderId: targetEntityId
      },
      {
        skipActionBudgetCheck: true,
        forceSingleStrike: strikeProfile?.dualWeaponStrike === undefined,
        ...(strikeProfile?.dualWeaponStrike !== undefined ? { dualWeaponStrike: true } : {}),
        allowStructuralTarget: strikeProfile?.allowStructuralTarget ?? false,
        enforceReach: true,
        strikeOverlay,
        ...(options?.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {})
      }
    );

    if (!meleeRes.success) {
      return { state: meleeRes.state, success: false };
    }
    if (meleeRes.deferred === true) {
      return { state: meleeRes.state, success: true, deferred: true };
    }

    let runningState = meleeRes.state;
    if (preCheckLog !== undefined) {
      runningState = addMessage(runningState, preCheckLog.text, preCheckLog.category);
    }
    const expRes = expendTacticalDeckCard(runningState, actorId, owningDeckId, maneuverId);
    runningState = expRes.state;
    if (options?.skipActionBudgetCheck !== true) {
      const liveDnd = getDnD35EntityData(runningState, actorId);
      const liveBudget = liveDnd.actionBudget ?? hydrateEntityRoundActionBudget(runningState, actorId);
      const commitRes = consumeActionCostFromBudget(liveBudget, maneuverActionCost);
      runningState = setDnD35EntityData(runningState, actorId, {
        ...liveDnd,
        actionBudget: commitRes.allowed ? commitRes.budget : liveBudget
      });
    }
    runningState = processDnD35eDamage(runningState);
    return { state: runningState, success: true };
  }

  return { state, success: false, reason: `Unsupported maneuver type "${maneuverDef.maneuverType}".` };
}

/**
 * Atomically recovers a single expended martial maneuver as a swift action by expending Psionic Focus
 * and `maneuver.level * ppPerManeuverLevel` Power Points (*Psychic Renewal*, Gap 22).
 */
export function recoverSingleMartialManeuver(
  state: GameState,
  actorId: EntityId,
  maneuverId: string,
  options?: {
    readonly focusCost?: number | undefined;
    readonly ppPerManeuverLevel?: number | undefined;
    readonly skipActionCost?: boolean | undefined;
  }
): { readonly state: GameState; readonly success: boolean; readonly reason?: string } {
  const sysContent = getDnD35SystemContent(state.campaign);
  const maneuverDef = sysContent?.maneuvers?.[maneuverId];
  if (!maneuverDef) {
    const msg = `Unknown martial maneuver "${maneuverId}".`;
    return { state: addMessage(state, msg, MessageLogCategory.System), success: false, reason: msg };
  }
  const deckComp = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const owningDeckEntry = Object.entries(deckComp?.decks ?? {}).find(([, deck]) =>
    deck.expendedIds.includes(maneuverId)
  );
  if (!owningDeckEntry) {
    const msg = `${maneuverDef.name} is not currently expended.`;
    return {
      state: reportActorActionBlocked(state, actorId, { headText: 'Not Expended', logMessage: msg }),
      success: false,
      reason: msg
    };
  }

  const focusCost = Math.max(0, options?.focusCost ?? 1);
  const ppCost = Math.max(0, maneuverDef.level * (options?.ppPerManeuverLevel ?? 1));
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const focusCur = poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current ?? 0;
  const ppCur = poolComp?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current ?? 0;
  if (focusCur < focusCost) {
    const msg = `${maneuverDef.name}: Requires Psionic Focus (${focusCur}/${focusCost}).`;
    return {
      state: reportActorActionBlocked(state, actorId, { headText: 'No Focus', logMessage: msg }),
      success: false,
      reason: msg
    };
  }
  if (ppCur < ppCost) {
    const msg = `${maneuverDef.name}: Requires ${ppCost} Power Points (have ${ppCur}).`;
    return {
      state: reportActorActionBlocked(state, actorId, { headText: 'No Power Points', logMessage: msg }),
      success: false,
      reason: msg
    };
  }

  const dndData = getDnD35EntityData(state, actorId);
  let nextState = state;
  if (options?.skipActionCost !== true) {
    const budget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, actorId);
    const budgetRes = consumeActionCostFromBudget(budget, 'swift');
    if (!budgetRes.allowed) {
      const msg = budgetRes.reason ?? 'Requires a Swift action.';
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: budgetRes.shortLabel ?? 'No Swift',
          logMessage: msg
        }),
        success: false,
        reason: msg
      };
    }
    nextState = setDnD35EntityData(nextState, actorId, { ...dndData, actionBudget: budgetRes.budget });
  }

  const expFocus = expendPsionicFocus(nextState, actorId, focusCost);
  if (!expFocus.success) return { state, success: false, reason: 'Insufficient Psionic Focus.' };
  nextState = expFocus.state;
  if (ppCost > 0) {
    nextState = consumeResourcePool(nextState, actorId, DND35E_PSIONICS_KEY.PowerPointsPoolId, ppCost).state;
    nextState = clearPsionicFocusOnZeroPpOrSleep(nextState, actorId, 'zero_pp_check');
  }
  const [owningDeckId] = owningDeckEntry;
  const recovered = recoverSingleTacticalDeckCard(nextState, actorId, owningDeckId, maneuverId);
  return {
    state: addMessage(
      recovered.state,
      `Recovered ${maneuverDef.name} via Psychic Renewal (${ppCost} PP).`,
      MessageLogCategory.System
    ),
    success: recovered.recovered
  };
}
