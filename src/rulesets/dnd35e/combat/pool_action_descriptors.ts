import type { ResourcePoolEntry } from '../../../types/components.types.ts';
import type { DnD35PoolActionDescriptor } from '../types/dnd35e_system.types.ts';

/** Canonical union of all declarative resource-pool action kinds. */
export type PoolActionKind = DnD35PoolActionDescriptor['kind'];

/** Surface category governing how a resource-pool ability appears and activates. */
export type PoolActionActivationSurface = 'active' | 'passive_reaction' | 'toggle';

/** Reaction family tags used by immediate/interception/reroll discovery hooks. */
export type PoolActionReactionFamily =
  | 'immediate_self_status'
  | 'immediate_evade_teleport'
  | 'ally_attack_intercept'
  | 'lethal_stabilize_intercept'
  | 'roll_reroll';

/** Alternate fuel pool specification extracted from a pool action descriptor. */
export interface PoolActionFuelSpec {
  readonly fuelPoolTag?: string;
  readonly fuelPoolCost?: number;
}

/** Targeting metadata projected for UI hotbar and targeting handlers. */
export interface PoolActionTargetingMeta {
  readonly requiresTargetKind?: 'ally' | 'enemy';
  readonly rangeFt?: number;
}

/**
 * Pure metadata descriptor for a single `PoolAction['kind']`.
 * Allows ledger hydration, hotbar projection, reaction discovery, and tactical handlers
 * to query pool capabilities without scattering `poolAction.kind === ...` checks.
 */
export interface PoolActionDescriptor<K extends PoolActionKind = PoolActionKind> {
  readonly kind: K;
  readonly activationSurface: PoolActionActivationSurface;
  readonly reactionFamily?: PoolActionReactionFamily;
  readonly isSmiteAction?: true;
  readonly hasCooldown?: true;
  readonly isMetaBreathToggle?: true;
  readonly isUnlimitedUsesInLedger: (action: Extract<DnD35PoolActionDescriptor, { readonly kind: K }>) => boolean;
  readonly isUnlimitedUsesAtRuntime: (action: Extract<DnD35PoolActionDescriptor, { readonly kind: K }>) => boolean;
  readonly resolveFuelSpec: (
    action: Extract<DnD35PoolActionDescriptor, { readonly kind: K }>,
    entry?: Pick<ResourcePoolEntry, 'fuelPoolTag' | 'fuelPoolCost'>
  ) => PoolActionFuelSpec;
  readonly resolveTargeting: (
    action: Extract<DnD35PoolActionDescriptor, { readonly kind: K }>
  ) => PoolActionTargetingMeta;
}

const NO_TARGETING: PoolActionTargetingMeta = {};

function makeDefaultDescriptor<K extends PoolActionKind>(
  kind: K,
  overrides?: Partial<PoolActionDescriptor<K>>
): PoolActionDescriptor<K> {
  return {
    kind,
    activationSurface: 'active',
    isUnlimitedUsesInLedger: () => false,
    isUnlimitedUsesAtRuntime: () => false,
    resolveFuelSpec: (_action, entry) => ({
      ...(entry?.fuelPoolTag !== undefined ? { fuelPoolTag: entry.fuelPoolTag } : {}),
      ...(entry?.fuelPoolCost !== undefined ? { fuelPoolCost: entry.fuelPoolCost } : {})
    }),
    resolveTargeting: () => NO_TARGETING,
    ...overrides
  };
}

function resolveAllyTargeting(
  targetMode: 'self' | 'chosen_ally' | 'self_or_chosen_ally' | 'chosen_enemy',
  rangeFt: number
): PoolActionTargetingMeta {
  if (targetMode === 'chosen_enemy') {
    return { requiresTargetKind: 'enemy', rangeFt };
  }
  const needsAlly = targetMode === 'chosen_ally' || targetMode === 'self_or_chosen_ally';
  return needsAlly ? { requiresTargetKind: 'ally', rangeFt } : { rangeFt };
}

/** Exhaustive metadata registry covering all 36 `DnD35PoolActionDescriptor['kind']` values. */
export const POOL_ACTION_DESCRIPTORS: { readonly [K in PoolActionKind]: PoolActionDescriptor<K> } = {
  turn_or_rebuke_undead: makeDefaultDescriptor('turn_or_rebuke_undead'),
  aoe_damage_burst: makeDefaultDescriptor('aoe_damage_burst'),
  aoe_ally_buff: makeDefaultDescriptor('aoe_ally_buff'),
  self_heal: makeDefaultDescriptor('self_heal'),
  arm_smite: makeDefaultDescriptor('arm_smite', {
    isSmiteAction: true,
    resolveFuelSpec: (action) => ({
      ...(action.smiteProfile.alternatePoolTag !== undefined
        ? { fuelPoolTag: action.smiteProfile.alternatePoolTag }
        : {}),
      fuelPoolCost: action.smiteProfile.alternatePoolCost
    })
  }),
  spell_slot_sacrifice_buff: makeDefaultDescriptor('spell_slot_sacrifice_buff', {
    isUnlimitedUsesInLedger: () => true,
    isUnlimitedUsesAtRuntime: () => true
  }),
  modal_allocation_buff: makeDefaultDescriptor('modal_allocation_buff', {
    resolveFuelSpec: (action, entry) => {
      const tag = action.extraUsePoolTag ?? entry?.fuelPoolTag;
      const cost = action.extraUsePoolCost ?? entry?.fuelPoolCost ?? 3;
      return {
        ...(tag !== undefined ? { fuelPoolTag: tag } : {}),
        fuelPoolCost: cost
      };
    }
  }),
  status_buff: makeDefaultDescriptor('status_buff', {
    resolveFuelSpec: (action, entry) => {
      const tag = action.alternatePoolTag ?? entry?.fuelPoolTag;
      const cost = action.alternatePoolCost ?? entry?.fuelPoolCost ?? 1;
      return {
        ...(tag !== undefined ? { fuelPoolTag: tag } : {}),
        fuelPoolCost: cost
      };
    },
    resolveTargeting: (action) => resolveAllyTargeting(action.targetMode, action.rangeFt)
  }),
  shed_negative_level_will: makeDefaultDescriptor('shed_negative_level_will', {
    isUnlimitedUsesInLedger: () => true,
    isUnlimitedUsesAtRuntime: () => true
  }),
  aoe_remove_negative_levels_turning: makeDefaultDescriptor('aoe_remove_negative_levels_turning', {
    resolveFuelSpec: (action, entry) => {
      const tag = action.alternatePoolTag ?? entry?.fuelPoolTag;
      const cost = action.alternatePoolCost ?? entry?.fuelPoolCost ?? 1;
      return {
        ...(tag !== undefined ? { fuelPoolTag: tag } : {}),
        fuelPoolCost: cost
      };
    }
  }),
  roll_reroll: makeDefaultDescriptor('roll_reroll', {
    activationSurface: 'passive_reaction',
    reactionFamily: 'roll_reroll'
  }),
  arm_declared_roll_bonus: makeDefaultDescriptor('arm_declared_roll_bonus', {
    resolveTargeting: (action) => resolveAllyTargeting(action.targetMode, action.rangeFt)
  }),
  wild_shape: makeDefaultDescriptor('wild_shape'),
  animate_corpse_zone: makeDefaultDescriptor('animate_corpse_zone', {
    resolveFuelSpec: (action, entry) => {
      const tag = action.alternatePoolTag ?? entry?.fuelPoolTag;
      const cost = action.alternatePoolCost ?? entry?.fuelPoolCost ?? 1;
      return {
        ...(tag !== undefined ? { fuelPoolTag: tag } : {}),
        fuelPoolCost: cost
      };
    }
  }),
  reserve_save_or_condition: makeDefaultDescriptor('reserve_save_or_condition', {
    isUnlimitedUsesInLedger: () => true,
    isUnlimitedUsesAtRuntime: () => true,
    resolveTargeting: (action) => ({ requiresTargetKind: 'enemy', rangeFt: action.rangeFt })
  }),
  immediate_self_status: makeDefaultDescriptor('immediate_self_status', {
    activationSurface: 'passive_reaction',
    reactionFamily: 'immediate_self_status'
  }),
  immediate_evade_teleport: makeDefaultDescriptor('immediate_evade_teleport', {
    activationSurface: 'passive_reaction',
    reactionFamily: 'immediate_evade_teleport'
  }),
  ranged_touch_ray: makeDefaultDescriptor('ranged_touch_ray'),
  con_sacrifice_touch_heal: makeDefaultDescriptor('con_sacrifice_touch_heal'),
  breath_weapon_mode: makeDefaultDescriptor('breath_weapon_mode', {
    hasCooldown: true
  }),
  toggle_meta_breath: makeDefaultDescriptor('toggle_meta_breath', {
    activationSurface: 'toggle',
    isMetaBreathToggle: true,
    isUnlimitedUsesInLedger: () => true,
    isUnlimitedUsesAtRuntime: () => true
  }),
  opposed_social_attack: makeDefaultDescriptor('opposed_social_attack'),
  sense_overlay: makeDefaultDescriptor('sense_overlay'),
  proximity_sense_sweep: makeDefaultDescriptor('proximity_sense_sweep'),
  modify_taint: makeDefaultDescriptor('modify_taint'),
  essentia_capacity_override: makeDefaultDescriptor('essentia_capacity_override'),
  rebind_chakra_soulmeld: makeDefaultDescriptor('rebind_chakra_soulmeld'),
  manifest_weapon_action: makeDefaultDescriptor('manifest_weapon_action'),
  reshape_soulmeld: makeDefaultDescriptor('reshape_soulmeld'),
  perform_ritual: makeDefaultDescriptor('perform_ritual'),
  gain_psionic_focus: makeDefaultDescriptor('gain_psionic_focus'),
  recover_single_maneuver: makeDefaultDescriptor('recover_single_maneuver'),
  melee_touch_hp_threshold_death: makeDefaultDescriptor('melee_touch_hp_threshold_death'),
  cast_sla_spell: makeDefaultDescriptor('cast_sla_spell'),
  melee_save_or_effect: makeDefaultDescriptor('melee_save_or_effect'),
  ally_attack_intercept: makeDefaultDescriptor('ally_attack_intercept', {
    activationSurface: 'passive_reaction',
    reactionFamily: 'ally_attack_intercept'
  }),
  lethal_stabilize_intercept: makeDefaultDescriptor('lethal_stabilize_intercept', {
    activationSurface: 'passive_reaction',
    reactionFamily: 'lethal_stabilize_intercept'
  }),
  stance_subsumption: makeDefaultDescriptor('stance_subsumption', {
    activationSurface: 'toggle',
    isUnlimitedUsesInLedger: () => true,
    isUnlimitedUsesAtRuntime: () => true
  }),
  expend_maneuver_action: makeDefaultDescriptor('expend_maneuver_action'),
  grant_extra_action: makeDefaultDescriptor('grant_extra_action'),
  phased_touch_ability: makeDefaultDescriptor('phased_touch_ability', {
    isUnlimitedUsesInLedger: () => true,
    isUnlimitedUsesAtRuntime: () => true
  }),
  reactive_ward_charge: makeDefaultDescriptor('reactive_ward_charge'),
  temporary_maneuver_or_enemy_training: makeDefaultDescriptor('temporary_maneuver_or_enemy_training'),
  immolation_nova: makeDefaultDescriptor('immolation_nova'),
  immediate_extra_turn: makeDefaultDescriptor('immediate_extra_turn', {
    activationSurface: 'passive_reaction'
  }),
  create_terrain_pillar: makeDefaultDescriptor('create_terrain_pillar')
};

/**
 * Returns the canonical pure metadata descriptor for a declarative pool action.
 *
 * @param action - Pool action descriptor (or `undefined`).
 * @returns Matching {@link PoolActionDescriptor}, or `undefined` when no action is attached.
 */
export function getPoolActionDescriptor<A extends DnD35PoolActionDescriptor>(
  action: A | undefined
): PoolActionDescriptor<A['kind']> | undefined {
  if (!action) return undefined;
  return POOL_ACTION_DESCRIPTORS[action.kind] as unknown as PoolActionDescriptor<A['kind']>;
}

/**
 * Resolves the effective fuel tag & cost for a resource pool descriptor and/or live entry.
 *
 * @param action - Optional declarative pool action.
 * @param entry - Optional live resource pool entry or descriptor fuel fields.
 * @returns `{ fuelPoolTag?, fuelPoolCost? }`.
 */
export function resolvePoolFuelSpec(
  action: DnD35PoolActionDescriptor | undefined,
  entry?: Pick<ResourcePoolEntry, 'fuelPoolTag' | 'fuelPoolCost'>
): PoolActionFuelSpec {
  if (!action) {
    return {
      ...(entry?.fuelPoolTag !== undefined ? { fuelPoolTag: entry.fuelPoolTag } : {}),
      ...(entry?.fuelPoolCost !== undefined ? { fuelPoolCost: entry.fuelPoolCost } : {})
    };
  }
  const desc = POOL_ACTION_DESCRIPTORS[action.kind] as unknown as PoolActionDescriptor<
    DnD35PoolActionDescriptor['kind']
  >;
  return desc.resolveFuelSpec(action, entry);
}

/**
 * Resolves the UI targeting requirement & range in feet for a declarative pool action.
 *
 * @param action - Optional declarative pool action.
 * @returns `{ requiresTargetKind?, rangeFt? }`.
 */
export function resolvePoolTargetingMeta(action: DnD35PoolActionDescriptor | undefined): PoolActionTargetingMeta {
  if (!action) return NO_TARGETING;
  const desc = POOL_ACTION_DESCRIPTORS[action.kind] as unknown as PoolActionDescriptor<
    DnD35PoolActionDescriptor['kind']
  >;
  return desc.resolveTargeting(action);
}
