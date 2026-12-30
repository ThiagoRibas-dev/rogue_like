import { DEFAULT_GAMBIT_HP_THRESHOLD_PERCENT } from '../constants/command_authority.constants.ts';
import { getComponent } from '../core/ecs/ecs_core.ts';
import { queryEntitiesInRadius } from '../core/ecs/ecs_spatial.ts';
import { toMapTileKey } from '../map/map_accessor.ts';
import {
  resolveActorCommandAuthorityProfile,
  resolveGambitVocabulary,
  updateControllerLink
} from '../systems/companion_commands.system.ts';
import {
  computeRectDistanceTiles,
  computeRectNearestDelta,
  getEntitySpatialProfile
} from '../systems/movement_footprint.ts';
import type { StanceOptionDefinition } from '../types/campaign/vocabularies.ts';
import type { CompanionGambitRule, GambitActionId } from '../types/command_authority.types.ts';
import {
  type AIComponent,
  ComponentType,
  type CompanionStance,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type TacticalDoctrineComponent,
  type TagsComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import { isHostile } from '../utils/faction.ts';
import { resolveCompanionStanceProfile } from '../utils/companion_profiles.ts';
import { computeHpaStepForActor } from './pathfinding_hpa.ts';

/** Default tile distance within which a following companion stops approaching its controller. */
export const DEFAULT_COMPANION_FOLLOW_DISTANCE = 2;

/** Default maximum tile distance a companion may stray from its controller before leashing back. */
export const DEFAULT_COMPANION_LEASH_RADIUS = 8;

/** Default radius around the controller within which a Defensive companion engages enemies. */
export const DEFAULT_COMPANION_DEFEND_RADIUS = 3;

/** Default self-defense radius within which a Defensive companion engages enemies directly threatening it. */
export const DEFAULT_COMPANION_SELF_DEFEND_RADIUS = 2;

/** Default aggro radius for hunt behavior when none is configured. */
export const DEFAULT_AI_AGGRO_RADIUS = 5;

/** Default range for ranged spell attacks when no explicit range is provided. */
export const DEFAULT_RANGED_SPELL_RANGE = 6;

const HUNDRED_PERCENT = 100;

/** Extra vertical distance penalty weight applied when ranking 3D targets across Z strata. */
const Z_TARGET_DISTANCE_WEIGHT = 2;

/** Padding added to spatial radius queries to capture multi-tile footprints anchored near the range rim. */
const MULTITILE_SEARCH_PADDING = 4;

/** Threat priority bonuses for taunt/high-threat tags and near-death finishers. */
const TAUNT_TAG_PRIORITY_BONUS = 2.5;
const HIGH_THREAT_TAG_PRIORITY_BONUS = 1.0;
const LOW_HP_FINISHER_THRESHOLD = 0.3;
const LOW_HP_FINISHER_BONUS = 0.75;

function resolveActiveStanceTargetingRules(
  state: Readonly<GameState>,
  entityId: EntityId
): StanceOptionDefinition['targetingRules'] | undefined {
  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const groups = state.campaign.stanceGroups;
  if (!doctrine?.activeStanceGroups || !groups) return undefined;
  for (const [groupId, optionIds] of Object.entries(doctrine.activeStanceGroups)) {
    const group = groups[groupId];
    if (!group) continue;
    for (const optionId of optionIds) {
      const opt = group.options.find((o) => o.id === optionId);
      if (opt?.targetingRules) {
        return opt.targetingRules;
      }
    }
  }
  return undefined;
}

function computeTargetSelectionScore(
  state: Readonly<GameState>,
  candidate: ResolvedAITarget,
  targetingRules?: StanceOptionDefinition['targetingRules']
): number {
  const dzAbs = Math.abs(candidate.dz ?? 0);
  let score = candidate.distance + dzAbs * (Z_TARGET_DISTANCE_WEIGHT - 1);

  const tags = (getComponent(state, candidate.targetId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  if (tags.includes('taunt') || tags.includes('status:taunting')) {
    score -= TAUNT_TAG_PRIORITY_BONUS;
  } else if (tags.includes('high_threat')) {
    score -= HIGH_THREAT_TAG_PRIORITY_BONUS;
  }

  const fighter = getComponent(state, candidate.targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter && fighter.maxHp > 0) {
    const hpRatio = fighter.hp / fighter.maxHp;
    if (targetingRules?.preferLowestHp === true) {
      score += hpRatio * 4;
    } else if (targetingRules?.preferNearest !== true && hpRatio <= LOW_HP_FINISHER_THRESHOLD) {
      score -= LOW_HP_FINISHER_BONUS;
    }
  }

  return score;
}

/**
 * Resolved hostile target metadata returned by AI target selection.
 */
export interface ResolvedAITarget {
  readonly targetId: EntityId;
  readonly distance: number;
  readonly dx: number;
  readonly dy: number;
  readonly dz?: number | undefined;
}

/**
 * Result of evaluating a companion's ordered Custom-GX / FFXII Gambit rule table.
 */
export interface EvaluatedCompanionGambitDirective {
  readonly matchedRule: CompanionGambitRule;
  readonly action: GambitActionId;
  readonly preferredTarget?: ResolvedAITarget | undefined;
  readonly immediateIntent?: Intent | null | undefined;
}

/**
 * Clears stale or invalid focus-target directives (`commandTargetId`) from a companion's
 * `ControllerLinkComponent` when the target no longer exists, has fallen (`hp <= 0`), or is no longer hostile.
 * Routes through `updateControllerLink` so `role`, `assignedZoneId`, `trainedTricks`, and `gambits` are preserved.
 *
 * @param state The current GameState.
 * @param entityId The AI entity taking its turn.
 * @returns Updated GameState with any invalid `commandTargetId` removed.
 */
export function sanitizeCompanionControllerLink(state: GameState, entityId: EntityId): GameState {
  const link = getComponent(state, entityId, ComponentType.ControllerLink);
  if (!link || link.commandTargetId === undefined) {
    return state;
  }

  const targetId = link.commandTargetId;
  const targetExists = state.entities.includes(targetId);
  const targetPos = targetExists ? getComponent(state, targetId, ComponentType.Position) : undefined;
  const targetFighter = targetExists ? getComponent(state, targetId, ComponentType.Fighter) : undefined;
  const targetAlive = targetFighter !== undefined && targetFighter.hp > 0;
  const stillHostile = targetExists && isHostile(state, entityId, targetId);

  if (targetExists && targetPos !== undefined && targetAlive && stillHostile) {
    return state;
  }

  return updateControllerLink(state, entityId, { commandTargetId: null });
}

/**
 * Checks whether a candidate target is eligible given optional FOV and melee hold constraints.
 */
function isCandidateTargetInRange(
  state: GameState,
  attackerId: EntityId,
  attackerX: number,
  attackerY: number,
  targetId: EntityId,
  maxRange: number,
  fov?: ReadonlySet<number>,
  holdMeleeOnly?: boolean,
  stance?: CompanionStance
): ResolvedAITarget | null {
  if (targetId === attackerId) return null;

  const otherPos = getComponent(state, targetId, ComponentType.Position);
  const otherFighter = getComponent(state, targetId, ComponentType.Fighter);
  if (!otherPos || !otherFighter || otherFighter.hp <= 0) return null;
  if (!isHostile(state, attackerId, targetId)) return null;

  if (fov !== undefined) {
    if (!fov.has(toMapTileKey(state.map, otherPos.x, otherPos.y, otherPos.z ?? 0))) return null;
  }

  const attackerPos = getComponent(state, attackerId, ComponentType.Position);
  const attackerW = attackerPos?.footprintWidth ?? 1;
  const attackerH = attackerPos?.footprintHeight ?? 1;
  const otherW = otherPos.footprintWidth ?? 1;
  const otherH = otherPos.footprintHeight ?? 1;
  const dz = (otherPos.z ?? 0) - (attackerPos?.z ?? 0);
  const hDistance = computeRectDistanceTiles(
    attackerX,
    attackerY,
    attackerW,
    attackerH,
    otherPos.x,
    otherPos.y,
    otherW,
    otherH
  );
  const distance = Math.max(hDistance, Math.abs(dz));
  const delta = computeRectNearestDelta(
    attackerX,
    attackerY,
    attackerW,
    attackerH,
    otherPos.x,
    otherPos.y,
    otherW,
    otherH
  );

  if (distance > maxRange) return null;
  if (holdMeleeOnly && resolveCompanionStanceProfile(stance).restrictsHoldMeleeToReach) {
    const reachTiles = getEntitySpatialProfile(state, attackerId).naturalReachTiles;
    if (distance > reachTiles) return null;
  }

  return { targetId, distance, dx: delta.dx, dy: delta.dy, ...(dz !== 0 ? { dz } : {}) };
}

function isEntityCasterOrRanged(state: Readonly<GameState>, targetId: EntityId): boolean {
  const ai = getComponent(state, targetId, ComponentType.AI) as AIComponent | undefined;
  if (ai) {
    const profile = state.campaign.ai[ai.profileId];
    if (profile?.behaviors.some((b) => b.behaviorId === 'spell' || b.behaviorId === 'ranged')) {
      return true;
    }
  }
  const tags = (getComponent(state, targetId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  if (tags.some((t) => t.includes('caster') || t.includes('archer') || t.includes('ranged') || t.includes('mage'))) {
    return true;
  }
  const equip = getComponent(state, targetId, ComponentType.Equipment) as EquipmentComponent | undefined;
  for (const slot of equip?.slots ?? []) {
    if (slot.equippedItem === null) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
    if (itemDef?.tags?.includes('ranged')) {
      return true;
    }
  }
  return false;
}

function collectValidHostileCandidates(
  state: GameState,
  entityId: EntityId,
  pos: PositionComponent,
  maxRange: number,
  fov?: ReadonlySet<number>,
  holdMeleeOnly?: boolean,
  stance?: CompanionStance
): ReadonlyArray<ResolvedAITarget> {
  const footprintPad = Math.max(pos.footprintWidth ?? 1, pos.footprintHeight ?? 1, MULTITILE_SEARCH_PADDING);
  const nearbyIds = queryEntitiesInRadius(state, pos.x, pos.y, pos.z ?? 0, maxRange + footprintPad, {
    maxDz: maxRange,
    excludeEntityId: entityId
  });
  const results: ResolvedAITarget[] = [];
  for (const candidateId of nearbyIds) {
    const candidate = isCandidateTargetInRange(
      state,
      entityId,
      pos.x,
      pos.y,
      candidateId,
      maxRange,
      fov,
      holdMeleeOnly,
      stance
    );
    if (candidate !== null) {
      results.push(candidate);
    }
  }
  return results;
}

function selectTargetForGambitAction(
  state: GameState,
  action: GambitActionId,
  candidates: ReadonlyArray<ResolvedAITarget>,
  leaderPos: PositionComponent | undefined
): ResolvedAITarget | undefined {
  if (candidates.length === 0) return undefined;

  switch (action) {
    case 'focus_leader_attacker': {
      if (!leaderPos) return candidates[0];
      let best: ResolvedAITarget | undefined;
      let bestLeaderDist = Infinity;
      for (const c of candidates) {
        const cPos = getComponent(state, c.targetId, ComponentType.Position);
        if (!cPos) continue;
        const distToLeader = Math.max(Math.abs(cPos.x - leaderPos.x), Math.abs(cPos.y - leaderPos.y));
        if (distToLeader < bestLeaderDist) {
          bestLeaderDist = distToLeader;
          best = c;
        }
      }
      return best;
    }
    case 'focus_weakest_enemy': {
      let best: ResolvedAITarget | undefined;
      let minHp = Infinity;
      for (const c of candidates) {
        const f = getComponent(state, c.targetId, ComponentType.Fighter) as FighterComponent | undefined;
        const hp = f?.hp ?? Infinity;
        if (hp < minHp || (hp === minHp && best && c.distance < best.distance)) {
          minHp = hp;
          best = c;
        }
      }
      return best;
    }
    case 'focus_caster_or_ranged': {
      const casterCandidates = candidates.filter((c) => isEntityCasterOrRanged(state, c.targetId));
      const pool = casterCandidates.length > 0 ? casterCandidates : candidates;
      let best = pool[0]!;
      for (const c of pool) {
        if (c.distance < best.distance) best = c;
      }
      return best;
    }
    case 'focus_nearest_enemy':
    case 'use_offensive_ability':
    default: {
      let best = candidates[0]!;
      for (const c of candidates) {
        if (c.distance < best.distance) best = c;
      }
      return best;
    }
  }
}

/**
 * Evaluates a companion's ordered Custom-GX / FFXII Gambit rules (`ControllerLinkComponent.gambits`)
 * when its live `CommandAuthorityProfile.canEditGambits` is true (`battle` authority is `tactical_directive` or `direct_control`).
 * Returns the first matching rule's tactical directive (`preferredTarget` or immediate defensive/retreat intent).
 *
 * @param state Current GameState.
 * @param entityId Companion EntityId.
 * @param maxRange Maximum engagement radius.
 * @param fov Optional computed field-of-view set.
 * @param holdMeleeOnly Whether melee reach constraints apply on hold stance.
 * @returns Matched Gambit directive, or `null` if no gambit rule matched.
 */
export function evaluateCompanionGambits(
  state: GameState,
  entityId: EntityId,
  maxRange: number = DEFAULT_COMPANION_LEASH_RADIUS,
  fov?: ReadonlySet<number>,
  holdMeleeOnly: boolean = false
): EvaluatedCompanionGambitDirective | null {
  const link = getComponent(state, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (!link || !link.gambits || link.gambits.length === 0) return null;

  const authority = resolveActorCommandAuthorityProfile(state, link.controllerEntityId, entityId);
  if (!authority.canEditGambits) return null;

  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return null;

  const selfFighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const leaderFighter = getComponent(state, link.controllerEntityId, ComponentType.Fighter) as
    FighterComponent | undefined;
  const leaderPos = getComponent(state, link.controllerEntityId, ComponentType.Position) as
    PositionComponent | undefined;

  const selfHpPercent =
    selfFighter && selfFighter.maxHp > 0 ? (selfFighter.hp / selfFighter.maxHp) * HUNDRED_PERCENT : HUNDRED_PERCENT;
  const leaderHpPercent =
    leaderFighter && leaderFighter.maxHp > 0
      ? (leaderFighter.hp / leaderFighter.maxHp) * HUNDRED_PERCENT
      : HUNDRED_PERCENT;

  const candidates = collectValidHostileCandidates(
    state,
    entityId,
    pos,
    maxRange,
    fov,
    holdMeleeOnly,
    link.stance ?? 'defensive'
  );

  const gambitVocab = resolveGambitVocabulary(state.campaign);

  for (const rule of link.gambits) {
    if (!rule.enabled) continue;
    const condDef = gambitVocab.conditions[rule.when];
    const condKind = condDef?.kind ?? rule.when;
    const threshold = rule.threshold ?? condDef?.defaultThreshold ?? DEFAULT_GAMBIT_HP_THRESHOLD_PERCENT;
    let conditionMet = false;
    let filteredCandidates: ReadonlyArray<ResolvedAITarget> = candidates;

    switch (condKind) {
      case 'always':
        conditionMet = candidates.length > 0 || rule.then === 'retreat_to_leader' || rule.then === 'hold_and_defend';
        break;
      case 'self_hp_below':
        conditionMet = selfHpPercent < threshold;
        break;
      case 'leader_hp_below':
        conditionMet = leaderHpPercent < threshold;
        break;
      case 'leader_under_attack': {
        if (leaderPos) {
          const threatening = candidates.filter((c) => {
            const cPos = getComponent(state, c.targetId, ComponentType.Position);
            if (!cPos) return false;
            const d = Math.max(Math.abs(cPos.x - leaderPos.x), Math.abs(cPos.y - leaderPos.y));
            return d <= DEFAULT_COMPANION_DEFEND_RADIUS;
          });
          if (threatening.length > 0) {
            conditionMet = true;
            filteredCandidates = threatening;
          }
        }
        break;
      }
      case 'enemy_is_caster_or_ranged': {
        const casters = candidates.filter((c) => isEntityCasterOrRanged(state, c.targetId));
        if (casters.length > 0) {
          conditionMet = true;
          filteredCandidates = casters;
        }
        break;
      }
      case 'enemy_hp_below': {
        const wounded = candidates.filter((c) => {
          const f = getComponent(state, c.targetId, ComponentType.Fighter) as FighterComponent | undefined;
          if (!f || f.maxHp <= 0) return false;
          return (f.hp / f.maxHp) * HUNDRED_PERCENT < threshold;
        });
        if (wounded.length > 0) {
          conditionMet = true;
          filteredCandidates = wounded;
        }
        break;
      }
      case 'enemy_adjacent': {
        const reach = getEntitySpatialProfile(state, entityId).naturalReachTiles;
        const adjacent = candidates.filter((c) => c.distance <= reach);
        if (adjacent.length > 0) {
          conditionMet = true;
          filteredCandidates = adjacent;
        }
        break;
      }
      case 'target_has_tag':
      case 'target_tag_match': {
        const reqTags = condDef?.targetTagsAny ?? (condDef?.tag ? [condDef.tag] : []);
        if (reqTags.length > 0) {
          const tagged = candidates.filter((c) => {
            const tComp = getComponent(state, c.targetId, ComponentType.Tags) as TagsComponent | undefined;
            return (tComp?.tags ?? []).some((t) => reqTags.includes(t));
          });
          if (tagged.length > 0) {
            conditionMet = true;
            filteredCandidates = tagged;
          }
        }
        break;
      }
      case 'self_has_tag': {
        const reqTags = condDef?.selfTagsAny ?? (condDef?.tag ? [condDef.tag] : []);
        if (reqTags.length > 0) {
          const selfTags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
          conditionMet = selfTags.some((t) => reqTags.includes(t)) && candidates.length > 0;
        }
        break;
      }
      case 'leader_has_tag': {
        const reqTag = condDef?.tag;
        if (reqTag) {
          const leaderTags =
            (getComponent(state, link.controllerEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
          conditionMet = leaderTags.includes(reqTag) && candidates.length > 0;
        }
        break;
      }
      default: {
        if (
          condDef?.evaluatorKind === 'target_tag_match' ||
          (condDef?.targetTagsAny && condDef.targetTagsAny.length > 0)
        ) {
          const reqTags = condDef.targetTagsAny ?? (condDef.tag ? [condDef.tag] : []);
          const tagged = candidates.filter((c) => {
            const tComp = getComponent(state, c.targetId, ComponentType.Tags) as TagsComponent | undefined;
            return (tComp?.tags ?? []).some((t) => reqTags.includes(t));
          });
          if (tagged.length > 0) {
            conditionMet = true;
            filteredCandidates = tagged;
          }
        } else if (condDef?.selfTagsAny && condDef.selfTagsAny.length > 0) {
          const selfTags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
          conditionMet = selfTags.some((t) => condDef.selfTagsAny!.includes(t)) && candidates.length > 0;
        }
        break;
      }
    }

    if (!conditionMet) continue;

    const actionDef = gambitVocab.actions[rule.then];
    const actionKind = actionDef?.kind ?? actionDef?.actionMode ?? rule.then;

    if (actionKind === 'retreat_to_leader' || actionKind === 'use_support_or_heal') {
      if (leaderPos) {
        const distToLeader = Math.max(Math.abs(pos.x - leaderPos.x), Math.abs(pos.y - leaderPos.y));
        if (distToLeader > 1) {
          const step = computeHpaStepForActor(
            state,
            entityId,
            { x: pos.x, y: pos.y, z: pos.z ?? 0 },
            { x: leaderPos.x, y: leaderPos.y, z: leaderPos.z ?? 0 },
            { stopAdjacent: true, avoidSteppingOnGoal: true, checkActorOccupancy: true }
          );
          if (step) {
            return {
              matchedRule: rule,
              action: rule.then,
              immediateIntent: {
                type: IntentType.Move,
                entityId,
                dx: step.dx,
                dy: step.dy,
                ...(step.dz !== undefined ? { dz: step.dz } : {})
              }
            };
          }
        }
      }
      return {
        matchedRule: rule,
        action: rule.then,
        immediateIntent: { type: IntentType.Wait, entityId }
      };
    }

    if (actionKind === 'hold_and_defend') {
      const reach = getEntitySpatialProfile(state, entityId).naturalReachTiles;
      const adjacent = filteredCandidates.filter((c) => c.distance <= reach);
      const target = selectTargetForGambitAction(state, 'focus_nearest_enemy', adjacent, leaderPos);
      if (target) {
        return {
          matchedRule: rule,
          action: rule.then,
          preferredTarget: target
        };
      }
      return {
        matchedRule: rule,
        action: rule.then,
        immediateIntent: { type: IntentType.Wait, entityId }
      };
    }

    let actionPool = filteredCandidates;
    const actTags = actionDef?.targetTagsAny ?? (actionDef?.tag ? [actionDef.tag] : []);
    if ((actionKind === 'focus_target_with_tag' || actionKind === 'target_tag_priority') && actTags.length > 0) {
      const taggedPool = filteredCandidates.filter((c) => {
        const tComp = getComponent(state, c.targetId, ComponentType.Tags) as TagsComponent | undefined;
        return (tComp?.tags ?? []).some((t) => actTags.includes(t));
      });
      if (taggedPool.length > 0) {
        actionPool = taggedPool;
      }
    }

    const chosenTarget = selectTargetForGambitAction(state, actionKind, actionPool, leaderPos);
    if (chosenTarget) {
      return {
        matchedRule: rule,
        action: rule.then,
        preferredTarget: chosenTarget
      };
    }
  }

  return null;
}

/**
 * Resolves the highest-priority valid combat target for an AI entity.
 * When the entity carries a `ControllerLinkComponent`, enforces companion stances
 * (`passive`, `defensive`, `aggressive`, `hold`), focus-target overrides (`commandTargetId`),
 * Custom-GX / FFXII Gambit target rules (`ControllerLinkComponent.gambits`),
 * and controller leash distance. For unlinked entities, selects the nearest hostile within `maxRange`.
 *
 * @param state The current GameState.
 * @param entityId The AI entity searching for a target.
 * @param maxRange Maximum Chebyshev engagement range.
 * @param fov Optional computed field-of-view tile indices required for line-of-sight behaviors.
 * @param holdMeleeOnly When true (melee hunt), a `'hold'` stance entity only attacks adjacent (`distance === 1`) enemies.
 * @returns The selected target and delta vector, or `null` if no valid target should be engaged.
 */
export function resolveAITarget(
  state: GameState,
  entityId: EntityId,
  maxRange: number,
  fov?: ReadonlySet<number>,
  holdMeleeOnly = false
): ResolvedAITarget | null {
  const pos = getComponent(state, entityId, ComponentType.Position);
  if (!pos) return null;

  const link = getComponent(state, entityId, ComponentType.ControllerLink);
  const stanceProfile = link ? resolveCompanionStanceProfile(link.stance) : undefined;
  const stance: CompanionStance | undefined = stanceProfile?.stance;

  if (stanceProfile && !stanceProfile.initiatesCombat) {
    return null;
  }

  const leashRadius = link?.leashRadius ?? DEFAULT_COMPANION_LEASH_RADIUS;
  const controllerPos = link ? getComponent(state, link.controllerEntityId, ComponentType.Position) : undefined;
  const distToController = controllerPos
    ? Math.max(Math.abs(pos.x - controllerPos.x), Math.abs(pos.y - controllerPos.y))
    : 0;

  if (link && stanceProfile?.enforcesLeash && controllerPos !== undefined && distToController > leashRadius) {
    return null;
  }

  const targetingRules = resolveActiveStanceTargetingRules(state, entityId);
  const effectiveRange = Math.max(1, maxRange + (targetingRules?.aggroRadiusBonus ?? 0));

  if (link?.commandTargetId !== undefined) {
    const commanded = isCandidateTargetInRange(
      state,
      entityId,
      pos.x,
      pos.y,
      link.commandTargetId,
      effectiveRange,
      fov,
      holdMeleeOnly,
      stance
    );
    if (commanded !== null) {
      return commanded;
    }
  }

  // Evaluate Custom-GX / FFXII Gambit target selection when companion has tactical_directive+ authority
  if (link && link.gambits && link.gambits.length > 0) {
    const gambitDirective = evaluateCompanionGambits(state, entityId, effectiveRange, fov, holdMeleeOnly);
    if (gambitDirective?.preferredTarget) {
      return gambitDirective.preferredTarget;
    }
    if (gambitDirective?.immediateIntent !== undefined) {
      return null;
    }
  }

  const footprintPad = Math.max(pos.footprintWidth ?? 1, pos.footprintHeight ?? 1, MULTITILE_SEARCH_PADDING);
  const nearbyIds = queryEntitiesInRadius(state, pos.x, pos.y, pos.z ?? 0, effectiveRange + footprintPad, {
    maxDz: effectiveRange,
    excludeEntityId: entityId
  });

  let bestTarget: ResolvedAITarget | null = null;
  let bestScore = Infinity;

  for (const candidateId of nearbyIds) {
    const candidate = isCandidateTargetInRange(
      state,
      entityId,
      pos.x,
      pos.y,
      candidateId,
      effectiveRange,
      fov,
      holdMeleeOnly,
      stance
    );
    if (candidate === null) continue;

    if (link && controllerPos !== undefined && stanceProfile) {
      const targetPos = getComponent(state, candidateId, ComponentType.Position);
      if (!targetPos) continue;
      const distFromController = Math.max(
        Math.abs(targetPos.x - controllerPos.x),
        Math.abs(targetPos.y - controllerPos.y)
      );
      if (
        stanceProfile.targetEngagementMode === 'defend_radius' &&
        distFromController > DEFAULT_COMPANION_DEFEND_RADIUS &&
        candidate.distance > DEFAULT_COMPANION_SELF_DEFEND_RADIUS
      ) {
        continue;
      }
      if (stanceProfile.targetEngagementMode === 'leash_radius' && distFromController > leashRadius) {
        continue;
      }
    }

    const score = computeTargetSelectionScore(state, candidate, targetingRules);
    if (score < bestScore || (score === bestScore && bestTarget !== null && candidate.distance < bestTarget.distance)) {
      bestScore = score;
      bestTarget = candidate;
    }
  }

  return bestTarget;
}
