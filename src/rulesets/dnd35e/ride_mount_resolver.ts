/**
 * @file D&D 3.5e PHB p. 80 Ride Skill & Mount Maneuver Resolver (12 Ride tasks, Handle Animal 5-rank
 * +2 synergy, Bareback -5, Military Saddle +2 Stay in Saddle, Ill-Suited -5, Fast Mount/Dismount ACP,
 * Mounted Cover +4/+2 Cover AC StatModifier projection & full-cover attack/spell restriction,
 * and exponential Spur Mount 1, 2, 4, 8... damage).
 */

import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { rng } from '../../core/rng.ts';
import { updateControllerLink } from '../../systems/companion_commands.system.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import type { MountCoverMode, MountRideTaskDefinition, MountRideTaskId } from '../../types/command_authority.types.ts';
import {
  ComponentType,
  type ActorComponent,
  type ControllerLinkComponent,
  type FighterComponent,
  type PositionComponent,
  type RulesetDataComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from './cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_COMMAND_AUTHORITY_MATRIX,
  RIDE_ATTACK_FROM_COVER_AC_BONUS,
  RIDE_BAREBACK_PENALTY,
  RIDE_COVER_AC_BONUS,
  RIDE_ILL_SUITED_MOUNT_PENALTY,
  RIDE_MILITARY_SADDLE_STAY_BONUS,
  RIDE_SPUR_MOUNT_SPEED_BONUS_FT
} from './constants/leadership.constants.ts';
import { getDnD35EntityData, setDnD35EntityData } from './srd_registry.ts';
import type { CreatureSizeCategory } from './types/dnd35e.types.ts';
import { getDnD35SystemContent } from './types/dnd35e_system.types.ts';

const D20_SIDES = 20;
const RIDE_MOUNT_COVER_SOURCE_ID = 'ride_mount_cover';
const RIDE_MOUNT_COVER_AC_SOURCE_PATH = 'skill:ride/mount_cover/ac';
const RIDE_MOUNT_COVER_REF_SOURCE_PATH = 'skill:ride/mount_cover/ref';
const RIDE_COVER_REFLEX_BONUS = 2;
const RIDE_ATTACK_FROM_COVER_REFLEX_BONUS = 1;

const SIZE_ORDER: ReadonlyArray<CreatureSizeCategory> = [
  'fine',
  'diminutive',
  'tiny',
  'small',
  'medium',
  'large',
  'huge',
  'gargantuan',
  'colossal'
];

function rollDie(sides: number): number {
  return Math.floor(rng.getUniform() * sides) + 1;
}

function rollD20(): number {
  return rollDie(D20_SIDES);
}

function hasExplicitDnD35EntityData(state: Readonly<GameState>, entityId: EntityId): boolean {
  const rulesetComp = getComponent(state as GameState, entityId, ComponentType.RulesetData) as
    RulesetDataComponent | undefined;
  return Boolean(rulesetComp && rulesetComp.rulesetId === 'dnd35e' && rulesetComp.payload['archetypeId'] !== undefined);
}

function isMountWarTrained(state: Readonly<GameState>, mountId: EntityId): boolean {
  const link = getComponent(state as GameState, mountId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  const tagsComp = getComponent(state as GameState, mountId, ComponentType.Tags) as TagsComponent | undefined;
  const allTags = [...(link?.tags ?? []), ...(tagsComp?.tags ?? [])];
  return (
    link?.generalPurpose === 'combat_riding' || allTags.includes('war_trained') || allTags.includes('special_mount')
  );
}

function resolveMountTaskDef(state: Readonly<GameState>, taskId: MountRideTaskId): MountRideTaskDefinition | undefined {
  const sys = getDnD35SystemContent(state.campaign);
  return (
    (sys?.commandAuthority?.mountTasks[taskId] as MountRideTaskDefinition | undefined) ??
    DND35E_COMMAND_AUTHORITY_MATRIX.mountTasks[taskId]
  );
}

function applyRiderMountCoverModifier(state: GameState, riderId: EntityId, coverMode: MountCoverMode): GameState {
  if (!hasExplicitDnD35EntityData(state, riderId)) {
    return state;
  }
  const riderDnd = getDnD35EntityData(state, riderId);
  const filteredMods = (riderDnd.statModifiers ?? []).filter((m) => m.sourceId !== RIDE_MOUNT_COVER_SOURCE_ID);
  if (coverMode === 'none') {
    return setDnD35EntityData(state, riderId, {
      ...riderDnd,
      statModifiers: filteredMods
    });
  }
  const coverAcBonus = coverMode === 'cover' ? RIDE_COVER_AC_BONUS : RIDE_ATTACK_FROM_COVER_AC_BONUS;
  const coverRefBonus = coverMode === 'cover' ? RIDE_COVER_REFLEX_BONUS : RIDE_ATTACK_FROM_COVER_REFLEX_BONUS;
  return setDnD35EntityData(state, riderId, {
    ...riderDnd,
    statModifiers: [
      ...filteredMods,
      {
        targetStat: 'ac',
        bonusType: 'cover',
        value: coverAcBonus,
        sourceId: RIDE_MOUNT_COVER_SOURCE_ID,
        sourcePath: RIDE_MOUNT_COVER_AC_SOURCE_PATH,
        origin: 'ex'
      },
      {
        targetStat: 'ref',
        bonusType: 'cover',
        value: coverRefBonus,
        sourceId: RIDE_MOUNT_COVER_SOURCE_ID,
        sourcePath: RIDE_MOUNT_COVER_REF_SOURCE_PATH,
        origin: 'ex'
      }
    ]
  });
}

/** Outcome of a D&D 3.5e Ride mount task check. */
export interface RideMountActionOutcome {
  readonly state: GameState;
  readonly success: boolean;
  readonly bypassedBecauseWarTrained: boolean;
  readonly roll: number;
  readonly modifier: number;
  readonly total: number;
  readonly dc: number;
  readonly actionCost: 'free' | 'move' | 'none';
  readonly spurDamageDealt?: number | undefined;
  readonly fallDamageTaken?: number | undefined;
  readonly message: string;
}

/**
 * Returns `true` when `riderId` is currently hanging alongside a mount in standard `'cover'` (`Ride DC 15`),
 * which per the SRD prevents attacking or casting spells until the rider emerges from cover
 * (unlike Epic `'attack_from_cover'` `Ride DC 60`, which allows attacking and casting freely).
 *
 * @param state Current readonly GameState.
 * @param riderId Rider EntityId.
 * @returns True if the rider is currently blocked from attacking/casting by standard mounted cover.
 */
export function isRiderInFullMountCover(state: Readonly<GameState>, riderId: EntityId): boolean {
  for (const entityId of state.entities) {
    if (entityId === riderId) continue;
    const link = getComponent(state as GameState, entityId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (link && link.controllerEntityId === riderId && link.activeMountCoverMode === 'cover') {
      return true;
    }
  }
  return false;
}

/**
 * Clears active mounted cover (`'cover'` or `'attack_from_cover'`) on `mountId` and revokes
 * the `'ride_mount_cover'` Cover AC and Reflex `StatModifier`s from `riderId`.
 *
 * @param state Current GameState.
 * @param riderId Rider EntityId.
 * @param mountId Mount EntityId.
 * @returns Updated GameState with mounted cover cleared.
 */
export function clearActorMountedCover(state: GameState, riderId: EntityId, mountId: EntityId): GameState {
  let nextState = updateControllerLink(state, mountId, { activeMountCoverMode: 'none' });
  nextState = applyRiderMountCoverModifier(nextState, riderId, 'none');
  return nextState;
}

/**
 * Computes a rider's effective D&D 3.5e Ride check modifier for `taskId` on `mountId`
 * purely from declarative `MountRideTaskDefinition` fields (`appliesArmorCheckPenalty`,
 * `militarySaddleBonus`, `capsByMountSkillId`) without `taskId === '...'` branches
 * (`cartridge:ride-mount-task-content-branching`, `cartridge:ride-canonical-task-and-acp-parity`).
 */
export function computeRideCheckModifier(
  state: Readonly<GameState>,
  riderId: EntityId,
  mountId: EntityId,
  taskId: MountRideTaskId
): { readonly modifier: number; readonly breakdown: string } {
  const taskDef = resolveMountTaskDef(state, taskId);
  const riderDag = evaluateDnD35eEntityDAG(state as GameState, riderId);
  const baseRide =
    riderDag?.resolvedSkills['ride']?.totalModifier ?? riderDag?.dagResult.effectiveAbilityModifiers.dex ?? 0;
  const link = getComponent(state as GameState, mountId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  const mountTags = [
    ...(link?.tags ?? []),
    ...((getComponent(state as GameState, mountId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [])
  ];

  const saddleKind = link?.mountSaddleKind ?? 'riding';
  const barebackPenalty = saddleKind === 'none' ? RIDE_BAREBACK_PENALTY : 0;
  const militarySaddleBonus =
    saddleKind === 'military' && taskDef?.militarySaddleBonus !== undefined
      ? (taskDef.militarySaddleBonus ?? RIDE_MILITARY_SADDLE_STAY_BONUS)
      : 0;
  const illSuitedPenalty = mountTags.includes('mount:ill_suited') ? RIDE_ILL_SUITED_MOUNT_PENALTY : 0;

  // SRD Ride table footnote 1: Armor check penalty applies ONLY when taskDef.appliesArmorCheckPenalty === true
  const rawRiderAcp = riderDag?.armorCheckPenalty ?? riderDag?.resolvedSkills['jump']?.acpApplied ?? 0;
  const taskAcp = taskDef?.appliesArmorCheckPenalty === true ? -Math.abs(rawRiderAcp) : 0;

  let modifier = baseRide + barebackPenalty + militarySaddleBonus + illSuitedPenalty + taskAcp;
  const notes: string[] = [`Ride ${baseRide >= 0 ? `+${baseRide}` : baseRide}`];
  if (barebackPenalty !== 0) notes.push(`Bareback ${barebackPenalty}`);
  if (militarySaddleBonus !== 0) notes.push(`Military Saddle +${militarySaddleBonus}`);
  if (illSuitedPenalty !== 0) notes.push(`Ill-Suited ${illSuitedPenalty}`);
  if (taskAcp !== 0) notes.push(`ACP ${taskAcp}`);

  if (taskDef?.capsByMountSkillId !== undefined) {
    const capSkillId = taskDef.capsByMountSkillId;
    const mountDag = hasExplicitDnD35EntityData(state, mountId)
      ? evaluateDnD35eEntityDAG(state as GameState, mountId)
      : null;
    const mountSkillMod =
      mountDag?.resolvedSkills[capSkillId]?.totalModifier ??
      mountDag?.dagResult.effectiveAbilityModifiers.str ??
      modifier;
    if (mountSkillMod < modifier) {
      modifier = mountSkillMod;
      notes.push(`capped by Mount ${capSkillId} ${mountSkillMod >= 0 ? `+${mountSkillMod}` : mountSkillMod}`);
    }
  }

  return { modifier, breakdown: notes.join(', ') };
}

/**
 * Executes any SRD D&D 3.5e Ride task using purely declarative `MountRideTaskDefinition` fields
 * (`appliesArmorCheckPenalty`, `militarySaddleBonus`, `capsByMountSkillId`, `maxMountSizeStepsAboveRider`,
 * `togglesMountedState`, `onFailFallbackActionCost`, `setsMountCoverMode`, `spurSpeedBonusFt`,
 * `spurExponentialDamage`, `onFailFallDamageSides`) (`cartridge:ride-mount-task-content-branching`).
 */
export function executeRideMountTask(
  state: GameState,
  riderId: EntityId,
  mountId: EntityId,
  taskId: MountRideTaskId
): RideMountActionOutcome {
  const taskDef = resolveMountTaskDef(state, taskId);
  const mountName = resolveEntityDisplayName(state, mountId, 'Mount');
  const link = getComponent(state, mountId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const warTrained = isMountWarTrained(state, mountId);

  if (!taskDef || !link) {
    return {
      state,
      success: false,
      bypassedBecauseWarTrained: false,
      roll: 0,
      modifier: 0,
      total: 0,
      dc: 20,
      actionCost: 'move',
      message: `Unknown Ride task "${taskId}".`
    };
  }

  if (taskDef.bypassedIfWarTrained === true && warTrained) {
    const msg = `${mountName} is war-trained (Combat Riding) — ${taskDef.name} succeeds automatically without a Ride check!`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: true,
      bypassedBecauseWarTrained: true,
      roll: 20,
      modifier: 0,
      total: 20,
      dc: taskDef.dc,
      actionCost: 'free',
      message: msg
    };
  }

  if (taskDef.requiresWarTrained === true && !warTrained) {
    const msg = `${mountName} is not war-trained (requires Combat Riding training or a warhorse to use ${taskDef.name}).`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      bypassedBecauseWarTrained: false,
      roll: 0,
      modifier: 0,
      total: 0,
      dc: taskDef.dc,
      actionCost: taskDef.actionCost,
      message: msg
    };
  }

  if (taskDef.maxMountSizeStepsAboveRider !== undefined) {
    const riderDnd = hasExplicitDnD35EntityData(state, riderId) ? getDnD35EntityData(state, riderId) : undefined;
    const mountDnd = hasExplicitDnD35EntityData(state, mountId) ? getDnD35EntityData(state, mountId) : undefined;
    if (riderDnd && mountDnd) {
      const riderSizeIdx = SIZE_ORDER.indexOf(riderDnd.sizeCategory);
      const mountSizeIdx = SIZE_ORDER.indexOf(mountDnd.sizeCategory);
      if (riderSizeIdx >= 0 && mountSizeIdx >= 0 && mountSizeIdx - riderSizeIdx > taskDef.maxMountSizeStepsAboveRider) {
        const msg = `Cannot ${taskDef.name} ${mountName} (${mountDnd.sizeCategory} is more than ${taskDef.maxMountSizeStepsAboveRider} size category larger than ${riderDnd.sizeCategory}).`;
        return {
          state: addMessage(state, msg, MessageLogCategory.System),
          success: false,
          bypassedBecauseWarTrained: false,
          roll: 0,
          modifier: 0,
          total: 0,
          dc: taskDef.dc,
          actionCost: taskDef.onFailFallbackActionCost ?? 'move',
          message: msg
        };
      }
    }
  }

  const { modifier, breakdown } = computeRideCheckModifier(state, riderId, mountId, taskId);
  const roll = rollD20();
  const total = roll + modifier;
  const success = total >= taskDef.dc;
  let nextState = state;
  const resolvedActionCost: 'free' | 'move' | 'none' =
    !success && taskDef.onFailFallbackActionCost !== undefined ? taskDef.onFailFallbackActionCost : taskDef.actionCost;
  let spurDamageDealt: number | undefined;
  let fallDamageTaken: number | undefined;

  if (taskDef.togglesMountedState === true) {
    const nextMounted = !(link.isMountedByController ?? false);
    nextState = updateControllerLink(nextState, mountId, {
      isMountedByController: nextMounted,
      ...(!nextMounted ? { activeMountCoverMode: 'none' } : {})
    });
    const riderLink = getComponent(nextState, riderId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (nextMounted) {
      nextState = updateControllerLink(nextState, riderId, {
        controllerEntityId: riderLink?.controllerEntityId ?? riderId,
        mountedOnId: mountId
      });
    } else if (riderLink) {
      nextState = updateControllerLink(nextState, riderId, {
        mountedOnId: null
      });
    }
    if (!nextMounted) {
      nextState = applyRiderMountCoverModifier(nextState, riderId, 'none');
    }
  }

  if (taskDef.setsMountCoverMode !== undefined) {
    const coverMode: MountCoverMode = success ? taskDef.setsMountCoverMode : 'none';
    nextState = updateControllerLink(nextState, mountId, {
      activeMountCoverMode: coverMode
    });
    nextState = applyRiderMountCoverModifier(nextState, riderId, coverMode);
  }

  if (taskDef.spurExponentialDamage === true) {
    const currentTurn = state.globalTurn ?? 0;
    const isConsecutive = link.lastSpurTurn !== undefined && currentTurn - link.lastSpurTurn <= 1;
    const nextConsecutive = success ? (isConsecutive ? (link.consecutiveSpurRounds ?? 0) + 1 : 1) : 0;
    const speedBonusFt = taskDef.spurSpeedBonusFt ?? RIDE_SPUR_MOUNT_SPEED_BONUS_FT;
    if (success) {
      spurDamageDealt = Math.pow(2, nextConsecutive - 1);
      const mountFighter = getComponent(nextState, mountId, ComponentType.Fighter) as FighterComponent | undefined;
      if (mountFighter) {
        nextState = addComponent(nextState, mountId, {
          ...mountFighter,
          hp: Math.max(0, mountFighter.hp - spurDamageDealt)
        });
      }
      if (hasExplicitDnD35EntityData(nextState, mountId)) {
        const mountDnd = getDnD35EntityData(nextState, mountId);
        const prevMods = mountDnd.statModifiers ?? [];
        nextState = setDnD35EntityData(nextState, mountId, {
          ...mountDnd,
          statModifiers: [
            ...prevMods.filter((m) => m.sourceId !== 'ride_spur_mount_speed'),
            {
              targetStat: 'speed',
              bonusType: 'untyped',
              value: speedBonusFt,
              sourceId: 'ride_spur_mount_speed',
              sourcePath: 'skill:ride/spur_mount/speed'
            }
          ]
        });
      }
    }
    nextState = updateControllerLink(nextState, mountId, {
      consecutiveSpurRounds: nextConsecutive,
      lastSpurTurn: currentTurn
    });
  }

  if (taskDef.onFailFallDamageSides !== undefined && !success) {
    fallDamageTaken = rollDie(taskDef.onFailFallDamageSides);
    const riderFighter = getComponent(nextState, riderId, ComponentType.Fighter) as FighterComponent | undefined;
    if (riderFighter) {
      nextState = addComponent(nextState, riderId, {
        ...riderFighter,
        hp: Math.max(0, riderFighter.hp - fallDamageTaken)
      });
    }
  }

  const coverAcAdded =
    taskDef.setsMountCoverMode === 'cover'
      ? RIDE_COVER_AC_BONUS
      : taskDef.setsMountCoverMode === 'attack_from_cover'
        ? RIDE_ATTACK_FROM_COVER_AC_BONUS
        : 0;
  const extraDetail =
    spurDamageDealt !== undefined
      ? ` (+${taskDef.spurSpeedBonusFt ?? RIDE_SPUR_MOUNT_SPEED_BONUS_FT} ft speed, ${spurDamageDealt} HP spur damage to ${mountName})`
      : fallDamageTaken !== undefined
        ? ` (${fallDamageTaken} falling damage taken)`
        : taskDef.setsMountCoverMode !== undefined && success
          ? ` (+${coverAcAdded} Cover AC)`
          : '';
  const msg = `Ride (${taskDef.name}) on ${mountName}: d20(${roll}) + ${modifier} [${breakdown}] = ${total} vs DC ${taskDef.dc} — ${success ? 'SUCCESS' : 'FAILURE'}${extraDetail}.`;
  nextState = addMessage(nextState, msg, MessageLogCategory.System);

  return {
    state: nextState,
    success,
    bypassedBecauseWarTrained: false,
    roll,
    modifier,
    total,
    dc: taskDef.dc,
    actionCost: resolvedActionCost,
    ...(spurDamageDealt !== undefined ? { spurDamageDealt } : {}),
    ...(fallDamageTaken !== undefined ? { fallDamageTaken } : {}),
    message: msg
  };
}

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
