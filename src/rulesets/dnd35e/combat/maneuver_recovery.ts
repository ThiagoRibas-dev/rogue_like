/**
 * @file D&D 3.5e Martial Maneuver Recovery Actions (`executeDeckRecoveryAction` & `recoverSingleMartialManeuver`).
 * Strictly enforces Rule #22 `Validate → Execute → Commit` using `capability_action_economy.ts` —
 * zero duplicate budget helpers and zero early commits when a Warblade recovery attack is deferred.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  initializeEncounterDeck,
  recoverActorTacticalDecks,
  recoverSingleTacticalDeckCard
} from '../../../systems/tactical_deck.system.ts';
import {
  ComponentType,
  type ResourcePoolComponent,
  type TacticalDeckComponent,
  type TacticalDeckState
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { commitCapabilityActionCost, validateCapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from '../cartridge/dnd35e_combat_adapter.ts';
import { DND35E_MANEUVER_KEY, DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import { clearPsionicFocusOnZeroPpOrSleep, expendPsionicFocus } from '../magic/psionic_focus.ts';
import {
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides
} from '../progression/ledger_modifiers.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import {
  getDnD35SystemContent,
  type DnD35InitiatorRecoveryMode,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Optional parameters for `executeDeckRecoveryAction`. */
export interface DeckRecoveryActionOptions {
  readonly targetEntityId?: EntityId | undefined;
  readonly forcedAttackRoll?: number | undefined;
  readonly skipActionBudgetCheck?: boolean | undefined;
  readonly skipOffTurnReactions?: boolean | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly incomingDamageMultiplier?: number | undefined;
  readonly useAdaptiveStyle?: boolean | undefined;
}

/** Result returned by `executeDeckRecoveryAction`. */
export interface DeckRecoveryActionResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly recoveredCount: number;
  readonly deferred?: boolean | undefined;
  readonly reason?: string | undefined;
}

function blockRecovery(
  state: GameState,
  actorId: EntityId,
  headText: string,
  reason: string
): DeckRecoveryActionResult {
  return {
    state: reportActorActionBlocked(state, actorId, { headText, logMessage: reason }),
    success: false,
    recoveredCount: 0,
    reason
  };
}

function hasAdaptiveStyleRule(
  state: Readonly<GameState>,
  actorId: EntityId,
  sysContent: DnD35SystemContent | null
): boolean {
  if (!sysContent) return false;
  const dndData = getDnD35EntityData(state as GameState, actorId);
  const suppressed = dndData.suppressedBundleIds ?? [];
  const overrides = [
    ...collectActiveClassAndDomainRuleOverrides(
      dndData.tracks,
      dndData.selectedAcfs ?? [],
      dndData.domains ?? [],
      sysContent.classes,
      sysContent.domains,
      suppressed
    ),
    ...collectActiveFeatRuleOverrides(dndData.feats ?? [], sysContent.feats, suppressed)
  ];
  return overrides.some((ro) => ro.ruleKey === DND35E_MANEUVER_KEY.RuleAdaptiveStyleRefreshAll && ro.value === true);
}

/** Commits recovery of all expended maneuvers in `deckId` plus Warblade's Swift + Standard action cost. */
export function commitWarbladeDeckRecovery(
  state: GameState,
  actorId: EntityId,
  deckId: string,
  options?: { readonly skipActionBudgetCheck?: boolean | undefined; readonly logSuffix?: string | undefined }
): { readonly state: GameState; readonly recoveredCount: number } {
  const comp = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const deck = comp?.decks[deckId];
  if (!comp || !deck) return { state, recoveredCount: 0 };
  const recoveredCount = deck.expendedIds.length;
  const nextDeck: TacticalDeckState = initializeEncounterDeck(deck);
  let nextState = addComponent(state, actorId, { ...comp, decks: { ...comp.decks, [deckId]: nextDeck } });
  const skip = { skipActionBudgetCheck: options?.skipActionBudgetCheck };
  nextState = commitCapabilityActionCost(nextState, actorId, 'swift', skip);
  nextState = commitCapabilityActionCost(nextState, actorId, 'standard', skip);
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Initiator');
  nextState = addMessage(
    nextState,
    `${actorName} recovers ${recoveredCount} expended maneuver(s)${options?.logSuffix ?? ' with a martial flourish'}.`,
    MessageLogCategory.System
  );
  return { state: nextState, recoveredCount };
}

/** Context passed to a polymorphic `MartialRecoveryPolicyUnit`. */
export interface MartialRecoveryExecutionContext {
  readonly state: GameState;
  readonly actorId: EntityId;
  readonly deckId: string;
  readonly deck: TacticalDeckState;
  readonly actorName: string;
  readonly maneuverId: string | undefined;
  readonly options: DeckRecoveryActionOptions | undefined;
  readonly sysContent: DnD35SystemContent | null;
}

/** UI-ready descriptor for a manual deck recovery action projected onto sheets and hotbars. */
export interface MartialRecoveryUiAction {
  readonly effectId: string;
  readonly label: string;
  readonly tooltip: string;
  readonly requiredCosts: ReadonlyArray<'swift' | 'standard' | 'full_round'>;
}

/** Self-contained polymorphic unit governing one D&D 3.5e martial deck recovery mode. */
export interface MartialRecoveryPolicyUnit {
  readonly mode: DnD35InitiatorRecoveryMode;
  readonly supportsManualRecovery: boolean;
  readonly allowsAdaptiveStyleOverride: boolean;
  readonly buildManualRecoveryUiAction: (
    deck: TacticalDeckState,
    sysContent: DnD35SystemContent | null,
    deckLabel: string
  ) => MartialRecoveryUiAction | undefined;
  readonly execute: (ctx: MartialRecoveryExecutionContext) => DeckRecoveryActionResult;
}

/** Resolves the effective Tier 2 `DnD35InitiatorRecoveryMode` from a Tier 1 `TacticalDeckState`. */
export function resolveDeckRecoveryMode(deck: TacticalDeckState): DnD35InitiatorRecoveryMode {
  const key = deck.recoveryRuleKey ?? deck.refreshPolicy;
  switch (key) {
    case 'random_draw_auto_refresh':
    case 'full_recovery_swift_attack':
    case 'single_recovery_full_round':
    case 'encounter_once':
      return key;
    case 'action_recovery':
      return 'full_recovery_swift_attack';
    default:
      return 'encounter_once';
  }
}

function executeAutoOrEncounterRecovery(ctx: MartialRecoveryExecutionContext): DeckRecoveryActionResult {
  const mode = resolveDeckRecoveryMode(ctx.deck);
  return blockRecovery(
    ctx.state,
    ctx.actorId,
    'Auto Recovery',
    `Deck "${ctx.deckId}" uses automatic or encounter-based recovery (${mode}).`
  );
}

/** Exhaustive Tier 2 registry mapping each `DnD35InitiatorRecoveryMode` to its recovery policy unit. */
export const MARTIAL_RECOVERY_POLICY_UNITS: Readonly<Record<DnD35InitiatorRecoveryMode, MartialRecoveryPolicyUnit>> = {
  random_draw_auto_refresh: {
    mode: 'random_draw_auto_refresh',
    supportsManualRecovery: false,
    allowsAdaptiveStyleOverride: false,
    buildManualRecoveryUiAction: () => undefined,
    execute: executeAutoOrEncounterRecovery
  },
  encounter_once: {
    mode: 'encounter_once',
    supportsManualRecovery: false,
    allowsAdaptiveStyleOverride: false,
    buildManualRecoveryUiAction: () => undefined,
    execute: executeAutoOrEncounterRecovery
  },
  full_recovery_swift_attack: {
    mode: 'full_recovery_swift_attack',
    supportsManualRecovery: true,
    allowsAdaptiveStyleOverride: false,
    buildManualRecoveryUiAction: (deck, _sysContent, deckLabel) =>
      deck.expendedIds.length > 0
        ? {
            effectId: `${DND35E_MANEUVER_KEY.EffectPrefixRecoverDeck}${deck.deckId}`,
            label: `Recover (${deckLabel})`,
            tooltip: `Recover all ${deck.expendedIds.length} expended maneuver(s) in ${deckLabel} (Swift + Standard flourish or Swift attack).`,
            requiredCosts: ['swift', 'standard']
          }
        : undefined,
    execute: ({ state, actorId, deckId, options }) => {
      const skipOpt = { skipActionBudgetCheck: options?.skipActionBudgetCheck };
      const swiftCheck = validateCapabilityActionCost(state, actorId, 'swift', skipOpt);
      if (!swiftCheck.allowed) return blockRecovery(state, actorId, swiftCheck.shortLabel, swiftCheck.reason);
      const stdCheck = validateCapabilityActionCost(state, actorId, 'standard', skipOpt);
      if (!stdCheck.allowed) return blockRecovery(state, actorId, stdCheck.shortLabel, stdCheck.reason);

      if (options?.targetEntityId !== undefined) {
        const attackRes = resolveDnD35eMeleeAttack(
          state,
          { type: IntentType.MeleeAttack, entityId: actorId, defenderId: options.targetEntityId },
          {
            skipActionBudgetCheck: true,
            forceSingleStrike: true,
            enforceReach: true,
            ...(options.skipOffTurnReactions === true ? { skipOffTurnReactions: true } : {}),
            ...(options.defenseAcFloor !== undefined ? { defenseAcFloor: options.defenseAcFloor } : {}),
            ...(options.incomingDamageMultiplier !== undefined
              ? { incomingDamageMultiplier: options.incomingDamageMultiplier }
              : {}),
            ...(options.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {}),
            deferredDeckRecovery: {
              deckId,
              ...(options.skipActionBudgetCheck === true ? { skipActionBudgetCheck: true } : {}),
              ...(options.forcedAttackRoll !== undefined ? { forcedAttackRoll: options.forcedAttackRoll } : {})
            }
          }
        );
        if (!attackRes.success) return { state: attackRes.state, success: false, recoveredCount: 0 };
        if (attackRes.deferred === true)
          return { state: attackRes.state, success: true, recoveredCount: 0, deferred: true };
        const committed = commitWarbladeDeckRecovery(processDnD35eDamage(attackRes.state), actorId, deckId, {
          skipActionBudgetCheck: options.skipActionBudgetCheck,
          logSuffix: ' with a swift strike flourish'
        });
        return { state: committed.state, success: true, recoveredCount: committed.recoveredCount };
      }

      const committed = commitWarbladeDeckRecovery(state, actorId, deckId, skipOpt);
      return { state: committed.state, success: true, recoveredCount: committed.recoveredCount };
    }
  },
  single_recovery_full_round: {
    mode: 'single_recovery_full_round',
    supportsManualRecovery: true,
    allowsAdaptiveStyleOverride: true,
    buildManualRecoveryUiAction: (deck, sysContent, _deckLabel) => {
      const firstExpId = deck.expendedIds[0];
      if (!firstExpId) return undefined;
      const firstExpName = sysContent?.maneuvers?.[firstExpId]?.name ?? firstExpId;
      return {
        effectId: `${DND35E_MANEUVER_KEY.EffectPrefixRecoverManeuver}${deck.deckId}:${firstExpId}`,
        label: `Recover ${firstExpName}`,
        tooltip: `Full-round action: recover ${firstExpName} (or all expended maneuvers with Adaptive Style).`,
        requiredCosts: ['full_round']
      };
    },
    execute: ({ state, actorId, deckId, deck, actorName, maneuverId, options, sysContent }) => {
      const skipOpt = { skipActionBudgetCheck: options?.skipActionBudgetCheck };
      const targetCardId = maneuverId ?? deck.expendedIds[0];
      if (!targetCardId || !deck.expendedIds.includes(targetCardId)) {
        return blockRecovery(state, actorId, 'Not Expended', 'Select an expended maneuver to recover.');
      }
      const fullCheck = validateCapabilityActionCost(state, actorId, 'full_round', skipOpt);
      if (!fullCheck.allowed) return blockRecovery(state, actorId, fullCheck.shortLabel, fullCheck.reason);

      const rec = recoverSingleTacticalDeckCard(state, actorId, deckId, targetCardId);
      if (!rec.recovered) return { state, success: false, recoveredCount: 0, reason: 'Failed to recover maneuver.' };
      let nextState = commitCapabilityActionCost(rec.state, actorId, 'full_round', skipOpt);
      const mName = sysContent?.maneuvers?.[targetCardId]?.name ?? targetCardId;
      nextState = addMessage(
        nextState,
        `${actorName} meditates (full-round) and recovers ${mName}.`,
        MessageLogCategory.System
      );
      return { state: nextState, success: true, recoveredCount: 1 };
    }
  }
};

/**
 * Executes a Tome of Battle deck recovery action using strict Rule #22 `Validate → Execute → Commit`:
 * - *Adaptive Style* (`adaptive_style_full_round_refresh_all`): Full-round action refreshes all expended maneuvers.
 * - Warblade (`full_recovery_swift_attack`): Validates Swift + Standard upfront; executes melee attack (if targeted)
 *   without committing early on deferred prompts; commits deck recovery + Swift + Standard only after execution succeeds.
 * - Swordsage (`single_recovery_full_round`): Full-round action recovers one expended `maneuverId` in `deckId`.
 */
export function executeDeckRecoveryAction(
  state: GameState,
  actorId: EntityId,
  deckId: string,
  maneuverId?: string,
  options?: DeckRecoveryActionOptions
): DeckRecoveryActionResult {
  const sysContent = getDnD35SystemContent(state.campaign);
  const deckComp = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const deck = deckComp?.decks[deckId];
  if (!deckComp || !deck) return blockRecovery(state, actorId, 'No Deck', `Martial deck "${deckId}" not found.`);

  const actorName = resolveEntityDisplayName(state, actorId, 'Initiator');
  const skipOpt = { skipActionBudgetCheck: options?.skipActionBudgetCheck };
  const policyUnit = MARTIAL_RECOVERY_POLICY_UNITS[resolveDeckRecoveryMode(deck)];
  const shouldUseAdaptive =
    hasAdaptiveStyleRule(state, actorId, sysContent) &&
    (options?.useAdaptiveStyle === true || policyUnit.allowsAdaptiveStyleOverride);

  if (shouldUseAdaptive) {
    const totalExpended = Object.values(deckComp.decks).reduce((sum, d) => sum + d.expendedIds.length, 0);
    if (totalExpended === 0) return blockRecovery(state, actorId, 'All Ready', 'No expended maneuvers to recover.');
    const costCheck = validateCapabilityActionCost(state, actorId, 'full_round', skipOpt);
    if (!costCheck.allowed) return blockRecovery(state, actorId, costCheck.shortLabel, costCheck.reason);

    let nextState = recoverActorTacticalDecks(state, actorId);
    nextState = commitCapabilityActionCost(nextState, actorId, 'full_round', skipOpt);
    nextState = addMessage(
      nextState,
      `${actorName} uses Adaptive Style (full-round) to recover all ${totalExpended} expended maneuver(s).`,
      MessageLogCategory.System
    );
    return { state: nextState, success: true, recoveredCount: totalExpended };
  }

  if (deck.expendedIds.length === 0) {
    return blockRecovery(state, actorId, 'All Ready', 'No expended maneuvers to recover in this deck.');
  }

  return policyUnit.execute({ state, actorId, deckId, deck, actorName, maneuverId, options, sysContent });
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
  const fail = (
    headText: string,
    reason: string
  ): { readonly state: GameState; readonly success: false; readonly reason: string } => ({
    state: reportActorActionBlocked(state, actorId, { headText, logMessage: reason }),
    success: false,
    reason
  });
  const sysContent = getDnD35SystemContent(state.campaign);
  const maneuverDef = sysContent?.maneuvers?.[maneuverId];
  if (!maneuverDef) {
    const msg = `Unknown martial maneuver "${maneuverId}".`;
    return { state: addMessage(state, msg, MessageLogCategory.System), success: false, reason: msg };
  }
  const deckComp = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const owningDeckEntry = Object.entries(deckComp?.decks ?? {}).find(([, d]) => d.expendedIds.includes(maneuverId));
  if (!owningDeckEntry) return fail('Not Expended', `${maneuverDef.name} is not currently expended.`);

  const focusCost = Math.max(0, options?.focusCost ?? 1);
  const ppCost = Math.max(0, maneuverDef.level * (options?.ppPerManeuverLevel ?? 1));
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const focusCur = poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current ?? 0;
  const ppCur = poolComp?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.current ?? 0;
  if (focusCur < focusCost)
    return fail('No Focus', `${maneuverDef.name}: Requires Psionic Focus (${focusCur}/${focusCost}).`);
  if (ppCur < ppCost)
    return fail('No Power Points', `${maneuverDef.name}: Requires ${ppCost} Power Points (have ${ppCur}).`);
  const costCheck = validateCapabilityActionCost(state, actorId, 'swift', {
    skipActionBudgetCheck: options?.skipActionCost
  });
  if (!costCheck.allowed) return fail(costCheck.shortLabel, costCheck.reason);

  const expFocus = expendPsionicFocus(state, actorId, focusCost);
  if (!expFocus.success) return { state, success: false, reason: 'Insufficient Psionic Focus.' };
  const recovered = recoverSingleTacticalDeckCard(expFocus.state, actorId, owningDeckEntry[0], maneuverId);
  if (!recovered.recovered) return { state, success: false, reason: 'Failed to recover maneuver.' };
  let nextState = recovered.state;
  if (ppCost > 0) {
    nextState = consumeResourcePool(nextState, actorId, DND35E_PSIONICS_KEY.PowerPointsPoolId, ppCost).state;
    nextState = clearPsionicFocusOnZeroPpOrSleep(nextState, actorId, 'zero_pp_check');
  }
  nextState = commitCapabilityActionCost(nextState, actorId, 'swift', {
    skipActionBudgetCheck: options?.skipActionCost
  });
  return {
    state: addMessage(
      nextState,
      `Recovered ${maneuverDef.name} via Psychic Renewal (${ppCost} PP).`,
      MessageLogCategory.System
    ),
    success: true
  };
}
