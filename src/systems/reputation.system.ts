import {
  DEED_TAG_FRIENDLY_FIRE,
  FF_BARK_BETRAYAL,
  FF_BARK_NEUTRAL_HIT,
  FF_BARK_STRIKE_1,
  FF_BARK_STRIKE_2,
  FF_BETRAYAL_LOYALTY_DELTA,
  FF_BETRAYAL_RESENTMENT_DELTA,
  FF_COMPANION_BETRAYAL_STRIKES,
  FF_COMPANION_SEVERE_HP_RATIO,
  FF_COMPANION_STANCE_DROP_STRIKES,
  FF_NON_COMPANION_RESENTMENT_DELTA,
  FF_RELATIONSHIP_AXIS_LOYALTY,
  FF_RELATIONSHIP_AXIS_RESENTMENT,
  FF_STRIKE1_LOYALTY_DELTA,
  FF_STRIKE1_RESENTMENT_DELTA,
  FF_STRIKE2_LOYALTY_DELTA,
  FF_STRIKE2_RESENTMENT_DELTA,
  FF_WARNING_COLOR_AMBER,
  FF_WARNING_COLOR_CRIMSON
} from '../constants/friendly_fire.constants.ts';
import {
  OPINION_MOD_FRIENDLY_FIRE_DECAY_PER_DAY,
  OPINION_MOD_FRIENDLY_FIRE_DURATION_TURNS,
  OPINION_MOD_FRIENDLY_FIRE_ID,
  OPINION_MOD_FRIENDLY_FIRE_LABEL,
  OPINION_MOD_FRIENDLY_FIRE_MAX_STACKS,
  OPINION_MOD_FRIENDLY_FIRE_VALUE,
  OPINION_MOD_WITNESSED_CRIME_DECAY_PER_DAY,
  OPINION_MOD_WITNESSED_CRIME_DURATION_TURNS,
  OPINION_MOD_WITNESSED_CRIME_ID,
  OPINION_MOD_WITNESSED_CRIME_LABEL,
  OPINION_MOD_WITNESSED_CRIME_MAX_STACKS,
  OPINION_MOD_WITNESSED_CRIME_VALUE
} from '../constants/social.constants.ts';
import { ThoughtSlot } from '../constants/personality.constants.ts';
import {
  DEFAULT_ALLIED_FACTION_RIPPLE_RATIO,
  DEFAULT_ATTACK_STANDING_PENALTY,
  DEFAULT_DISGUISE_ATTACK_SUSPICION_GAIN,
  DEFAULT_DISGUISE_KILL_SUSPICION_GAIN,
  DEFAULT_KILL_STANDING_PENALTY,
  DEFAULT_STANDING_HOSTILE_THRESHOLD,
  DEFAULT_WITNESS_RADIUS_TILES,
  MAX_FACTION_STANDING,
  MIN_FACTION_STANDING
} from '../constants/reputation.constants.ts';
import {
  addComponent,
  createDefaultMemoryComponent,
  getComponent,
  removeComponent,
  resolveEntityDisplayName
} from '../core/ecs.ts';
import { rng } from '../core/rng.ts';
import { has3DLineOfSight } from '../map/fov_3d.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import {
  ComponentType,
  type AttitudeComponent,
  type ControllerLinkComponent,
  type FactionComponent,
  type FighterComponent,
  type IdentityMaskComponent,
  type MemoryComponent,
  type PositionComponent
} from '../types/components.types.ts';
import { GameEventType, type EntityDamagedEvent } from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { isHostile, provokeActorHostility } from '../utils/faction.ts';
import { addAboveActorFloatingText } from './feedback.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { addTimedThought, resolveConfiguredThought } from './psychology/thoughts.system.ts';
import { addOpinionModifier, adjustDirectedSocialAxis } from './social/social_graph.system.ts';
import { shouldSkipTurn } from './status-effect.system.ts';

/** Fully resolved reputation rule parameters combining campaign overrides with Console defaults. */
export interface ResolvedReputationConfig {
  readonly enabled: boolean;
  readonly attackStandingPenalty: number;
  readonly killStandingPenalty: number;
  readonly hostileStandingThreshold: number;
  readonly requireWitness: boolean;
  readonly witnessRadiusTiles: number;
  readonly penalizeHostileFactions: boolean;
  readonly applyWitnessGrudge: boolean;
  readonly alliedFactionRippleRatio: number;
  readonly disguiseAttackSuspicionGain: number;
  readonly disguiseKillSuspicionGain: number;
}

/**
 * Resolves active reputation rules from `state.campaign.rules.reputation` with safe Console defaults.
 *
 * @param state Current readonly GameState.
 * @returns Normalized reputation rule configuration.
 */
export function resolveReputationConfig(state: Readonly<GameState>): ResolvedReputationConfig {
  const cfg = state.campaign.rules.reputation;
  return {
    enabled: cfg?.enabled ?? true,
    attackStandingPenalty: cfg?.attackStandingPenalty ?? DEFAULT_ATTACK_STANDING_PENALTY,
    killStandingPenalty: cfg?.killStandingPenalty ?? DEFAULT_KILL_STANDING_PENALTY,
    hostileStandingThreshold: cfg?.hostileStandingThreshold ?? DEFAULT_STANDING_HOSTILE_THRESHOLD,
    requireWitness: cfg?.requireWitness ?? true,
    witnessRadiusTiles: cfg?.witnessRadiusTiles ?? DEFAULT_WITNESS_RADIUS_TILES,
    penalizeHostileFactions: cfg?.penalizeHostileFactions ?? false,
    applyWitnessGrudge: cfg?.applyWitnessGrudge ?? true,
    alliedFactionRippleRatio: cfg?.alliedFactionRippleRatio ?? DEFAULT_ALLIED_FACTION_RIPPLE_RATIO,
    disguiseAttackSuspicionGain: cfg?.disguiseAttackSuspicionGain ?? DEFAULT_DISGUISE_ATTACK_SUSPICION_GAIN,
    disguiseKillSuspicionGain: cfg?.disguiseKillSuspicionGain ?? DEFAULT_DISGUISE_KILL_SUSPICION_GAIN
  };
}

function clampStanding(val: number): number {
  return Math.max(MIN_FACTION_STANDING, Math.min(MAX_FACTION_STANDING, Math.round(val)));
}

function chebyshevDistance3D(a: PositionComponent, b: PositionComponent): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs((a.z ?? 0) - (b.z ?? 0)));
}

function canObserverSeeTarget(
  state: Readonly<GameState>,
  observerPos: PositionComponent,
  targetPos: PositionComponent,
  radiusTiles: number
): boolean {
  if (chebyshevDistance3D(observerPos, targetPos) > radiusTiles) {
    return false;
  }
  return has3DLineOfSight(
    state,
    observerPos.x,
    observerPos.y,
    observerPos.z ?? 0,
    targetPos.x,
    targetPos.y,
    targetPos.z ?? 0
  );
}

/**
 * Finds all living, conscious actors aligned with `victimFactionId` within `radiusTiles` who have 3D
 * Line of Sight to either the victim or attacker during a combat/kill incident.
 *
 * @param state Current readonly GameState.
 * @param attackerId Attacking entity.
 * @param victimId Victim entity.
 * @param victimFactionId Faction ID of the victim.
 * @param isKill Whether the incident was fatal (excluding the victim from witnessing).
 * @param radiusTiles Maximum 3D Chebyshev sight distance for witnesses.
 * @returns Array of witnessing entity IDs.
 */
export function findCrimeWitnesses(
  state: Readonly<GameState>,
  attackerId: EntityId,
  victimId: EntityId,
  victimFactionId: string,
  isKill: boolean,
  radiusTiles: number
): ReadonlyArray<EntityId> {
  const victimPos = getComponent(state, victimId, ComponentType.Position) as PositionComponent | undefined;
  const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
  if (!victimPos && !attackerPos) return [];

  const witnesses: EntityId[] = [];

  for (const candidateId of state.entities) {
    if (candidateId === attackerId) continue;
    if (getComponent(state, candidateId, ComponentType.Actor) === undefined) continue;
    if (getComponent(state, candidateId, ComponentType.Player) !== undefined) continue;

    const isVictim = candidateId === victimId;
    if (isVictim && isKill) continue;
    if (!isVictim && getComponent(state, candidateId, ComponentType.Death) !== undefined) continue;
    if (shouldSkipTurn(state as GameState, candidateId)) continue;

    const candidatePos = getComponent(state, candidateId, ComponentType.Position) as PositionComponent | undefined;
    if (!candidatePos) continue;

    if (isVictim) {
      if (attackerPos && canObserverSeeTarget(state, candidatePos, attackerPos, radiusTiles)) {
        witnesses.push(candidateId);
      } else if (!attackerPos && chebyshevDistance3D(candidatePos, candidatePos) <= radiusTiles) {
        witnesses.push(candidateId);
      }
      continue;
    }

    const candidateFaction =
      (getComponent(state, candidateId, ComponentType.Faction) as FactionComponent | undefined)?.factionId ?? 'neutral';
    const alliedToVictim =
      candidateFaction === victimFactionId ||
      state.campaign.factions[candidateFaction]?.[victimFactionId] === 'friendly';
    if (!alliedToVictim) continue;

    const seesVictim = victimPos ? canObserverSeeTarget(state, candidatePos, victimPos, radiusTiles) : false;
    const seesAttacker = attackerPos ? canObserverSeeTarget(state, candidatePos, attackerPos, radiusTiles) : false;
    if (seesVictim || seesAttacker) {
      witnesses.push(candidateId);
    }
  }

  return witnesses;
}

function adjustActorFactionStanding(
  state: GameState,
  actorId: EntityId,
  factionId: string,
  delta: number
): { readonly state: GameState; readonly previous: number; readonly next: number } {
  const existing =
    (getComponent(state, actorId, ComponentType.Memory) as MemoryComponent | undefined) ??
    createDefaultMemoryComponent();
  const previous = existing.factionStandings[factionId] ?? 0;
  const next = clampStanding(previous + delta);
  if (next === previous && getComponent(state, actorId, ComponentType.Memory) !== undefined) {
    return { state, previous, next };
  }
  const updatedState = addComponent(state, actorId, {
    ...existing,
    factionStandings: {
      ...existing.factionStandings,
      [factionId]: next
    }
  });
  return { state: updatedState, previous, next };
}

function appendGrudgeToEntity(state: GameState, witnessId: EntityId, attackerKey: string): GameState {
  const existing =
    (getComponent(state, witnessId, ComponentType.Memory) as MemoryComponent | undefined) ??
    createDefaultMemoryComponent();
  if (existing.grudges.includes(attackerKey)) return state;
  return addComponent(state, witnessId, {
    ...existing,
    grudges: [...existing.grudges, attackerKey]
  });
}

/**
 * Evaluates and applies unified Tier 1 reputation consequences (witness check, disguise suspicion,
 * attacker standing penalty, allied faction ripple, and witness grudges) for a combat hit or kill.
 *
 * @param state Current GameState.
 * @param attackerId Attacking / originating EntityId.
 * @param victimId Victim EntityId.
 * @param isKill Whether the incident was fatal.
 * @returns Updated GameState.
 */
export function applyReputationCrime(
  state: GameState,
  attackerId: EntityId,
  victimId: EntityId,
  isKill: boolean
): GameState {
  const cfg = resolveReputationConfig(state);
  if (!cfg.enabled || attackerId === victimId) return state;

  const isAttackerPlayer = getComponent(state, attackerId, ComponentType.Player) !== undefined;
  const attackerActor = getComponent(state, attackerId, ComponentType.Actor);
  if (!isAttackerPlayer && !attackerActor) return state;

  const victimFaction = (getComponent(state, victimId, ComponentType.Faction) as FactionComponent | undefined)
    ?.factionId;
  if (!victimFaction) return state;

  const attackerFaction =
    (getComponent(state, attackerId, ComponentType.Faction) as FactionComponent | undefined)?.factionId ?? 'neutral';

  if (!cfg.penalizeHostileFactions) {
    const matrixRel = state.campaign.factions[victimFaction]?.[attackerFaction] ?? 'neutral';
    const victimAttitude = (getComponent(state, victimId, ComponentType.Attitude) as AttitudeComponent | undefined)
      ?.attitude;
    if (matrixRel === 'hostile' || victimAttitude === 'hostile') {
      return state;
    }
  }

  const witnesses = findCrimeWitnesses(state, attackerId, victimId, victimFaction, isKill, cfg.witnessRadiusTiles);
  if (cfg.requireWitness && witnesses.length === 0) {
    return state;
  }

  let nextState = state;
  const attackerMask = getComponent(nextState, attackerId, ComponentType.IdentityMask) as
    IdentityMaskComponent | undefined;

  if (attackerMask && attackerMask.suspicion < attackerMask.maxSuspicion) {
    const suspicionGain = isKill ? cfg.disguiseKillSuspicionGain : cfg.disguiseAttackSuspicionGain;
    const nextSuspicion = Math.min(attackerMask.maxSuspicion, attackerMask.suspicion + suspicionGain);
    nextState = addComponent(nextState, attackerId, {
      ...attackerMask,
      suspicion: nextSuspicion
    });

    if (nextSuspicion < attackerMask.maxSuspicion) {
      if (isAttackerPlayer) {
        nextState = addMessage(
          nextState,
          `Witnesses suspect your disguise (${nextSuspicion}/${attackerMask.maxSuspicion}).`,
          MessageLogCategory.System
        );
      }
      return nextState;
    }

    if (isAttackerPlayer) {
      nextState = addMessage(nextState, 'Your disguise is blown!', MessageLogCategory.System);
    }
  }

  const basePenalty = isKill ? cfg.killStandingPenalty : cfg.attackStandingPenalty;
  if (basePenalty > 0) {
    const standingRes = adjustActorFactionStanding(nextState, attackerId, victimFaction, -basePenalty);
    nextState = standingRes.state;

    if (isAttackerPlayer && standingRes.next !== standingRes.previous) {
      nextState = addMessage(
        nextState,
        `Faction standing with ${victimFaction} changed by -${basePenalty} (${standingRes.next}).`,
        MessageLogCategory.System
      );
      if (standingRes.previous > cfg.hostileStandingThreshold && standingRes.next <= cfg.hostileStandingThreshold) {
        const victimDisplayFaction = victimFaction;
        nextState = addMessage(
          nextState,
          `The ${victimDisplayFaction} faction now regards you as hostile!`,
          MessageLogCategory.System
        );
      }
    }

    if (cfg.alliedFactionRippleRatio > 0) {
      const ripplePenalty = Math.round(basePenalty * cfg.alliedFactionRippleRatio);
      if (ripplePenalty > 0) {
        for (const otherFaction of Object.keys(nextState.campaign.factions)) {
          if (otherFaction === victimFaction || otherFaction === attackerFaction) continue;
          if (nextState.campaign.factions[otherFaction]?.[victimFaction] === 'friendly') {
            nextState = adjustActorFactionStanding(nextState, attackerId, otherFaction, -ripplePenalty).state;
          }
        }
      }
    }
  }

  if (cfg.applyWitnessGrudge && witnesses.length > 0) {
    const attackerKey = String(attackerId);
    const attackerName = resolveEntityDisplayName(nextState, attackerId, 'the attacker');
    const witnessedCrimePenalty =
      nextState.campaign.rules.social?.witnessedCrimeOpinionPenalty ?? OPINION_MOD_WITNESSED_CRIME_VALUE;
    for (const witnessId of witnesses) {
      if (isKill && witnessId === victimId) continue;
      if (getComponent(nextState, witnessId, ComponentType.Death) !== undefined) continue;
      const beforeGrudges =
        (getComponent(nextState, witnessId, ComponentType.Memory) as MemoryComponent | undefined)?.grudges ?? [];
      const hadGrudge = beforeGrudges.includes(attackerKey);
      nextState = appendGrudgeToEntity(nextState, witnessId, attackerKey);
      nextState = addOpinionModifier(nextState, witnessId, attackerId, {
        modifierId: OPINION_MOD_WITNESSED_CRIME_ID,
        label: OPINION_MOD_WITNESSED_CRIME_LABEL,
        value: witnessedCrimePenalty,
        decayPerDay: OPINION_MOD_WITNESSED_CRIME_DECAY_PER_DAY,
        durationTurns: OPINION_MOD_WITNESSED_CRIME_DURATION_TURNS,
        maxStacks: OPINION_MOD_WITNESSED_CRIME_MAX_STACKS
      });
      if (!hadGrudge && isAttackerPlayer && witnessId !== victimId) {
        const witnessName = resolveEntityDisplayName(nextState, witnessId, 'A witness');
        nextState = addMessage(
          nextState,
          `${witnessName} witnesses ${attackerName}'s aggression and turns hostile!`,
          MessageLogCategory.System
        );
      }
    }
  }

  return nextState;
}

/**
 * Records a friendly-fire memory imprint (`friendlyFireHitsReceived`, `'act:friendly_fire'` deed tag,
 * pairwise `SocialGraphComponent` axis shifts, decaying `'hit_by_friendly_fire'` opinion modifier,
 * optional `timesBetrayed` increment, and `ThoughtSlot.HitByFriendlyFire`).
 */
function recordFriendlyFireMemory(
  state: GameState,
  victimId: EntityId,
  attackerId: EntityId,
  resentmentDelta: number,
  loyaltyDelta: number,
  incrementBetrayed: boolean
): { readonly state: GameState; readonly hitCount: number } {
  const existing =
    (getComponent(state, victimId, ComponentType.Memory) as MemoryComponent | undefined) ??
    createDefaultMemoryComponent();
  const hitCount = (existing.friendlyFireHitsReceived ?? 0) + 1;
  const nextFacts = existing.facts.includes(DEED_TAG_FRIENDLY_FIRE)
    ? existing.facts
    : [...existing.facts, DEED_TAG_FRIENDLY_FIRE];

  let nextState = addComponent(state, victimId, {
    ...existing,
    facts: nextFacts,
    friendlyFireHitsReceived: hitCount,
    ...(incrementBetrayed ? { timesBetrayed: (existing.timesBetrayed ?? 0) + 1 } : {})
  });

  if (resentmentDelta !== 0) {
    nextState = adjustDirectedSocialAxis(
      nextState,
      victimId,
      attackerId,
      FF_RELATIONSHIP_AXIS_RESENTMENT,
      resentmentDelta
    );
  }
  if (loyaltyDelta !== 0) {
    nextState = adjustDirectedSocialAxis(nextState, victimId, attackerId, FF_RELATIONSHIP_AXIS_LOYALTY, loyaltyDelta);
  }
  nextState = addOpinionModifier(nextState, victimId, attackerId, {
    modifierId: OPINION_MOD_FRIENDLY_FIRE_ID,
    label: OPINION_MOD_FRIENDLY_FIRE_LABEL,
    value: OPINION_MOD_FRIENDLY_FIRE_VALUE,
    durationTurns: OPINION_MOD_FRIENDLY_FIRE_DURATION_TURNS,
    decayPerDay: OPINION_MOD_FRIENDLY_FIRE_DECAY_PER_DAY,
    maxStacks: OPINION_MOD_FRIENDLY_FIRE_MAX_STACKS,
    sourceTags: ['friendly_fire']
  });

  const attackerName = resolveEntityDisplayName(nextState, attackerId, 'an ally');
  const thoughtInput = resolveConfiguredThought(
    nextState.campaign,
    ThoughtSlot.HitByFriendlyFire,
    `Struck by friendly fire from ${attackerName}`,
    { relatedEntityId: attackerId }
  );
  nextState = addTimedThought(nextState, victimId, thoughtInput);

  return { state: nextState, hitCount };
}

/**
 * Applies the graduated friendly-fire reaction curve for a controlled companion struck by its controller:
 * - Strike 1 (non-severe): warning bark, resentment/loyalty shift, thought; stays allied.
 * - Strike 2 (non-severe): stern bark, drops stance to `'passive'` and clears `commandTargetId`.
 * - Strike 3+ OR severe/lethal hit (>= 50% max HP or HP <= 0): betrayal bark, severs `ControllerLink`, provokes hostility.
 */
function applyControlledCompanionFriendlyFireReaction(
  state: GameState,
  attackerId: EntityId,
  victimId: EntityId,
  damageAmount: number,
  controllerLink: ControllerLinkComponent
): GameState {
  const combatRules = state.campaign.rules.combat;
  const stanceDropStrikes = combatRules?.companionStanceDropStrikes ?? FF_COMPANION_STANCE_DROP_STRIKES;
  const betrayalStrikes = combatRules?.companionBetrayalStrikes ?? FF_COMPANION_BETRAYAL_STRIKES;
  const severeHpRatio = combatRules?.companionSevereHpRatio ?? FF_COMPANION_SEVERE_HP_RATIO;

  const victimFighter = getComponent(state, victimId, ComponentType.Fighter) as FighterComponent | undefined;
  const hasDeath = getComponent(state, victimId, ComponentType.Death) !== undefined;
  const victimMaxHp = Math.max(1, victimFighter?.maxHp ?? 1);
  const victimHp = victimFighter?.hp ?? 0;
  const isLethalOrSevere = hasDeath || victimHp <= 0 || damageAmount >= victimMaxHp * severeHpRatio;

  const existingMemory = getComponent(state, victimId, ComponentType.Memory) as MemoryComponent | undefined;
  const projectedHitCount = (existingMemory?.friendlyFireHitsReceived ?? 0) + 1;
  const isBetrayal = isLethalOrSevere || projectedHitCount >= betrayalStrikes;
  const isStanceDrop = !isBetrayal && projectedHitCount >= stanceDropStrikes;

  const resentmentDelta = isBetrayal
    ? FF_BETRAYAL_RESENTMENT_DELTA
    : isStanceDrop
      ? FF_STRIKE2_RESENTMENT_DELTA
      : FF_STRIKE1_RESENTMENT_DELTA;
  const loyaltyDelta = isBetrayal
    ? FF_BETRAYAL_LOYALTY_DELTA
    : isStanceDrop
      ? FF_STRIKE2_LOYALTY_DELTA
      : FF_STRIKE1_LOYALTY_DELTA;

  const recorded = recordFriendlyFireMemory(state, victimId, attackerId, resentmentDelta, loyaltyDelta, isBetrayal);
  let nextState = recorded.state;
  const victimName = resolveEntityDisplayName(nextState, victimId, 'Your companion');

  if (isBetrayal) {
    nextState = addAboveActorFloatingText(
      nextState,
      victimId,
      FF_BARK_BETRAYAL,
      FF_WARNING_COLOR_CRIMSON,
      `ff_bark:${victimId}`,
      true
    );
    nextState = addMessage(
      nextState,
      `${victimName} shouts: "${FF_BARK_BETRAYAL}" and breaks allegiance!`,
      MessageLogCategory.CombatHit
    );
    nextState = removeComponent(nextState, victimId, ComponentType.ControllerLink);
    nextState = provokeActorHostility(nextState, victimId, attackerId);
    return nextState;
  }

  if (isStanceDrop) {
    const { commandTargetId: _clearedTarget, ...restLink } = controllerLink;
    nextState = addComponent(nextState, victimId, {
      ...restLink,
      stance: 'passive'
    });
    nextState = addAboveActorFloatingText(
      nextState,
      victimId,
      FF_BARK_STRIKE_2,
      FF_WARNING_COLOR_CRIMSON,
      `ff_bark:${victimId}`,
      true
    );
    nextState = addMessage(
      nextState,
      `${victimName} snaps: "${FF_BARK_STRIKE_2}" (Stance dropped to Passive).`,
      MessageLogCategory.CombatHit
    );
    return nextState;
  }

  nextState = addAboveActorFloatingText(
    nextState,
    victimId,
    FF_BARK_STRIKE_1,
    FF_WARNING_COLOR_AMBER,
    `ff_bark:${victimId}`,
    true
  );
  nextState = addMessage(nextState, `${victimName} yells: "${FF_BARK_STRIKE_1}"`, MessageLogCategory.System);
  return nextState;
}

/**
 * Evaluates newly emitted `EntityDamaged` events from `startIndex` onward for friendly-fire
 * reactions (controlled companions & non-hostile allies/neutrals) and faction standing crimes.
 *
 * @param state Current GameState after damage resolution.
 * @param startIndex Event array offset before damage/intent resolution.
 * @returns Updated GameState.
 */
export function processReputationOnDamageEvents(state: GameState, startIndex: number): GameState {
  if (startIndex >= state.events.length) return state;

  let nextState = state;
  const seenPairs = new Set<string>();

  for (let i = startIndex; i < nextState.events.length; i++) {
    const evt = nextState.events[i]!;
    if (evt.type !== GameEventType.EntityDamaged) continue;
    const damageEvt = evt as EntityDamagedEvent;
    if (damageEvt.amount <= 0) continue;

    const attackerId = damageEvt.sourceEntityId ?? damageEvt.interaction?.originatorEntityId;
    if (attackerId === undefined || attackerId === damageEvt.entityId) continue;

    const pairKey = `${attackerId}->${damageEvt.entityId}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    // Defer fatal blows to `processReputationOnKill` in `death.system.ts` to avoid corpse barks or double penalties.
    if (getComponent(nextState, damageEvt.entityId, ComponentType.Death) !== undefined) continue;

    const controllerLink = getComponent(nextState, damageEvt.entityId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (controllerLink !== undefined && controllerLink.controllerEntityId === attackerId) {
      nextState = applyControlledCompanionFriendlyFireReaction(
        nextState,
        attackerId,
        damageEvt.entityId,
        damageEvt.amount,
        controllerLink
      );
      continue;
    }

    const wasNonHostile = !isHostile(nextState, attackerId, damageEvt.entityId);
    nextState = applyReputationCrime(nextState, attackerId, damageEvt.entityId, false);

    if (wasNonHostile) {
      const isPlayerAttacker = getComponent(nextState, attackerId, ComponentType.Player) !== undefined;
      if (isPlayerAttacker) {
        const attackerMask = getComponent(nextState, attackerId, ComponentType.IdentityMask) as
          IdentityMaskComponent | undefined;
        const disguiseStillIntact = attackerMask !== undefined && attackerMask.suspicion < attackerMask.maxSuspicion;
        if (!disguiseStillIntact) {
          nextState = recordFriendlyFireMemory(
            nextState,
            damageEvt.entityId,
            attackerId,
            FF_NON_COMPANION_RESENTMENT_DELTA,
            0,
            false
          ).state;
          nextState = addAboveActorFloatingText(
            nextState,
            damageEvt.entityId,
            FF_BARK_NEUTRAL_HIT,
            FF_WARNING_COLOR_AMBER,
            `ff_bark:${damageEvt.entityId}`,
            true
          );
          nextState = provokeActorHostility(nextState, damageEvt.entityId, attackerId);
        }
      } else {
        // NPC-vs-NPC friendly fire: disabled by default at the Console level; Cartridges may supply a
        // declarative condition matrix via `evaluateNpcFriendlyFireInfightingChance`.
        const prevMem = getComponent(nextState, damageEvt.entityId, ComponentType.Memory) as
          MemoryComponent | undefined;
        const priorHitsFromAttacker =
          prevMem?.thoughts?.filter(
            (t) => t.relatedEntityId === attackerId && t.thoughtId === ThoughtSlot.HitByFriendlyFire
          ).length ?? 0;
        const victimFighter = getComponent(nextState, damageEvt.entityId, ComponentType.Fighter) as
          FighterComponent | undefined;
        const damageRatio = damageEvt.amount / Math.max(1, victimFighter?.maxHp ?? 1);

        nextState = recordFriendlyFireMemory(
          nextState,
          damageEvt.entityId,
          attackerId,
          FF_NON_COMPANION_RESENTMENT_DELTA,
          0,
          false
        ).state;

        const infightingChance =
          getActiveRuleset(nextState).evaluateNpcFriendlyFireInfightingChance?.(nextState, {
            attackerId,
            victimId: damageEvt.entityId,
            damageAmount: damageEvt.amount,
            damageRatio,
            priorHitsFromAttacker
          }) ?? 0;

        if (infightingChance > 0 && rng.getUniform() < infightingChance) {
          nextState = addAboveActorFloatingText(
            nextState,
            damageEvt.entityId,
            FF_BARK_NEUTRAL_HIT,
            FF_WARNING_COLOR_AMBER,
            `ff_bark:${damageEvt.entityId}`,
            true
          );
          nextState = provokeActorHostility(nextState, damageEvt.entityId, attackerId);
        }
      }
    }
  }

  return nextState;
}

/**
 * Evaluates reputation consequences when `victimId` dies due to `killerId`
 * (called before removing `victimId` so its faction, attitude, and coordinates remain intact).
 *
 * @param state Current GameState.
 * @param victimId Dying entity ID.
 * @param killerId Resolved killer or `InteractionChain` originator EntityId.
 * @returns Updated GameState.
 */
export function processReputationOnKill(
  state: GameState,
  victimId: EntityId,
  killerId: EntityId | undefined
): GameState {
  if (killerId === undefined) return state;
  return applyReputationCrime(state, killerId, victimId, true);
}
