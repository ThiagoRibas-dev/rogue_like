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
import type { MountCoverMode, MountRideTaskId } from '../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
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

const D20_SIDES = 20;
const SOFT_FALL_FAILURE_DAMAGE_DICE_SIDES = 6;
const RIDE_MOUNT_COVER_SOURCE_ID = 'ride_mount_cover';
const RIDE_MOUNT_COVER_SOURCE_PATH = 'skill:ride/mount_cover/ac';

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
  return setDnD35EntityData(state, riderId, {
    ...riderDnd,
    statModifiers: [
      ...filteredMods,
      {
        targetStat: 'ac',
        bonusType: 'cover',
        value: coverAcBonus,
        sourceId: RIDE_MOUNT_COVER_SOURCE_ID,
        sourcePath: RIDE_MOUNT_COVER_SOURCE_PATH,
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
 * the `'ride_mount_cover'` Cover AC `StatModifier` from `riderId`.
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
 * Computes a rider's effective D&D 3.5e Ride check modifier for `taskId` on `mountId`,
 * incorporating:
 * - Rider's DAG-resolved `ride` skill total (which includes DEX mod,
 *   `+2` synergy when `handle_animal` ranks >= 5, and `+2` from `Animal Affinity`)
 * - Armor Check Penalty specifically on `fast_mount_dismount` (SRD Ride Table footnote 1: `20¹ — ¹Armor check penalty applies`)
 * - Bareback penalty (`-5` when `mountSaddleKind === 'none'`)
 * - Military saddle bonus (`+2` on `stay_in_saddle` when `mountSaddleKind === 'military'`)
 * - Ill-suited mount penalty (`-5` when mount has tag `mount:ill_suited`)
 * - For `leap`: uses `min(riderRideModifier, mountJumpModifier)` per SRD!
 */
export function computeRideCheckModifier(
  state: Readonly<GameState>,
  riderId: EntityId,
  mountId: EntityId,
  taskId: MountRideTaskId
): { readonly modifier: number; readonly breakdown: string } {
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
    saddleKind === 'military' && taskId === 'stay_in_saddle' ? RIDE_MILITARY_SADDLE_STAY_BONUS : 0;
  const illSuitedPenalty = mountTags.includes('mount:ill_suited') ? RIDE_ILL_SUITED_MOUNT_PENALTY : 0;

  // SRD Ride table footnote 1: Fast mount or dismount (DC 20¹) — Armor check penalty applies
  const rawRiderAcp = riderDag?.resolvedSkills['jump']?.acpApplied ?? 0;
  const fastMountAcp = taskId === 'fast_mount_dismount' ? -Math.abs(rawRiderAcp) : 0;

  let modifier = baseRide + barebackPenalty + militarySaddleBonus + illSuitedPenalty + fastMountAcp;
  const notes: string[] = [`Ride ${baseRide >= 0 ? `+${baseRide}` : baseRide}`];
  if (barebackPenalty !== 0) notes.push(`Bareback ${barebackPenalty}`);
  if (militarySaddleBonus !== 0) notes.push(`Military Saddle +${militarySaddleBonus}`);
  if (illSuitedPenalty !== 0) notes.push(`Ill-Suited ${illSuitedPenalty}`);
  if (fastMountAcp !== 0) notes.push(`ACP ${fastMountAcp}`);

  if (taskId === 'leap') {
    const mountDag = hasExplicitDnD35EntityData(state, mountId)
      ? evaluateDnD35eEntityDAG(state as GameState, mountId)
      : null;
    const mountJump =
      mountDag?.resolvedSkills['jump']?.totalModifier ?? mountDag?.dagResult.effectiveAbilityModifiers.str ?? modifier;
    if (mountJump < modifier) {
      modifier = mountJump;
      notes.push(`capped by Mount Jump ${mountJump >= 0 ? `+${mountJump}` : mountJump}`);
    }
  }

  return { modifier, breakdown: notes.join(', ') };
}

/**
 * Executes any of the 12 SRD D&D 3.5e Ride tasks (`guide_with_knees` DC 5, `stay_in_saddle` DC 5,
 * `fight_with_warhorse` DC 10, `cover` DC 15, `soft_fall` DC 15, `leap` DC 15, `spur_mount` DC 15
 * with exponential `1, 2, 4, 8...` consecutive-round damage, `control_mount_in_battle` DC 20,
 * `fast_mount_dismount` DC 20, `stand_on_mount` DC 40, `unconscious_control` DC 50, `attack_from_cover` DC 60).
 */
export function executeRideMountTask(
  state: GameState,
  riderId: EntityId,
  mountId: EntityId,
  taskId: MountRideTaskId
): RideMountActionOutcome {
  const taskDef = DND35E_COMMAND_AUTHORITY_MATRIX.mountTasks[taskId];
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

  // SRD: Warhorses, warponies, and Combat Riding mounts do not need to roll Control Mount in Battle or Unconscious Control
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

  // SRD: Fight with Warhorse (DC 10) requires a war-trained mount
  if (taskDef.requiresWarTrained === true && !warTrained) {
    const msg = `${mountName} is not war-trained (requires Combat Riding training or a warhorse to use Fight with Warhorse).`;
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

  // SRD: Fast Mount or Dismount (DC 20) cannot be used on a mount more than 1 size category larger than the rider
  if (taskId === 'fast_mount_dismount') {
    const riderDnd = hasExplicitDnD35EntityData(state, riderId) ? getDnD35EntityData(state, riderId) : undefined;
    const mountDnd = hasExplicitDnD35EntityData(state, mountId) ? getDnD35EntityData(state, mountId) : undefined;
    if (riderDnd && mountDnd) {
      const riderSizeIdx = SIZE_ORDER.indexOf(riderDnd.sizeCategory);
      const mountSizeIdx = SIZE_ORDER.indexOf(mountDnd.sizeCategory);
      if (riderSizeIdx >= 0 && mountSizeIdx >= 0 && mountSizeIdx - riderSizeIdx > 1) {
        const msg = `Cannot Fast Mount/Dismount ${mountName} (${mountDnd.sizeCategory} is more than 1 size category larger than ${riderDnd.sizeCategory}).`;
        return {
          state: addMessage(state, msg, MessageLogCategory.System),
          success: false,
          bypassedBecauseWarTrained: false,
          roll: 0,
          modifier: 0,
          total: 0,
          dc: taskDef.dc,
          actionCost: 'move',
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
  let resolvedActionCost: 'free' | 'move' | 'none' = taskDef.actionCost;
  let spurDamageDealt: number | undefined;
  let fallDamageTaken: number | undefined;

  if (taskId === 'fast_mount_dismount') {
    resolvedActionCost = success ? 'free' : 'move';
    const nextMounted = !(link.isMountedByController ?? false);
    nextState = updateControllerLink(nextState, mountId, {
      isMountedByController: nextMounted,
      ...(!nextMounted ? { activeMountCoverMode: 'none' } : {})
    });
    if (!nextMounted) {
      nextState = applyRiderMountCoverModifier(nextState, riderId, 'none');
    }
  } else if (taskId === 'unconscious_control' && !success) {
    // SRD: If Unconscious Control (DC 50, free action) fails, you control the mount as a move-equivalent action
    resolvedActionCost = 'move';
  } else if (taskId === 'cover') {
    const coverMode: MountCoverMode = success ? 'cover' : 'none';
    nextState = updateControllerLink(nextState, mountId, {
      activeMountCoverMode: coverMode
    });
    nextState = applyRiderMountCoverModifier(nextState, riderId, coverMode);
  } else if (taskId === 'attack_from_cover') {
    const coverMode: MountCoverMode = success ? 'attack_from_cover' : 'none';
    nextState = updateControllerLink(nextState, mountId, {
      activeMountCoverMode: coverMode
    });
    nextState = applyRiderMountCoverModifier(nextState, riderId, coverMode);
  } else if (taskId === 'spur_mount') {
    const currentTurn = state.globalTurn ?? 0;
    const isConsecutive = link.lastSpurTurn !== undefined && currentTurn - link.lastSpurTurn <= 1;
    const nextConsecutive = success ? (isConsecutive ? (link.consecutiveSpurRounds ?? 0) + 1 : 1) : 0;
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
              value: RIDE_SPUR_MOUNT_SPEED_BONUS_FT,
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
  } else if (taskId === 'soft_fall' && !success) {
    // SRD: If you fail your Soft Fall Ride check (DC 15), you take 1d6 points of falling damage
    fallDamageTaken = rollDie(SOFT_FALL_FAILURE_DAMAGE_DICE_SIDES);
    const riderFighter = getComponent(nextState, riderId, ComponentType.Fighter) as FighterComponent | undefined;
    if (riderFighter) {
      nextState = addComponent(nextState, riderId, {
        ...riderFighter,
        hp: Math.max(0, riderFighter.hp - fallDamageTaken)
      });
    }
  }

  const coverAcAdded =
    taskId === 'cover' ? RIDE_COVER_AC_BONUS : taskId === 'attack_from_cover' ? RIDE_ATTACK_FROM_COVER_AC_BONUS : 0;
  const extraDetail =
    spurDamageDealt !== undefined
      ? ` (+${RIDE_SPUR_MOUNT_SPEED_BONUS_FT} ft speed, ${spurDamageDealt} HP spur damage to ${mountName})`
      : fallDamageTaken !== undefined
        ? ` (${fallDamageTaken} falling damage taken)`
        : (taskId === 'cover' || taskId === 'attack_from_cover') && success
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
