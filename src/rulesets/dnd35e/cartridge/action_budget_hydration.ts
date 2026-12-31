/**
 * @file Leaf Cartridge helpers for D&D 3.5e round action-budget hydration, on-turn detection,
 * quick-draw container checks, and tactical land speed resolution. Extracted from `dnd35e_turn_budget.ts`
 * so combat/magic resolvers and `UseAbility` handlers remain strictly acyclic (`lint:arch`).
 */

import { DEFAULT_ACTOR_TURN_DURATION } from '../../../constants/scheduler.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { isEquipmentSlotBlocked } from '../../../systems/inventory/equipment_slots.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { resolveStatusMovementSpeedMultiplier } from '../../../systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PropertyOverlayComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { createRoundActionBudget, takeFiveFootStep } from '../action_economy.ts';
import { evaluateVitalityStatus } from '../combat/damage_vitality.ts';
import {
  DND35E_ARMOR_TAG,
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_LOAD_TAG,
  DND35E_RULE_KEY,
  DND35E_STAT_TARGET,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { classifyDnD35eItemRole } from '../equipment/item_role.ts';
import { computeHasteCappedSpeedBonus } from '../modifiers/dag_helpers.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { computeTacticalLandSpeedWithArmor } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ActionBudget, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35RuleOverrideEntry } from '../types/dnd35e_system.types.ts';
import { evaluateDnD35eEntityDAG, isDnD35ActorImmuneToFlatFooted } from './dnd35e_dag_adapter.ts';

/** Standard full round energy cost (`100` = 6.0s in RTwP). */
export const FULL_ROUND_ENERGY_COST = DEFAULT_ACTOR_TURN_DURATION;

/** Baseline D&D 3.5e land speed in feet (`30 ft` = `6` five-foot squares per Move action). */
const BASELINE_LAND_SPEED_FT = 30;

/** Overloaded tactical speed (`5 ft` stagger) when carrying more than Heavy Load maximum. */
const OVERLOADED_TACTICAL_SPEED_FT = 5;

/** Declarative tag identifying quick-draw belt/bandoleer containers (`bandoleer`, `potion_belt`). */
const QUICK_DRAW_CONTAINER_TAG = 'quick_draw_container';

/**
 * Canonical SPOC check for whether `entityId` is currently executing its own active turn
 * (governing D&D 3.5e on-turn swift vs off-turn immediate action consumption).
 */
export function isEntityCurrentlyOnTurn(state: Readonly<GameState>, entityId: EntityId): boolean {
  return state.activeTurnEntityId === entityId;
}

/**
 * Checks whether an actor currently has at least one equipped item carrying the declarative
 * `'quick_draw_container'` tag (`bandoleer`, `potion_belt`, `masterwork_bandoleer`, `masterwork_potion_belt`).
 */
export function hasEquippedQuickDrawContainer(state: GameState, entityId: EntityId): boolean {
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equipment) return false;
  const registry = getDnD35ItemsRegistry(state.campaign);
  for (const slot of equipment.slots) {
    if (slot.equippedItem === null || slot.suppressed === true || isEquipmentSlotBlocked(slot)) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const rawDef = registry[itemComp.itemId];
    if (!rawDef) continue;
    const itemDef = resolveEffectiveItemDefinition(rawDef, registry, itemComp);
    if ((itemDef.tags ?? []).includes(QUICK_DRAW_CONTAINER_TAG)) {
      return true;
    }
  }
  return false;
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
        {
          suppressDeathThreshold,
          hasDiehard,
          consciousWhileStableNegativeHp: dndData.consciousWhileStableNegativeHp
        }
      )
    : { status: 'healthy' as const };

  const dexMod =
    dag?.dagResult.effectiveAbilityModifiers.dex ?? Math.floor(((dndData.abilityScores?.dex?.base ?? 10) - 10) / 2);
  const selfTags = dag?.selfTags ?? [];
  const mods = dag?.statModifiers ?? dndData.statModifiers ?? [];
  const conditions = dndData.conditions ?? [];

  const ruleOverrides = dag?.ruleOverrides ?? [];
  const hasReflexes = ruleOverrides.some(
    (r) =>
      (r.ruleKey === DND35E_RULE_KEY.BonusAooFromDex || r.ruleKey === DND35E_RULE_KEY.AooWhileFlatFooted) &&
      r.value === true
  );
  const neverFlatFooted = isDnD35ActorImmuneToFlatFooted({ ruleOverrides, selfTags });
  const isFlatFooted =
    !neverFlatFooted && (conditions.includes('flat_footed') || selfTags.includes('condition:flat_footed'));
  const isNauseated = conditions.includes('nauseated') || selfTags.includes('condition:nauseated');
  const singleActionOnly =
    dndData.singleActionsOnly === true ||
    conditions.includes('staggered') ||
    selfTags.includes('single_actions_only') ||
    selfTags.includes(DND35E_TRAIT_TAG.SingleActionsOnly) ||
    selfTags.includes('condition:staggered') ||
    ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.StaggeredToSingleAction && r.value === true) ||
    vitality.status === 'staggered' ||
    vitality.status === 'disabled';

  const unlimitedAoO = ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.UnlimitedAoO && r.value === true);
  const suppressMoveAction = ruleOverrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.SuppressMoveAction && r.value === true
  );
  const suppressStandardAction = ruleOverrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.SuppressStandardAction && r.value === true
  );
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
    extraAoO: sumExtraActionModifier(mods, 'extra_aoo', selfTags),
    unlimitedAoO,
    suppressMoveAction,
    suppressStandardAction
  });
}

/** Computes an actor's effective tactical land speed in feet after armor/encumbrance and speed bonuses. */
export function computeActorTacticalLandSpeedFt(
  state: GameState,
  entityId: EntityId,
  baseLandSpeedFt: number | undefined
): number {
  const overlay = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  const dagEval = evaluateDnD35eEntityDAG(state, entityId);
  const selfTags = dagEval?.selfTags ?? [];
  if (selfTags.includes(DND35E_LOAD_TAG.Overloaded)) {
    return OVERLOADED_TACTICAL_SPEED_FT;
  }
  const effectiveLandFt = overlay?.movementModesOverride?.land ?? baseLandSpeedFt ?? BASELINE_LAND_SPEED_FT;
  const ruleOverrides = dagEval?.ruleOverrides ?? [];
  const hasHalveRuleOverride = ruleOverrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.HalveMovementSpeed && r.value === true
  );
  // Resolve additive speed modifiers directly against tactical land speed (with Haste 2x cap)
  // so armor reduction and combined multiplicative speed factors apply once in RAW order.
  const statusSpeedMultiplier = resolveStatusMovementSpeedMultiplier(state, entityId);
  const speedBreakdown = resolveTypedModifiersWithBreakdown(
    (dagEval?.statModifiers ?? []).filter(
      (m) =>
        m.targetStat === 'speed' ||
        m.targetStat === 'land_speed' ||
        m.targetStat === 'speed:land' ||
        m.targetStat === DND35E_STAT_TARGET.SpeedAll
    ),
    { selfTags }
  );
  const hasteActive = selfTags.includes(DND35E_COMBAT_EFFECT_TAG.HasteActive);
  const speedBonusFt = computeHasteCappedSpeedBonus(effectiveLandFt, speedBreakdown, hasteActive);
  const unadjustedSpeedFt = Math.max(0, effectiveLandFt + speedBonusFt);
  const ignoreMediumArmorSpeedPenalty = ruleOverrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.IgnoreMediumArmorSpeedPenalty && r.value === true
  );
  const isMediumOrHeavyArmor =
    (selfTags.includes(DND35E_ARMOR_TAG.Medium) && !ignoreMediumArmorSpeedPenalty) ||
    selfTags.includes(DND35E_ARMOR_TAG.Heavy) ||
    selfTags.includes(DND35E_LOAD_TAG.Medium) ||
    selfTags.includes(DND35E_LOAD_TAG.Heavy);
  const hasUnencumberedSpeedTrait = selfTags.includes(DND35E_TRAIT_TAG.UnencumberedSpeed);
  const armorAdjustedFt = computeTacticalLandSpeedWithArmor(
    unadjustedSpeedFt,
    isMediumOrHeavyArmor,
    hasUnencumberedSpeedTrait
  );
  const isSlowedHalfSpeed = selfTags.includes('condition:slowed') || hasHalveRuleOverride;
  const effectiveSpeedMultiplier = (isSlowedHalfSpeed ? 0.5 : 1) * statusSpeedMultiplier;
  const speedAfterSlowFt =
    effectiveSpeedMultiplier !== 1
      ? Math.max(
          FEET_PER_GRID_SQUARE,
          Math.floor((armorAdjustedFt * effectiveSpeedMultiplier) / FEET_PER_GRID_SQUARE) * FEET_PER_GRID_SQUARE
        )
      : armorAdjustedFt;
  const stealthDoctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (stealthDoctrine?.stealth?.isStealthed === true && stealthDoctrine.stealth.fastStealth !== true) {
    return Math.max(
      FEET_PER_GRID_SQUARE,
      Math.floor(speedAfterSlowFt / 2 / FEET_PER_GRID_SQUARE) * FEET_PER_GRID_SQUARE
    );
  }
  return speedAfterSlowFt;
}

/** Standard Run speed multiplier without the Run feat (`4x` normal, `3x` in heavy armor/load). */
const BASE_RUN_SPEED_MULTIPLIER = 4;
const BASE_HEAVY_RUN_SPEED_MULTIPLIER = 3;
/** Run feat speed multiplier (`5x` normal, `4x` in heavy armor/load). */
const FEAT_RUN_SPEED_MULTIPLIER = 5;
const FEAT_HEAVY_RUN_SPEED_MULTIPLIER = 4;

/**
 * Resolves the action cost to draw or equip a weapon (`'free'` when *Quick Draw*
 * `draw_weapon_free_action` is active and the target item is a weapon, else `'move'`).
 */
export function resolveDrawWeaponActionCost(state: GameState, entityId: EntityId, itemIndex?: number): 'free' | 'move' {
  const dag = evaluateDnD35eEntityDAG(state, entityId);
  const hasActorQuickDraw =
    dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.DrawWeaponFreeAction && r.value === true) ?? false;

  if (itemIndex === undefined) {
    return hasActorQuickDraw ? 'free' : 'move';
  }

  const inv = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const itemEntityId = inv?.items[itemIndex];
  if (itemEntityId === undefined) return 'move';
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return 'move';
  const itemsRegistry = getDnD35ItemsRegistry(state.campaign);
  const rawDef = itemsRegistry[itemComp.itemId];
  if (!rawDef) return 'move';
  const itemDef = resolveEffectiveItemDefinition(rawDef, itemsRegistry, itemComp);
  const itemRole = classifyDnD35eItemRole(itemDef);
  const isWeapon = itemRole.isWeapon && !itemRole.isArmorOrShield;
  if (!isWeapon) return 'move';

  if (hasActorQuickDraw) return 'free';

  // Per-item socket Quick Draw (e.g. Crystal of Return) never mutates actor-level ruleOverrides.
  for (const socketId of itemComp.attachedSockets ?? []) {
    const socketComp = getComponent(state, socketId, ComponentType.Item) as ItemComponent | undefined;
    if (!socketComp) continue;
    const socketDef = itemsRegistry[socketComp.itemId];
    if (
      socketDef?.socketDescriptor?.grantsFreeDraw === true ||
      socketDef?.effectBundle?.grantedTags?.includes('crystal:quick_draw') === true
    ) {
      return 'free';
    }
  }
  return 'move';
}

/**
 * Resolves an actor's Run full-round speed multiplier (`5x` or `4x` in heavy armor/load with *Run*;
 * otherwise `4x` or `3x` in heavy armor/load).
 */
export function resolveRunSpeedMultiplier(
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> | undefined,
  selfTags: ReadonlyArray<string>
): number {
  const isHeavy = selfTags.includes(DND35E_ARMOR_TAG.Heavy) || selfTags.includes(DND35E_LOAD_TAG.Heavy);
  const hasRunFeat =
    ruleOverrides?.some(
      (r) =>
        r.ruleKey === DND35E_RULE_KEY.RunSpeedMultiplier &&
        (r.value === true || (typeof r.value === 'number' && r.value >= FEAT_RUN_SPEED_MULTIPLIER))
    ) ?? false;
  if (hasRunFeat) {
    return isHeavy ? FEAT_HEAVY_RUN_SPEED_MULTIPLIER : FEAT_RUN_SPEED_MULTIPLIER;
  }
  return isHeavy ? BASE_HEAVY_RUN_SPEED_MULTIPLIER : BASE_RUN_SPEED_MULTIPLIER;
}

/**
 * Resolves crossbow reload action cost (`'move'` for light/hand crossbow -> `'free'` with *Rapid Reload*;
 * `'full_round'` for heavy crossbow -> `'move'` with *Rapid Reload*) declaratively via `rapid_reload_crossbow`
 * rule-override conditions (`weapon:<crossbowKind>`).
 */
export function resolveCrossbowReloadActionCost(
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> | undefined,
  crossbowKind: 'hand_crossbow' | 'light_crossbow' | 'heavy_crossbow',
  selfTags?: ReadonlyArray<string>
): 'free' | 'move' | 'full_round' {
  const baseCost: 'move' | 'full_round' = crossbowKind === 'heavy_crossbow' ? 'full_round' : 'move';
  const weaponEffectTags = [`weapon:${crossbowKind}`];
  const hasRapidReloadOverride =
    ruleOverrides?.some(
      (r) =>
        r.ruleKey === DND35E_RULE_KEY.RapidReloadCrossbow &&
        r.value === true &&
        (!r.condition || matchesEntityTagCondition(r.condition, undefined, weaponEffectTags, selfTags))
    ) ?? false;
  if (!hasRapidReloadOverride) return baseCost;

  return crossbowKind === 'heavy_crossbow' ? 'move' : 'free';
}

/**
 * Resolves the maximum number of 5-foot steps `actorId` may take in a single round from the live DAG
 * (`1 + extra_five_foot_steps_per_round`, e.g. `2` under *Press the Advantage*; `1` baseline).
 */
export function resolveActorMaxFiveFootStepsPerRound(state: GameState, actorId: EntityId): number {
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const extraSteps = Math.max(
    0,
    resolveTypedModifiersWithBreakdown(
      (dag?.statModifiers ?? []).filter((m) => m.targetStat === DND35E_STAT_TARGET.ExtraFiveFootStepsPerRound),
      { selfTags: dag?.selfTags ?? [] }
    ).total
  );
  return 1 + extraSteps;
}

/**
 * Executes a 5-foot step on `actorId`'s round `DnD35ActionBudget`, automatically honoring
 * `extra_five_foot_steps_per_round` via `resolveActorMaxFiveFootStepsPerRound`.
 */
export function executeActorFiveFootStep(
  state: GameState,
  actorId: EntityId,
  isHamperedOrDifficultTerrain: boolean | number = false
): { readonly state: GameState; readonly allowed: boolean; readonly budget: DnD35ActionBudget } {
  const dndData = getDnD35EntityData(state, actorId);
  const currentBudget = dndData.actionBudget ?? hydrateEntityRoundActionBudget(state, actorId);
  const maxSteps = resolveActorMaxFiveFootStepsPerRound(state, actorId);
  const res = takeFiveFootStep(currentBudget, isHamperedOrDifficultTerrain, maxSteps);
  if (!res.allowed) {
    return { state, allowed: false, budget: currentBudget };
  }
  return {
    state: setDnD35EntityData(state, actorId, { ...dndData, actionBudget: res.budget }),
    allowed: true,
    budget: res.budget
  };
}
