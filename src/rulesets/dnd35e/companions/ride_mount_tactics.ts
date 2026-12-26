/**
 * @file D&D 3.5e Mount eligibility, position/movement mode synchronization, and Mounted Combat reactive negation.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { updateControllerLink } from '../../../systems/companion_commands.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  ComponentType,
  type ActorComponent,
  type ControllerLinkComponent,
  type PositionComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { computeRideCheckModifier, rollD20, SIZE_ORDER } from './ride_mount_helpers.ts';

/**
 * Evaluates whether `mountId` is eligible to serve as a mount for `riderId` per SRD Mounted Combat rules:
 * - Mount must be at least 1 size category larger than the rider (unless overridden by `mount_same_size` rule override)
 * - Mount must be willing/controlled and anatomically capable of bearing a rider (not `mount:ineligible`, ooze, or swarm)
 * (`cartridge:ride-mount-eligibility-predicates`).
 */
export function evaluateMountEligibility(
  state: Readonly<GameState>,
  riderId: EntityId,
  mountId: EntityId
): {
  readonly eligible: boolean;
  readonly illSuitedPenaltyApplies: boolean;
  readonly reason?: string;
} {
  if (riderId === mountId) {
    return { eligible: false, illSuitedPenaltyApplies: false, reason: 'An actor cannot mount itself.' };
  }
  const riderDag = evaluateDnD35eEntityDAG(state as GameState, riderId);
  const mountDag = evaluateDnD35eEntityDAG(state as GameState, mountId);
  const riderDnd = riderDag?.dndData ?? getDnD35EntityData(state as GameState, riderId);
  const mountDnd = mountDag?.dndData ?? getDnD35EntityData(state as GameState, mountId);

  const riderSize = riderDag?.dagResult.effectiveSize ?? riderDnd.sizeCategory;
  const mountSize = mountDag?.dagResult.effectiveSize ?? mountDnd.sizeCategory;
  const riderIdx = SIZE_ORDER.indexOf(riderSize);
  const mountIdx = SIZE_ORDER.indexOf(mountSize);
  const allowsSameSize = (riderDag?.ruleOverrides ?? []).some(
    (r) => r.ruleKey === 'mount_same_size' && r.value === true
  );
  const minStepDiff = allowsSameSize ? 0 : 1;

  if (riderIdx >= 0 && mountIdx >= 0 && mountIdx - riderIdx < minStepDiff) {
    return {
      eligible: false,
      illSuitedPenaltyApplies: false,
      reason: `Mount size (${mountSize}) must be at least ${minStepDiff} size category larger than rider (${riderSize}).`
    };
  }

  const mountTags = [
    ...(mountDag?.selfTags ?? []),
    ...((getComponent(state as GameState, mountId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [])
  ];
  if (
    mountTags.includes('mount:ineligible') ||
    mountDnd.creatureType === 'ooze' ||
    (mountDnd.subtypes ?? []).includes('swarm')
  ) {
    return {
      eligible: false,
      illSuitedPenaltyApplies: false,
      reason: 'Creature anatomy cannot bear a rider.'
    };
  }

  const illSuitedPenaltyApplies =
    mountTags.includes('mount:ill_suited') ||
    (mountDnd.anatomyBodyPlan !== undefined &&
      mountDnd.anatomyBodyPlan !== 'quadruped' &&
      !mountTags.includes('mount'));

  return {
    eligible: true,
    illSuitedPenaltyApplies
  };
}

/**
 * Synchronizes a mounted rider's position with their mount's position, tracks how far the mount
 * moved this round (`mountMovedDistanceFtThisTurn`), and projects `'mount_movement:over_5ft'`
 * (which restricts the rider to a single melee attack unless they have Mounted Archery / Ride-By Attack)
 * (`cartridge:mount-movement-mode-declarative-state`, `cartridge:mounted-combat-lifecycle`).
 */
export function syncMountedPositionAndMovementState(
  state: GameState,
  riderId: EntityId,
  mountId: EntityId,
  mountMovedDistanceFt: number
): {
  readonly state: GameState;
  readonly riderRestrictedToSingleMeleeAttack: boolean;
  readonly effectiveMovementModes: Readonly<Partial<Record<'land' | 'fly' | 'swim' | 'climb' | 'burrow', number>>>;
} {
  let nextState = state;
  const mountPos = getComponent(nextState, mountId, ComponentType.Position) as PositionComponent | undefined;
  const riderPos = getComponent(nextState, riderId, ComponentType.Position) as PositionComponent | undefined;
  if (mountPos && riderPos) {
    nextState = addComponent(nextState, riderId, {
      ...riderPos,
      x: mountPos.x,
      y: mountPos.y,
      ...(mountPos.z !== undefined ? { z: mountPos.z } : {})
    });
  }

  nextState = updateControllerLink(nextState, mountId, {
    isMountedByController: true,
    mountMovedDistanceFtThisRound: mountMovedDistanceFt
  });

  const riderTagsComp = getComponent(nextState, riderId, ComponentType.Tags) as TagsComponent | undefined;
  const existingTags = (riderTagsComp?.tags ?? []).filter((t) => !t.startsWith('mount_movement:'));
  const movementTag = mountMovedDistanceFt > 5 ? 'mount_movement:over_5ft' : 'mount_movement:5ft_or_less';
  nextState = addComponent(nextState, riderId, {
    type: ComponentType.Tags,
    tags: Array.from(new Set([...existingTags, 'mounted:true', movementTag]))
  });

  const mountDag = evaluateDnD35eEntityDAG(nextState, mountId);
  const mountActor = getComponent(nextState, mountId, ComponentType.Actor) as ActorComponent | undefined;
  const rawModes = mountDag?.dagResult.derivedMovementSpeedsFt ?? mountActor?.movementModes;
  const effectiveMovementModes: Readonly<Partial<Record<'land' | 'fly' | 'swim' | 'climb' | 'burrow', number>>> = {
    ...(rawModes?.land !== undefined ? { land: rawModes.land } : { land: mountDag?.dagResult.speed ?? 60 }),
    ...(rawModes?.fly !== undefined ? { fly: rawModes.fly } : {}),
    ...(rawModes?.swim !== undefined ? { swim: rawModes.swim } : {}),
    ...(rawModes?.climb !== undefined ? { climb: rawModes.climb } : {}),
    ...(rawModes?.burrow !== undefined ? { burrow: rawModes.burrow } : {})
  };

  return {
    state: nextState,
    riderRestrictedToSingleMeleeAttack: mountMovedDistanceFt > 5,
    effectiveMovementModes
  };
}

/**
 * Evaluates and executes the *Mounted Combat* feat reactive hit negation (`1/round` when the mount
 * is hit: rider rolls a Ride check, and if `rideTotal > attackRollTotal`, the hit on the mount is negated)
 * (`cartridge:mounted-combat-reactive-negation`).
 */
export function tryMountedCombatReactiveHitNegation(
  state: GameState,
  riderId: EntityId,
  mountId: EntityId,
  incomingAttackRollTotal: number,
  options?: { readonly forcedD20Roll?: number }
): {
  readonly state: GameState;
  readonly triggered: boolean;
  readonly negatedHit: boolean;
  readonly rideCheckTotal: number;
} {
  const link = getComponent(state, mountId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (!link || link.controllerEntityId !== riderId || link.isMountedByController !== true) {
    return { state, triggered: false, negatedHit: false, rideCheckTotal: 0 };
  }
  if (link.mountedCombatNegationUsedThisRound === true) {
    return { state, triggered: false, negatedHit: false, rideCheckTotal: 0 };
  }

  const riderDnd = getDnD35EntityData(state, riderId);
  const riderDag = evaluateDnD35eEntityDAG(state, riderId);
  const sys = getDnD35SystemContent(state.campaign);
  const hasRuleFromDag = (riderDag?.ruleOverrides ?? []).some(
    (r) =>
      (r.ruleKey === 'mounted_combat_ride_deflect' || r.ruleKey === 'mounted_combat_reactive_negation') &&
      r.value === true
  );
  const hasRuleFromFeats = (sys?.feats ? (riderDnd.feats ?? []) : []).some((rawFeatId) => {
    const fDef = sys?.feats?.[rawFeatId] ?? sys?.feats?.[rawFeatId.split(':')[0] ?? rawFeatId];
    return fDef?.ruleOverrides?.some(
      (r) =>
        (r.ruleKey === 'mounted_combat_ride_deflect' || r.ruleKey === 'mounted_combat_reactive_negation') &&
        r.value === true
    );
  });
  const hasMountedCombat = hasRuleFromDag || hasRuleFromFeats;
  if (!hasMountedCombat) {
    return { state, triggered: false, negatedHit: false, rideCheckTotal: 0 };
  }

  const { modifier } = computeRideCheckModifier(state, riderId, mountId, 'stay_in_saddle');
  const d20 = options?.forcedD20Roll ?? rollD20();
  const rideCheckTotal = d20 + modifier;
  const negatedHit = rideCheckTotal > incomingAttackRollTotal;

  let nextState = updateControllerLink(state, mountId, {
    mountedCombatNegationUsedThisRound: true
  });
  const mountName = resolveEntityDisplayName(nextState, mountId, 'Mount');
  nextState = addMessage(
    nextState,
    `Mounted Combat (${mountName}): Ride check ${rideCheckTotal} vs attack roll ${incomingAttackRollTotal} — ${negatedHit ? 'HIT NEGATED!' : 'Failed to negate hit'}.`,
    MessageLogCategory.System
  );

  return {
    state: nextState,
    triggered: true,
    negatedHit,
    rideCheckTotal
  };
}

/**
 * Checks whether a mounted rider with `mounted_trample_overrun` (*Trample*) qualifies for a
 * free mount hoof follow-up melee strike against a target knocked prone during an overrun.
 */
export function canExecuteTrampleMountFollowup(
  state: Readonly<GameState>,
  riderId: EntityId,
  mountId: EntityId,
  targetKnockedProne: boolean
): boolean {
  if (!targetKnockedProne) return false;
  const link = getComponent(state as GameState, mountId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  if (!link || link.controllerEntityId !== riderId || link.isMountedByController !== true) {
    return false;
  }
  const riderDag = evaluateDnD35eEntityDAG(state as GameState, riderId);
  if (!riderDag) return false;
  return (riderDag.ruleOverrides ?? []).some(
    (r) =>
      r.ruleKey === DND35E_RULE_KEY.MountedTrampleOverrun &&
      r.value === true &&
      (!r.condition || matchesEntityTagCondition(r.condition, undefined, undefined, riderDag.selfTags))
  );
}
