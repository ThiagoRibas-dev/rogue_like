/**
 * @file Leaf Cartridge helpers for D&D 3.5e round action-budget hydration, on-turn detection,
 * quick-draw container checks, and tactical land speed resolution. Extracted from `dnd35e_turn_budget.ts`
 * so combat/magic resolvers and `UseAbility` handlers remain strictly acyclic (`lint:arch`).
 */

import { DEFAULT_ACTOR_TURN_DURATION } from '../../../constants/scheduler.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { isEquipmentSlotBlocked } from '../../../systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type PropertyOverlayComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { createRoundActionBudget } from '../action_economy.ts';
import { evaluateVitalityStatus } from '../combat/damage_vitality.ts';
import {
  DND35E_ARMOR_TAG,
  DND35E_LOAD_TAG,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { computeTacticalLandSpeedWithArmor } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ActionBudget, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35ItemDefinition } from '../types/dnd35e_system.types.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';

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

  const unlimitedAoO = ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.UnlimitedAoO && r.value === true);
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
    unlimitedAoO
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
  const ignoreMediumArmorSpeedPenalty =
    dagEval?.ruleOverrides?.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.IgnoreMediumArmorSpeedPenalty && r.value === true
    ) ?? false;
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
  const stealthDoctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (stealthDoctrine?.stealth?.isStealthed === true && stealthDoctrine.stealth.fastStealth !== true) {
    return Math.max(
      FEET_PER_GRID_SQUARE,
      Math.floor(armorAdjustedFt / 2 / FEET_PER_GRID_SQUARE) * FEET_PER_GRID_SQUARE
    );
  }
  return armorAdjustedFt;
}
