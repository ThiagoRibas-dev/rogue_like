/**
 * @file D&D 3.5e PHB p. 80 Ride Skill & Mount Maneuver Resolver (12 Ride tasks, Handle Animal 5-rank
 * +2 synergy, Bareback -5, Military Saddle +2 Stay in Saddle, Ill-Suited -5, Fast Mount/Dismount ACP,
 * Mounted Cover +4/+2 Cover AC StatModifier projection & full-cover attack/spell restriction,
 * and exponential Spur Mount 1, 2, 4, 8... damage).
 */

import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { updateControllerLink } from '../../systems/companion_commands.system.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import type { MountCoverMode, MountRideTaskId } from '../../types/command_authority.types.ts';
import { ComponentType, type ControllerLinkComponent, type FighterComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import {
  applyRiderMountCoverModifier,
  clearActorMountedCover,
  computeRideCheckModifier,
  hasExplicitDnD35EntityData,
  isMountWarTrained,
  isRiderInFullMountCover,
  resolveMountTaskDef,
  rollD20,
  rollDie,
  SIZE_ORDER
} from './companions/ride_mount_helpers.ts';
import {
  evaluateMountEligibility,
  syncMountedPositionAndMovementState,
  tryMountedCombatReactiveHitNegation
} from './companions/ride_mount_tactics.ts';
import {
  RIDE_ATTACK_FROM_COVER_AC_BONUS,
  RIDE_COVER_AC_BONUS,
  RIDE_SPUR_MOUNT_SPEED_BONUS_FT
} from './constants/leadership.constants.ts';
import { getDnD35EntityData, setDnD35EntityData } from './srd_registry.ts';

export {
  clearActorMountedCover,
  computeRideCheckModifier,
  evaluateMountEligibility,
  isRiderInFullMountCover,
  syncMountedPositionAndMovementState,
  tryMountedCombatReactiveHitNegation
};

/** Outcome of a D&D 3.5e Ride mount task check. */
export interface RideMountActionOutcome {
  readonly state: GameState;
  readonly success: boolean;
  readonly bypassedBecauseWarTrained: boolean;
  readonly roll: number;
  readonly modifier: number;
  readonly total: number;
  readonly dc: number;
  readonly actionCost: 'free' | 'move' | 'standard' | 'none';
  readonly spurDamageDealt?: number | undefined;
  readonly fallDamageTaken?: number | undefined;
  readonly message: string;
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
  const resolvedActionCost: 'free' | 'move' | 'standard' | 'none' =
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
