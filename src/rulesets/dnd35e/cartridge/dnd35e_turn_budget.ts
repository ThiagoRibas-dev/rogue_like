import { HALF_ROUND_ENERGY_COST } from '../../../constants/scheduler.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import {
  ComponentType,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState, UIMode } from '../../../types/game-state.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import type { Intent } from '../../../types/intents/intent.union.ts';
import type { IntentAffordabilityEvaluation } from '../../../types/ruleset.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import type { DnD35ItemDefinition } from '../types/dnd35e_system.types.ts';
import {
  consumeActionCostFromBudget,
  consumeMoveActionFromBudget,
  consumeMovementStepFt,
  consumeStandardActionFromBudget
} from '../action_economy.ts';
import { resolveDnD35eActorSpatialProfile } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ActionBudget } from '../types/dnd35e.types.ts';
import { consumeActiveSkillActionUse, resolveActiveSkillActionCost } from '../skills/active_skill_action.ts';
import { findDnD35eAbilityHandler, findDnD35eAbilityHandlerByTargetingVerb } from './ability_dispatch_registry.ts';
import {
  computeActorTacticalLandSpeedFt,
  FULL_ROUND_ENERGY_COST,
  hasEquippedQuickDrawContainer,
  hydrateEntityRoundActionBudget,
  isEntityCurrentlyOnTurn,
  resolveCrossbowReloadActionCost,
  resolveDrawWeaponActionCost,
  resolveRunSpeedMultiplier
} from './action_budget_hydration.ts';

export {
  computeActorTacticalLandSpeedFt,
  FULL_ROUND_ENERGY_COST,
  hasEquippedQuickDrawContainer,
  hydrateEntityRoundActionBudget,
  isEntityCurrentlyOnTurn,
  resolveCrossbowReloadActionCost,
  resolveDrawWeaponActionCost,
  resolveRunSpeedMultiplier
};

/** Verbs permitted instantaneously without turn action costs while in Trade UI mode. */
const TRADE_MODE_FREE_VERBS: ReadonlySet<string> = new Set([
  'buy',
  'sell',
  'barter',
  'haggle',
  'appraise',
  'persuade',
  'intimidate'
]);

function isFreeTradeModeIntent(state: GameState, intent: Intent): boolean {
  return state.uiMode === UIMode.Trade && intent.type === IntentType.Apply && TRADE_MODE_FREE_VERBS.has(intent.verb);
}

/** Tile registry baseline movement cost representing unobstructed normal terrain (`100`). */
const NORMAL_TILE_MOVEMENT_COST = 100;

/** Movement cost multiplier for Difficult Terrain (`2x`). */
const DIFFICULT_TERRAIN_MOVEMENT_MULTIPLIER = 2;

/** Movement cost multiplier while squeezing (`2x`, stacks multiplicatively with Difficult Terrain). */
const SQUEEZING_MOVEMENT_MULTIPLIER = 2;

/** Maximum item weight (lbs) retrievable as a free action from a quick-draw container (`3` lbs). */
const QUICK_DRAW_CONTAINER_MAX_ITEM_WEIGHT_LBS = 3;

function isItemEligibleForQuickDrawContainer(state: GameState, entityId: EntityId, itemIndex: number): boolean {
  const inv = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const itemEntityId = inv?.items[itemIndex];
  if (itemEntityId === undefined) return false;
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return false;
  const rawDef = state.campaign.items[itemComp.itemId] as DnD35ItemDefinition | undefined;
  if (!rawDef) return false;
  const itemDef = resolveEffectiveItemDefinition(rawDef, state.campaign.items, itemComp);
  const tags = itemDef.tags ?? [];
  if (itemDef.armorStats !== undefined) return false;
  if (itemDef.equippable?.slot === 'two_handed' || tags.includes('two_handed')) return false;
  return (itemDef.weight ?? 0) <= QUICK_DRAW_CONTAINER_MAX_ITEM_WEIGHT_LBS;
}

function hasAnyRoundActionsRemaining(budget: DnD35ActionBudget): boolean {
  return budget.movementRemainingFt > 0 || budget.standardRemaining > 0 || budget.moveRemaining > 0;
}

function clearBudgetAndEndRound(
  state: GameState,
  entityId: EntityId,
  dndData: ReturnType<typeof getDnD35EntityData>
): { readonly state: GameState; readonly energyCost: number } {
  const nextState = dndData.actionBudget
    ? setDnD35EntityData(state, entityId, { ...dndData, actionBudget: undefined })
    : state;
  return { state: nextState, energyCost: FULL_ROUND_ENERGY_COST };
}

/**
 * Commits an updated `DnD35ActionBudget` onto `entityId` after spending an action, returning
 * `energyCost: FULL_ROUND_ENERGY_COST` if all actions/movement are exhausted or `0` otherwise.
 */
export function finalizeBudgetAfterAction(
  state: GameState,
  entityId: EntityId,
  dndData: ReturnType<typeof getDnD35EntityData>,
  postBudget: DnD35ActionBudget
): { readonly state: GameState; readonly energyCost: number } {
  if (!hasAnyRoundActionsRemaining(postBudget)) {
    const nextState = setDnD35EntityData(state, entityId, { ...dndData, actionBudget: undefined });
    return { state: nextState, energyCost: FULL_ROUND_ENERGY_COST };
  }
  const nextState = setDnD35EntityData(state, entityId, {
    ...dndData,
    actionBudget: postBudget.hasActedThisRound === true ? postBudget : { ...postBudget, hasActedThisRound: true }
  });
  return { state: nextState, energyCost: 0 };
}

function finalizeBudgetForEngineMode(
  state: GameState,
  entityId: EntityId,
  dndData: ReturnType<typeof getDnD35EntityData>,
  preBudget: DnD35ActionBudget,
  postBudget: DnD35ActionBudget,
  stepEnergyCost?: number
): { readonly state: GameState; readonly energyCost: number } {
  if (state.engineMode === EngineMode.TurnBased) {
    return finalizeBudgetAfterAction(state, entityId, dndData, postBudget);
  }

  const stdSpent = Math.max(0, preBudget.standardRemaining - postBudget.standardRemaining);
  const moveSpent = Math.max(0, preBudget.moveRemaining - postBudget.moveRemaining);
  const isMinimumMovementFullRound = stdSpent > 0 && moveSpent > 0 && !hasAnyRoundActionsRemaining(postBudget);

  let energyCost: number;
  if (isMinimumMovementFullRound || (stdSpent > 0 && moveSpent > 0 && stepEnergyCost === undefined)) {
    energyCost = FULL_ROUND_ENERGY_COST;
  } else if (stepEnergyCost !== undefined) {
    energyCost = stepEnergyCost;
  } else if (stdSpent > 0 || moveSpent > 0) {
    energyCost = HALF_ROUND_ENERGY_COST;
  } else {
    energyCost = 0;
  }

  if (!hasAnyRoundActionsRemaining(postBudget)) {
    const nextState = setDnD35EntityData(state, entityId, { ...dndData, actionBudget: undefined });
    return { state: nextState, energyCost };
  }

  const nextState = setDnD35EntityData(state, entityId, {
    ...dndData,
    actionBudget: postBudget.hasActedThisRound === true ? postBudget : { ...postBudget, hasActedThisRound: true }
  });
  return { state: nextState, energyCost };
}

/**
 * Resolves D&D 3.5e 5-tier action budget consumption and energy cost symmetrically for ALL actors across TB & RTwP.
 * In TurnBased mode returns `0` while round actions remain or `100` when the round ends;
 * in RTwP mode returns sub-round energy slices (`50` for Standard/Move, proportional move steps summing to `50` per Move).
 */
export function resolveDnD35eActionEnergyCost(
  state: GameState,
  intent: Intent,
  baseEnergyCost: number,
  preActionState?: GameState
): { readonly state: GameState; readonly energyCost: number } {
  if (baseEnergyCost <= 0) {
    return { state, energyCost: baseEnergyCost };
  }

  const dndData = getDnD35EntityData(state, intent.entityId);
  const preDndData = preActionState ? getDnD35EntityData(preActionState, intent.entityId) : undefined;
  const budgetAlreadyMutated =
    preActionState !== undefined &&
    dndData.actionBudget !== undefined &&
    preDndData?.actionBudget !== dndData.actionBudget;
  const currentBudget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, intent.entityId);
  const preActionBudget =
    preDndData?.actionBudget ??
    (preActionState ? hydrateEntityRoundActionBudget(preActionState, intent.entityId) : currentBudget);

  switch (intent.type) {
    case IntentType.Wait:
    case IntentType.ChangeArea:
      return clearBudgetAndEndRound(state, intent.entityId, dndData);

    case IntentType.Move: {
      const actorSpeedFt = computeActorTacticalLandSpeedFt(state, intent.entityId, dndData.movementModes?.land);
      const prePos = preActionState
        ? (getComponent(preActionState, intent.entityId, ComponentType.Position) as PositionComponent | undefined)
        : undefined;
      const posAfter = getComponent(state, intent.entityId, ComponentType.Position) as PositionComponent | undefined;
      const isDiagonal =
        prePos !== undefined && posAfter !== undefined && prePos.x !== posAfter.x && prePos.y !== posAfter.y;
      let maxTileCost = NORMAL_TILE_MOVEMENT_COST;
      let hasLargeHelplessObstacle = false;
      if (posAfter) {
        const fw = Math.max(1, posAfter.footprintWidth ?? 1);
        const fh = Math.max(1, posAfter.footprintHeight ?? 1);
        for (let dy = 0; dy < fh; dy++) {
          for (let dx = 0; dx < fw; dx++) {
            const sqX = posAfter.x + dx;
            const sqY = posAfter.y + dy;
            if (!isInMapBounds(state.map, sqX, sqY)) continue;
            const tileCost = getTileDefAt(state, sqX, sqY)?.movementCost ?? NORMAL_TILE_MOVEMENT_COST;
            if (tileCost > maxTileCost) {
              maxTileCost = tileCost;
            }
            const occupants = getEntitiesAtPosition(state, sqX, sqY, posAfter.z ?? 0);
            if (occupants.length > 0) {
              for (const otherId of occupants) {
                if (otherId === intent.entityId) continue;
                const otherProfile = resolveDnD35eActorSpatialProfile(state, otherId);
                if (otherProfile.isHelpless && (otherProfile.baseWidth >= 2 || otherProfile.baseHeight >= 2)) {
                  hasLargeHelplessObstacle = true;
                }
              }
            }
          }
        }
      }
      let isAirborneOrIncorporeal = false;
      if (maxTileCost > NORMAL_TILE_MOVEMENT_COST || hasLargeHelplessObstacle) {
        const spatialProfile = resolveDnD35eActorSpatialProfile(state, intent.entityId, posAfter?.facing);
        isAirborneOrIncorporeal = spatialProfile.isFlying || spatialProfile.isIncorporeal;
      }
      const isDifficult = maxTileCost > NORMAL_TILE_MOVEMENT_COST && !isAirborneOrIncorporeal;
      const terrainMultiplier = isDifficult ? DIFFICULT_TERRAIN_MOVEMENT_MULTIPLIER : 1;
      const helplessObstacleMultiplier =
        hasLargeHelplessObstacle && !isAirborneOrIncorporeal ? DIFFICULT_TERRAIN_MOVEMENT_MULTIPLIER : 1;
      const squeezingMultiplier = posAfter?.isSqueezing === true ? SQUEEZING_MOVEMENT_MULTIPLIER : 1;
      const stepMultiplier = terrainMultiplier * squeezingMultiplier * helplessObstacleMultiplier;
      const stepResult = consumeMovementStepFt(
        currentBudget,
        actorSpeedFt,
        FEET_PER_GRID_SQUARE,
        stepMultiplier,
        isDiagonal
      );
      if (!stepResult.allowed) return clearBudgetAndEndRound(state, intent.entityId, dndData);
      const prevMoveEnergy = currentBudget.rtwpMoveEnergySpentThisRound ?? 0;
      const targetCumulativeEnergy = Math.round(
        (stepResult.budget.distanceMovedThisRoundFt / Math.max(FEET_PER_GRID_SQUARE, actorSpeedFt)) *
          HALF_ROUND_ENERGY_COST
      );
      const stepEnergyCost = Math.max(1, targetCumulativeEnergy - prevMoveEnergy);
      const postBudgetWithEnergy: DnD35ActionBudget = {
        ...stepResult.budget,
        rtwpMoveEnergySpentThisRound: prevMoveEnergy + stepEnergyCost
      };
      return finalizeBudgetForEngineMode(
        state,
        intent.entityId,
        dndData,
        currentBudget,
        postBudgetWithEnergy,
        stepEnergyCost
      );
    }

    case IntentType.UseAbility: {
      if (
        state.pendingSubTargetSelection !== undefined ||
        (state.targetingMode?.active &&
          findDnD35eAbilityHandlerByTargetingVerb(state.targetingMode.context?.verb) !== undefined)
      ) {
        return hasAnyRoundActionsRemaining(currentBudget)
          ? { state, energyCost: 0 }
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (budgetAlreadyMutated) {
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, preActionBudget, currentBudget);
      }
      const matched = findDnD35eAbilityHandler(intent.effectId);
      const preflight = matched?.handler.resolveCostAndPreflight(state, intent.entityId, matched.parsed);
      if (preflight?.selfManagedBudget === true) {
        return hasAnyRoundActionsRemaining(currentBudget)
          ? { state, energyCost: 0 }
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      const costRes = consumeActionCostFromBudget(currentBudget, preflight?.actionCost ?? 'standard');
      return costRes.allowed
        ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, costRes.budget)
        : clearBudgetAndEndRound(state, intent.entityId, dndData);
    }

    case IntentType.MeleeAttack:
    case IntentType.FireAimed:
    case IntentType.Apply: {
      if (isFreeTradeModeIntent(state, intent)) {
        return { state, energyCost: 0 };
      }
      if (intent.type === IntentType.Apply && intent.verb === 'talk') {
        return hasAnyRoundActionsRemaining(currentBudget)
          ? { state, energyCost: 0 }
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (budgetAlreadyMutated) {
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, preActionBudget, currentBudget);
      }
      const activeTargeting = (preActionState ?? state).targetingMode;
      if (
        (intent.type === IntentType.FireAimed || intent.type === IntentType.MeleeAttack) &&
        activeTargeting?.active &&
        activeTargeting.context
      ) {
        const targetHandler = findDnD35eAbilityHandlerByTargetingVerb(activeTargeting.context.verb);
        if (targetHandler?.resolveTargetedActionCost) {
          const targetCost = targetHandler.resolveTargetedActionCost(state, intent.entityId, activeTargeting.context);
          const costRes = consumeActionCostFromBudget(currentBudget, targetCost.actionCost);
          return costRes.allowed
            ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, costRes.budget)
            : clearBudgetAndEndRound(state, intent.entityId, dndData);
        }
      }
      const isPerceptionVerb =
        intent.type === IntentType.Apply &&
        (intent.verb === 'search' || intent.verb === 'spot' || intent.verb === 'listen');
      const skillRefState = preActionState ?? state;
      const defaultSkillCost = intent.type === IntentType.Apply && intent.verb === 'search' ? 'standard' : 'move';
      const skillBudgetRes = isPerceptionVerb
        ? resolveActiveSkillActionCost(skillRefState, intent.entityId, intent.verb, defaultSkillCost)
        : undefined;
      const doctrineChangedByVerb =
        preActionState !== undefined &&
        getComponent(preActionState, intent.entityId, ComponentType.TacticalDoctrine) !==
          getComponent(state, intent.entityId, ComponentType.TacticalDoctrine);
      const stdRes = consumeActionCostFromBudget(currentBudget, skillBudgetRes?.actionCost ?? 'standard');
      const budgetedState =
        skillBudgetRes?.overrideKey && !doctrineChangedByVerb
          ? consumeActiveSkillActionUse(state, intent.entityId, skillBudgetRes.overrideKey)
          : state;
      return stdRes.allowed
        ? finalizeBudgetForEngineMode(budgetedState, intent.entityId, dndData, currentBudget, stdRes.budget)
        : clearBudgetAndEndRound(budgetedState, intent.entityId, dndData);
    }

    case IntentType.EquipItem: {
      if (budgetAlreadyMutated) {
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, preActionBudget, currentBudget);
      }
      const checkState = preActionState ?? state;
      if (resolveDrawWeaponActionCost(checkState, intent.entityId, intent.itemIndex) === 'free') {
        const freeEquipBudget: DnD35ActionBudget = {
          ...currentBudget,
          hasActedThisRound: true
        };
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, freeEquipBudget);
      }
      if (
        currentBudget.quickDrawContainerUsedThisRound !== true &&
        hasEquippedQuickDrawContainer(checkState, intent.entityId) &&
        isItemEligibleForQuickDrawContainer(checkState, intent.entityId, intent.itemIndex)
      ) {
        const freeEquipBudget: DnD35ActionBudget = {
          ...currentBudget,
          quickDrawContainerUsedThisRound: true,
          hasActedThisRound: true
        };
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, freeEquipBudget);
      }
      const moveRes = consumeMoveActionFromBudget(currentBudget);
      return moveRes.allowed
        ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, moveRes.budget)
        : clearBudgetAndEndRound(state, intent.entityId, dndData);
    }

    case IntentType.PickUp:
    case IntentType.UnequipItem:
    case IntentType.Interact: {
      if (budgetAlreadyMutated) {
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, preActionBudget, currentBudget);
      }
      const moveRes = consumeMoveActionFromBudget(currentBudget);
      return moveRes.allowed
        ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, moveRes.budget)
        : clearBudgetAndEndRound(state, intent.entityId, dndData);
    }

    case IntentType.Drop:
    case IntentType.Say:
    case IntentType.DebugRevealMap:
    case IntentType.DebugGodMode:
    case IntentType.DebugSpawnEntity:
    case IntentType.DebugSpawnItem:
    case IntentType.DebugTeleport:
    case IntentType.DebugAdvanceClock:
    case IntentType.DebugMacroWorldAction:
    case IntentType.DebugFastForwardSchemes:
    case IntentType.DebugPromote:
    case IntentType.DebugHealAndRestore:
    case IntentType.DebugGrantXp:
    case IntentType.DebugGrantCurrency:
    case IntentType.DebugManageStatus:
    case IntentType.DebugResetNeedsMood:
    case IntentType.DebugAdjustFactionStanding:
    case IntentType.DebugAdjustPiety:
    case IntentType.DebugClearBounties:
    case IntentType.DebugDespawnEntity:
    case IntentType.ToggleTargeting:
    case IntentType.MoveTarget:
    case IntentType.ToggleInventory:
    case IntentType.ToggleFactions:
    case IntentType.ToggleSettings:
    case IntentType.ToggleEngineMode:
    case IntentType.TogglePause:
    case IntentType.SetRTwPSpeed:
    case IntentType.ToggleInspect:
    case IntentType.MoveInspect:
    case IntentType.ToggleRotated:
    case IntentType.Toggle3D:
    case IntentType.SetZoomLevel:
    case IntentType.AdjustCameraZ:
    case IntentType.StartDialogue:
    case IntentType.SelectDialogueOption:
    case IntentType.CloseDialogue:
    case IntentType.CloseTrade:
    case IntentType.ToggleQuests:
    case IntentType.ToggleInvestigation:
    case IntentType.ToggleDebug:
    case IntentType.ToggleDossier:
    case IntentType.AskAbout:
    case IntentType.Gossip:
    case IntentType.ToggleLedger:
    case IntentType.ToggleLegends:
    case IntentType.ToggleAutomap:
    case IntentType.SetAutomapNote:
    case IntentType.ToggleHomestead:
    case IntentType.ToggleCartridgeModal:
      return hasAnyRoundActionsRemaining(currentBudget)
        ? { state, energyCost: 0 }
        : clearBudgetAndEndRound(state, intent.entityId, dndData);

    default:
      return assertNever(intent);
  }
}

/**
 * Evaluates whether an entity's current `DnD35ActionBudget` permits executing `intent` in either TB or RTwP mode,
 * returning structured `headText` and `reason` metadata when blocked.
 */
export function evaluateDnD35eActorIntentAffordability(
  state: GameState,
  intent: Intent
): IntentAffordabilityEvaluation {
  const budget = getDnD35EntityData(state, intent.entityId).actionBudget;
  if (!budget) return { allowed: true };

  switch (intent.type) {
    case IntentType.Move: {
      const canWalk =
        budget.canMoveFurtherThisRound &&
        (budget.movementRemainingFt >= FEET_PER_GRID_SQUARE ||
          budget.moveRemaining > 0 ||
          budget.standardRemaining > 0);
      return canWalk
        ? { allowed: true }
        : {
            allowed: false,
            headText: '0 ft Movement',
            reason: budget.canMoveFurtherThisRound
              ? 'No movement remaining this round.'
              : 'Cannot move further this round.'
          };
    }
    case IntentType.UseAbility: {
      const matched = findDnD35eAbilityHandler(intent.effectId);
      if (matched) {
        const preflight = matched.handler.resolveCostAndPreflight(state, intent.entityId, matched.parsed);
        if (!preflight.allowed) {
          return {
            allowed: false,
            ...(preflight.headText !== undefined ? { headText: preflight.headText } : {}),
            ...(preflight.reason !== undefined ? { reason: preflight.reason } : {})
          };
        }
        const costRes = consumeActionCostFromBudget(budget, preflight.actionCost);
        return costRes.allowed
          ? { allowed: true }
          : {
              allowed: false,
              headText: preflight.headText ?? costRes.shortLabel,
              reason: preflight.reason ?? costRes.reason
            };
      }
      const stdRes = consumeStandardActionFromBudget(budget);
      return stdRes.allowed
        ? { allowed: true }
        : { allowed: false, headText: stdRes.shortLabel, reason: stdRes.reason };
    }
    case IntentType.MeleeAttack:
    case IntentType.FireAimed: {
      if (state.targetingMode?.active && state.targetingMode.context) {
        const targetHandler = findDnD35eAbilityHandlerByTargetingVerb(state.targetingMode.context.verb);
        if (targetHandler?.resolveTargetedActionCost) {
          const targetCost = targetHandler.resolveTargetedActionCost(
            state,
            intent.entityId,
            state.targetingMode.context
          );
          if (!targetCost.allowed) {
            return {
              allowed: false,
              ...(targetCost.headText !== undefined ? { headText: targetCost.headText } : {}),
              ...(targetCost.reason !== undefined ? { reason: targetCost.reason } : {})
            };
          }
          const costRes = consumeActionCostFromBudget(budget, targetCost.actionCost);
          return costRes.allowed
            ? { allowed: true }
            : {
                allowed: false,
                headText: targetCost.headText ?? costRes.shortLabel,
                reason: targetCost.reason ?? costRes.reason
              };
        }
      }
      const res = consumeStandardActionFromBudget(budget);
      return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
    }
    case IntentType.Apply: {
      if (isFreeTradeModeIntent(state, intent) || intent.verb === 'talk') {
        return { allowed: true };
      }
      if (intent.verb === 'order_harry') {
        const res = consumeActionCostFromBudget(budget, 'swift');
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      if (intent.verb === 'charge') {
        const canCharge =
          budget.standardRemaining >= 1 && budget.moveRemaining >= 1 && budget.distanceMovedThisRoundFt === 0;
        return canCharge
          ? { allowed: true }
          : {
              allowed: false,
              headText: 'No Full-Round Action',
              reason:
                '[Charge] Charge requires a Full-Round action (both Standard and Move actions available and 0 ft moved).'
            };
      }
      if (state.targetingMode?.active && state.targetingMode.context) {
        const targetHandler = findDnD35eAbilityHandlerByTargetingVerb(state.targetingMode.context.verb);
        if (targetHandler?.resolveTargetedActionCost) {
          const targetCost = targetHandler.resolveTargetedActionCost(
            state,
            intent.entityId,
            state.targetingMode.context
          );
          const costRes = consumeActionCostFromBudget(budget, targetCost.actionCost);
          return costRes.allowed
            ? { allowed: true }
            : { allowed: false, headText: costRes.shortLabel, reason: costRes.reason };
        }
      }
      if (intent.verb === 'search' || intent.verb === 'spot' || intent.verb === 'listen') {
        const defaultSkillCost = intent.verb === 'search' ? 'standard' : 'move';
        const costRes = resolveActiveSkillActionCost(state, intent.entityId, intent.verb, defaultSkillCost);
        const res = consumeActionCostFromBudget(budget, costRes.actionCost);
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      const res = consumeStandardActionFromBudget(budget);
      return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
    }
    case IntentType.EquipItem: {
      if (resolveDrawWeaponActionCost(state, intent.entityId, intent.itemIndex) === 'free') {
        return { allowed: true };
      }
      if (
        budget.quickDrawContainerUsedThisRound !== true &&
        hasEquippedQuickDrawContainer(state, intent.entityId) &&
        isItemEligibleForQuickDrawContainer(state, intent.entityId, intent.itemIndex)
      ) {
        return { allowed: true };
      }
      const res = consumeMoveActionFromBudget(budget);
      return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
    }
    case IntentType.PickUp:
    case IntentType.UnequipItem:
    case IntentType.Interact: {
      const res = consumeMoveActionFromBudget(budget);
      return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
    }
    case IntentType.Wait:
    case IntentType.ChangeArea:
    case IntentType.Drop:
    case IntentType.Say:
    case IntentType.DebugRevealMap:
    case IntentType.DebugGodMode:
    case IntentType.DebugSpawnEntity:
    case IntentType.DebugSpawnItem:
    case IntentType.DebugTeleport:
    case IntentType.DebugAdvanceClock:
    case IntentType.DebugMacroWorldAction:
    case IntentType.DebugFastForwardSchemes:
    case IntentType.DebugPromote:
    case IntentType.DebugHealAndRestore:
    case IntentType.DebugGrantXp:
    case IntentType.DebugGrantCurrency:
    case IntentType.DebugManageStatus:
    case IntentType.DebugResetNeedsMood:
    case IntentType.DebugAdjustFactionStanding:
    case IntentType.DebugAdjustPiety:
    case IntentType.DebugClearBounties:
    case IntentType.DebugDespawnEntity:
    case IntentType.ToggleTargeting:
    case IntentType.MoveTarget:
    case IntentType.ToggleInventory:
    case IntentType.ToggleFactions:
    case IntentType.ToggleSettings:
    case IntentType.ToggleEngineMode:
    case IntentType.TogglePause:
    case IntentType.SetRTwPSpeed:
    case IntentType.ToggleInspect:
    case IntentType.MoveInspect:
    case IntentType.ToggleRotated:
    case IntentType.Toggle3D:
    case IntentType.SetZoomLevel:
    case IntentType.AdjustCameraZ:
    case IntentType.StartDialogue:
    case IntentType.SelectDialogueOption:
    case IntentType.CloseDialogue:
    case IntentType.CloseTrade:
    case IntentType.ToggleQuests:
    case IntentType.ToggleInvestigation:
    case IntentType.ToggleDebug:
    case IntentType.ToggleDossier:
    case IntentType.AskAbout:
    case IntentType.Gossip:
    case IntentType.ToggleLedger:
    case IntentType.ToggleLegends:
    case IntentType.ToggleAutomap:
    case IntentType.SetAutomapNote:
    case IntentType.ToggleHomestead:
    case IntentType.ToggleCartridgeModal:
      return { allowed: true };
    default:
      return assertNever(intent);
  }
}

/** Checks whether an entity's current `DnD35ActionBudget` permits executing `intent` in either TB or RTwP mode. */
export function canDnD35eActorPerformIntent(state: GameState, intent: Intent): boolean {
  return evaluateDnD35eActorIntentAffordability(state, intent).allowed;
}

/** Returns true if the entity has already expended any movement or action resources in its active round budget. */
export function hasDnD35eActorActedThisTurn(state: GameState, entityId: EntityId): boolean {
  const budget = getDnD35EntityData(state, entityId).actionBudget;
  return Boolean(
    budget &&
    (budget.hasActedThisRound === true || budget.distanceMovedThisRoundFt > 0 || budget.movementRemainingFt > 0)
  );
}

/** Returns true if the entity currently has leftover walking distance from an active Move action pool. */
export function hasDnD35eActorMovementInProgress(state: GameState, entityId: EntityId): boolean {
  const budget = getDnD35EntityData(state, entityId).actionBudget;
  return Boolean(budget && budget.canMoveFurtherThisRound && budget.movementRemainingFt >= FEET_PER_GRID_SQUARE);
}
