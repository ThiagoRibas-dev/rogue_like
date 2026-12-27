import { fleeBehavior } from '../ai/flee.behavior.ts';
import { followBehavior } from '../ai/follow.behavior.ts';
import { huntBehavior } from '../ai/hunt.behavior.ts';
import { hasAvailableLaborJobForActor, laborBehavior, selectAndReserveLaborAction } from '../ai/labor.behavior.ts';
import { computeHpaStepForActor } from '../ai/pathfinding_hpa.ts';
import { rangedBehavior } from '../ai/ranged.behavior.ts';
import { routineBehavior, selectRoutineActionWithState } from '../ai/routine.behavior.ts';
import { spellBehavior } from '../ai/spell.behavior.ts';
import { wanderBehavior } from '../ai/wander.behavior.ts';
import { evaluateCompanionGambits, sanitizeCompanionControllerLink } from '../ai/companion_targeting.ts';
import { CanonicalMentalBreakKind, CanonicalNeedKey, RelationshipAxisKey } from '../constants/personality.constants.ts';
import {
  AIAlertnessLevel,
  AIBehaviorKey,
  DEFAULT_ALLY_UTILITY_RADIUS,
  DEFAULT_LOGISTIC_CURVE_SLOPE,
  DEFAULT_RESPONSE_CURVE_EXPONENT,
  DEFAULT_RESPONSE_CURVE_MIDPOINT,
  DEFAULT_RESPONSE_CURVE_SLOPE,
  DEFAULT_RESPONSE_CURVE_THRESHOLD,
  DEFAULT_THREAT_PROXIMITY_RADIUS,
  DEFAULT_UTILITY_HYSTERESIS_BONUS,
  MENTAL_BREAK_BERSERK_AGGRO_RADIUS,
  MENTAL_BREAK_HIDE_HP_THRESHOLD,
  ROUTINE_WORK_SEARCH_RADIUS,
  ResponseCurveKind,
  UTILITY_FACET_MAX,
  UTILITY_FACET_NEUTRAL,
  UTILITY_LEGACY_PRIORITY_STEP,
  UTILITY_SCORE_BASE,
  UtilityConsiderationKind
} from '../constants/schedule.constants.ts';
import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { resolveResourcePoolEntry } from '../core/ecs/ecs_lifecycle.ts';
import { rng } from '../core/rng.ts';
import type { AIBehaviorFn } from '../types/ai.types.ts';
import type { AIBehaviorEntry, CampaignData, UtilityConsideration } from '../types/campaign.types.ts';
import {
  type AIComponent,
  ComponentType,
  type ControllerLinkComponent,
  type FactionComponent,
  type FighterComponent,
  type MemoryComponent,
  type NeedsComponent,
  type PositionComponent,
  type ScheduleBlockSpec,
  type ScheduleComponent,
  type TagsComponent,
  type TraitsComponent,
  type UtilityBehaviorTrace,
  type UtilityConsiderationTrace,
  type UtilityDecisionSnapshot
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { IntentType } from '../types/intents/intent.enum.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import { assertNever } from '../utils/assert.ts';
import { isHostile } from '../utils/faction.ts';
import { resolveActorFriendlyFireDisposition } from './combat/friendly_fire.ts';
import { canActorPerformIntent, hasActorActedThisTurn, isOffensiveUseAbilityIntent } from './lifecycle.system.ts';
import { executeSay } from './message.system.ts';
import { evaluateFootprintOccupancy } from './movement_footprint.ts';
import {
  defaultPlaceTagForActivity,
  resolveActiveScheduleBlock,
  resolveScheduleTargetAnchor
} from './schedule.system.ts';
import { getDirectedSocialEdge } from './social/social_graph.system.ts';
import { resolveActorConditionSemantics } from './status-effect.system.ts';

const COHESION_SATURATION_ALLIES = 3;
const RELATIONSHIP_AXIS_SATURATION = 100;
const BARK_PROBABILITY = 0.25;

const BEHAVIOR_REGISTRY = new Map<string, AIBehaviorFn>([
  [AIBehaviorKey.Hunt, huntBehavior],
  [AIBehaviorKey.Wander, wanderBehavior],
  [AIBehaviorKey.Flee, fleeBehavior],
  [AIBehaviorKey.Ranged, rangedBehavior],
  [AIBehaviorKey.Spell, spellBehavior],
  [AIBehaviorKey.Follow, followBehavior],
  [AIBehaviorKey.Labor, laborBehavior],
  [AIBehaviorKey.Routine, routineBehavior]
]);

/**
 * Registers a custom or override AI behavior handler keyed by `behaviorId` (`M219`).
 *
 * @param behaviorId Open AI behavior identifier.
 * @param executor Behavior function returning an `Intent | null`.
 */
export function registerAIBehaviorHandler(behaviorId: string, executor: AIBehaviorFn): void {
  BEHAVIOR_REGISTRY.set(behaviorId, executor);
}

/**
 * Resolves an AI behavior executor by `behaviorId`, checking registered handlers first and
 * supporting declarative `campaign.aiBehaviors` aliases when present.
 *
 * @param behaviorId Behavior identifier.
 * @param campaign Optional CampaignData containing `aiBehaviors`.
 * @returns Matched `AIBehaviorFn` or `undefined`.
 */
export function resolveAIBehaviorHandler(
  behaviorId: string,
  campaign?: Readonly<CampaignData>
): AIBehaviorFn | undefined {
  const direct = BEHAVIOR_REGISTRY.get(behaviorId);
  if (direct) return direct;
  const def = campaign?.aiBehaviors?.[behaviorId];
  if (def && def.handlerMode === 'built_in') {
    return BEHAVIOR_REGISTRY.get(def.id);
  }
  return undefined;
}

/** Custom runtime evaluator returning a `[0, 1]` raw score for an open utility consideration kind (`M219`). */
export type UtilityConsiderationEvaluatorFn = (
  state: Readonly<GameState>,
  entityId: EntityId,
  consideration: Readonly<UtilityConsideration>,
  ctx: UtilityEvaluationContext
) => number;

const CUSTOM_UTILITY_CONSIDERATION_EVALUATORS = new Map<string, UtilityConsiderationEvaluatorFn>();

/**
 * Registers a custom runtime Utility AI consideration evaluator keyed by `kindId` (`M219`).
 *
 * @param kindId Consideration input identifier referenced by `UtilityConsideration.kind`.
 * @param evaluator Function returning a normalized `[0, 1]` score.
 */
export function registerUtilityConsiderationEvaluator(
  kindId: string,
  evaluator: UtilityConsiderationEvaluatorFn
): void {
  CUSTOM_UTILITY_CONSIDERATION_EVALUATORS.set(kindId, evaluator);
}

/**
 * Computes the unified baseline utility score for a legacy priority-ordered behavior entry (`M219`).
 *
 * @param entry Behavior entry from an AI profile.
 * @param index Behavior entry index in `profile.behaviors`.
 * @param totalBehaviors Total number of behaviors in the profile.
 * @param campaign Optional CampaignData for `aiBehaviors[id].defaultUtilityWeight`.
 * @returns Numeric baseline utility score.
 */
export function convertLegacyPriorityBehaviorToUtilityScore(
  entry: Readonly<AIBehaviorEntry>,
  index: number,
  totalBehaviors: number,
  campaign?: Readonly<CampaignData>
): number {
  if (entry.utilityWeight !== undefined) {
    return entry.utilityWeight;
  }
  const campaignDefault = campaign?.aiBehaviors?.[entry.behaviorId]?.defaultUtilityWeight;
  if (campaignDefault !== undefined) {
    return campaignDefault;
  }
  return (totalBehaviors - index) * UTILITY_LEGACY_PRIORITY_STEP;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Evaluates a canonical Utility AI response curve (`Linear`, `Quadratic`, `Logistic`, `Threshold`)
 * with optional inversion on a normalized `[0, 1]` input.
 */
export function evaluateResponseCurve(
  rawInput: number,
  consideration: Readonly<
    Pick<UtilityConsideration, 'curve' | 'slope' | 'exponent' | 'midpoint' | 'threshold' | 'invert'>
  >
): number {
  const x = clamp01(rawInput);
  const curveLiteral: `${ResponseCurveKind}` = consideration.curve ?? ResponseCurveKind.Linear;
  const curve: ResponseCurveKind = curveLiteral as ResponseCurveKind;
  let y: number;

  switch (curve) {
    case ResponseCurveKind.Linear: {
      const slope = consideration.slope ?? DEFAULT_RESPONSE_CURVE_SLOPE;
      y = clamp01(slope * x);
      break;
    }
    case ResponseCurveKind.Quadratic: {
      const exponent = consideration.exponent ?? DEFAULT_RESPONSE_CURVE_EXPONENT;
      y = clamp01(Math.pow(x, exponent));
      break;
    }
    case ResponseCurveKind.Logistic: {
      const slope = consideration.slope ?? DEFAULT_LOGISTIC_CURVE_SLOPE;
      const midpoint = consideration.midpoint ?? DEFAULT_RESPONSE_CURVE_MIDPOINT;
      y = clamp01(1 / (1 + Math.exp(-slope * (x - midpoint))));
      break;
    }
    case ResponseCurveKind.Threshold: {
      const threshold = consideration.threshold ?? DEFAULT_RESPONSE_CURVE_THRESHOLD;
      y = x >= threshold ? 1 : 0;
      break;
    }
    default:
      return assertNever(curve);
  }

  return consideration.invert === true ? clamp01(1 - y) : y;
}

export interface UtilityEvaluationContext {
  readonly pos: PositionComponent;
  readonly fighter: FighterComponent | undefined;
  readonly memory: MemoryComponent | undefined;
  readonly facets: Readonly<Record<string, number>>;
  readonly needs: NeedsComponent | undefined;
  readonly schedule: ScheduleComponent | undefined;
  readonly activeBlock: ScheduleBlockSpec | undefined;
  readonly tags: ReadonlyArray<string>;
  readonly traits: ReadonlyArray<string>;
  readonly factionId: string | undefined;
  readonly controllerLink: ControllerLinkComponent | undefined;
}

function evaluateConsiderationInput(
  state: Readonly<GameState>,
  entityId: EntityId,
  consideration: Readonly<UtilityConsideration>,
  ctx: UtilityEvaluationContext
): number {
  const customFn = CUSTOM_UTILITY_CONSIDERATION_EVALUATORS.get(consideration.kind);
  if (customFn) {
    return clamp01(customFn(state, entityId, consideration, ctx));
  }

  const declarativeDef = state.campaign.utilityConsiderations?.[consideration.kind];
  if (declarativeDef && declarativeDef.evaluatorKind !== 'built_in') {
    switch (declarativeDef.evaluatorKind) {
      case 'actor_stat_ratio': {
        const maxRef = Math.max(1, declarativeDef.maxReference ?? 100);
        const statKey = declarativeDef.statKey ?? 'hp';
        if (statKey === 'hp' && ctx.fighter && ctx.fighter.maxHp > 0) {
          return clamp01(ctx.fighter.hp / ctx.fighter.maxHp);
        }
        if (statKey === 'attack' && ctx.fighter) {
          return clamp01(ctx.fighter.attack / maxRef);
        }
        if (statKey === 'defense' && ctx.fighter) {
          return clamp01(ctx.fighter.defense / maxRef);
        }
        if (statKey === 'stress' && ctx.memory) {
          return clamp01((ctx.memory.stress ?? 0) / maxRef);
        }
        return 0;
      }
      case 'self_tag_present': {
        const tag = consideration.tag ?? declarativeDef.tag;
        if (!tag) return 0;
        return ctx.tags.includes(tag) || ctx.traits.includes(tag) ? 1 : 0;
      }
      case 'target_tag_present': {
        const tag = consideration.tag ?? declarativeDef.tag;
        if (!tag) return 0;
        const radius = Math.max(1, consideration.radius ?? DEFAULT_THREAT_PROXIMITY_RADIUS);
        const selfZ = ctx.pos.z ?? 0;
        for (const otherId of state.entities) {
          if (otherId === entityId) continue;
          const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
          if (!otherPos || (otherPos.z ?? 0) !== selfZ) continue;
          const dist = Math.max(Math.abs(otherPos.x - ctx.pos.x), Math.abs(otherPos.y - ctx.pos.y));
          if (dist > radius) continue;
          const otherTags = (getComponent(state, otherId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
          if (otherTags.includes(tag)) return 1;
        }
        return 0;
      }
      case 'need_value': {
        const needId = consideration.needId ?? declarativeDef.needId ?? CanonicalNeedKey.Nourishment;
        const meter = ctx.needs?.needs[needId];
        if (!meter || meter.max <= 0) return 0;
        return clamp01(meter.current / meter.max);
      }
      case 'resource_pool_ratio': {
        const poolId = declarativeDef.poolId ?? consideration.tag;
        if (!poolId) return 0;
        const resolved = resolveResourcePoolEntry(state, entityId, poolId);
        if (!resolved || resolved.entry.max <= 0) return 0;
        return clamp01(resolved.entry.current / resolved.entry.max);
      }
      case 'custom_handler':
      default:
        return 0;
    }
  }

  switch (consideration.kind) {
    case UtilityConsiderationKind.NeedDeficit: {
      const needId = consideration.needId ?? CanonicalNeedKey.Nourishment;
      const meter = ctx.needs?.needs[needId];
      if (!meter || meter.max <= 0) return 0;
      return clamp01((meter.max - meter.current) / meter.max);
    }

    case UtilityConsiderationKind.ScheduleMatch: {
      if (!ctx.activeBlock) return 0;
      if (consideration.activityId !== undefined) {
        return ctx.activeBlock.activityId === consideration.activityId ? 1 : 0;
      }
      return 1;
    }

    case UtilityConsiderationKind.ThreatProximity: {
      const radius = Math.max(1, consideration.radius ?? DEFAULT_THREAT_PROXIMITY_RADIUS);
      const selfZ = ctx.pos.z ?? 0;
      let minDist = Infinity;
      for (const otherId of state.entities) {
        if (otherId === entityId) continue;
        const otherFighter = getComponent(state, otherId, ComponentType.Fighter) as FighterComponent | undefined;
        const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
        if (!otherFighter || otherFighter.hp <= 0 || !otherPos) continue;
        if ((otherPos.z ?? 0) !== selfZ) continue;
        if (!isHostile(state, entityId, otherId)) continue;
        const dist = Math.max(Math.abs(otherPos.x - ctx.pos.x), Math.abs(otherPos.y - ctx.pos.y));
        if (dist <= radius && dist < minDist) {
          minDist = dist;
        }
      }
      if (!Number.isFinite(minDist)) return 0;
      return clamp01(1 - minDist / radius);
    }

    case UtilityConsiderationKind.HpRatio: {
      if (!ctx.fighter || ctx.fighter.maxHp <= 0) return 1;
      return clamp01(ctx.fighter.hp / ctx.fighter.maxHp);
    }

    case UtilityConsiderationKind.AllyHpLow: {
      const radius = Math.max(1, consideration.radius ?? DEFAULT_ALLY_UTILITY_RADIUS);
      const selfZ = ctx.pos.z ?? 0;
      let minRatio = 1;
      for (const otherId of state.entities) {
        if (otherId === entityId) continue;
        const otherFighter = getComponent(state, otherId, ComponentType.Fighter) as FighterComponent | undefined;
        const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
        if (!otherFighter || otherFighter.hp <= 0 || otherFighter.maxHp <= 0 || !otherPos) continue;
        if ((otherPos.z ?? 0) !== selfZ) continue;
        if (isHostile(state, entityId, otherId)) continue;
        const dist = Math.max(Math.abs(otherPos.x - ctx.pos.x), Math.abs(otherPos.y - ctx.pos.y));
        if (dist <= radius) {
          minRatio = Math.min(minRatio, otherFighter.hp / otherFighter.maxHp);
        }
      }
      return clamp01(1 - minRatio);
    }

    case UtilityConsiderationKind.BondPresent: {
      const radius = Math.max(1, consideration.radius ?? DEFAULT_ALLY_UTILITY_RADIUS);
      const selfZ = ctx.pos.z ?? 0;
      let maxBond = 0;
      for (const otherId of state.entities) {
        if (otherId === entityId) continue;
        const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
        if (!otherPos || (otherPos.z ?? 0) !== selfZ) continue;
        const dist = Math.max(Math.abs(otherPos.x - ctx.pos.x), Math.abs(otherPos.y - ctx.pos.y));
        if (dist > radius) continue;

        const otherLink = getComponent(state, otherId, ComponentType.ControllerLink) as
          ControllerLinkComponent | undefined;
        if (ctx.controllerLink?.controllerEntityId === otherId || otherLink?.controllerEntityId === entityId) {
          return 1;
        }

        const edge = getDirectedSocialEdge(state, entityId, otherId);
        if (edge) {
          for (const bond of edge.bonds) {
            maxBond = Math.max(maxBond, clamp01(bond.strength / RELATIONSHIP_AXIS_SATURATION));
          }
          const axes = edge.axes;
          const bondPeak = Math.max(
            axes[RelationshipAxisKey.Affection] ?? 0,
            axes[RelationshipAxisKey.Loyalty] ?? 0,
            axes[RelationshipAxisKey.Respect] ?? 0,
            axes[RelationshipAxisKey.Debt] ?? 0
          );
          maxBond = Math.max(maxBond, clamp01(bondPeak / RELATIONSHIP_AXIS_SATURATION));
        }
      }
      return maxBond;
    }

    case UtilityConsiderationKind.TraitTag: {
      const tag = consideration.tag;
      if (!tag) return 0;
      return ctx.tags.includes(tag) || ctx.traits.includes(tag) ? 1 : 0;
    }

    case UtilityConsiderationKind.FacetValue: {
      const facetName = consideration.facet;
      if (!facetName) return clamp01(UTILITY_FACET_NEUTRAL / UTILITY_FACET_MAX);
      const val = ctx.facets[facetName] ?? UTILITY_FACET_NEUTRAL;
      return clamp01(val / UTILITY_FACET_MAX);
    }

    case UtilityConsiderationKind.PlaceTagMatch: {
      const targetTag =
        consideration.placeTag ??
        ctx.activeBlock?.placeTag ??
        (ctx.activeBlock ? defaultPlaceTagForActivity(ctx.activeBlock.activityId, state.campaign) : undefined);
      if (!targetTag) return 0;

      const radius = Math.max(1, consideration.radius ?? DEFAULT_ALLY_UTILITY_RADIUS);
      const anchor = resolveScheduleTargetAnchor(state, entityId, undefined, [targetTag]);
      if (!anchor || anchor.areaId !== state.currentAreaId || anchor.z !== (ctx.pos.z ?? 0)) return 0;
      const dist = Math.max(Math.abs(anchor.x - ctx.pos.x), Math.abs(anchor.y - ctx.pos.y));
      return dist <= radius ? 1 : 0;
    }

    case UtilityConsiderationKind.Cohesion: {
      const radius = Math.max(1, consideration.radius ?? DEFAULT_ALLY_UTILITY_RADIUS);
      const selfZ = ctx.pos.z ?? 0;
      let allyCount = 0;
      for (const otherId of state.entities) {
        if (otherId === entityId) continue;
        const otherPos = getComponent(state, otherId, ComponentType.Position) as PositionComponent | undefined;
        const otherFighter = getComponent(state, otherId, ComponentType.Fighter) as FighterComponent | undefined;
        if (!otherPos || !otherFighter || otherFighter.hp <= 0) continue;
        if ((otherPos.z ?? 0) !== selfZ) continue;
        if (isHostile(state, entityId, otherId)) continue;
        const otherFaction = (getComponent(state, otherId, ComponentType.Faction) as FactionComponent | undefined)
          ?.factionId;
        if (ctx.factionId !== undefined && otherFaction !== undefined && otherFaction !== ctx.factionId) continue;
        const dist = Math.max(Math.abs(otherPos.x - ctx.pos.x), Math.abs(otherPos.y - ctx.pos.y));
        if (dist <= radius) allyCount += 1;
      }
      return clamp01(allyCount / COHESION_SATURATION_ALLIES);
    }

    case UtilityConsiderationKind.HasAvailableJob: {
      const radius = Math.max(1, consideration.radius ?? ROUTINE_WORK_SEARCH_RADIUS);
      return hasAvailableLaborJobForActor(state, entityId, radius) ? 1 : 0;
    }

    default:
      return 0;
  }
}

interface EvaluatedBehaviorCandidate {
  readonly entry: AIBehaviorEntry;
  readonly score: number;
  readonly trace: UtilityBehaviorTrace;
}

function scoreBehaviorEntry(
  state: Readonly<GameState>,
  entityId: EntityId,
  entry: AIBehaviorEntry,
  index: number,
  totalBehaviors: number,
  ai: AIComponent,
  ctx: UtilityEvaluationContext
): EvaluatedBehaviorCandidate {
  const considerations = entry.considerations ?? [];
  const hasUtility =
    considerations.length > 0 || entry.utilityWeight !== undefined || entry.hysteresisBonus !== undefined;
  const baseScore = convertLegacyPriorityBehaviorToUtilityScore(entry, index, totalBehaviors, state.campaign);

  const traces: UtilityConsiderationTrace[] = [];
  let considerationsScore = 0;
  for (const c of considerations) {
    const rawInput = clamp01(evaluateConsiderationInput(state, entityId, c, ctx));
    const curvedScore = evaluateResponseCurve(rawInput, c);
    considerationsScore += curvedScore * c.weight * UTILITY_SCORE_BASE;
    traces.push({
      kind: c.kind,
      rawInput,
      curvedScore,
      weight: c.weight
    });
  }

  let facetScore = 0;
  if (entry.weightModifiers) {
    for (const [facetName, multiplier] of Object.entries(entry.weightModifiers)) {
      const facetVal = ctx.facets[facetName];
      if (facetVal !== undefined) {
        facetScore += facetVal * multiplier;
      }
    }
  }

  const hysteresisApplied =
    hasUtility && ai.lastBehaviorId === entry.behaviorId
      ? (entry.hysteresisBonus ?? DEFAULT_UTILITY_HYSTERESIS_BONUS)
      : 0;

  const finalScore = baseScore + considerationsScore + facetScore + hysteresisApplied;

  return {
    entry,
    score: finalScore,
    trace: {
      behaviorId: entry.behaviorId,
      finalScore,
      baseScore,
      hysteresisApplied,
      considerations: traces
    }
  };
}

function recordUtilityDecision(
  state: GameState,
  entityId: EntityId,
  chosenBehaviorId: string,
  activeActivityId: string | undefined,
  candidates: ReadonlyArray<UtilityBehaviorTrace>,
  updateLastBehavior: boolean
): GameState {
  const latestAi = getComponent(state, entityId, ComponentType.AI) as AIComponent | undefined;
  if (!latestAi) return state;

  const snapshot: UtilityDecisionSnapshot = {
    turn: state.globalTurn ?? 0,
    chosenBehaviorId,
    ...(activeActivityId !== undefined ? { activeActivityId } : {}),
    candidates
  };

  return addComponent(state, entityId, {
    ...latestAi,
    ...(updateLastBehavior ? { lastBehaviorId: chosenBehaviorId } : {}),
    lastUtilitySnapshot: snapshot
  });
}

/**
 * Evaluates an AI entity's state using Utility AI response curves, hysteresis smoothing,
 * facet weights, and backward-compatible legacy priority tiers, returning its chosen Intent.
 *
 * @param state The current GameState.
 * @param entityId The AI entity taking its turn.
 * @returns The Intent the AI wants to execute (or `null` if waiting) and updated GameState.
 */
export function processAITurn(state: GameState, entityId: EntityId): { intent: Intent | null; state: GameState } {
  const ai = getComponent(state, entityId, ComponentType.AI) as AIComponent | undefined;
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!ai || !pos) return { intent: null, state };

  const condSem = resolveActorConditionSemantics(state, entityId);
  if (condSem.causesConfusion) {
    const directions = [
      { dx: 0, dy: -1 },
      { dx: 0, dy: 1 },
      { dx: -1, dy: 0 },
      { dx: 1, dy: 0 },
      { dx: -1, dy: -1 },
      { dx: 1, dy: -1 },
      { dx: -1, dy: 1 },
      { dx: 1, dy: 1 }
    ];
    const randomDir = rng.getItem(directions);
    if (randomDir) {
      const confusedMove: Intent = {
        type: IntentType.Move,
        entityId,
        dx: randomDir.dx,
        dy: randomDir.dy
      };
      const wouldBumpAttackHostile =
        condSem.blocksAttacks &&
        evaluateFootprintOccupancy({
          state,
          moverId: entityId,
          moverPos: pos,
          targetX: pos.x + randomDir.dx,
          targetY: pos.y + randomDir.dy,
          targetW: Math.max(1, pos.footprintWidth ?? 1),
          targetH: Math.max(1, pos.footprintHeight ?? 1),
          targetZ: pos.z ?? 0
        }).meleeTargetId !== undefined;
      if (!wouldBumpAttackHostile && canActorPerformIntent(state, confusedMove)) {
        return {
          intent: confusedMove,
          state
        };
      }
    }
    return { intent: null, state };
  }

  if (condSem.causesForcedFlee) {
    const fleeIntent = fleeBehavior(state, entityId, {
      threshold: Number.MAX_SAFE_INTEGER,
      ...(condSem.forcedFleeSourceEntityId !== undefined ? { threatEntityId: condSem.forcedFleeSourceEntityId } : {})
    });
    if (fleeIntent && canActorPerformIntent(state, fleeIntent)) {
      return { intent: fleeIntent, state };
    }
    return { intent: null, state };
  }

  const profileId = ai.profileId;
  const profile = state.campaign.ai[profileId];
  if (!profile) return { intent: null, state };

  const memory = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (memory?.activeMentalBreak && memory.activeMentalBreak.expiresAtTurn > (state.globalTurn ?? 0)) {
    const breakKind = memory.activeMentalBreak.kind;
    const customBreakDef = state.campaign.mentalBreakKinds?.[breakKind];
    let breakIntent: Intent | null = null;
    if (customBreakDef?.aiOverrideBehavior) {
      const overrideHandler = resolveAIBehaviorHandler(customBreakDef.aiOverrideBehavior, state.campaign);
      if (overrideHandler) {
        breakIntent = overrideHandler(state, entityId, {
          ...(customBreakDef.aggroRadiusOverride !== undefined
            ? { aggroRadius: customBreakDef.aggroRadiusOverride }
            : {}),
          ...(customBreakDef.hpThresholdOverride !== undefined ? { threshold: customBreakDef.hpThresholdOverride } : {})
        });
      }
    }
    if (breakIntent === null) {
      breakIntent =
        breakKind === CanonicalMentalBreakKind.Berserk || customBreakDef?.category === 'berserk'
          ? huntBehavior(state, entityId, {
              aggroRadius: customBreakDef?.aggroRadiusOverride ?? MENTAL_BREAK_BERSERK_AGGRO_RADIUS
            })
          : breakKind === CanonicalMentalBreakKind.HideInRoom || customBreakDef?.category === 'withdraw'
            ? fleeBehavior(state, entityId, {
                threshold: customBreakDef?.hpThresholdOverride ?? MENTAL_BREAK_HIDE_HP_THRESHOLD
              })
            : wanderBehavior(state, entityId, {});
    }
    if (breakIntent && canActorPerformIntent(state, breakIntent)) {
      return { intent: breakIntent, state };
    }
    return { intent: null, state };
  }

  let nextState = sanitizeCompanionControllerLink(state, entityId);
  const controllerLink = getComponent(nextState, entityId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  if (
    controllerLink?.gambits &&
    controllerLink.gambits.length > 0 &&
    (controllerLink.stance ?? 'defensive') !== 'passive'
  ) {
    const gambitDirective = evaluateCompanionGambits(nextState, entityId);
    if (gambitDirective?.immediateIntent && canActorPerformIntent(nextState, gambitDirective.immediateIntent)) {
      return { intent: gambitDirective.immediateIntent, state: nextState };
    }
  }
  const schedule = getComponent(nextState, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
  const activeBlock = schedule ? resolveActiveScheduleBlock(nextState, schedule) : undefined;
  const needs = getComponent(nextState, entityId, ComponentType.Needs) as NeedsComponent | undefined;
  const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const tags = (getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const traits = (getComponent(nextState, entityId, ComponentType.Traits) as TraitsComponent | undefined)?.traits ?? [];
  const factionId = (getComponent(nextState, entityId, ComponentType.Faction) as FactionComponent | undefined)
    ?.factionId;

  const evalCtx: UtilityEvaluationContext = {
    pos,
    fighter,
    memory,
    facets: memory?.facets ?? {},
    needs,
    schedule,
    activeBlock,
    tags,
    traits,
    factionId,
    controllerLink
  };

  const evaluatedBehaviors = profile.behaviors.map((entry, index) =>
    scoreBehaviorEntry(nextState, entityId, entry, index, profile.behaviors.length, ai, evalCtx)
  );
  evaluatedBehaviors.sort((a, b) => b.score - a.score);
  const candidateTraces = evaluatedBehaviors.map((b) => b.trace);

  const tryAcousticInvestigation = (): { readonly intent: Intent | null; readonly state: GameState } | null => {
    const latestAi = getComponent(nextState, entityId, ComponentType.AI) as AIComponent | undefined;
    if (
      !latestAi ||
      (latestAi.alertnessState !== AIAlertnessLevel.Suspicious &&
        latestAi.alertnessState !== AIAlertnessLevel.Alerted) ||
      latestAi.lastHeardPos === undefined
    ) {
      return null;
    }
    if (pos.x === latestAi.lastHeardPos.x && pos.y === latestAi.lastHeardPos.y) {
      const { lastHeardPos: _reached, ...restAi } = latestAi;
      nextState = addComponent(nextState, entityId, restAi);
      return { intent: null, state: nextState };
    }
    const step = computeHpaStepForActor(
      nextState,
      entityId,
      { x: pos.x, y: pos.y, z: pos.z ?? 0 },
      { x: latestAi.lastHeardPos.x, y: latestAi.lastHeardPos.y, z: pos.z ?? 0 },
      { stopAdjacent: true, avoidSteppingOnGoal: true, checkActorOccupancy: true }
    );
    if (!step) return null;
    const investigateMove: Intent = {
      type: IntentType.Move,
      entityId,
      dx: step.dx,
      dy: step.dy,
      ...(step.dz !== undefined ? { dz: step.dz } : {})
    };
    if (canActorPerformIntent(nextState, investigateMove)) {
      return { intent: investigateMove, state: nextState };
    }
    return null;
  };

  for (const { entry } of evaluatedBehaviors) {
    if (entry.behaviorId === AIBehaviorKey.Wander) {
      const investigation = tryAcousticInvestigation();
      if (investigation !== null) {
        const finalizedState = recordUtilityDecision(
          investigation.state,
          entityId,
          AIBehaviorKey.Investigate,
          activeBlock?.activityId,
          candidateTraces,
          false
        );
        return { intent: investigation.intent, state: finalizedState };
      }
    }

    const behaviorFn = resolveAIBehaviorHandler(entry.behaviorId, nextState.campaign);
    if (!behaviorFn) continue;

    const effectiveDisposition = resolveActorFriendlyFireDisposition(
      nextState,
      entityId,
      entry.friendlyFireDisposition
    );
    const params = {
      ...entry,
      ...(ai.aggroRadius !== undefined ? { aggroRadius: ai.aggroRadius } : {}),
      ...(ai.wanders !== undefined ? { wanders: ai.wanders } : {}),
      friendlyFireDisposition: effectiveDisposition
    };

    let intent: Intent | null;
    if (entry.behaviorId === AIBehaviorKey.Labor) {
      const searchRadius = typeof entry.searchRadius === 'number' ? entry.searchRadius : undefined;
      const laborRes = selectAndReserveLaborAction(nextState, entityId, searchRadius);
      nextState = laborRes.state;
      intent = laborRes.intent;
    } else if (entry.behaviorId === AIBehaviorKey.Routine) {
      const routineRes = selectRoutineActionWithState(nextState, entityId, params);
      nextState = routineRes.state;
      intent = routineRes.intent;
    } else {
      intent = behaviorFn(nextState, entityId, params);
    }

    if (intent !== null) {
      if (condSem.blocksAttacks) {
        if (
          intent.type === IntentType.MeleeAttack ||
          intent.type === IntentType.FireAimed ||
          (intent.type === IntentType.UseAbility && isOffensiveUseAbilityIntent(nextState, intent))
        ) {
          continue;
        }
        if (intent.type === IntentType.Move) {
          const moveOcc = evaluateFootprintOccupancy({
            state: nextState,
            moverId: entityId,
            moverPos: pos,
            targetX: pos.x + intent.dx,
            targetY: pos.y + intent.dy,
            targetW: Math.max(1, pos.footprintWidth ?? 1),
            targetH: Math.max(1, pos.footprintHeight ?? 1),
            targetZ: (pos.z ?? 0) + (intent.dz ?? 0)
          });
          if (moveOcc.meleeTargetId !== undefined) {
            continue;
          }
        }
      }
      if (!canActorPerformIntent(nextState, intent)) {
        continue;
      }

      if (!hasActorActedThisTurn(nextState, entityId) && profile.barks && profile.barks[entry.behaviorId]) {
        const barkList = profile.barks[entry.behaviorId]!;
        if (barkList.length > 0 && rng.getUniform() < BARK_PROBABILITY) {
          const barkMsg = rng.getItem(barkList);
          if (barkMsg) {
            const sayResult = executeSay(nextState, entityId, barkMsg);
            nextState = {
              ...sayResult.state,
              events: [...sayResult.state.events, sayResult.event]
            };
          }
        }
      }

      nextState = recordUtilityDecision(
        nextState,
        entityId,
        entry.behaviorId,
        activeBlock?.activityId,
        candidateTraces,
        true
      );
      return { intent, state: nextState };
    }
  }

  const fallbackInvestigation = tryAcousticInvestigation();
  if (fallbackInvestigation !== null) {
    const finalizedState = recordUtilityDecision(
      fallbackInvestigation.state,
      entityId,
      AIBehaviorKey.Investigate,
      activeBlock?.activityId,
      candidateTraces,
      false
    );
    return { intent: fallbackInvestigation.intent, state: finalizedState };
  }

  nextState = recordUtilityDecision(
    nextState,
    entityId,
    AIBehaviorKey.Wait,
    activeBlock?.activityId,
    candidateTraces,
    false
  );
  return { intent: null, state: nextState };
}
