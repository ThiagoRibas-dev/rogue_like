/**
 * @file Shared D&D 3.5e Ride skill check modifier, mounted cover projection, and task definition helpers.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { rng } from '../../../core/rng.ts';
import { updateControllerLink } from '../../../systems/companion_commands.system.ts';
import type {
  MountCoverMode,
  MountRideTaskDefinition,
  MountRideTaskId
} from '../../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type RulesetDataComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_COMMAND_AUTHORITY_MATRIX,
  RIDE_ATTACK_FROM_COVER_AC_BONUS,
  RIDE_BAREBACK_PENALTY,
  RIDE_COVER_AC_BONUS,
  RIDE_ILL_SUITED_MOUNT_PENALTY,
  RIDE_MILITARY_SADDLE_STAY_BONUS
} from '../constants/leadership.constants.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { CreatureSizeCategory } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

const D20_SIDES = 20;
const RIDE_MOUNT_COVER_SOURCE_ID = 'ride_mount_cover';
const RIDE_MOUNT_COVER_AC_SOURCE_PATH = 'skill:ride/mount_cover/ac';
const RIDE_MOUNT_COVER_REF_SOURCE_PATH = 'skill:ride/mount_cover/ref';
const RIDE_COVER_REFLEX_BONUS = 2;
const RIDE_ATTACK_FROM_COVER_REFLEX_BONUS = 1;

export const SIZE_ORDER: ReadonlyArray<CreatureSizeCategory> = [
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

export function rollDie(sides: number): number {
  return Math.floor(rng.getUniform() * sides) + 1;
}

export function rollD20(): number {
  return rollDie(D20_SIDES);
}

export function hasExplicitDnD35EntityData(state: Readonly<GameState>, entityId: EntityId): boolean {
  const rulesetComp = getComponent(state as GameState, entityId, ComponentType.RulesetData) as
    RulesetDataComponent | undefined;
  return Boolean(rulesetComp && rulesetComp.rulesetId === 'dnd35e' && rulesetComp.payload['archetypeId'] !== undefined);
}

export function isMountWarTrained(state: Readonly<GameState>, mountId: EntityId): boolean {
  const link = getComponent(state as GameState, mountId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  const tagsComp = getComponent(state as GameState, mountId, ComponentType.Tags) as TagsComponent | undefined;
  const allTags = [...(link?.tags ?? []), ...(tagsComp?.tags ?? [])];
  return (
    link?.generalPurpose === 'combat_riding' || allTags.includes('war_trained') || allTags.includes('special_mount')
  );
}

export function resolveMountTaskDef(
  state: Readonly<GameState>,
  taskId: MountRideTaskId
): MountRideTaskDefinition | undefined {
  const sys = getDnD35SystemContent(state.campaign);
  return (
    (sys?.commandAuthority?.mountTasks[taskId] as MountRideTaskDefinition | undefined) ??
    DND35E_COMMAND_AUTHORITY_MATRIX.mountTasks[taskId]
  );
}

export function applyRiderMountCoverModifier(
  state: GameState,
  riderId: EntityId,
  coverMode: MountCoverMode
): GameState {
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

  // PHB p. 80 footnote 1 RAW: Armor check penalty applies ONLY when taskDef.appliesArmorCheckPenalty === true,
  // guarded against double-subtraction if Ride skill resolution already baked ACP into `acpApplied`.
  const rawRiderAcp = riderDag?.armorCheckPenalty ?? riderDag?.resolvedSkills['jump']?.acpApplied ?? 0;
  const alreadyAppliedRideAcp = Math.abs(riderDag?.resolvedSkills['ride']?.acpApplied ?? 0);
  const taskAcp =
    taskDef?.appliesArmorCheckPenalty === true && alreadyAppliedRideAcp === 0 ? -Math.abs(rawRiderAcp) : 0;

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
