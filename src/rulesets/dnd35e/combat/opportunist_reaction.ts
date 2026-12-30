import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { getFactionRelation, isHostile } from '../../../utils/faction.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { canMakeAttackOfOpportunity, consumeAttackOfOpportunity } from '../action_economy.ts';
import { DND35E_COMBAT_EFFECT_TAG, DND35E_FEATURE_TAG, DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { isTargetWithinMeleeReach } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';

/** Structural strike-execution callback shape matching `executeCombatStrikeExchange` without circular imports. */
export type OpportunistStrikeExecutor = (params: {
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
  readonly isOpportunistReaction?: boolean | undefined;
  readonly attackEffectTags?: ReadonlyArray<string> | undefined;
}) => { readonly state: GameState; readonly defenderHpRemaining: number };

/**
 * Evaluates and executes Opportunist (`OpportunityStrikeOnAllyHit`) Attacks of Opportunity
 * from threatening allies against a defender just struck for melee damage (PHB p. 88).
 */
export function resolveOpportunistFollowups(params: {
  readonly state: GameState;
  readonly primaryAttackerId: EntityId;
  readonly defenderId: EntityId;
  readonly defenderHpRemaining: number;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly defenderEval: DnD35EntityDAGResult;
  readonly forcedAttackRoll?: number | undefined;
  readonly executeStrike: OpportunistStrikeExecutor;
}): { readonly state: GameState; readonly defenderHpRemaining: number } {
  let runningState = params.state;
  let hpRemaining = params.defenderHpRemaining;
  if (hpRemaining <= 0) {
    return { state: runningState, defenderHpRemaining: hpRemaining };
  }

  for (const candId of runningState.entities) {
    if (hpRemaining <= 0) break;
    if (candId === params.primaryAttackerId || candId === params.defenderId) continue;

    const candFighter = getComponent(runningState, candId, ComponentType.Fighter) as FighterComponent | undefined;
    const candPos = getComponent(runningState, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!candFighter || candFighter.hp <= 0 || !candPos) continue;
    const actorAndCandAllied = !isHostile(runningState, candId, params.primaryAttackerId);
    const targetHostileToCandOrAlly =
      isHostile(runningState, candId, params.defenderId) ||
      (actorAndCandAllied &&
        isHostile(runningState, params.primaryAttackerId, params.defenderId) &&
        getFactionRelation(runningState, candId, params.defenderId) !== 'friendly');
    if (!targetHostileToCandOrAlly) continue;
    if (
      !canAttackHarmTarget(runningState, candId, params.defenderId, AttackDeliveryKind.SingleTarget, {
        isOffensive: true,
        allowSelfHit: false,
        isExplicitTarget: true
      })
    ) {
      continue;
    }

    const candEval = evaluateDnD35eEntityDAG(runningState, candId, {
      effectTags: [DND35E_FEATURE_TAG.OpportunistActionTag, DND35E_COMBAT_EFFECT_TAG.AttackAoo]
    });
    if (!candEval || !candEval.canAttack) continue;
    const ruleOverrides = candEval.ruleOverrides ?? [];
    const hasOpportunist = ruleOverrides.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.OpportunityStrikeOnAllyHit && r.value === true
    );
    if (!hasOpportunist) continue;
    if (!isTargetWithinMeleeReach(runningState, candId, params.defenderId, candEval).inReach) continue;

    const candData = getDnD35EntityData(runningState, candId);
    const budget = candData.actionBudget;
    if (budget && !canMakeAttackOfOpportunity(budget)) continue;
    const hasReflexes = ruleOverrides.some(
      (r) =>
        (r.ruleKey === DND35E_RULE_KEY.BonusAooFromDex || r.ruleKey === DND35E_RULE_KEY.AooWhileFlatFooted) &&
        r.value === true
    );
    if (budget?.isFlatFooted && !hasReflexes) continue;

    const doctrine = getComponent(runningState, candId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    if (!canUseTriggeredReactionThisRound(doctrine, DND35E_FEATURE_TAG.OpportunistUseKey, 1)) continue;
    const strike = candEval.attackRoutine.strikes[0];
    if (!strike) continue;

    if (budget) {
      runningState = setDnD35EntityData(runningState, candId, {
        ...candData,
        actionBudget: consumeAttackOfOpportunity(budget)
      });
    }
    runningState = addComponent(
      runningState,
      candId,
      incrementTriggeredReactionUse(doctrine, DND35E_FEATURE_TAG.OpportunistUseKey)
    );

    const oppRes = params.executeStrike({
      state: runningState,
      attackerId: candId,
      defenderId: params.defenderId,
      strike,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: getDnD35EntityData(runningState, candId),
      defenderData: getDnD35EntityData(runningState, params.defenderId),
      attackerSelfTags: candEval.selfTags,
      defenderSelfTags: params.defenderSelfTags,
      attackerEval: candEval,
      defenderEval: params.defenderEval,
      defenderHpRemaining: hpRemaining,
      cleavesUsedThisTurn: 0,
      isOpportunistReaction: true,
      attackEffectTags: [DND35E_FEATURE_TAG.OpportunistActionTag, DND35E_COMBAT_EFFECT_TAG.AttackAoo],
      ...(params.forcedAttackRoll !== undefined ? { forcedAttackRoll: params.forcedAttackRoll } : {})
    });
    runningState = oppRes.state;
    hpRemaining = oppRes.defenderHpRemaining;
  }

  return { state: runningState, defenderHpRemaining: hpRemaining };
}
