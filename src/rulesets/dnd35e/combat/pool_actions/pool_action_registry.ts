import type { DnD35PoolActionDescriptor } from '../../types/dnd35e_system.types.ts';
import type { PoolActionKind } from '../pool_action_descriptors.ts';
import type {
  PoolActionExecutionContext,
  PoolActionExecutionResult,
  PoolActionUnit,
  PoolActionValidationContext,
  PoolActionValidationResult
} from './pool_action_unit.types.ts';
import {
  animateCorpseZoneUnit,
  aoeAllyBuffUnit,
  aoeRemoveNegativeLevelsTurningUnit,
  armDeclaredRollBonusUnit,
  conSacrificeTouchHealUnit,
  modalAllocationBuffUnit,
  reserveSaveOrConditionUnit,
  selfHealUnit,
  shedNegativeLevelWillUnit,
  spellSlotSacrificeBuffUnit,
  statusBuffUnit,
  wildShapeUnit
} from './pool_units_buffs_healing.ts';
import {
  allyAttackInterceptUnit,
  aoeDamageBurstUnit,
  armSmiteUnit,
  breathWeaponModeUnit,
  immediateEvadeTeleportUnit,
  immediateSelfStatusUnit,
  lethalStabilizeInterceptUnit,
  meleeSaveOrEffectUnit,
  meleeTouchHpThresholdDeathUnit,
  rangedTouchRayUnit,
  rollRerollUnit,
  toggleMetaBreathUnit,
  turnOrRebukeUndeadUnit
} from './pool_units_combat.ts';
import {
  castSlaSpellUnit,
  essentiaCapacityOverrideUnit,
  gainPsionicFocusUnit,
  manifestWeaponActionUnit,
  modifyTaintUnit,
  opposedSocialAttackUnit,
  performRitualUnit,
  proximitySenseSweepUnit,
  rebindChakraSoulmeldUnit,
  recoverSingleManeuverUnit,
  reshapeSoulmeldUnit,
  senseOverlayUnit
} from './pool_units_subsystems.ts';

import {
  createTerrainPillarUnit,
  expendManeuverActionUnit,
  grantExtraActionUnit,
  immediateExtraTurnUnit,
  immolationNovaUnit,
  phasedTouchAbilityUnit,
  reactiveWardChargeUnit,
  stanceSubsumptionUnit,
  temporaryManeuverOrEnemyTrainingUnit
} from './pool_units_tob_prc.ts';

/** Exhaustive typed registry mapping all `PoolAction['kind']` values to their self-contained polymorphic unit. */
export const POOL_ACTION_UNITS: { readonly [K in PoolActionKind]: PoolActionUnit<K> } = {
  turn_or_rebuke_undead: turnOrRebukeUndeadUnit,
  aoe_damage_burst: aoeDamageBurstUnit,
  aoe_ally_buff: aoeAllyBuffUnit,
  self_heal: selfHealUnit,
  arm_smite: armSmiteUnit,
  spell_slot_sacrifice_buff: spellSlotSacrificeBuffUnit,
  modal_allocation_buff: modalAllocationBuffUnit,
  status_buff: statusBuffUnit,
  shed_negative_level_will: shedNegativeLevelWillUnit,
  aoe_remove_negative_levels_turning: aoeRemoveNegativeLevelsTurningUnit,
  roll_reroll: rollRerollUnit,
  arm_declared_roll_bonus: armDeclaredRollBonusUnit,
  wild_shape: wildShapeUnit,
  animate_corpse_zone: animateCorpseZoneUnit,
  reserve_save_or_condition: reserveSaveOrConditionUnit,
  immediate_self_status: immediateSelfStatusUnit,
  immediate_evade_teleport: immediateEvadeTeleportUnit,
  ranged_touch_ray: rangedTouchRayUnit,
  con_sacrifice_touch_heal: conSacrificeTouchHealUnit,
  breath_weapon_mode: breathWeaponModeUnit,
  toggle_meta_breath: toggleMetaBreathUnit,
  opposed_social_attack: opposedSocialAttackUnit,
  sense_overlay: senseOverlayUnit,
  proximity_sense_sweep: proximitySenseSweepUnit,
  modify_taint: modifyTaintUnit,
  essentia_capacity_override: essentiaCapacityOverrideUnit,
  rebind_chakra_soulmeld: rebindChakraSoulmeldUnit,
  manifest_weapon_action: manifestWeaponActionUnit,
  reshape_soulmeld: reshapeSoulmeldUnit,
  perform_ritual: performRitualUnit,
  gain_psionic_focus: gainPsionicFocusUnit,
  recover_single_maneuver: recoverSingleManeuverUnit,
  melee_touch_hp_threshold_death: meleeTouchHpThresholdDeathUnit,
  cast_sla_spell: castSlaSpellUnit,
  melee_save_or_effect: meleeSaveOrEffectUnit,
  ally_attack_intercept: allyAttackInterceptUnit,
  lethal_stabilize_intercept: lethalStabilizeInterceptUnit,
  stance_subsumption: stanceSubsumptionUnit,
  expend_maneuver_action: expendManeuverActionUnit,
  grant_extra_action: grantExtraActionUnit,
  phased_touch_ability: phasedTouchAbilityUnit,
  reactive_ward_charge: reactiveWardChargeUnit,
  temporary_maneuver_or_enemy_training: temporaryManeuverOrEnemyTrainingUnit,
  immolation_nova: immolationNovaUnit,
  immediate_extra_turn: immediateExtraTurnUnit,
  create_terrain_pillar: createTerrainPillarUnit
};

/**
 * Dispatches validation for a declarative pool action through its registered polymorphic unit.
 */
export function validatePoolActionUnit(ctx: PoolActionValidationContext): PoolActionValidationResult {
  const unit = POOL_ACTION_UNITS[ctx.action.kind] as unknown as PoolActionUnit<DnD35PoolActionDescriptor['kind']>;
  if (!unit.validate) return { ok: true };
  return unit.validate(ctx);
}

/**
 * Dispatches execution for a declarative pool action through its registered polymorphic unit.
 */
export function executePoolActionUnit(ctx: PoolActionExecutionContext): PoolActionExecutionResult {
  const unit = POOL_ACTION_UNITS[ctx.action.kind] as unknown as PoolActionUnit<DnD35PoolActionDescriptor['kind']>;
  return unit.execute(ctx);
}
