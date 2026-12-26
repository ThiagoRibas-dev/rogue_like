import type { DnD35ActionBudget } from './types/dnd35e.types.ts';

/** Maximum recursion depth for nested Attacks of Opportunity (`AoO` chains). */
export const MAX_AOO_CHAIN_DEPTH = 4;

/**
 * Uses a `Swift` or `Immediate` action per `/docs/dnd35e/corpus/rules/actions/action-types.md`:
 * - Cannot use an `Immediate` action while `isFlatFooted === true`.
 * - Using an `Immediate` action on-turn consumes `swiftRemaining`.
 * - Using an `Immediate` action off-turn sets `immediateUsedOffTurn = true`, which will
 *   consume the actor's `Swift` action on their next turn.
 *
 * @param budget Current `DnD35ActionBudget`.
 * @param isOnTurn True if used during the actor's own turn.
 * @returns `{ allowed: boolean, budget: DnD35ActionBudget }`.
 */
export function useImmediateAction(
  budget: DnD35ActionBudget,
  isOnTurn: boolean
): {
  readonly allowed: boolean;
  readonly budget: DnD35ActionBudget;
} {
  if (budget.isFlatFooted) {
    return { allowed: false, budget };
  }

  if (isOnTurn) {
    if (budget.swiftRemaining < 1) {
      return { allowed: false, budget };
    }
    return {
      allowed: true,
      budget: {
        ...budget,
        swiftRemaining: budget.swiftRemaining - 1,
        hasActedThisRound: true
      }
    };
  }

  if (budget.immediateUsedOffTurn) {
    return { allowed: false, budget };
  }

  return {
    allowed: true,
    budget: {
      ...budget,
      immediateUsedOffTurn: true
    }
  };
}

/** Returns true if the actor has an available Attack of Opportunity (or unlimited AoOs via Combat Reflexes Epic). */
export function canMakeAttackOfOpportunity(
  budget: Pick<DnD35ActionBudget, 'aooRemaining' | 'unlimitedAoO'> | undefined
): boolean {
  if (!budget) return true;
  return budget.unlimitedAoO === true || budget.aooRemaining >= 1;
}

/** Deducts one Attack of Opportunity from `budget` unless `unlimitedAoO === true`. */
export function consumeAttackOfOpportunity(budget: DnD35ActionBudget): DnD35ActionBudget {
  if (budget.unlimitedAoO === true) return budget;
  return {
    ...budget,
    aooRemaining: Math.max(0, budget.aooRemaining - 1)
  };
}

/** Descriptor for a candidate reactor threatening a provoking actor. */
export interface CandidateAoOReactor {
  readonly reactorId: number;
  readonly aooRemaining: number;
  readonly unlimitedAoO?: boolean | undefined;
  readonly isFlatFooted: boolean;
  readonly hasCombatReflexes: boolean;
  readonly isArmedOrThreatening: boolean;
  readonly targetHasCover: boolean;
  readonly targetHasTotalConcealment: boolean;
}

/**
 * Resolves Pre-Action Attacks of Opportunity (`AoO`) in **Last-In, First-Out (LIFO)** order
 * before the provoking action completes, enforcing Armed Threat, Cover, Concealment,
 * Flat-Footed / Combat Reflexes, and movement AoO deduplication.
 *
 * @param opportunityKind `'movement' | 'action'`.
 * @param provokerBudget Current `DnD35ActionBudget` of the provoking actor.
 * @param candidates Ordered list of candidate reactors.
 * @returns Eligible reactor IDs in LIFO execution order and updated `provokerBudget`.
 */
export function filterAndOrderAoOReactors(
  opportunityKind: 'movement' | 'action',
  provokerBudget: DnD35ActionBudget,
  candidates: ReadonlyArray<CandidateAoOReactor>
): {
  readonly lifoReactorIds: ReadonlyArray<number>;
  readonly updatedProvokerBudget: DnD35ActionBudget;
} {
  const accepted: number[] = [];
  const nextOpportunityReactors = [...provokerBudget.reactorsThisOpportunity];
  const nextMovementReactors = [...provokerBudget.movementAoOReactorsThisRound];

  for (const c of candidates) {
    if (accepted.length >= MAX_AOO_CHAIN_DEPTH) break;
    if (!canMakeAttackOfOpportunity(c) || !c.isArmedOrThreatening) continue;
    if (c.targetHasCover || c.targetHasTotalConcealment) continue;
    if (c.isFlatFooted && !c.hasCombatReflexes) continue;
    if (nextOpportunityReactors.includes(c.reactorId)) continue;
    if (opportunityKind === 'movement' && nextMovementReactors.includes(c.reactorId)) {
      continue;
    }

    accepted.push(c.reactorId);
    nextOpportunityReactors.push(c.reactorId);
    if (opportunityKind === 'movement') {
      nextMovementReactors.push(c.reactorId);
    }
  }

  return {
    lifoReactorIds: [...accepted].reverse(),
    updatedProvokerBudget: {
      ...provokerBudget,
      reactorsThisOpportunity: nextOpportunityReactors,
      movementAoOReactorsThisRound: nextMovementReactors
    }
  };
}

/**
 * Resolves whether an actor can take an Immediate Action (such as Feather Fall, Wings of Cover, or Abrupt Jaunt).
 * Consumes the character's current swift action if it is their turn, or marks immediateUsedOffTurn if taken off-turn.
 *
 * @param budget Current DnD35ActionBudget of the reactor.
 * @param isActorTurn Whether the reaction is being taken during the reactor's own turn.
 * @returns Result with allowed flag and updated DnD35ActionBudget.
 */
export function resolveImmediateDefenseReaction(
  budget: DnD35ActionBudget,
  isActorTurn: boolean
): {
  readonly allowed: boolean;
  readonly updatedBudget: DnD35ActionBudget;
} {
  if (budget.isFlatFooted) {
    return { allowed: false, updatedBudget: budget };
  }

  if (isActorTurn) {
    if (budget.swiftRemaining < 1) {
      return { allowed: false, updatedBudget: budget };
    }
    return {
      allowed: true,
      updatedBudget: {
        ...budget,
        swiftRemaining: budget.swiftRemaining - 1,
        hasActedThisRound: true
      }
    };
  }

  if (budget.immediateUsedOffTurn) {
    return { allowed: false, updatedBudget: budget };
  }

  return {
    allowed: true,
    updatedBudget: {
      ...budget,
      immediateUsedOffTurn: true
    }
  };
}

/** Base DC for Stand Still Reflex save (`10 + damageDealt`, XPH p. 51). */
const STAND_STILL_BASE_DC = 10;
/** Standard pushback distance on a successful Knockback / Large-and-in-Charge AoO (`5 ft`). */
const AOO_PUSHBACK_DISTANCE_FT = 5;

/**
 * Resolves an Attack-of-Opportunity Movement Halt or Pushback (`cartridge:aoo-pushback-opposed-strength-displacement`,
 * e.g., *Stand Still*, *Large and in Charge*, *Knockback*):
 * - In `'stand_still'` mode, foregoes normal damage so the provoking mover must succeed on a Reflex
 *   save (`DC = 10 + damageRoll`) or have their movement immediately halted (`movementRemainingFt = 0`).
 * - In `'opposed_strength_pushback'` mode, resolves an opposed Strength/Bull Rush check; on success,
 *   pushes the mover back `5 ft` to their previous square and halts further movement.
 */
export function resolveAoOPushbackAndMovementHalt(params: {
  readonly mode: 'stand_still' | 'opposed_strength_pushback';
  readonly damageDealt: number;
  readonly moverReflexSaveTotal?: number | undefined;
  readonly reactorOpposedStrTotal?: number | undefined;
  readonly moverOpposedStrTotal?: number | undefined;
  readonly moverBudget: DnD35ActionBudget;
}): {
  readonly movementHalted: boolean;
  readonly pushedBackFt: number;
  readonly saveDc: number;
  readonly updatedMoverBudget: DnD35ActionBudget;
} {
  if (params.mode === 'stand_still') {
    const saveDc = STAND_STILL_BASE_DC + Math.max(0, params.damageDealt);
    const saveTotal = params.moverReflexSaveTotal ?? 0;
    const movementHalted = saveTotal < saveDc;
    return {
      movementHalted,
      pushedBackFt: 0,
      saveDc,
      updatedMoverBudget: movementHalted
        ? {
            ...params.moverBudget,
            movementRemainingFt: 0,
            canMoveFurtherThisRound: false
          }
        : params.moverBudget
    };
  }

  const reactorStr = params.reactorOpposedStrTotal ?? 0;
  const moverStr = params.moverOpposedStrTotal ?? 0;
  const pushed = reactorStr > moverStr;
  return {
    movementHalted: pushed,
    pushedBackFt: pushed ? AOO_PUSHBACK_DISTANCE_FT : 0,
    saveDc: moverStr,
    updatedMoverBudget: pushed
      ? {
          ...params.moverBudget,
          movementRemainingFt: 0,
          canMoveFurtherThisRound: false
        }
      : params.moverBudget
  };
}

/**
 * Resolves an Immediate-Action or AoO Attack Redirection Reaction (`cartridge:attack-redirection-reaction-action`),
 * consuming the defender's Immediate action (or AoO) to redirect an incoming or missed attack onto
 * an eligible adjacent creature within reach.
 */
export function resolveAttackRedirectionReaction(params: {
  readonly defenderBudget: DnD35ActionBudget;
  readonly consumeKind: 'immediate' | 'aoo';
  readonly isOnTurn?: boolean | undefined;
  readonly incomingAttackTotal: number;
  readonly candidateTargets: ReadonlyArray<{
    readonly entityId: number;
    readonly ac: number;
    readonly isAdjacentAndInReach: boolean;
  }>;
}): {
  readonly redirected: boolean;
  readonly newTargetId: number | null;
  readonly hitsNewTarget: boolean;
  readonly updatedDefenderBudget: DnD35ActionBudget;
} {
  const validCandidate = params.candidateTargets.find((c) => c.isAdjacentAndInReach);
  if (!validCandidate) {
    return {
      redirected: false,
      newTargetId: null,
      hitsNewTarget: false,
      updatedDefenderBudget: params.defenderBudget
    };
  }

  if (params.consumeKind === 'aoo') {
    if (
      !canMakeAttackOfOpportunity(params.defenderBudget) ||
      (params.defenderBudget.isFlatFooted && !params.defenderBudget.hasCombatReflexes)
    ) {
      return {
        redirected: false,
        newTargetId: null,
        hitsNewTarget: false,
        updatedDefenderBudget: params.defenderBudget
      };
    }
    return {
      redirected: true,
      newTargetId: validCandidate.entityId,
      hitsNewTarget: params.incomingAttackTotal >= validCandidate.ac,
      updatedDefenderBudget: consumeAttackOfOpportunity(params.defenderBudget)
    };
  }

  const immRes = useImmediateAction(params.defenderBudget, params.isOnTurn === true);
  if (!immRes.allowed) {
    return {
      redirected: false,
      newTargetId: null,
      hitsNewTarget: false,
      updatedDefenderBudget: params.defenderBudget
    };
  }

  return {
    redirected: true,
    newTargetId: validCandidate.entityId,
    hitsNewTarget: params.incomingAttackTotal >= validCandidate.ac,
    updatedDefenderBudget: immRes.budget
  };
}
