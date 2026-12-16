import {
  CONSOLE_ACTION_EFFECT_ID,
  CONSOLE_EFFECT_ID_PREFIX,
  parseItemAbilityEffectId
} from '../../../constants/protocol_keys.constants.ts';
import { DEFAULT_ACTOR_TURN_DURATION, HALF_ROUND_ENERGY_COST } from '../../../constants/scheduler.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { isEquipmentSlotBlocked } from '../../../systems/inventory/equipment_slots.ts';
import {
  DND35E_ARMOR_TAG,
  DND35E_INCARNUM_KEY,
  DND35E_LOAD_TAG,
  DND35E_MANEUVER_KEY,
  DND35E_PSIONICS_KEY,
  DND35E_REACTION_KEY,
  DND35E_RULE_KEY,
  DND35E_SLA_KEY,
  DND35E_SPELL_KEY,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PointAllocationComponent,
  type PositionComponent,
  type PropertyOverlayComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState, UIMode } from '../../../types/game-state.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import type { Intent } from '../../../types/intents/intent.union.ts';
import type { IntentAffordabilityEvaluation } from '../../../types/ruleset.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { resolveItemAbilityDescriptor } from '../equipment/item_activation.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import type { DnD35ItemDefinition } from '../types/dnd35e_system.types.ts';
import {
  consumeActionCostFromBudget,
  consumeMoveActionFromBudget,
  consumeMovementStepFt,
  consumeStandardActionFromBudget,
  createRoundActionBudget
} from '../action_economy.ts';
import { evaluateVitalityStatus } from '../combat/damage_vitality.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { resolveEffectivePoolActionCost, resolveResourcePoolActionCost } from '../progression/ledger_resource_pools.ts';
import { parseReallocatePointsEffectId, resolveSoulmeldTeleportProfile } from '../magic/incarnum.ts';
import { parsePsionicEffectId, resolvePsionicPowerScale } from '../magic/psionics_scaling.ts';
import {
  collectActorSpellLikeAbilities,
  getSlaCalendarDay,
  normalizeSpellCastingTimeToActionCost,
  parseSlaEffectId,
  resolveSlaCasterLevel,
  validateMetaSlaApplication
} from '../magic/sla_scaling.ts';
import { findActiveSpellAbilityEntry } from '../magic/spell_effects.ts';
import { computeTacticalLandSpeedWithArmor, resolveDnD35eActorSpatialProfile } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { isActorHalfSpeedStealthing } from '../spatial/stealth_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ActionBudget, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';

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

/** Standard full round energy cost (`100` = 6.0s in RTwP). */
export const FULL_ROUND_ENERGY_COST = DEFAULT_ACTOR_TURN_DURATION;

/** Baseline D&D 3.5e land speed in feet (`30 ft` = `6` five-foot squares per Move action). */
const BASELINE_LAND_SPEED_FT = 30;

/** Overloaded tactical speed (`5 ft` stagger) when carrying more than Heavy Load maximum. */
const OVERLOADED_TACTICAL_SPEED_FT = 5;

/** Tile registry baseline movement cost representing unobstructed normal terrain (`100`). */
const NORMAL_TILE_MOVEMENT_COST = 100;

/** Movement cost multiplier for Difficult Terrain (`2x`). */
const DIFFICULT_TERRAIN_MOVEMENT_MULTIPLIER = 2;

/** Movement cost multiplier while squeezing (`2x`, stacks multiplicatively with Difficult Terrain). */
const SQUEEZING_MOVEMENT_MULTIPLIER = 2;

/** Declarative tag identifying quick-draw belt/bandoleer containers (`bandoleer`, `potion_belt`, `masterwork_*`). */
const QUICK_DRAW_CONTAINER_TAG = 'quick_draw_container';

/** Maximum item weight (lbs) retrievable as a free action from a quick-draw container (`3` lbs). */
const QUICK_DRAW_CONTAINER_MAX_ITEM_WEIGHT_LBS = 3;

/**
 * Canonical SPOC check for whether `entityId` is currently executing its own active turn
 * (governing D&D 3.5e on-turn swift vs off-turn immediate action consumption).
 */
export function isEntityCurrentlyOnTurn(state: Readonly<GameState>, entityId: EntityId): boolean {
  return state.activeTurnEntityId === entityId;
}

/**
 * Checks whether an actor currently has at least one equipped item carrying the declarative
 * `'quick_draw_container'` tag (e.g. `bandoleer`, `potion_belt`, `masterwork_bandoleer`, `masterwork_potion_belt`).
 */
export function hasEquippedQuickDrawContainer(state: GameState, entityId: EntityId): boolean {
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equipment) return false;
  for (const slot of equipment.slots) {
    if (slot.equippedItem === null || slot.suppressed === true || isEquipmentSlotBlocked(slot)) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const rawDef = state.campaign.items[itemComp.itemId] as DnD35ItemDefinition | undefined;
    if (!rawDef) continue;
    const itemDef = resolveEffectiveItemDefinition(rawDef, state.campaign.items, itemComp);
    if ((itemDef.tags ?? []).includes(QUICK_DRAW_CONTAINER_TAG)) {
      return true;
    }
  }
  return false;
}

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

function sumExtraActionModifier(
  mods: ReadonlyArray<StatModifier>,
  targetStat: string,
  selfTags: ReadonlyArray<string>
): number {
  const matching = mods.filter((m) => m.targetStat === targetStat);
  if (matching.length === 0) return 0;
  return resolveTypedModifiersWithBreakdown(matching, { selfTags }).total;
}

/**
 * Hydrates a fresh 6-second round `DnD35ActionBudget` dynamically from an entity's traits,
 * conditions, vitality state, off-turn immediate usage, and `StatModifier` extra-action bonuses.
 *
 * @param state Current immutable GameState.
 * @param entityId The actor entity ID.
 * @returns Initialized `DnD35ActionBudget`.
 */
export function hydrateEntityRoundActionBudget(state: GameState, entityId: EntityId): DnD35ActionBudget {
  const dag = evaluateDnD35eEntityDAG(state, entityId);
  const dndData = dag?.dndData ?? getDnD35EntityData(state, entityId);
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const conIsNull = dndData.abilityScores?.con?.base === null;
  const suppressDeathThreshold =
    dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SuppressHpDeathThreshold && r.value === true) ??
    false;
  const hasDiehard =
    dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ActWhileNegativeHp && r.value === true) ?? false;
  const vitality = fighter
    ? evaluateVitalityStatus(
        fighter.hp,
        dndData.nonlethalDamage,
        dndData.isStable,
        conIsNull,
        dag?.dagResult.deathHpThreshold,
        { suppressDeathThreshold, hasDiehard }
      )
    : { status: 'healthy' as const };

  const dexMod =
    dag?.dagResult.effectiveAbilityModifiers.dex ?? Math.floor(((dndData.abilityScores?.dex?.base ?? 10) - 10) / 2);
  const selfTags = dag?.selfTags ?? [];
  const mods = dag?.statModifiers ?? dndData.statModifiers ?? [];
  const conditions = dndData.conditions ?? [];

  const hasReflexes =
    (dndData.feats?.includes('combat_reflexes') ?? false) || selfTags.includes('feat:combat_reflexes');
  const isFlatFooted = conditions.includes('flat_footed') || selfTags.includes('condition:flat_footed');
  const isNauseated = conditions.includes('nauseated') || selfTags.includes('condition:nauseated');
  const singleActionOnly =
    dndData.singleActionsOnly === true ||
    conditions.includes('staggered') ||
    selfTags.includes('single_actions_only') ||
    selfTags.includes(DND35E_TRAIT_TAG.SingleActionsOnly) ||
    selfTags.includes('condition:staggered') ||
    vitality.status === 'staggered' ||
    vitality.status === 'disabled';

  return createRoundActionBudget({
    dexModifier: dexMod,
    hasCombatReflexes: hasReflexes,
    isFlatFooted,
    immediateUsedOffTurn: dndData.actionBudget?.immediateUsedOffTurn === true,
    singleActionOnly,
    isNauseated,
    extraStandardActions: sumExtraActionModifier(mods, 'extra_standard_actions', selfTags),
    extraMoveActions: sumExtraActionModifier(mods, 'extra_move_actions', selfTags),
    extraSwiftActions: sumExtraActionModifier(mods, 'extra_swift_actions', selfTags),
    extraAoO: sumExtraActionModifier(mods, 'extra_aoo', selfTags)
  });
}

/** Computes an actor's effective tactical land speed in feet after armor/encumbrance and speed bonuses. */
export function computeActorTacticalLandSpeedFt(
  state: GameState,
  entityId: EntityId,
  baseLandSpeedFt: number | undefined
): number {
  const actor = getComponent(state, entityId, ComponentType.Actor);
  const overlay = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  const dagEval = evaluateDnD35eEntityDAG(state, entityId);
  const selfTags = dagEval?.selfTags ?? [];
  if (selfTags.includes(DND35E_LOAD_TAG.Overloaded)) {
    return OVERLOADED_TACTICAL_SPEED_FT;
  }
  const baseActorSpeed = actor?.speed ?? FULL_ROUND_ENERGY_COST;
  const resolvedSpeed = dagEval?.dagResult.speed ?? baseActorSpeed;
  const speedBonusFt = resolvedSpeed - baseActorSpeed;
  const effectiveLandFt = overlay?.movementModesOverride?.land ?? baseLandSpeedFt ?? BASELINE_LAND_SPEED_FT;
  const unadjustedSpeedFt = effectiveLandFt + speedBonusFt;
  const isMediumOrHeavyArmor =
    selfTags.includes(DND35E_ARMOR_TAG.Medium) ||
    selfTags.includes(DND35E_ARMOR_TAG.Heavy) ||
    selfTags.includes(DND35E_LOAD_TAG.Medium) ||
    selfTags.includes(DND35E_LOAD_TAG.Heavy);
  const hasUnencumberedSpeedTrait = selfTags.includes(DND35E_TRAIT_TAG.UnencumberedSpeed);
  const armorAdjustedFt = computeTacticalLandSpeedWithArmor(
    unadjustedSpeedFt,
    isMediumOrHeavyArmor,
    hasUnencumberedSpeedTrait
  );
  if (isActorHalfSpeedStealthing(state, entityId)) {
    return Math.max(
      FEET_PER_GRID_SQUARE,
      Math.floor(armorAdjustedFt / 2 / FEET_PER_GRID_SQUARE) * FEET_PER_GRID_SQUARE
    );
  }
  return armorAdjustedFt;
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

    case IntentType.UseAbility:
      if (intent.effectId.startsWith(CONSOLE_EFFECT_ID_PREFIX.ItemAbility)) {
        return hasAnyRoundActionsRemaining(currentBudget)
          ? { state, energyCost: 0 }
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (
        state.pendingSubTargetSelection !== undefined ||
        (state.targetingMode?.active &&
          (state.targetingMode.context?.verb === DND35E_REACTION_KEY.VerbImmediateEvadeTeleport ||
            state.targetingMode.context?.verb === 'charge' ||
            state.targetingMode.context?.verb === 'order_harry' ||
            state.targetingMode.context?.verb === 'initiate_maneuver' ||
            state.targetingMode.context?.verb === DND35E_INCARNUM_KEY.VerbSoulmeldTeleport ||
            state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbManifestPower ||
            state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbActivatePla ||
            state.targetingMode.context?.verb === DND35E_SLA_KEY.VerbActivateSla ||
            state.targetingMode.context?.verb === DND35E_SPELL_KEY.VerbSpellRayAttack))
      ) {
        return hasAnyRoundActionsRemaining(currentBudget)
          ? { state, energyCost: 0 }
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (budgetAlreadyMutated) {
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, preActionBudget, currentBudget);
      }
      {
        const parsedSla = parseSlaEffectId(intent.effectId);
        if (parsedSla) {
          const sys = getDnD35SystemContent(state.campaign) ?? undefined;
          const spellDef = sys?.spells?.[parsedSla.spellId];
          const slaEntry = collectActorSpellLikeAbilities(dndData, sys).find((e) => e.spellId === parsedSla.spellId);
          const slaCl = slaEntry ? resolveSlaCasterLevel(slaEntry, dndData) : 1;
          const metaCheck = spellDef
            ? validateMetaSlaApplication(dndData, spellDef, slaCl, parsedSla.metaFeatIds, sys, getSlaCalendarDay(state))
            : undefined;
          const actionCost = normalizeSpellCastingTimeToActionCost(metaCheck?.actionOverride ?? spellDef?.castingTime);
          const slaRes = consumeActionCostFromBudget(currentBudget, actionCost);
          return slaRes.allowed
            ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, slaRes.budget)
            : clearBudgetAndEndRound(state, intent.entityId, dndData);
        }
        const parsedPsionic = parsePsionicEffectId(intent.effectId);
        if (parsedPsionic) {
          const powerDef = getDnD35SystemContent(state.campaign)?.psionicPowers?.[parsedPsionic.powerId];
          const pRes = consumeActionCostFromBudget(currentBudget, powerDef?.manifestingTime ?? 'standard');
          return pRes.allowed
            ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, pRes.budget)
            : clearBudgetAndEndRound(state, intent.entityId, dndData);
        }
      }
      if (intent.effectId.startsWith(DND35E_MANEUVER_KEY.EffectPrefixManeuver)) {
        const mId = intent.effectId.slice(DND35E_MANEUVER_KEY.EffectPrefixManeuver.length);
        const mDef = getDnD35SystemContent(state.campaign)?.maneuvers?.[mId];
        const mCost = mDef?.actionCost ?? 'standard';
        const mRes = consumeActionCostFromBudget(currentBudget, mCost);
        return mRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, mRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (intent.effectId === 'channel_spell' || intent.effectId.startsWith('channel_spell:')) {
        const mvRes = consumeActionCostFromBudget(currentBudget, 'move');
        return mvRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, mvRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (intent.effectId === 'harrier_harry') {
        const swRes = consumeActionCostFromBudget(currentBudget, 'swift');
        return swRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, swRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (intent.effectId.startsWith(CONSOLE_EFFECT_ID_PREFIX.ReallocatePoints)) {
        const swRes = consumeActionCostFromBudget(currentBudget, 'swift');
        return swRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, swRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (intent.effectId.startsWith(DND35E_INCARNUM_KEY.EffectPrefixSoulmeld)) {
        return hasAnyRoundActionsRemaining(currentBudget)
          ? { state, energyCost: 0 }
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (intent.effectId.startsWith(CONSOLE_EFFECT_ID_PREFIX.Pool)) {
        const poolId = intent.effectId.slice(CONSOLE_EFFECT_ID_PREFIX.Pool.length);
        const poolComp = getComponent(state, intent.entityId, ComponentType.ResourcePool) as
          ResourcePoolComponent | undefined;
        const actionCost = resolveResourcePoolActionCost(
          poolId,
          poolComp?.pools[poolId],
          getDnD35SystemContent(state.campaign)
        );
        const res = consumeActionCostFromBudget(currentBudget, actionCost);
        return res.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, res.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      {
        const stdRes = consumeStandardActionFromBudget(currentBudget);
        return stdRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, stdRes.budget)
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
      if (intent.type === IntentType.Apply && intent.verb === 'order_harry') {
        const swRes = consumeActionCostFromBudget(currentBudget, 'swift');
        return swRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, swRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (intent.type === IntentType.FireAimed && state.targetingMode?.context?.verb === 'initiate_maneuver') {
        const mId = state.targetingMode.context.convertedSpellId;
        const mDef = mId ? getDnD35SystemContent(state.campaign)?.maneuvers?.[mId] : undefined;
        const mCost = mDef?.actionCost ?? 'standard';
        const mRes = consumeActionCostFromBudget(currentBudget, mCost);
        return mRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, mRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (
        intent.type === IntentType.FireAimed &&
        state.targetingMode?.context?.verb === DND35E_INCARNUM_KEY.VerbSoulmeldTeleport &&
        state.targetingMode.context.spellId
      ) {
        const meldDef = getDnD35SystemContent(state.campaign)?.soulmelds?.[state.targetingMode.context.spellId];
        const pointComp = getComponent(state, intent.entityId, ComponentType.PointAllocation) as
          PointAllocationComponent | undefined;
        const resolvedTp = meldDef ? resolveSoulmeldTeleportProfile(dndData, pointComp, meldDef) : undefined;
        const tpRes = consumeActionCostFromBudget(currentBudget, resolvedTp?.actionCost ?? 'standard');
        return tpRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, tpRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (
        intent.type === IntentType.FireAimed &&
        state.targetingMode?.context?.verb === DND35E_SLA_KEY.VerbActivateSla &&
        state.targetingMode.context.spellId
      ) {
        const sys = getDnD35SystemContent(state.campaign) ?? undefined;
        const spellDef = sys?.spells?.[state.targetingMode.context.spellId];
        const slaEntry = collectActorSpellLikeAbilities(dndData, sys).find(
          (e) => e.spellId === state.targetingMode?.context?.spellId
        );
        const slaCl = slaEntry ? resolveSlaCasterLevel(slaEntry, dndData) : 1;
        const metaCheck = spellDef
          ? validateMetaSlaApplication(
              dndData,
              spellDef,
              slaCl,
              state.targetingMode.context.metamagicFeatIds ?? [],
              sys,
              getSlaCalendarDay(state)
            )
          : undefined;
        const slaCost = normalizeSpellCastingTimeToActionCost(metaCheck?.actionOverride ?? spellDef?.castingTime);
        const slaRes = consumeActionCostFromBudget(currentBudget, slaCost);
        return slaRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, slaRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      if (
        intent.type === IntentType.FireAimed &&
        (state.targetingMode?.context?.verb === DND35E_PSIONICS_KEY.VerbManifestPower ||
          state.targetingMode?.context?.verb === DND35E_PSIONICS_KEY.VerbActivatePla) &&
        state.targetingMode.context.spellId
      ) {
        const powerDef = getDnD35SystemContent(state.campaign)?.psionicPowers?.[state.targetingMode.context.spellId];
        const pRes = consumeActionCostFromBudget(currentBudget, powerDef?.manifestingTime ?? 'standard');
        return pRes.allowed
          ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, pRes.budget)
          : clearBudgetAndEndRound(state, intent.entityId, dndData);
      }
      {
        const rayTargeting = (preActionState ?? state).targetingMode;
        if (
          intent.type === IntentType.FireAimed &&
          rayTargeting?.active &&
          rayTargeting.context?.verb === DND35E_SPELL_KEY.VerbSpellRayAttack &&
          rayTargeting.context.spellId &&
          rayTargeting.context.slotId
        ) {
          const statusComp = getComponent(state, intent.entityId, ComponentType.StatusEffects) as
            StatusEffectsComponent | undefined;
          const entry = findActiveSpellAbilityEntry(
            statusComp,
            getDnD35SystemContent(state.campaign) ?? undefined,
            rayTargeting.context.spellId,
            rayTargeting.context.slotId
          );
          const rayCost = entry?.ability.actionCost ?? 'standard';
          const rayRes = consumeActionCostFromBudget(currentBudget, rayCost);
          return rayRes.allowed
            ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, rayRes.budget)
            : clearBudgetAndEndRound(state, intent.entityId, dndData);
        }
      }
      const stdRes = consumeStandardActionFromBudget(currentBudget);
      return stdRes.allowed
        ? finalizeBudgetForEngineMode(state, intent.entityId, dndData, currentBudget, stdRes.budget)
        : clearBudgetAndEndRound(state, intent.entityId, dndData);
    }

    case IntentType.EquipItem: {
      if (budgetAlreadyMutated) {
        return finalizeBudgetForEngineMode(state, intent.entityId, dndData, preActionBudget, currentBudget);
      }
      const checkState = preActionState ?? state;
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
    case IntentType.DebugFastForwardSchemes:
    case IntentType.DebugPromote:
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
      if (intent.effectId === CONSOLE_ACTION_EFFECT_ID.Charge) {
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
      const parsedItemAbility = parseItemAbilityEffectId(intent.effectId);
      if (parsedItemAbility) {
        const match = resolveItemAbilityDescriptor(
          state,
          parsedItemAbility.itemEntityId as EntityId,
          parsedItemAbility.abilityId
        );
        const cost = match?.ability.actionCost ?? 'standard';
        if (
          cost === 'standard' &&
          state.targetingMode?.active &&
          (state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbManifestPower ||
            state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbActivatePla) &&
          state.targetingMode.context.spellId
        ) {
          const powerDef = getDnD35SystemContent(state.campaign)?.psionicPowers?.[state.targetingMode.context.spellId];
          const pRes = consumeActionCostFromBudget(budget, powerDef?.manifestingTime ?? 'standard');
          return pRes.allowed ? { allowed: true } : { allowed: false, headText: pRes.shortLabel, reason: pRes.reason };
        }
        const res = consumeActionCostFromBudget(budget, cost);
        return res.allowed
          ? { allowed: true }
          : {
              allowed: false,
              headText: res.shortLabel,
              reason: match ? `${match.ability.name}: Required ${cost} action unavailable.` : res.reason
            };
      }
      const parsedRealloc = parseReallocatePointsEffectId(intent.effectId);
      if (parsedRealloc && parsedRealloc.poolId === DND35E_INCARNUM_KEY.EssentiaPoolId) {
        const pointComp = getComponent(state, intent.entityId, ComponentType.PointAllocation) as
          PointAllocationComponent | undefined;
        if (pointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId]?.reallocatedThisRound === true) {
          return {
            allowed: false,
            headText: 'Already Reallocated',
            reason: 'Essentia can only be reallocated once per round.'
          };
        }
        const res = consumeActionCostFromBudget(budget, 'swift');
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      if (intent.effectId.startsWith(DND35E_INCARNUM_KEY.EffectPrefixSoulmeld)) {
        const meldId = intent.effectId.slice(DND35E_INCARNUM_KEY.EffectPrefixSoulmeld.length);
        const meldDef = getDnD35SystemContent(state.campaign)?.soulmelds?.[meldId];
        const pointComp = getComponent(state, intent.entityId, ComponentType.PointAllocation) as
          PointAllocationComponent | undefined;
        const resolvedTp = meldDef
          ? resolveSoulmeldTeleportProfile(getDnD35EntityData(state, intent.entityId), pointComp, meldDef)
          : undefined;
        if (!resolvedTp) {
          return {
            allowed: false,
            headText: 'Cannot Activate',
            reason: 'Soulmeld teleportation profile is not active.'
          };
        }
        const res = consumeActionCostFromBudget(budget, resolvedTp.actionCost);
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      const parsedSla = parseSlaEffectId(intent.effectId);
      if (parsedSla) {
        const sys = getDnD35SystemContent(state.campaign) ?? undefined;
        const spellDef = sys?.spells?.[parsedSla.spellId];
        if (!spellDef) {
          return {
            allowed: false,
            headText: 'Unknown SLA',
            reason: `Unknown Spell-Like Ability "${parsedSla.spellId}".`
          };
        }
        const dndData = getDnD35EntityData(state, intent.entityId);
        const slaEntry = collectActorSpellLikeAbilities(dndData, sys).find((e) => e.spellId === parsedSla.spellId);
        if (!slaEntry) {
          return {
            allowed: false,
            headText: 'Unavailable',
            reason: `${spellDef.name} is not an active Spell-Like Ability on this actor.`
          };
        }
        const poolComp = getComponent(state, intent.entityId, ComponentType.ResourcePool) as
          ResourcePoolComponent | undefined;
        const poolId = `${DND35E_SLA_KEY.PoolPrefix}${spellDef.id}`;
        const remaining = poolComp?.pools[poolId]?.current ?? slaEntry.usesPerDay;
        if (remaining <= 0) {
          return {
            allowed: false,
            headText: '0 Uses',
            reason: `${spellDef.name} (SLA): No daily uses remaining.`
          };
        }
        const slaCl = resolveSlaCasterLevel(slaEntry, dndData);
        const metaCheck = validateMetaSlaApplication(
          dndData,
          spellDef,
          slaCl,
          parsedSla.metaFeatIds,
          sys,
          getSlaCalendarDay(state)
        );
        if (!metaCheck.valid) {
          return {
            allowed: false,
            headText: metaCheck.shortLabel ?? 'Invalid Meta-SLA',
            reason: metaCheck.reason ?? `Cannot apply Meta-SLA feats to ${spellDef.name}.`
          };
        }
        const actionCost = normalizeSpellCastingTimeToActionCost(metaCheck.actionOverride ?? spellDef.castingTime);
        const res = consumeActionCostFromBudget(budget, actionCost);
        return res.allowed
          ? { allowed: true }
          : {
              allowed: false,
              headText: res.shortLabel,
              reason: `${spellDef.name} (SLA): Required ${actionCost} action is unavailable.`
            };
      }
      const parsedPsionic = parsePsionicEffectId(intent.effectId);
      if (parsedPsionic) {
        const powerDef = getDnD35SystemContent(state.campaign)?.psionicPowers?.[parsedPsionic.powerId];
        if (!powerDef) {
          return {
            allowed: false,
            headText: 'Unknown Power',
            reason: `Unknown psionic power "${parsedPsionic.powerId}".`
          };
        }
        const dndData = getDnD35EntityData(state, intent.entityId);
        const isPla = parsedPsionic.mode === 'pla';
        const scaled = resolvePsionicPowerScale(dndData, powerDef, {
          isPsiLikeAbility: isPla,
          ...(parsedPsionic.explicitAugmentPp !== undefined
            ? { requestedAugmentPp: parsedPsionic.explicitAugmentPp }
            : {})
        });
        if (scaled.exceedsManifesterCap) {
          return {
            allowed: false,
            headText: 'Exceeds ML Cap',
            reason: `${powerDef.name}: Total expenditure (${powerDef.basePpCost + (parsedPsionic.explicitAugmentPp ?? 0)} PP) exceeds Manifester Level cap (${scaled.manifesterLevel}).`
          };
        }
        const poolComp = getComponent(state, intent.entityId, ComponentType.ResourcePool) as
          ResourcePoolComponent | undefined;
        const poolId = isPla
          ? `${DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix}${powerDef.id}`
          : DND35E_PSIONICS_KEY.PowerPointsPoolId;
        const chargeCost = isPla ? 1 : scaled.ppSpentFromPool;
        const currentPool = poolComp?.pools[poolId]?.current ?? 0;
        if (currentPool < chargeCost) {
          return {
            allowed: false,
            headText: isPla ? '0 Uses' : 'No Power Points',
            reason: isPla
              ? `${powerDef.name}: No daily Psi-Like Ability uses remaining.`
              : `${powerDef.name}: Insufficient Power Points (requires ${chargeCost} PP, have ${currentPool}).`
          };
        }
        const res = consumeActionCostFromBudget(budget, powerDef.manifestingTime);
        return res.allowed
          ? { allowed: true }
          : {
              allowed: false,
              headText: res.shortLabel,
              reason: `${powerDef.name}: Required ${powerDef.manifestingTime} action is unavailable.`
            };
      }
      if (intent.effectId.startsWith(DND35E_MANEUVER_KEY.EffectPrefixManeuver)) {
        const mId = intent.effectId.slice(DND35E_MANEUVER_KEY.EffectPrefixManeuver.length);
        const mDef = getDnD35SystemContent(state.campaign)?.maneuvers?.[mId];
        if (!mDef) return { allowed: true };
        const res = consumeActionCostFromBudget(budget, mDef.actionCost);
        return res.allowed
          ? { allowed: true }
          : {
              allowed: false,
              headText: res.shortLabel,
              reason: `Cannot initiate ${mDef.name}: requires a ${mDef.actionCost} action.`
            };
      }
      if (intent.effectId === 'harrier_harry') {
        const res = consumeActionCostFromBudget(budget, 'swift');
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      if (intent.effectId === 'channel_spell' || intent.effectId.startsWith('channel_spell:')) {
        const res = consumeActionCostFromBudget(budget, 'move');
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      if (intent.effectId.startsWith(DND35E_SPELL_KEY.EffectPrefixSpellAbility)) {
        const rest = intent.effectId.slice(DND35E_SPELL_KEY.EffectPrefixSpellAbility.length);
        const sep = rest.indexOf(':');
        if (sep <= 0 || sep >= rest.length - 1) {
          return { allowed: false, headText: 'Cannot Use', reason: 'Invalid spell ability identifier.' };
        }
        const spellId = rest.slice(0, sep);
        const abilityId = rest.slice(sep + 1);
        const statusComp = getComponent(state, intent.entityId, ComponentType.StatusEffects) as
          StatusEffectsComponent | undefined;
        const entry = findActiveSpellAbilityEntry(
          statusComp,
          getDnD35SystemContent(state.campaign) ?? undefined,
          spellId,
          abilityId
        );
        if (!entry?.ability.rangedTouchRay) {
          return {
            allowed: false,
            headText: 'Cannot Use',
            reason: 'Active spell ray ability is no longer available.'
          };
        }
        const res = consumeActionCostFromBudget(budget, entry.ability.actionCost);
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      const poolId = intent.effectId.startsWith(CONSOLE_EFFECT_ID_PREFIX.Pool)
        ? intent.effectId.slice(CONSOLE_EFFECT_ID_PREFIX.Pool.length)
        : undefined;
      const poolComp = poolId
        ? (getComponent(state, intent.entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined)
        : undefined;
      const actionCost = poolId
        ? resolveEffectivePoolActionCost(
            state,
            intent.entityId,
            poolId,
            poolComp?.pools[poolId],
            getDnD35SystemContent(state.campaign)
          ).actionCost
        : intent.effectId.startsWith('shapeshift')
          ? 'swift'
          : 'standard';
      if (actionCost === 'full_round') {
        const canFullRound =
          budget.standardRemaining >= 1 && budget.moveRemaining >= 1 && budget.distanceMovedThisRoundFt === 0;
        return canFullRound
          ? { allowed: true }
          : {
              allowed: false,
              headText: 'No Full-Round Action',
              reason: 'Requires a Full-Round action (both Standard and Move actions available and 0 ft moved).'
            };
      }
      if (
        actionCost === 'standard' &&
        state.targetingMode?.active &&
        (state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbManifestPower ||
          state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbActivatePla) &&
        state.targetingMode.context.spellId
      ) {
        const powerDef = getDnD35SystemContent(state.campaign)?.psionicPowers?.[state.targetingMode.context.spellId];
        const pRes = consumeActionCostFromBudget(budget, powerDef?.manifestingTime ?? 'standard');
        return pRes.allowed ? { allowed: true } : { allowed: false, headText: pRes.shortLabel, reason: pRes.reason };
      }
      const res = consumeActionCostFromBudget(budget, actionCost);
      return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
    }
    case IntentType.MeleeAttack: {
      if (
        state.targetingMode?.active &&
        state.targetingMode.context?.verb === DND35E_SLA_KEY.VerbActivateSla &&
        state.targetingMode.context.spellId
      ) {
        const sys = getDnD35SystemContent(state.campaign) ?? undefined;
        const spellDef = sys?.spells?.[state.targetingMode.context.spellId];
        const dndData = getDnD35EntityData(state, intent.entityId);
        const slaEntry = collectActorSpellLikeAbilities(dndData, sys).find(
          (e) => e.spellId === state.targetingMode?.context?.spellId
        );
        const slaCl = slaEntry ? resolveSlaCasterLevel(slaEntry, dndData) : 1;
        const metaCheck = spellDef
          ? validateMetaSlaApplication(
              dndData,
              spellDef,
              slaCl,
              state.targetingMode.context.metamagicFeatIds ?? [],
              sys,
              getSlaCalendarDay(state)
            )
          : undefined;
        const sRes = consumeActionCostFromBudget(
          budget,
          normalizeSpellCastingTimeToActionCost(metaCheck?.actionOverride ?? spellDef?.castingTime)
        );
        return sRes.allowed ? { allowed: true } : { allowed: false, headText: sRes.shortLabel, reason: sRes.reason };
      }
      if (
        state.targetingMode?.active &&
        (state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbManifestPower ||
          state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbActivatePla) &&
        state.targetingMode.context.spellId
      ) {
        const powerDef = getDnD35SystemContent(state.campaign)?.psionicPowers?.[state.targetingMode.context.spellId];
        const pRes = consumeActionCostFromBudget(budget, powerDef?.manifestingTime ?? 'standard');
        return pRes.allowed ? { allowed: true } : { allowed: false, headText: pRes.shortLabel, reason: pRes.reason };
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
      if (
        state.targetingMode?.active &&
        (state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbManifestPower ||
          state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbActivatePla) &&
        state.targetingMode.context.spellId
      ) {
        const powerDef = getDnD35SystemContent(state.campaign)?.psionicPowers?.[state.targetingMode.context.spellId];
        const pRes = consumeActionCostFromBudget(budget, powerDef?.manifestingTime ?? 'standard');
        return pRes.allowed ? { allowed: true } : { allowed: false, headText: pRes.shortLabel, reason: pRes.reason };
      }
      const res = consumeStandardActionFromBudget(budget);
      return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
    }
    case IntentType.FireAimed: {
      if (
        state.targetingMode?.active &&
        (state.targetingMode.context?.verb === DND35E_REACTION_KEY.VerbImmediateEvadeTeleport ||
          state.targetingMode.context?.verb === 'order_harry')
      ) {
        const res = consumeActionCostFromBudget(budget, 'swift');
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      if (state.targetingMode?.active && state.targetingMode.context?.verb === 'channel_spell') {
        const res = consumeActionCostFromBudget(budget, 'move');
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      if (state.targetingMode?.active && state.targetingMode.context?.verb === 'charge') {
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
      if (state.targetingMode?.active && state.targetingMode.context?.verb === 'initiate_maneuver') {
        const mId = state.targetingMode.context.convertedSpellId;
        const mDef = mId ? getDnD35SystemContent(state.campaign)?.maneuvers?.[mId] : undefined;
        const mCost = mDef?.actionCost ?? 'standard';
        const res = consumeActionCostFromBudget(budget, mCost);
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      if (
        state.targetingMode?.active &&
        state.targetingMode.context?.verb === DND35E_INCARNUM_KEY.VerbSoulmeldTeleport &&
        state.targetingMode.context.spellId
      ) {
        const meldDef = getDnD35SystemContent(state.campaign)?.soulmelds?.[state.targetingMode.context.spellId];
        const pointComp = getComponent(state, intent.entityId, ComponentType.PointAllocation) as
          PointAllocationComponent | undefined;
        const resolvedTp = meldDef
          ? resolveSoulmeldTeleportProfile(getDnD35EntityData(state, intent.entityId), pointComp, meldDef)
          : undefined;
        if (!resolvedTp) {
          return {
            allowed: false,
            headText: 'Cannot Activate',
            reason: 'Soulmeld teleportation profile is not active.'
          };
        }
        const res = consumeActionCostFromBudget(budget, resolvedTp.actionCost);
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      if (
        state.targetingMode?.active &&
        (state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbManifestPower ||
          state.targetingMode.context?.verb === DND35E_PSIONICS_KEY.VerbActivatePla) &&
        state.targetingMode.context.spellId
      ) {
        const powerDef = getDnD35SystemContent(state.campaign)?.psionicPowers?.[state.targetingMode.context.spellId];
        const pRes = consumeActionCostFromBudget(budget, powerDef?.manifestingTime ?? 'standard');
        return pRes.allowed ? { allowed: true } : { allowed: false, headText: pRes.shortLabel, reason: pRes.reason };
      }
      if (
        state.targetingMode?.active &&
        state.targetingMode.context?.verb === DND35E_SPELL_KEY.VerbSpellRayAttack &&
        state.targetingMode.context.spellId &&
        state.targetingMode.context.slotId
      ) {
        const statusComp = getComponent(state, intent.entityId, ComponentType.StatusEffects) as
          StatusEffectsComponent | undefined;
        const entry = findActiveSpellAbilityEntry(
          statusComp,
          getDnD35SystemContent(state.campaign) ?? undefined,
          state.targetingMode.context.spellId,
          state.targetingMode.context.slotId
        );
        const res = consumeActionCostFromBudget(budget, entry?.ability.actionCost ?? 'standard');
        return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
      }
      const res = consumeStandardActionFromBudget(budget);
      return res.allowed ? { allowed: true } : { allowed: false, headText: res.shortLabel, reason: res.reason };
    }
    case IntentType.EquipItem: {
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
    case IntentType.DebugFastForwardSchemes:
    case IntentType.DebugPromote:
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
