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
import { consumeActionCostFromBudget, consumeMovementStepFt, takeFiveFootStep } from '../action_economy.ts';
import { resolveDnD35eActorSpatialProfile } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ActionBudget } from '../types/dnd35e.types.ts';
import { consumeActiveSkillActionUse, resolveActiveSkillActionCost } from '../skills/active_skill_action.ts';
import { validateCapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { findDnD35eAbilityHandler, findDnD35eAbilityHandlerByTargetingVerb } from './ability_dispatch_registry.ts';
import {
  computeActorTacticalLandSpeedFt,
  executeActorFiveFootStep,
  FULL_ROUND_ENERGY_COST,
  hasEquippedQuickDrawContainer,
  hydrateEntityRoundActionBudget,
  isEntityCurrentlyOnTurn,
  resolveActorMaxFiveFootStepsPerRound,
  resolveCrossbowReloadActionCost,
  resolveDrawWeaponActionCost,
  resolveRunSpeedMultiplier
} from './action_budget_hydration.ts';

export {
  computeActorTacticalLandSpeedFt,
  executeActorFiveFootStep,
  FULL_ROUND_ENERGY_COST,
  hasEquippedQuickDrawContainer,
  hydrateEntityRoundActionBudget,
  isEntityCurrentlyOnTurn,
  resolveActorMaxFiveFootStepsPerRound,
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

type ActionCostType = Parameters<typeof consumeActionCostFromBudget>[1];

/** Canonical intent action-cost classification shared by affordability checks and post-action energy settlement. */
type IntentActionCostProfile =
  | { readonly kind: 'free_trade' }
  | { readonly kind: 'free_no_spend' }
  | { readonly kind: 'end_round' }
  | { readonly kind: 'move_step' }
  | {
      readonly kind: 'cost';
      readonly actionCost: ActionCostType;
      readonly blockedHeadText?: string | undefined;
      readonly blockedReason?: string | undefined;
      readonly overrideHeadText?: string | undefined;
      readonly overrideReason?: string | undefined;
      readonly skillOverrideKey?: string | undefined;
      readonly quickDrawContainerUsed?: boolean | undefined;
      readonly selfManagedBudget?: boolean | undefined;
      readonly allowFiveFootStepBeforeFullRound?: boolean | undefined;
    };

/**
 * Single point of truth classifying the D&D 3.5e action-economy cost profile of any `Intent`
 * so `evaluateDnD35eActorIntentAffordability` and `resolveDnD35eActionEnergyCost` never drift.
 */
function resolveIntentActionCostProfile(
  state: GameState,
  intent: Intent,
  currentBudget: DnD35ActionBudget | undefined,
  preActionState?: GameState
): IntentActionCostProfile {
  const refState = preActionState ?? state;

  switch (intent.type) {
    case IntentType.Wait:
    case IntentType.ChangeArea:
      return { kind: 'end_round' };

    case IntentType.Move:
      return { kind: 'move_step' };

    case IntentType.UseAbility: {
      if (
        preActionState !== undefined &&
        (state.pendingSubTargetSelection !== undefined ||
          (state.targetingMode?.active &&
            findDnD35eAbilityHandlerByTargetingVerb(state.targetingMode.context?.verb) !== undefined))
      ) {
        return { kind: 'free_no_spend' };
      }
      const matched = findDnD35eAbilityHandler(intent.effectId);
      if (matched) {
        const preflight = matched.handler.resolveCostAndPreflight(state, intent.entityId, matched.parsed);
        return {
          kind: 'cost',
          actionCost: preflight.actionCost,
          ...(preflight.selfManagedBudget === true ? { selfManagedBudget: true } : {}),
          ...(preActionState === undefined && !preflight.allowed
            ? {
                blockedHeadText: preflight.headText,
                blockedReason: preflight.reason
              }
            : {}),
          ...(preflight.headText !== undefined ? { overrideHeadText: preflight.headText } : {}),
          ...(preflight.reason !== undefined ? { overrideReason: preflight.reason } : {})
        };
      }
      return { kind: 'cost', actionCost: 'standard' };
    }

    case IntentType.MeleeAttack:
    case IntentType.FireAimed: {
      const activeTargeting = refState.targetingMode;
      if (activeTargeting?.active && activeTargeting.context) {
        const targetHandler = findDnD35eAbilityHandlerByTargetingVerb(activeTargeting.context.verb);
        if (targetHandler?.resolveTargetedActionCost) {
          const targetCost = targetHandler.resolveTargetedActionCost(state, intent.entityId, activeTargeting.context);
          return {
            kind: 'cost',
            actionCost: targetCost.actionCost,
            ...(activeTargeting.context.verb === 'initiate_maneuver' ? { allowFiveFootStepBeforeFullRound: true } : {}),
            ...(preActionState === undefined && !targetCost.allowed
              ? {
                  blockedHeadText: targetCost.headText,
                  blockedReason: targetCost.reason
                }
              : {}),
            ...(targetCost.headText !== undefined ? { overrideHeadText: targetCost.headText } : {}),
            ...(targetCost.reason !== undefined ? { overrideReason: targetCost.reason } : {})
          };
        }
      }
      return { kind: 'cost', actionCost: 'standard' };
    }

    case IntentType.Apply: {
      if (isFreeTradeModeIntent(state, intent)) {
        return { kind: 'free_trade' };
      }
      if (intent.verb === 'talk') {
        return { kind: 'free_no_spend' };
      }
      if (intent.verb === 'order_harry') {
        return { kind: 'cost', actionCost: 'swift' };
      }
      if (intent.verb === 'charge') {
        return {
          kind: 'cost',
          actionCost: 'full_round',
          overrideHeadText: 'No Full-Round Action',
          overrideReason:
            '[Charge] Charge requires a Full-Round action (both Standard and Move actions available and 0 ft moved).'
        };
      }
      const activeTargeting = refState.targetingMode;
      if (activeTargeting?.active && activeTargeting.context) {
        const targetHandler = findDnD35eAbilityHandlerByTargetingVerb(activeTargeting.context.verb);
        if (targetHandler?.resolveTargetedActionCost) {
          const targetCost = targetHandler.resolveTargetedActionCost(state, intent.entityId, activeTargeting.context);
          return {
            kind: 'cost',
            actionCost: targetCost.actionCost,
            ...(activeTargeting.context.verb === 'initiate_maneuver' ? { allowFiveFootStepBeforeFullRound: true } : {}),
            ...(preActionState === undefined && !targetCost.allowed
              ? {
                  blockedHeadText: targetCost.headText,
                  blockedReason: targetCost.reason
                }
              : {}),
            ...(targetCost.headText !== undefined ? { overrideHeadText: targetCost.headText } : {}),
            ...(targetCost.reason !== undefined ? { overrideReason: targetCost.reason } : {})
          };
        }
      }
      if (intent.verb === 'search' || intent.verb === 'spot' || intent.verb === 'listen') {
        const defaultSkillCost = intent.verb === 'search' ? 'standard' : 'move';
        const skillBudgetRes = resolveActiveSkillActionCost(refState, intent.entityId, intent.verb, defaultSkillCost);
        return {
          kind: 'cost',
          actionCost: skillBudgetRes.actionCost,
          ...(skillBudgetRes.overrideKey !== undefined ? { skillOverrideKey: skillBudgetRes.overrideKey } : {})
        };
      }
      return { kind: 'cost', actionCost: 'standard' };
    }

    case IntentType.EquipItem: {
      if (resolveDrawWeaponActionCost(refState, intent.entityId, intent.itemIndex) === 'free') {
        return { kind: 'cost', actionCost: 'free' };
      }
      if (
        currentBudget?.quickDrawContainerUsedThisRound !== true &&
        hasEquippedQuickDrawContainer(refState, intent.entityId) &&
        isItemEligibleForQuickDrawContainer(refState, intent.entityId, intent.itemIndex)
      ) {
        return { kind: 'cost', actionCost: 'free', quickDrawContainerUsed: true };
      }
      return { kind: 'cost', actionCost: 'move' };
    }

    case IntentType.PickUp:
    case IntentType.UnequipItem:
    case IntentType.Interact:
      return { kind: 'cost', actionCost: 'move' };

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
      return { kind: 'free_no_spend' };

    default:
      return assertNever(intent);
  }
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
  if (state.pendingReactionPrompt !== undefined && preActionState?.pendingReactionPrompt === undefined) {
    return { state, energyCost: 0 };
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

  const profile = resolveIntentActionCostProfile(state, intent, currentBudget, preActionState ?? state);

  switch (profile.kind) {
    case 'end_round':
      return clearBudgetAndEndRound(state, intent.entityId, dndData);

    case 'free_trade':
      return { state, energyCost: 0 };

    case 'free_no_spend':
      return hasAnyRoundActionsRemaining(currentBudget)
        ? { state, energyCost: 0 }
        : clearBudgetAndEndRound(state, intent.entityId, dndData);

    case 'move_step': {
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
      let stepResult = consumeMovementStepFt(
        currentBudget,
        actorSpeedFt,
        FEET_PER_GRID_SQUARE,
        stepMultiplier,
        isDiagonal
      );
      if (!stepResult.allowed && currentBudget.fiveFootStepAvailable && stepMultiplier <= 1) {
        stepResult = takeFiveFootStep(
          currentBudget,
          stepMultiplier,
          resolveActorMaxFiveFootStepsPerRound(state, intent.entityId)
        );
      }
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

    case 'cost': {
      if (budgetAlreadyMutated) {
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, preActionBudget, currentBudget);
      }
      if (profile.selfManagedBudget === true) {
        return hasAnyRoundActionsRemaining(currentBudget)
          ? { state, energyCost: 0 }
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (intent.type === IntentType.EquipItem && profile.actionCost === 'free') {
        const freeEquipBudget: DnD35ActionBudget = {
          ...currentBudget,
          ...(profile.quickDrawContainerUsed === true ? { quickDrawContainerUsedThisRound: true } : {}),
          hasActedThisRound: true
        };
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, freeEquipBudget);
      }
      const doctrineChangedByVerb =
        intent.type === IntentType.Apply &&
        preActionState !== undefined &&
        getComponent(preActionState, intent.entityId, ComponentType.TacticalDoctrine) !==
          getComponent(state, intent.entityId, ComponentType.TacticalDoctrine);
      const costRes = consumeActionCostFromBudget(currentBudget, profile.actionCost);
      const budgetedState =
        profile.skillOverrideKey !== undefined && !doctrineChangedByVerb
          ? consumeActiveSkillActionUse(state, intent.entityId, profile.skillOverrideKey)
          : state;
      return costRes.allowed
        ? finalizeBudgetForEngineMode(budgetedState, intent.entityId, dndData, currentBudget, costRes.budget)
        : clearBudgetAndEndRound(budgetedState, intent.entityId, dndData);
    }

    default:
      return assertNever(profile);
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

  const profile = resolveIntentActionCostProfile(state, intent, budget);

  switch (profile.kind) {
    case 'end_round':
    case 'free_trade':
    case 'free_no_spend':
      return { allowed: true };

    case 'move_step': {
      const canWalk =
        (budget.canMoveFurtherThisRound &&
          (budget.movementRemainingFt >= FEET_PER_GRID_SQUARE ||
            budget.moveRemaining > 0 ||
            budget.standardRemaining > 0)) ||
        budget.fiveFootStepAvailable;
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

    case 'cost': {
      if (profile.blockedHeadText !== undefined || profile.blockedReason !== undefined) {
        return {
          allowed: false,
          ...(profile.blockedHeadText !== undefined ? { headText: profile.blockedHeadText } : {}),
          ...(profile.blockedReason !== undefined ? { reason: profile.blockedReason } : {})
        };
      }
      if (profile.actionCost === 'free') {
        return { allowed: true };
      }
      if (profile.selfManagedBudget === true) {
        const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
        let effectTags: ReadonlyArray<string> | undefined;
        if (
          intent.type === IntentType.UseAbility &&
          intent.effectId.startsWith(DND35E_MANEUVER_KEY.EffectPrefixManeuver)
        ) {
          const maneuverId = intent.effectId.slice(DND35E_MANEUVER_KEY.EffectPrefixManeuver.length);
          const mDef = sysContent?.maneuvers?.[maneuverId];
          if (mDef?.maneuverType === 'boost') {
            effectTags = ['maneuver:boost'];
          }
        }
        const capCheck = validateCapabilityActionCost(state, intent.entityId, profile.actionCost, {
          ...(effectTags !== undefined ? { effectTags } : {}),
          ...(sysContent !== undefined ? { sysContent } : {})
        });
        return capCheck.allowed
          ? { allowed: true }
          : {
              allowed: false,
              headText: profile.overrideHeadText ?? capCheck.shortLabel,
              reason: profile.overrideReason ?? capCheck.reason
            };
      }
      const res = consumeActionCostFromBudget(
        budget,
        profile.actionCost,
        profile.allowFiveFootStepBeforeFullRound === true ? { allowFiveFootStepBeforeFullRound: true } : undefined
      );
      return res.allowed
        ? { allowed: true }
        : {
            allowed: false,
            headText: profile.overrideHeadText ?? res.shortLabel,
            reason: profile.overrideReason ?? res.reason
          };
    }

    default:
      return assertNever(profile);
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
