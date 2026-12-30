/**
 * @file D&D 3.5e Tome of Battle Maneuver & Stance Execution Facade.
 * Validates `initiationCondition` gates and delegates execution to polymorphic
 * `MANEUVER_TYPE_UNITS` (`maneuver_type_units.ts`), while re-exporting healing and recovery helpers.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { ComponentType, type PropertyOverlayComponent, type TagsComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import {
  dispatchManeuverTypeUnit,
  type ManeuverInitiationOptions,
  type ManeuverInitiationResult
} from './maneuver_type_units.ts';

export type { ManeuverInitiationOptions, ManeuverInitiationResult };

export {
  applyDnD35eHealingToActor,
  resolveActiveMartialStanceDefinitions,
  resolveActiveMartialStanceOnHitHeal,
  resolveSteelyResolveHealPriority,
  selectBestHealingRecipient
} from './maneuver_healing.ts';

export {
  executeDeckRecoveryAction,
  recoverSingleMartialManeuver,
  type DeckRecoveryActionOptions,
  type DeckRecoveryActionResult
} from './maneuver_recovery.ts';

/**
 * Initiates a granted Martial Maneuver or activates a known Martial Stance for `actorId`.
 * Evaluates declarative `initiationCondition` tags and delegates to polymorphic `MANEUVER_TYPE_UNITS`.
 */
export function executeDnD35eManeuverInitiation(
  state: GameState,
  actorId: EntityId,
  maneuverId: string,
  targetEntityId?: EntityId,
  options?: ManeuverInitiationOptions
): ManeuverInitiationResult {
  const sysContent = getDnD35SystemContent(state.campaign);
  const maneuverDef = sysContent?.maneuvers?.[maneuverId];
  if (!sysContent || !maneuverDef) {
    const msg = `Unknown martial maneuver "${maneuverId}".`;
    return { state: addMessage(state, msg, MessageLogCategory.System), success: false, reason: msg };
  }

  const rawDnd = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(state, actorId),
    getComponent(state, actorId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );
  const situational = resolveEntitySituationalTagContext(state, actorId, rawDnd);
  const rawTags = (getComponent(state, actorId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const selfTags = projectDnD35ActorSemanticTags(
    rawDnd,
    rawTags,
    situational,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats,
    sysContent.conditionEffects
  );

  if (
    maneuverDef.initiationCondition &&
    !matchesEntityTagCondition(maneuverDef.initiationCondition, undefined, undefined, selfTags)
  ) {
    const msg = `Cannot initiate ${maneuverDef.name}: initiation condition not met (e.g. must stand on solid ground).`;
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Condition Unmet',
        logMessage: msg
      }),
      success: false,
      reason: msg
    };
  }

  return dispatchManeuverTypeUnit({
    state,
    actorId,
    maneuverDef,
    rawDnd,
    selfTags,
    sysContent,
    ...(targetEntityId !== undefined ? { targetEntityId } : {}),
    ...(options !== undefined ? { options } : {})
  });
}
