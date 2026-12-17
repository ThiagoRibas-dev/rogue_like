import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type PositionComponent } from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import type { SkillCheckResult } from '../skills.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import {
  type ActiveSkillActionCost,
  consumeActiveSkillActionUse,
  resolveActiveSkillActionCost
} from './active_skill_action.ts';
import { resolveActorSkillCheckWithReactions } from './skill_verb_helpers.ts';

/**
 * Executes an active perception skill check (`spot`, `listen`, or `search`), consuming the resolved
 * action cost (`free` once/round with *Quick Reconnoiter*, otherwise `move`/`standard`) and recording usage.
 */
export function executeActivePerceptionCheck(
  state: GameState,
  actorId: EntityId,
  skillId: 'spot' | 'listen' | 'search',
  options?: {
    readonly dc?: number | undefined;
    readonly forcedD20?: number | undefined;
    readonly skipBudgetConsume?: boolean | undefined;
    readonly takeMode?: 'roll' | 'take10' | 'take20' | undefined;
  }
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly actionCost: ActiveSkillActionCost;
  readonly check?: SkillCheckResult | undefined;
} {
  const defaultCost: ActiveSkillActionCost = skillId === 'search' ? 'standard' : 'move';
  const costRes = resolveActiveSkillActionCost(state, actorId, skillId, defaultCost);
  let nextState = state;
  const dndData = getDnD35EntityData(nextState, actorId);

  if (
    options?.skipBudgetConsume !== true &&
    (nextState.engineMode === EngineMode.TurnBased || dndData.actionBudget !== undefined)
  ) {
    const budget = dndData.actionBudget;
    if (budget) {
      const budgetRes = consumeActionCostFromBudget(budget, costRes.actionCost);
      if (!budgetRes.allowed) {
        return {
          state: reportActorActionBlocked(nextState, actorId, {
            headText: budgetRes.shortLabel ?? 'No Action',
            logMessage: `${skillId}: Required ${costRes.actionCost} action is unavailable.`
          }),
          success: false,
          actionCost: costRes.actionCost
        };
      }
      nextState = setDnD35EntityData(nextState, actorId, { ...dndData, actionBudget: budgetRes.budget });
    }
  }

  nextState = consumeActiveSkillActionUse(nextState, actorId, costRes.overrideKey);

  const actorPos = getComponent(nextState, actorId, ComponentType.Position) as PositionComponent | undefined;
  const res = resolveActorSkillCheckWithReactions(
    nextState,
    actorId,
    skillId,
    options?.dc ?? 0,
    options?.takeMode ?? 'roll',
    undefined,
    options?.forcedD20
  );
  nextState = res.state;
  const costLabel = costRes.actionCost === 'free' ? ' (Free Action)' : ` (${costRes.actionCost} action)`;
  const posNote = actorPos ? ` at (${actorPos.x}, ${actorPos.y})` : '';
  nextState = addMessage(
    nextState,
    `Active ${skillId}${costLabel}${posNote}: rolled ${res.check.totalRoll}${options?.dc !== undefined && options.dc > 0 ? ` vs DC ${options.dc}` : ''}.`,
    MessageLogCategory.System
  );

  return {
    state: nextState,
    success: res.check.allowed && (options?.dc === undefined || options.dc <= 0 || res.check.success),
    actionCost: costRes.actionCost,
    check: res.check
  };
}
