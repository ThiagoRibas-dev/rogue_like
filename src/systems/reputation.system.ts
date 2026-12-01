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
import { DEFAULT_KNOWLEDGE_PROPAGATION_DELAY, MAX_PENDING_KNOWLEDGE_QUEUE } from '../constants/knowledge.constants.ts';
import {
  BOND_ROLE_TAG_KIN,
  BOND_ROLE_TAG_POLARITY_POSITIVE,
  DEED_GOSSIP_RUMOR_RULE_ID,
  DEED_KIN_BOND_SEVERITY_MULTIPLIER,
  DEED_KIN_HARMED_OPINION_BASE,
  DEED_KIN_HARMED_RESENTMENT_BASE,
  DEED_OPINION_DECAY_PER_DAY,
  DEED_OPINION_DURATION_TURNS,
  DEED_POSITIVE_BOND_SEVERITY_MULTIPLIER,
  DEED_TABOO_OPINION_PENALTY,
  DEED_TAG,
  DEED_VALUE_CLASH_OPINION_PENALTY,
  DEED_VIRTUE_OPINION_BONUS,
  DEED_VIRTUE_RESPECT_DELTA,
  DEFAULT_SECRET_MIN_SEVERITY,
  OPINION_MOD_FRIENDLY_FIRE_DECAY_PER_DAY,
  OPINION_MOD_FRIENDLY_FIRE_DURATION_TURNS,
  OPINION_MOD_FRIENDLY_FIRE_ID,
  OPINION_MOD_FRIENDLY_FIRE_LABEL,
  OPINION_MOD_FRIENDLY_FIRE_MAX_STACKS,
  OPINION_MOD_FRIENDLY_FIRE_VALUE,
  OPINION_MOD_KIN_HARMED_ID,
  OPINION_MOD_WITNESSED_CRIME_DECAY_PER_DAY,
  OPINION_MOD_WITNESSED_CRIME_DURATION_TURNS,
  OPINION_MOD_WITNESSED_CRIME_ID,
  OPINION_MOD_WITNESSED_CRIME_LABEL,
  OPINION_MOD_WITNESSED_CRIME_MAX_STACKS,
  OPINION_MOD_WITNESSED_CRIME_VALUE,
  OPINION_MOD_WITNESSED_TABOO_ID,
  OPINION_MOD_WITNESSED_VALUE_CLASH_ID,
  OPINION_MOD_WITNESSED_VIRTUE_ID
} from '../constants/social.constants.ts';
import { DEFAULT_VALUE_TAG_BINDINGS, RelationshipAxisKey, ThoughtSlot } from '../constants/personality.constants.ts';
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
  type PositionComponent,
  type PreferencesComponent
} from '../types/components.types.ts';
import { GameEventType, type DeedWitnessedEvent, type EntityDamagedEvent } from '../types/events.types.ts';
import type { EntityId, GameState, SecretCategory } from '../types/game-state.types.ts';
import type { DeedEvaluationPayload } from '../types/ruleset.types.ts';
import { isHostile, provokeActorHostility } from '../utils/faction.ts';
import { addAboveActorFloatingText } from './feedback.system.ts';
import { evaluateDeedAgainstInvariantTracks } from './invariant_track.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { addTimedThought, resolveConfiguredThought } from './psychology/thoughts.system.ts';
import { evaluateDeedAgainstActorReligion } from './religion.system.ts';
import { resolveBondTypes } from './social/exclusivity.ts';
import { recordSecret } from './social/secrets_hooks.system.ts';
import { addOpinionModifier, adjustDirectedSocialAxis, getDirectedSocialEdge } from './social/social_graph.system.ts';
import { shouldSkipTurn } from './status-effect.system.ts';

const DEED_VALUE_CLASH_MIN_VALUE_SCORE = 20;
const DEED_VIRTUE_MIN_SEVERITY = 20;
const DEED_STANDING_SEVERITY_DIVISOR = 4;
const DEED_ATTACK_SEVERITY = 40;
const DEED_KILL_SEVERITY = 75;
const DEED_MODIFIER_MAX_STACKS = 2;

/** Unified Tier 1 input payload describing a moral, criminal, taboo, or virtuous deed (`M206`). */
export interface WitnessedDeed {
  readonly actorId: EntityId;
  readonly targetEntityId?: EntityId | undefined;
  readonly targetFactionId?: string | undefined;
  readonly deedTags: ReadonlyArray<string>;
  readonly severity: number;
  readonly polarity: 'negative' | 'positive' | 'neutral';
  readonly isKill?: boolean | undefined;
  readonly requireLoSWitnesses?: boolean | undefined;
  readonly excludeTargetFromWitnesses?: boolean | undefined;
  readonly skipInternalDeedChecks?: boolean | undefined;
  readonly witnessRadiusTiles?: number | undefined;
  readonly explicitWitnessIds?: ReadonlyArray<EntityId> | undefined;
  readonly skipStandingPenalty?: boolean | undefined;
  readonly standingDeltaOverride?: number | undefined;
  readonly skipWitnessCrimeGrudge?: boolean | undefined;
  readonly createSecretIfUnexposed?: boolean | undefined;
  readonly secretCategory?: SecretCategory | undefined;
  readonly secretSummary?: string | undefined;
  readonly rumorText?: string | undefined;
}

/** Structured outcome returned by the unified `evaluateWitnessedDeed` SPOC. */
export interface EvaluateWitnessedDeedResult {
  readonly state: GameState;
  readonly witnessIds: ReadonlyArray<EntityId>;
  readonly disguiseBlockedPublicFallout: boolean;
  readonly createdSecretId?: string | undefined;
}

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
 * Finds all living, conscious non-player actors within `radiusTiles` who have 3D Line of Sight to either
 * the deed's actor or its target (regardless of faction), excluding the perpetrator and slain victim on `isKill`.
 *
 * @param state Current readonly GameState.
 * @param deed Deed context providing `actorId`, optional `targetEntityId`, `isKill`, and `witnessRadiusTiles`.
 * @returns Array of witnessing entity IDs.
 */
export function findDeedWitnesses(
  state: Readonly<GameState>,
  deed: Pick<
    WitnessedDeed,
    'actorId' | 'targetEntityId' | 'isKill' | 'excludeTargetFromWitnesses' | 'witnessRadiusTiles'
  >
): ReadonlyArray<EntityId> {
  const radiusTiles = deed.witnessRadiusTiles ?? resolveReputationConfig(state).witnessRadiusTiles;
  const actorPos = getComponent(state, deed.actorId, ComponentType.Position) as PositionComponent | undefined;
  const targetPos =
    deed.targetEntityId !== undefined
      ? (getComponent(state, deed.targetEntityId, ComponentType.Position) as PositionComponent | undefined)
      : undefined;
  if (!actorPos && !targetPos) return [];

  const witnesses: EntityId[] = [];
  const isKill = deed.isKill === true;
  const excludeTarget = deed.excludeTargetFromWitnesses === true;

  for (const candidateId of state.entities) {
    if (candidateId === deed.actorId) continue;
    if (getComponent(state, candidateId, ComponentType.Actor) === undefined) continue;
    if (getComponent(state, candidateId, ComponentType.Player) !== undefined) continue;

    const isVictim = deed.targetEntityId !== undefined && candidateId === deed.targetEntityId;
    if (isVictim && (isKill || excludeTarget)) continue;
    if (!isVictim && getComponent(state, candidateId, ComponentType.Death) !== undefined) continue;
    if (shouldSkipTurn(state as GameState, candidateId)) continue;

    const candidatePos = getComponent(state, candidateId, ComponentType.Position) as PositionComponent | undefined;
    if (!candidatePos) continue;

    if (isVictim) {
      if (actorPos && canObserverSeeTarget(state, candidatePos, actorPos, radiusTiles)) {
        witnesses.push(candidateId);
      } else if (!actorPos && chebyshevDistance3D(candidatePos, candidatePos) <= radiusTiles) {
        witnesses.push(candidateId);
      }
      continue;
    }

    const seesTarget = targetPos ? canObserverSeeTarget(state, candidatePos, targetPos, radiusTiles) : false;
    const seesActor = actorPos ? canObserverSeeTarget(state, candidatePos, actorPos, radiusTiles) : false;
    if (seesTarget || seesActor) {
      witnesses.push(candidateId);
    }
  }

  return witnesses;
}

function isEntityAlliedToFaction(state: Readonly<GameState>, entityId: EntityId, factionId: string): boolean {
  const candidateFaction =
    (getComponent(state, entityId, ComponentType.Faction) as FactionComponent | undefined)?.factionId ?? 'neutral';
  return candidateFaction === factionId || state.campaign.factions[candidateFaction]?.[factionId] === 'friendly';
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
  const allWitnesses = findDeedWitnesses(state, {
    actorId: attackerId,
    targetEntityId: victimId,
    isKill,
    witnessRadiusTiles: radiusTiles
  });
  return allWitnesses.filter(
    (candidateId) => candidateId === victimId || isEntityAlliedToFaction(state, candidateId, victimFactionId)
  );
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

function resolveWitnessKinHarmMultiplier(
  state: Readonly<GameState>,
  witnessId: EntityId,
  targetEntityId: EntityId
): number {
  const edge = getDirectedSocialEdge(state, witnessId, targetEntityId);
  if (!edge || edge.bonds.length === 0) return 0;

  const bondTypes = resolveBondTypes(state.campaign);
  let best = 0;
  for (const bond of edge.bonds) {
    const defRoleTags = bondTypes[bond.bondKind]?.roleTags ?? [];
    const roleTags = bond.roleTags && bond.roleTags.length > 0 ? [...bond.roleTags, ...defRoleTags] : defRoleTags;
    const isKin = roleTags.includes(BOND_ROLE_TAG_KIN);
    if (isKin) {
      best = Math.max(best, DEED_KIN_BOND_SEVERITY_MULTIPLIER);
      continue;
    }
    const isPositiveBond = roleTags.includes(BOND_ROLE_TAG_POLARITY_POSITIVE);
    if (isPositiveBond) {
      best = Math.max(best, DEED_POSITIVE_BOND_SEVERITY_MULTIPLIER);
    }
  }
  return best;
}

function witnessHasClashingCoreValue(
  state: Readonly<GameState>,
  witnessId: EntityId,
  deedTagSet: ReadonlySet<string>
): boolean {
  const witnessMem = getComponent(state, witnessId, ComponentType.Memory) as MemoryComponent | undefined;
  if (!witnessMem?.values) return false;
  const bindings = state.campaign?.rules?.psychology?.valueTagBindings ?? DEFAULT_VALUE_TAG_BINDINGS;
  for (const [valueKey, score] of Object.entries(witnessMem.values)) {
    if (score < DEED_VALUE_CLASH_MIN_VALUE_SCORE) continue;
    const boundTags = bindings[valueKey];
    if (!boundTags) continue;
    if (boundTags.some((tag) => deedTagSet.has(tag))) {
      return true;
    }
  }
  return false;
}

function seedRumorOnWitnesses(
  state: GameState,
  witnessIds: ReadonlyArray<EntityId>,
  rumor: {
    readonly id: string;
    readonly text: string;
    readonly turnCreated: number;
    readonly persistent: boolean;
    readonly secretId: string;
    readonly deedTags: ReadonlyArray<string>;
  }
): GameState {
  let nextState = state;
  for (const witnessId of witnessIds) {
    const mem = getComponent(nextState, witnessId, ComponentType.Memory) as MemoryComponent | undefined;
    if (!mem) continue;
    const currentPool = mem.rumorPool ?? [];
    if (currentPool.some((r) => r.id === rumor.id)) continue;
    nextState = addComponent(nextState, witnessId, {
      ...mem,
      rumorPool: [...currentPool, rumor]
    });
  }
  return nextState;
}

/**
 * Unified Tier 1 SPOC evaluating any significant moral, criminal, taboo, social, or virtuous deed (`M206`).
 * Executes in one consistent sweep:
 * 1. Internal checks (unwitnessed & disguised-immune): `ReligionComponent` favor/taboo evaluation and `InvariantTrackComponent` vow watches.
 * 2. 3D LoS witness sweep & `IdentityMaskComponent` suspicion escalation.
 * 3. Per-witness reactions: cross-faction kin/bond harm vengeance, personal `PreferencesComponent` taboos, `MemoryComponent.values` clashes, faction-allied crime grudges, and virtuous-deed respect.
 * 4. Faction standing delta & allied faction ripple.
 * 5. Normalized `SecretRecord` creation & `DEED_GOSSIP_RUMOR_RULE_ID` gossip seeding.
 * 6. Emission of `GameEventType.DeedWitnessed`.
 *
 * @param state Current immutable GameState.
 * @param deed Normalized `WitnessedDeed` payload.
 * @returns Updated GameState, witness list, disguise block flag, and optional created secret ID.
 */
export function evaluateWitnessedDeed(state: GameState, deed: WitnessedDeed): EvaluateWitnessedDeedResult {
  const cfg = resolveReputationConfig(state);
  const deedPayload: DeedEvaluationPayload = {
    actorId: deed.actorId,
    ...(deed.targetEntityId !== undefined ? { targetEntityId: deed.targetEntityId } : {}),
    deedTags: deed.deedTags,
    severity: deed.severity,
    polarity: deed.polarity,
    ...(deed.isKill !== undefined ? { isKill: deed.isKill } : {})
  };

  // 1. Internal divinity & sworn vow checks (run even when unwitnessed or disguised).
  let nextState = state;
  if (!deed.skipInternalDeedChecks) {
    nextState = evaluateDeedAgainstActorReligion(nextState, deedPayload);
    nextState = evaluateDeedAgainstInvariantTracks(nextState, deedPayload);
  }

  // 2. Witness resolution.
  const requireLoS = deed.requireLoSWitnesses ?? true;
  const isKill = deed.isKill === true;
  const excludeTarget = deed.excludeTargetFromWitnesses === true;
  let witnessIds: ReadonlyArray<EntityId>;
  if (deed.explicitWitnessIds !== undefined) {
    witnessIds = Array.from(new Set(deed.explicitWitnessIds)).filter((id) => {
      if (id === deed.actorId) return false;
      if ((isKill || excludeTarget) && id === deed.targetEntityId) return false;
      return getComponent(nextState, id, ComponentType.Death) === undefined;
    });
  } else if (requireLoS) {
    witnessIds = findDeedWitnesses(nextState, deed);
  } else {
    witnessIds = [];
  }

  const isActorPlayer = getComponent(nextState, deed.actorId, ComponentType.Player) !== undefined;
  const actorName = resolveEntityDisplayName(nextState, deed.actorId, 'Someone');

  // 3. IdentityMask disguise suspicion absorption on negative witnessed deeds.
  if (witnessIds.length > 0 && deed.polarity === 'negative') {
    const actorMask = getComponent(nextState, deed.actorId, ComponentType.IdentityMask) as
      IdentityMaskComponent | undefined;
    if (actorMask && actorMask.suspicion < actorMask.maxSuspicion) {
      const suspicionGain = isKill ? cfg.disguiseKillSuspicionGain : cfg.disguiseAttackSuspicionGain;
      const nextSuspicion = Math.min(actorMask.maxSuspicion, actorMask.suspicion + suspicionGain);
      nextState = addComponent(nextState, deed.actorId, {
        ...actorMask,
        suspicion: nextSuspicion
      });

      if (nextSuspicion < actorMask.maxSuspicion) {
        if (isActorPlayer) {
          nextState = addMessage(
            nextState,
            `Witnesses suspect your disguise (${nextSuspicion}/${actorMask.maxSuspicion}).`,
            MessageLogCategory.System
          );
        }
        return {
          state: nextState,
          witnessIds,
          disguiseBlockedPublicFallout: true
        };
      }

      if (isActorPlayer) {
        nextState = addMessage(nextState, 'Your disguise is blown!', MessageLogCategory.System);
      }
    }
  }

  const deedTagSet = new Set(deed.deedTags);
  const actorKey = String(deed.actorId);
  const witnessedCrimePenalty =
    nextState.campaign.rules.social?.witnessedCrimeOpinionPenalty ?? OPINION_MOD_WITNESSED_CRIME_VALUE;
  const factionAlliedWitnesses = deed.targetFactionId
    ? witnessIds.filter(
        (id) => id === deed.targetEntityId || isEntityAlliedToFaction(nextState, id, deed.targetFactionId!)
      )
    : [];

  // 4. Per-witness personal reactions (kin/bond harm, taboos, core value clashes, faction crime grudge, virtue).
  for (const witnessId of witnessIds) {
    if (isKill && witnessId === deed.targetEntityId) continue;
    if (getComponent(nextState, witnessId, ComponentType.Death) !== undefined) continue;

    if (deed.polarity === 'negative') {
      // 4a. Cross-faction Kin & Positive-Bond harm amplification.
      if (deed.targetEntityId !== undefined && witnessId !== deed.targetEntityId) {
        const kinMult = resolveWitnessKinHarmMultiplier(nextState, witnessId, deed.targetEntityId);
        if (kinMult > 0) {
          const targetName = resolveEntityDisplayName(nextState, deed.targetEntityId, 'someone dear');
          nextState = appendGrudgeToEntity(nextState, witnessId, actorKey);
          nextState = adjustDirectedSocialAxis(
            nextState,
            witnessId,
            deed.actorId,
            RelationshipAxisKey.Resentment,
            Math.round(DEED_KIN_HARMED_RESENTMENT_BASE * kinMult)
          );
          nextState = addOpinionModifier(nextState, witnessId, deed.actorId, {
            modifierId: OPINION_MOD_KIN_HARMED_ID,
            label: `Harmed ${targetName}`,
            value: Math.round(DEED_KIN_HARMED_OPINION_BASE * kinMult),
            decayPerDay: DEED_OPINION_DECAY_PER_DAY,
            durationTurns: DEED_OPINION_DURATION_TURNS,
            maxStacks: DEED_MODIFIER_MAX_STACKS,
            sourceTags: ['kin_harmed']
          });
          const kinThought = resolveConfiguredThought(
            nextState.campaign,
            ThoughtSlot.WitnessedKinHarmed,
            `Witnessed ${actorName} harm ${targetName}`,
            { relatedEntityId: deed.actorId }
          );
          nextState = addTimedThought(nextState, witnessId, kinThought);
        }
      }

      // 4b. Personal PreferencesComponent taboo tag reaction.
      const witnessPrefs = getComponent(nextState, witnessId, ComponentType.Preferences) as
        PreferencesComponent | undefined;
      const matchedTaboo = witnessPrefs?.tabooTags.find((tag) => deedTagSet.has(tag));
      if (matchedTaboo) {
        nextState = addOpinionModifier(nextState, witnessId, deed.actorId, {
          modifierId: OPINION_MOD_WITNESSED_TABOO_ID,
          label: 'Witnessed taboo act',
          value: DEED_TABOO_OPINION_PENALTY,
          decayPerDay: DEED_OPINION_DECAY_PER_DAY,
          durationTurns: DEED_OPINION_DURATION_TURNS,
          maxStacks: DEED_MODIFIER_MAX_STACKS,
          sourceTags: [matchedTaboo]
        });
        const tabooThought = resolveConfiguredThought(
          nextState.campaign,
          ThoughtSlot.WitnessedTabooDeed,
          `Witnessed ${actorName} commit a taboo act`,
          { relatedEntityId: deed.actorId }
        );
        nextState = addTimedThought(nextState, witnessId, tabooThought);
      }

      // 4c. Personal MemoryComponent.values clash reaction.
      if (witnessHasClashingCoreValue(nextState, witnessId, deedTagSet)) {
        nextState = addOpinionModifier(nextState, witnessId, deed.actorId, {
          modifierId: OPINION_MOD_WITNESSED_VALUE_CLASH_ID,
          label: 'Violated cherished ideals',
          value: DEED_VALUE_CLASH_OPINION_PENALTY,
          decayPerDay: DEED_OPINION_DECAY_PER_DAY,
          durationTurns: DEED_OPINION_DURATION_TURNS,
          maxStacks: DEED_MODIFIER_MAX_STACKS,
          sourceTags: ['value_clash']
        });
      }

      // 4d. Faction-allied crime witness grudge & opinion modifier.
      if (
        !deed.skipWitnessCrimeGrudge &&
        cfg.applyWitnessGrudge &&
        deed.targetFactionId &&
        factionAlliedWitnesses.includes(witnessId)
      ) {
        const beforeGrudges =
          (getComponent(nextState, witnessId, ComponentType.Memory) as MemoryComponent | undefined)?.grudges ?? [];
        const hadGrudge = beforeGrudges.includes(actorKey);
        nextState = appendGrudgeToEntity(nextState, witnessId, actorKey);
        nextState = addOpinionModifier(nextState, witnessId, deed.actorId, {
          modifierId: OPINION_MOD_WITNESSED_CRIME_ID,
          label: OPINION_MOD_WITNESSED_CRIME_LABEL,
          value: witnessedCrimePenalty,
          decayPerDay: OPINION_MOD_WITNESSED_CRIME_DECAY_PER_DAY,
          durationTurns: OPINION_MOD_WITNESSED_CRIME_DURATION_TURNS,
          maxStacks: OPINION_MOD_WITNESSED_CRIME_MAX_STACKS
        });
        if (!hadGrudge && isActorPlayer && witnessId !== deed.targetEntityId) {
          const witnessName = resolveEntityDisplayName(nextState, witnessId, 'A witness');
          nextState = addMessage(
            nextState,
            `${witnessName} witnesses ${actorName}'s aggression and turns hostile!`,
            MessageLogCategory.System
          );
        }
      }
    } else if (deed.polarity === 'positive' && deed.severity >= DEED_VIRTUE_MIN_SEVERITY) {
      nextState = adjustDirectedSocialAxis(
        nextState,
        witnessId,
        deed.actorId,
        RelationshipAxisKey.Respect,
        DEED_VIRTUE_RESPECT_DELTA
      );
      nextState = addOpinionModifier(nextState, witnessId, deed.actorId, {
        modifierId: OPINION_MOD_WITNESSED_VIRTUE_ID,
        label: 'Witnessed noble deed',
        value: DEED_VIRTUE_OPINION_BONUS,
        decayPerDay: DEED_OPINION_DECAY_PER_DAY,
        durationTurns: DEED_OPINION_DURATION_TURNS,
        maxStacks: DEED_MODIFIER_MAX_STACKS,
        sourceTags: ['virtuous_deed']
      });
      const virtueThought = resolveConfiguredThought(
        nextState.campaign,
        ThoughtSlot.WitnessedVirtuousDeed,
        `Witnessed ${actorName}'s honorable deed`,
        { relatedEntityId: deed.actorId }
      );
      nextState = addTimedThought(nextState, witnessId, virtueThought);
    }
  }

  // 5. Faction standing delta & allied ripple.
  const canApplyFactionStanding =
    !deed.skipStandingPenalty &&
    deed.targetFactionId !== undefined &&
    (!requireLoS || !cfg.requireWitness || factionAlliedWitnesses.length > 0 || deed.polarity === 'positive');
  if (canApplyFactionStanding && deed.targetFactionId) {
    const rawDelta =
      deed.standingDeltaOverride ??
      (deed.polarity === 'positive'
        ? Math.round(deed.severity / DEED_STANDING_SEVERITY_DIVISOR)
        : -Math.round(deed.severity / DEED_STANDING_SEVERITY_DIVISOR));

    if (rawDelta !== 0) {
      const standingRes = adjustActorFactionStanding(nextState, deed.actorId, deed.targetFactionId, rawDelta);
      nextState = standingRes.state;

      if (isActorPlayer && standingRes.next !== standingRes.previous) {
        const signed = rawDelta > 0 ? `+${rawDelta}` : `${rawDelta}`;
        nextState = addMessage(
          nextState,
          `Faction standing with ${deed.targetFactionId} changed by ${signed} (${standingRes.next}).`,
          MessageLogCategory.System
        );
        if (standingRes.previous > cfg.hostileStandingThreshold && standingRes.next <= cfg.hostileStandingThreshold) {
          nextState = addMessage(
            nextState,
            `The ${deed.targetFactionId} faction now regards you as hostile!`,
            MessageLogCategory.System
          );
        }
      }

      if (rawDelta < 0 && cfg.alliedFactionRippleRatio > 0) {
        const attackerFaction =
          (getComponent(nextState, deed.actorId, ComponentType.Faction) as FactionComponent | undefined)?.factionId ??
          'neutral';
        const ripplePenalty = Math.round(Math.abs(rawDelta) * cfg.alliedFactionRippleRatio);
        if (ripplePenalty > 0) {
          for (const otherFaction of Object.keys(nextState.campaign.factions)) {
            if (otherFaction === deed.targetFactionId || otherFaction === attackerFaction) continue;
            if (nextState.campaign.factions[otherFaction]?.[deed.targetFactionId] === 'friendly') {
              nextState = adjustActorFactionStanding(nextState, deed.actorId, otherFaction, -ripplePenalty).state;
            }
          }
        }
      }
    }
  }

  // 6. Secret creation & gossip propagation queue for covert/scandalous deeds.
  let createdSecretId: string | undefined;
  const shouldRecordSecret =
    deed.createSecretIfUnexposed === true ||
    (deed.createSecretIfUnexposed !== false &&
      deed.polarity === 'negative' &&
      deed.secretCategory !== undefined &&
      deed.severity >= DEFAULT_SECRET_MIN_SEVERITY);

  if (shouldRecordSecret) {
    const targetName =
      deed.targetEntityId !== undefined ? resolveEntityDisplayName(nextState, deed.targetEntityId, 'another') : '';
    const defaultSummary =
      targetName.length > 0
        ? `${actorName} committed a secret transgression involving ${targetName}.`
        : `${actorName} committed a secret transgression (${deed.deedTags[0] ?? 'taboo'}).`;
    const knowerIds: EntityId[] = [
      deed.actorId,
      ...(deed.targetEntityId !== undefined && !isKill ? [deed.targetEntityId] : []),
      ...witnessIds
    ];
    const recorded = recordSecret(nextState, {
      subjectEntityId: deed.actorId,
      ...(deed.targetEntityId !== undefined ? { accompliceEntityId: deed.targetEntityId } : {}),
      category: deed.secretCategory ?? 'taboo',
      deedTags: deed.deedTags,
      severity: deed.severity,
      summary: deed.secretSummary ?? defaultSummary,
      areaId: nextState.currentAreaId,
      knowerEntityIds: knowerIds
    });
    nextState = recorded.state;
    createdSecretId = recorded.secret.secretId;

    if (witnessIds.length > 0) {
      const rumorId = `deed_rumor_${recorded.secret.secretId}`;
      const rumorText = deed.rumorText ?? recorded.secret.summary;
      const rumorItem = {
        id: rumorId,
        text: rumorText,
        turnCreated: nextState.globalTurn ?? 0,
        persistent: false,
        secretId: recorded.secret.secretId,
        deedTags: [...deed.deedTags]
      };
      nextState = seedRumorOnWitnesses(nextState, witnessIds, rumorItem);

      if (
        nextState.pendingRumors.length < MAX_PENDING_KNOWLEDGE_QUEUE &&
        !nextState.pendingRumors.some((p) => p.rumorItem.id === rumorId)
      ) {
        nextState = {
          ...nextState,
          pendingRumors: [
            ...nextState.pendingRumors,
            {
              ruleId: DEED_GOSSIP_RUMOR_RULE_ID,
              rumorItem,
              sourceAreaId: nextState.currentAreaId,
              remainingDelay: DEFAULT_KNOWLEDGE_PROPAGATION_DELAY,
              deliveredAreas: []
            }
          ]
        };
      }
    }
  }

  // 7. Emit unified DeedWitnessed event.
  const deedEvent: DeedWitnessedEvent = {
    type: GameEventType.DeedWitnessed,
    actorId: deed.actorId,
    ...(deed.targetEntityId !== undefined ? { targetEntityId: deed.targetEntityId } : {}),
    deedTags: [...deed.deedTags],
    severity: deed.severity,
    polarity: deed.polarity,
    areaId: nextState.currentAreaId,
    witnessIds: [...witnessIds],
    ...(createdSecretId !== undefined ? { secretId: createdSecretId } : {})
  };
  nextState = {
    ...nextState,
    events: [...nextState.events, deedEvent]
  };

  return {
    state: nextState,
    witnessIds,
    disguiseBlockedPublicFallout: false,
    ...(createdSecretId !== undefined ? { createdSecretId } : {})
  };
}

/**
 * Evaluates and applies unified Tier 1 reputation consequences (witness check, disguise suspicion,
 * attacker standing penalty, allied faction ripple, kin vengeance, religion/vow watches, and witness grudges)
 * for a combat hit or kill by delegating into `evaluateWitnessedDeed`.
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

  const basePenalty = isKill ? cfg.killStandingPenalty : cfg.attackStandingPenalty;
  const attackerName = resolveEntityDisplayName(state, attackerId, 'Someone');
  const victimName = resolveEntityDisplayName(state, victimId, 'an innocent');

  return evaluateWitnessedDeed(state, {
    actorId: attackerId,
    targetEntityId: victimId,
    targetFactionId: victimFaction,
    deedTags: isKill ? [DEED_TAG.KillNonHostile, DEED_TAG.Murder] : [DEED_TAG.AttackNonHostile, DEED_TAG.Assault],
    severity: isKill ? DEED_KILL_SEVERITY : DEED_ATTACK_SEVERITY,
    polarity: 'negative',
    isKill,
    requireLoSWitnesses: true,
    witnessRadiusTiles: cfg.witnessRadiusTiles,
    standingDeltaOverride: basePenalty > 0 ? -basePenalty : 0,
    createSecretIfUnexposed: isKill,
    secretCategory: 'crime',
    secretSummary: isKill
      ? `${attackerName} slew ${victimName} in cold blood.`
      : `${attackerName} assaulted ${victimName}.`
  }).state;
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
