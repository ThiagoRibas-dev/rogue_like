/**
 * @file Interaction reach resolution and touch-verb derivation SPOC (`M254f.1`).
 */

import type { Verb } from '../../constants/verbs.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { ApplyIntentTarget } from '../../types/intents/interaction.intents.ts';
import { REACH_PROBE_ITEM_TAG, REACH_PROBE_MAX_RANGE_TILES } from '../durability.system.ts';
import { resolveActorHusbandryProfile } from '../labor/pasture.system.ts';
import { computeRectDistanceTiles, getEntitySpatialProfile } from '../movement_footprint.ts';
import type { VerbHandlerDescriptor } from './verb_handler.types.ts';

/**
 * Static touch verbs owned by external ruleset/reaction/social handlers rather than a single fixed Console descriptor.
 */
export const STATIC_EXTERNAL_TOUCH_VERBS: ReadonlyArray<Verb> = [
  'open',
  'close',
  'lock',
  'unlock',
  'kick',
  'search',
  'disarm',
  'heal',
  'feint'
];

/**
 * Derives the canonical `TOUCH_INTERACTION_VERBS` set directly from registered `VerbHandlerDescriptor`s
 * (`requiresReach === true` → `verbs`) plus `STATIC_EXTERNAL_TOUCH_VERBS`.
 */
export function deriveTouchInteractionVerbs(descriptors: ReadonlyArray<VerbHandlerDescriptor>): ReadonlySet<Verb> {
  const verbs = new Set<Verb>(STATIC_EXTERNAL_TOUCH_VERBS);
  for (const descriptor of descriptors) {
    if (descriptor.requiresReach === true && descriptor.verbs !== undefined) {
      for (const verb of descriptor.verbs) {
        verbs.add(verb);
      }
    }
  }
  return verbs;
}

const REACH_PROBE_VERBS: ReadonlySet<Verb> = new Set<Verb>(['search', 'disarm']);

function hasReachProbeTool(state: GameState, actorId: EntityId, toolEntityId?: EntityId): boolean {
  const hasProbeTag = (itemId: EntityId): boolean => {
    const tags = (getComponent(state, itemId, ComponentType.Tags) as TagsComponent | undefined)?.tags;
    if (tags?.includes(REACH_PROBE_ITEM_TAG)) return true;
    const item = getComponent(state, itemId, ComponentType.Item) as ItemComponent | undefined;
    const defTags = item ? state.campaign.items[item.itemId]?.tags : undefined;
    return defTags?.includes(REACH_PROBE_ITEM_TAG) === true;
  };
  if (toolEntityId !== undefined && hasProbeTag(toolEntityId)) return true;
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  return inv?.items.some((id) => hasProbeTag(id)) === true;
}

/**
 * Resolves an actor's effective interaction reach (in Chebyshev footprint tiles) for a given verb,
 * factoring in creature natural reach, reach-probe tools (`10-ft pole`), declarative farming/husbandry
 * verb `reachTiles`, and active ruleset modifiers (e.g. Mage Hand `interaction_reach_tiles`).
 */
export function resolveActorInteractionReachTiles(
  state: GameState,
  actorId: EntityId,
  verb: Verb,
  toolEntityId?: EntityId
): number {
  const profile = getEntitySpatialProfile(state, actorId);
  let reachTiles = Math.max(1, profile.naturalReachTiles);
  if (REACH_PROBE_VERBS.has(verb) && hasReachProbeTool(state, actorId, toolEntityId)) {
    reachTiles = Math.max(reachTiles, REACH_PROBE_MAX_RANGE_TILES);
  }
  const customFarmingReach = state.campaign.farmingVerbs?.[verb]?.reachTiles;
  if (customFarmingReach !== undefined) {
    reachTiles = Math.max(reachTiles, customFarmingReach);
  }
  const customHusbandryReach = state.campaign.husbandryVerbs?.[verb]?.reachTiles;
  if (customHusbandryReach !== undefined) {
    reachTiles = Math.max(reachTiles, customHusbandryReach);
  }
  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.resolveInteractionReachTiles) {
    reachTiles = activeRuleset.resolveInteractionReachTiles(state, actorId, verb, reachTiles, toolEntityId);
  }
  return Math.max(1, reachTiles);
}

/**
 * Computes Chebyshev tile distance from `actorId`'s footprint to `target`, returning `0` for
 * `self` targets and items already carried or equipped by `actorId`.
 */
export function computeInteractionTargetDistanceTiles(
  state: GameState,
  actorId: EntityId,
  target: ApplyIntentTarget
): number | null {
  if (target.type === 'self') return 0;

  if (target.type === 'item') {
    const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (inv?.items.includes(target.itemEntityId)) return 0;
    const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
    if (equip?.slots.some((slot) => slot.equippedItem === target.itemEntityId)) return 0;
  } else if (target.type === 'entity' && target.entityId === actorId) {
    return 0;
  }

  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!actorPos) return null;
  const actorW = Math.max(1, actorPos.footprintWidth ?? 1);
  const actorH = Math.max(1, actorPos.footprintHeight ?? 1);

  if (target.type === 'tile') {
    return computeRectDistanceTiles(actorPos.x, actorPos.y, actorW, actorH, target.x, target.y, 1, 1);
  }

  const targetEntityId = target.type === 'entity' ? target.entityId : target.itemEntityId;
  const targetPos = getComponent(state, targetEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!targetPos) return null;

  return computeRectDistanceTiles(
    actorPos.x,
    actorPos.y,
    actorW,
    actorH,
    targetPos.x,
    targetPos.y,
    Math.max(1, targetPos.footprintWidth ?? 1),
    Math.max(1, targetPos.footprintHeight ?? 1)
  );
}

/** Returns true when `verb` is a creature-specific custom husbandry yield verb on `target`. */
export function isCustomYieldVerbOnTarget(state: GameState, target: ApplyIntentTarget, verb: Verb): boolean {
  if (target.type !== 'entity') return false;
  const profile = resolveActorHusbandryProfile(state, target.entityId);
  return profile?.yields.some((y) => y.verb === verb) === true;
}

/**
 * Evaluates whether `verb` requires reach against `target` using the derived `touchVerbs` set,
 * dynamic campaign farming/husbandry/yield registries, and any descriptor-level `requiresReach` predicate.
 */
export function checkTargetWithinInteractionReach(
  state: GameState,
  actorId: EntityId,
  verb: Verb,
  target: ApplyIntentTarget,
  touchVerbs: ReadonlySet<Verb>,
  descriptors: ReadonlyArray<VerbHandlerDescriptor>,
  toolEntityId?: EntityId
): boolean {
  const requiresReach =
    touchVerbs.has(verb) ||
    state.campaign.farmingVerbs?.[verb] !== undefined ||
    state.campaign.husbandryVerbs?.[verb] !== undefined ||
    isCustomYieldVerbOnTarget(state, target, verb) ||
    descriptors.some((d) => typeof d.requiresReach === 'function' && d.requiresReach(state, verb, target));
  if (!requiresReach) return true;
  const dist = computeInteractionTargetDistanceTiles(state, actorId, target);
  if (dist === null) return true;
  return dist <= resolveActorInteractionReachTiles(state, actorId, verb, toolEntityId);
}
