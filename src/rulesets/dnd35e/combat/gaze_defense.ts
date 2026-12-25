/**
 * @file D&D 3.5e-specific vision / gaze defense tactical stance group (`normal_gaze` / `avert_eyes` / `close_eyes`).
 * Never exposed in Classic roguelike UI or Tier 1 Console defaults (M241 User Decision Q2).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { type ConsoleStanceGroupOption, resolveActiveStanceInGroup } from '../../../systems/stance.system.ts';
import { ComponentType, type TacticalDoctrineComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_GAZE_DEFENSE_KEY } from '../constants/protocol_keys.constants.ts';
import { collectActorEffectBundles } from '../effect_bundle.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Canonical D&D 3.5e gaze defense mode union. */
export type DnD35GazeDefenseMode =
  | typeof DND35E_GAZE_DEFENSE_KEY.Normal
  | typeof DND35E_GAZE_DEFENSE_KEY.AvertEyes
  | typeof DND35E_GAZE_DEFENSE_KEY.CloseEyes;

/** Declarative D&D 3.5e `gaze_defense` Tactical Stance Group options. */
export const DND35E_GAZE_DEFENSE_STANCE_OPTIONS: ReadonlyArray<ConsoleStanceGroupOption> = [
  {
    groupId: DND35E_GAZE_DEFENSE_KEY.StanceGroup,
    stanceId: DND35E_GAZE_DEFENSE_KEY.Normal,
    label: 'Normal Vision',
    isDefaultInGroup: true,
    tooltipText: 'Normal vision (no gaze protection).'
  },
  {
    groupId: DND35E_GAZE_DEFENSE_KEY.StanceGroup,
    stanceId: DND35E_GAZE_DEFENSE_KEY.AvertEyes,
    label: 'Avert Eyes',
    grantsSelfTag: DND35E_GAZE_DEFENSE_KEY.TagAvertingEyes,
    tooltipText: 'Avert Eyes (50% chance to avoid gaze attacks; gaze-bearers gain 50% concealment against you).'
  },
  {
    groupId: DND35E_GAZE_DEFENSE_KEY.StanceGroup,
    stanceId: DND35E_GAZE_DEFENSE_KEY.CloseEyes,
    label: 'Close Eyes',
    grantsSelfTags: [DND35E_GAZE_DEFENSE_KEY.TagEyesClosed, 'condition:blinded'],
    tooltipText: 'Close Eyes (100% immune to gaze attacks; you are Blinded while eyes remain closed).'
  }
];

/**
 * Resolves an actor's active D&D 3.5e gaze defense mode from `TacticalDoctrineComponent`.
 * @param doctrine Actor's `TacticalDoctrineComponent`.
 * @returns Active `DnD35GazeDefenseMode` (`'normal_gaze'`, `'avert_eyes'`, or `'close_eyes'`).
 */
export function resolveActorGazeDefenseMode(doctrine: TacticalDoctrineComponent | undefined): DnD35GazeDefenseMode {
  const active = resolveActiveStanceInGroup(
    doctrine,
    DND35E_GAZE_DEFENSE_KEY.StanceGroup,
    DND35E_GAZE_DEFENSE_STANCE_OPTIONS,
    true
  );
  if (active === DND35E_GAZE_DEFENSE_KEY.AvertEyes) return DND35E_GAZE_DEFENSE_KEY.AvertEyes;
  if (active === DND35E_GAZE_DEFENSE_KEY.CloseEyes) return DND35E_GAZE_DEFENSE_KEY.CloseEyes;
  return DND35E_GAZE_DEFENSE_KEY.Normal;
}

/**
 * Checks whether an entity currently has `close_eyes` selected in `gaze_defense`.
 * @param state Readonly GameState.
 * @param entityId Subject entity ID.
 * @returns True if the actor is voluntarily closing their eyes.
 */
export function isActorBlindedByGazeDefense(state: Readonly<GameState>, entityId: EntityId): boolean {
  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  return resolveActorGazeDefenseMode(doctrine) === DND35E_GAZE_DEFENSE_KEY.CloseEyes;
}

/**
 * Returns true if `entityId` has any active gaze attack proximity aura on its race, subtype, template, or feats.
 * Used when applying 50% concealment against attackers who are averting their eyes.
 * @param state Readonly GameState.
 * @param entityId Potential gaze-bearer entity ID.
 * @returns True if `entityId` emits at least one gaze attack aura.
 */
export function actorEmitsGazeAura(state: Readonly<GameState>, entityId: EntityId): boolean {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return false;
  const dndData = getDnD35EntityData(state as GameState, entityId);
  for (const { bundle } of collectActorEffectBundles(dndData, sysContent)) {
    if ((bundle.proximityAuras ?? []).some((a) => a.isGazeAttack === true)) {
      return true;
    }
  }
  return false;
}
