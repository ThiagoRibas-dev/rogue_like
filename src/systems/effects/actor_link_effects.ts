/**
 * @file Canonical Item/Ability-Triggered Actor Spawn & Control Composition SPOC (`M219`).
 * Handles summoning new actors near the activator, linking existing target actors, enforcing
 * one-at-a-time replacement/release, tracking service duration, and delegating binding contests
 * through `RulesetContract.resolveActorControlContest?`.
 */

import { getFactionRelation } from '../../utils/faction.ts';
import { addComponent, getComponent, queryEntities, removeComponent, removeEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../../core/ecs/ecs_spawner.ts';
import { rng } from '../../core/rng.ts';
import { addActor } from '../../core/scheduler.ts';
import { getTileDefAt } from '../../map/map_accessor.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { ItemEffectDefinition } from '../../types/campaign/item.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type PositionComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { updateControllerLink } from '../companion_commands.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';

const EFFECT_GROUP_TAG_PREFIX = 'effect_group:' as const;

function findOpenSpawnTileNearActor(
  state: Readonly<GameState>,
  center: PositionComponent
): { readonly x: number; readonly y: number; readonly z: number } {
  const z = center.z ?? 0;
  const offsets: ReadonlyArray<readonly [number, number]> = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [0, 2],
    [2, 0],
    [0, -2],
    [-2, 0]
  ];
  for (const [dx, dy] of offsets) {
    const nx = center.x + dx;
    const ny = center.y + dy;
    if (nx < 0 || ny < 0 || nx >= state.map.width || ny >= state.map.height) continue;
    if (!getTileDefAt(state, nx, ny, z)?.walkable) continue;
    const blockers = getEntitiesAtPosition(state, nx, ny, z).filter((id) => {
      const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return getComponent(state, id, ComponentType.Actor) !== undefined && (f === undefined || f.hp > 0);
    });
    if (blockers.length === 0) {
      return { x: nx, y: ny, z };
    }
  }
  return { x: center.x, y: center.y, z };
}

function alignLinkedActorToControllerFaction(
  state: GameState,
  controllerId: EntityId,
  linkedEntityId: EntityId
): GameState {
  const controllerFaction = getComponent(state, controllerId, ComponentType.Faction);
  if (!controllerFaction) return state;
  return addComponent(state, linkedEntityId, {
    type: ComponentType.Faction,
    factionId: controllerFaction.factionId
  });
}

function releaseReplacedExclusiveLinks(state: GameState, controllerId: EntityId, groupTag: string): GameState {
  let nextState = state;
  for (const entityId of queryEntities(state, [ComponentType.ControllerLink])) {
    const link = getComponent(nextState, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    if (!link || link.controllerEntityId !== controllerId || !link.tags.includes(groupTag)) {
      continue;
    }
    const releasedName = resolveEntityDisplayName(nextState, entityId, 'The bound creature');
    if (link.tags.includes('summon') || link.tags.includes('temporary_ally')) {
      nextState = removeEntity(nextState, entityId);
      nextState = addMessage(
        nextState,
        `${releasedName} is dismissed as a new bond takes its place.`,
        MessageLogCategory.System
      );
    } else {
      nextState = removeComponent(nextState, entityId, ComponentType.ControllerLink);
      nextState = addMessage(nextState, `${releasedName} is released from your control.`, MessageLogCategory.System);
    }
  }
  return nextState;
}

/**
 * Resolves a `'spawn_actor_link'` `ItemEffectDefinition`:
 * - When `explicitTargetId` is provided (or no template is specified), attempts to control an existing target actor;
 *   otherwise spawns a new actor from `entityTemplateId` / `candidateTemplateIds`.
 * - Enforces `oneAtATime` exclusive replacement before linking the newly controlled/summoned actor.
 * - Delegates `requiresControlContest` checks to `RulesetContract.resolveActorControlContest?`.
 * - Tracks `expirationTurn` cleanly on `ControllerLinkComponent` for deterministic release/despawn.
 */
export function resolveSpawnActorLinkEffect(
  state: GameState,
  userId: EntityId,
  effectDef: ItemEffectDefinition,
  sourceName: string,
  explicitTargetId?: EntityId
): GameState {
  const cfg = effectDef.spawnActorLink;
  if (!cfg) {
    return addMessage(state, `${sourceName} has no actor-link configuration.`, MessageLogCategory.System);
  }

  const groupKey = cfg.exclusiveGroupId ?? effectDef.id;
  const groupTag = `${EFFECT_GROUP_TAG_PREFIX}${groupKey}`;
  let nextState = state;
  let targetEntityId = explicitTargetId;
  let spawnedNewActor = false;

  if (targetEntityId === undefined) {
    const candidates =
      cfg.candidateTemplateIds && cfg.candidateTemplateIds.length > 0
        ? cfg.candidateTemplateIds
        : cfg.entityTemplateId
          ? [cfg.entityTemplateId]
          : [];
    const availableTemplates = candidates.filter((tid) => nextState.campaign.entities[tid] !== undefined);
    if (availableTemplates.length === 0) {
      return addMessage(nextState, `Nothing answers the call of ${sourceName}.`, MessageLogCategory.System);
    }

    const pickedTemplateId =
      availableTemplates.length === 1
        ? availableTemplates[0]!
        : availableTemplates[Math.floor(rng.getUniform() * availableTemplates.length)]!;
    const userPos = getComponent(nextState, userId, ComponentType.Position) as PositionComponent | undefined;
    const spawnPos = userPos ? findOpenSpawnTileNearActor(nextState, userPos) : { x: 0, y: 0, z: 0 };

    const [afterSpawn, createdId] = spawnEntity(
      nextState,
      pickedTemplateId,
      spawnPos.x,
      spawnPos.y,
      undefined,
      undefined,
      spawnPos.z
    );
    nextState = afterSpawn;
    targetEntityId = createdId;
    spawnedNewActor = true;
    if (getComponent(nextState, targetEntityId, ComponentType.Actor)) {
      addActor(targetEntityId);
    }
  }

  let controlled = true;
  let effectiveDurationTurns = cfg.durationTurns;
  let contestReason: string | undefined;

  if (cfg.requiresControlContest || !spawnedNewActor) {
    const contestOutcome = getActiveRuleset(nextState).resolveActorControlContest?.(nextState, {
      controllerId: userId,
      targetEntityId,
      sourceName,
      effectId: effectDef.id,
      linkKind: cfg.linkKind,
      ...(cfg.controlDifficulty !== undefined ? { controlDifficulty: cfg.controlDifficulty } : {})
    });
    if (contestOutcome !== null && contestOutcome !== undefined) {
      controlled = contestOutcome.controlled;
      if (contestOutcome.durationTurns !== undefined) {
        effectiveDurationTurns = contestOutcome.durationTurns;
      }
      contestReason = contestOutcome.reason;
    } else if (cfg.requiresControlContest && cfg.controlDifficulty !== undefined && effectDef.value > 0) {
      controlled = effectDef.value >= cfg.controlDifficulty;
    }
  }

  const targetName = resolveEntityDisplayName(nextState, targetEntityId, 'the summoned creature');
  if (!controlled) {
    const targetFaction = getComponent(nextState, targetEntityId, ComponentType.Faction);
    const controllerFaction = getComponent(nextState, userId, ComponentType.Faction);
    if (targetFaction && controllerFaction && getFactionRelation(nextState, targetEntityId, userId) !== 'hostile') {
      const existingTags =
        (getComponent(nextState, targetEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      nextState = addComponent(nextState, targetEntityId, {
        type: ComponentType.Tags,
        tags: Array.from(new Set([...existingTags, 'unbound', 'hostile_summon']))
      });
    }
    const failMsg = contestReason ?? `You fail to assert control over ${targetName} with ${sourceName}!`;
    return addMessage(nextState, failMsg, MessageLogCategory.System);
  }

  if (cfg.oneAtATime) {
    nextState = releaseReplacedExclusiveLinks(nextState, userId, groupTag);
  }

  const baseTurn = Math.max(0, Math.floor(nextState.globalTurn ?? 0));
  const expirationTurn =
    effectiveDurationTurns !== undefined ? baseTurn + Math.max(1, effectiveDurationTurns) : undefined;
  const linkTags: string[] = [cfg.linkKind, groupTag];
  if (spawnedNewActor || cfg.linkKind === 'summon') {
    linkTags.push('summon', 'temporary_ally');
  }

  nextState = alignLinkedActorToControllerFaction(nextState, userId, targetEntityId);
  nextState = updateControllerLink(nextState, targetEntityId, {
    controllerEntityId: userId,
    tags: Array.from(new Set(linkTags)),
    role: cfg.linkRole,
    stance: 'defensive',
    ...(expirationTurn !== undefined ? { expirationTurn } : {})
  });

  const msg = effectDef.message
    .replace('{item}', sourceName)
    .replace('{target}', targetName)
    .replace('{value}', String(effectDef.value));
  return addMessage(nextState, msg, MessageLogCategory.System);
}
