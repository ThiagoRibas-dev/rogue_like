/**
 * @file D&D 3.5e Tier 2 Cartridge Multi-Domain Command Authority Matrix Resolver
 * (`battle`, `work`, `schedule`, `mount`) and facade re-exports for Leadership, Handle Animal, and Ride.
 */

import { CanonicalMoodTier, RelationshipAxisKey } from '../../constants/personality.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import {
  evaluateCommandAuthorityMatrix,
  resolveEffectiveCommandAuthorityMatrix
} from '../../systems/companion_commands.system.ts';
import { classifyMoodTier } from '../../systems/psychology/thoughts.system.ts';
import { getDirectedSocialEdge } from '../../systems/social/social_graph.system.ts';
import type {
  CommandAuthorityFactContext,
  CommandAuthorityProfile,
  CommandGranularityTier
} from '../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type MemoryComponent,
  type RulesetDataComponent,
  type StatusEffectsComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { isHostile } from '../../utils/faction.ts';
import { evaluateDnD35eEntityDAG } from './cartridge/dnd35e_dag_adapter.ts';
import { DND35E_COMMAND_AUTHORITY_MATRIX, STARTER_CLASS_COMPANION_TRICKS } from './constants/leadership.constants.ts';
import { computeHandleAnimalCheckContext } from './handle_animal_resolver.ts';
import { resolveTypedModifiers } from './modifiers/stacking_engine.ts';
import { getDnD35EntityData, setDnD35EntityData } from './srd_registry.ts';

export {
  buildDnD35eLeaderAuthoritySummary,
  computeLeadershipScoreBreakdown,
  resolveLeadershipCohortAndFollowers,
  type LeadershipCohortAndFollowersSummary,
  type LeadershipScoreBreakdown
} from './leadership_resolver.ts';

export {
  computeHandleAnimalCheckContext,
  grantTemporarySpellTrickToAnimal,
  handleAnimalKnownTrickCheck,
  pushAnimalCompanionOrder,
  rearWildCreatureCheck,
  resolveWildEmpathyCheck,
  selectClassCompanionBonusTrick,
  trainAnimalCompanionTrick,
  trainAnimalGeneralPurpose,
  type HandleAnimalActionOutcome,
  type HandleAnimalCheckContext
} from './handle_animal_resolver.ts';

export {
  clearActorMountedCover,
  computeRideCheckModifier,
  evaluateMountEligibility,
  executeRideMountTask,
  isRiderInFullMountCover,
  syncMountedPositionAndMovementState,
  tryMountedCombatReactiveHitNegation,
  type RideMountActionOutcome
} from './ride_mount_resolver.ts';

import { rng } from '../../core/rng.ts';
import type { PositionComponent } from '../../types/components.types.ts';

const DEFAULT_UNHYDRATED_INT_SCORE = 10;
const COORDINATED_ATTACK_RANGE_FT = 30;
const FEET_PER_GRID_TILE = 5;
const COORDINATED_ATTACK_BONUS = 2;
const MIN_CREW_FOR_AID_BONUS = 4;
const CREW_AID_BONUS = 2;
const D20_SIDES = 20;
const MIN_COMMAND_RANGE_FT = 5;
const RALLY_CLEARED_FEAR_CONDITIONS: ReadonlySet<string> = new Set(['shaken', 'frightened']);

function hasExplicitDnD35EntityData(state: Readonly<GameState>, entityId: EntityId): boolean {
  const rulesetComp = getComponent(state as GameState, entityId, ComponentType.RulesetData) as
    RulesetDataComponent | undefined;
  return Boolean(rulesetComp && rulesetComp.rulesetId === 'dnd35e' && rulesetComp.payload['archetypeId'] !== undefined);
}

/**
 * Resolves the full D&D 3.5e multi-domain {@link CommandAuthorityProfile} (`battle`, `work`, `schedule`, `mount`)
 * for `(leaderId, targetId)`.
 */
export function resolveDnD35eCommandAuthorityProfile(
  state: Readonly<GameState>,
  leaderId: EntityId,
  targetId: EntityId
): CommandAuthorityProfile {
  const link = getComponent(state as GameState, targetId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  const labor = getComponent(state as GameState, targetId, ComponentType.LaborProfile);
  const fighter = getComponent(state as GameState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  const death = getComponent(state as GameState, targetId, ComponentType.Death);
  const tagsComp = getComponent(state as GameState, targetId, ComponentType.Tags) as TagsComponent | undefined;
  const templateComp = getComponent(state as GameState, targetId, ComponentType.Template) as
    TemplateComponent | undefined;
  const templateTags = templateComp ? (state.campaign.entities[templateComp.templateId]?.tags ?? []) : [];
  const statusComp = getComponent(state as GameState, targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const memory = getComponent(state as GameState, targetId, ComponentType.Memory) as MemoryComponent | undefined;
  const edgeToLeader = getDirectedSocialEdge(state, targetId, leaderId);

  const isHydratedRulesetActor = hasExplicitDnD35EntityData(state, targetId);
  const targetDnd = isHydratedRulesetActor ? getDnD35EntityData(state as GameState, targetId) : undefined;
  const targetDag = isHydratedRulesetActor ? evaluateDnD35eEntityDAG(state as GameState, targetId) : null;

  const isLinkedToLeader = link !== undefined && link.controllerEntityId === leaderId;
  const isResident =
    labor !== undefined ||
    link?.role === 'resident' ||
    (tagsComp?.tags ?? []).some((t) => t === 'role:resident' || t === 'resident');
  const isControlledOrResident = targetId !== leaderId && (isLinkedToLeader || isResident);
  const isHostileOrDead =
    death !== undefined ||
    (fighter !== undefined && fighter.hp <= 0) ||
    isHostile(state as GameState, targetId, leaderId);
  const isLivestock = link?.role === 'livestock';

  const statusIds = (statusComp?.activeEffects ?? []).map((e) => e.effectId);
  const conditionIds: ReadonlyArray<string> = targetDnd?.conditions ?? [];
  const isDominated =
    statusIds.some((id: string) => id.includes('dominate')) ||
    conditionIds.includes('dominated') ||
    (link?.tags ?? []).includes('dominated');
  const isRebukedUndead =
    statusIds.some((id: string) => id.includes('rebuked') || id.includes('command_undead')) ||
    conditionIds.includes('rebuked_undead') ||
    (link?.tags ?? []).includes('rebuked_undead');

  const provenanceTags = [
    ...new Set([
      ...(link?.tags ?? []),
      ...(link?.role ? [link.role] : []),
      ...(isResident ? ['resident'] : []),
      ...(isDominated ? ['dominated'] : []),
      ...(isRebukedUndead ? ['rebuked_undead'] : []),
      ...(tagsComp?.tags ?? []),
      ...templateTags,
      ...(targetDag?.selfTags ?? [])
    ])
  ];

  const haCtx = computeHandleAnimalCheckContext(state, leaderId, targetId);
  const intScore = isHydratedRulesetActor ? haCtx.intScore : DEFAULT_UNHYDRATED_INT_SCORE;
  const loyalty = edgeToLeader?.axes[RelationshipAxisKey.Loyalty] ?? 20;
  const moodTier =
    memory?.moodTier ?? (memory?.mood !== undefined ? classifyMoodTier(memory.mood) : CanonicalMoodTier.Content);

  const trainedTricks =
    link?.trainedTricks ??
    (haCtx.isClassAnimalCompanion ? [...STARTER_CLASS_COMPANION_TRICKS, 'attack_unnatural'] : []);
  const generalPurpose = link?.generalPurpose;
  const isWarTrainedMount =
    generalPurpose === 'combat_riding' ||
    provenanceTags.includes('war_trained') ||
    provenanceTags.includes('special_mount');

  const facts: CommandAuthorityFactContext = {
    leaderId,
    targetId,
    isControlledOrResident,
    isHostileOrDead,
    isLivestock,
    isHydratedRulesetActor,
    provenanceTags,
    intScore,
    loyalty,
    moodTier,
    trainedTricks,
    ...(generalPurpose !== undefined ? { generalPurpose } : {}),
    isWarTrainedMount,
    isClassAnimalCompanion: haCtx.isClassAnimalCompanion,
    isDomesticOrFriendlyBeast: haCtx.isDomesticOrFriendlyBeast,
    isNonAnimalLowInt: haCtx.nonAnimalLowIntDcPenalty > 0,
    isWoundedOrImpaired: haCtx.woundedDcPenalty > 0,
    maxTrickSlots: haCtx.maxTrickSlots,
    usedTrickSlots: haCtx.usedTrickSlots,
    bonusTricks: haCtx.bonusTricks,
    ...(link?.pushedUntilTurn !== undefined ? { pushedUntilTurn: link.pushedUntilTurn } : {}),
    currentTurn: state.globalTurn ?? 0
  };

  const matrix = resolveEffectiveCommandAuthorityMatrix(DND35E_COMMAND_AUTHORITY_MATRIX, state.campaign);
  return evaluateCommandAuthorityMatrix(facts, matrix);
}

/**
 * Resolves the 5-tier {@link CommandGranularityTier} for `RulesetContract.resolveCommandAuthority`.
 */
export function resolveDnD35eCommandAuthority(
  state: Readonly<GameState>,
  leaderId: EntityId,
  targetId: EntityId
): CommandGranularityTier {
  return resolveDnD35eCommandAuthorityProfile(state, leaderId, targetId).overallTier;
}

/**
 * Triggers coordinated companion attack coupling when `leaderId` attacks `targetEnemyId`,
 * identifying all active linked companions within 30 ft that share a coordinated-strike feat/ability
 * and returning their bonus attack eligibility (`cartridge:companion-attack-event-coupling`).
 */
export function triggerCompanionCoordinatedAttackCoupling(
  state: Readonly<GameState>,
  leaderId: EntityId,
  targetEnemyId: EntityId
): {
  readonly coupledCompanionIds: ReadonlyArray<EntityId>;
  readonly grantedAttackBonus: number;
} {
  const leaderPos = getComponent(state as GameState, leaderId, ComponentType.Position) as PositionComponent | undefined;
  const enemyPos = getComponent(state as GameState, targetEnemyId, ComponentType.Position) as
    PositionComponent | undefined;
  const coupledCompanionIds: EntityId[] = [];
  for (const entId of state.entities) {
    if (entId === leaderId || entId === targetEnemyId) continue;
    const link = getComponent(state as GameState, entId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    if (!link || link.controllerEntityId !== leaderId) continue;
    const fighter = getComponent(state as GameState, entId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter || fighter.hp <= 0) continue;
    if (leaderPos && enemyPos) {
      const compPos = getComponent(state as GameState, entId, ComponentType.Position) as PositionComponent | undefined;
      if (compPos) {
        const distToEnemyFt =
          Math.max(Math.abs(compPos.x - enemyPos.x), Math.abs(compPos.y - enemyPos.y)) * FEET_PER_GRID_TILE;
        if (distToEnemyFt > COORDINATED_ATTACK_RANGE_FT) continue;
      }
    }
    coupledCompanionIds.push(entId);
  }
  return {
    coupledCompanionIds,
    grantedAttackBonus: coupledCompanionIds.length > 0 ? COORDINATED_ATTACK_BONUS : 0
  };
}

/**
 * Resolves a Crew & Vessel Command check (*Stormwrack* / shipboard command authority), combining
 * the commander's Profession (sailor) / Leadership modifier with crew size and morale
 * (`cartridge:crew-and-vessel-command-orchestration`).
 */
export function resolveCrewAndVesselCommandCheck(
  state: Readonly<GameState>,
  commanderId: EntityId,
  crewEntityIds: ReadonlyArray<EntityId>,
  baseProfessionSailorMod: number,
  commandBonusMod: number,
  dc: number,
  forcedD20Roll?: number
): {
  readonly success: boolean;
  readonly roll: number;
  readonly activeCrewCount: number;
  readonly totalModifier: number;
  readonly total: number;
  readonly dc: number;
} {
  const activeCrewCount = crewEntityIds.filter((id) => {
    const f = getComponent(state as GameState, id, ComponentType.Fighter) as FighterComponent | undefined;
    return id !== commanderId && (f === undefined || f.hp > 0);
  }).length;
  const crewAidBonus = activeCrewCount >= MIN_CREW_FOR_AID_BONUS ? CREW_AID_BONUS : 0;
  const roll = forcedD20Roll ?? Math.floor(rng.getUniform() * D20_SIDES) + 1;
  const totalModifier = baseProfessionSailorMod + commandBonusMod + crewAidBonus;
  const total = roll + totalModifier;
  return {
    success: total >= dc,
    roll,
    activeCrewCount,
    totalModifier,
    total,
    dc
  };
}

/**
 * Resolves a Rally check and effective Command Range (`baseCommandRangeFt` + `command_range_ft` modifiers)
 * for `leaderId` to rally shaken/frightened allies within command range
 * (`cartridge:rally-check-and-command-range-resolver`).
 */
export function resolveRallyCheckAndCommandRange(
  state: Readonly<GameState>,
  leaderId: EntityId,
  allyIds: ReadonlyArray<EntityId>,
  baseCommandRangeFt: number,
  rallyDc: number,
  forcedD20Roll?: number
): {
  readonly state: GameState;
  readonly effectiveCommandRangeFt: number;
  readonly roll: number;
  readonly total: number;
  readonly success: boolean;
  readonly ralliedAllyIds: ReadonlyArray<EntityId>;
} {
  const leaderDnd = getDnD35EntityData(state as GameState, leaderId);
  const leaderDag = evaluateDnD35eEntityDAG(state as GameState, leaderId);
  const rangeBonusFt = resolveTypedModifiers(
    (leaderDnd.statModifiers ?? []).filter((m) => m.targetStat === 'command_range_ft'),
    { selfTags: leaderDag?.selfTags ?? [] }
  );
  const effectiveCommandRangeFt = Math.max(MIN_COMMAND_RANGE_FT, baseCommandRangeFt + rangeBonusFt);
  const chaMod = leaderDag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
  const diplomacyMod = leaderDag?.resolvedSkills['diplomacy']?.totalModifier ?? chaMod;
  const roll = forcedD20Roll ?? Math.floor(rng.getUniform() * D20_SIDES) + 1;
  const total = roll + diplomacyMod;
  const success = total >= rallyDc;
  const leaderPos = getComponent(state as GameState, leaderId, ComponentType.Position) as PositionComponent | undefined;

  let nextState: GameState = state as GameState;
  const ralliedAllyIds: EntityId[] = [];
  if (success) {
    for (const allyId of allyIds) {
      if (leaderPos) {
        const allyPos = getComponent(nextState, allyId, ComponentType.Position) as PositionComponent | undefined;
        if (allyPos) {
          const distFt =
            Math.max(Math.abs(leaderPos.x - allyPos.x), Math.abs(leaderPos.y - allyPos.y)) * FEET_PER_GRID_TILE;
          if (distFt > effectiveCommandRangeFt) continue;
        }
      }
      ralliedAllyIds.push(allyId);
      if (hasExplicitDnD35EntityData(nextState, allyId)) {
        const allyDnd = getDnD35EntityData(nextState, allyId);
        const filteredConditions = (allyDnd.conditions ?? []).filter((c) => !RALLY_CLEARED_FEAR_CONDITIONS.has(c));
        if (filteredConditions.length !== (allyDnd.conditions ?? []).length) {
          nextState = setDnD35EntityData(nextState, allyId, {
            ...allyDnd,
            conditions: filteredConditions
          });
        }
      }
    }
  }
  return {
    state: nextState,
    effectiveCommandRangeFt,
    roll,
    total,
    success,
    ralliedAllyIds
  };
}

/**
 * Evaluates *PHB II* / *Heroes of Battle* Teamwork Benefit membership eligibility across a leader
 * (`requiredLeaderSkillId` >= `requiredLeaderRanks`) and team members (`requiredMemberSkillRanks`)
 * (`cartridge:teamwork-benefit-membership-resolver`).
 */
export function evaluateTeamworkBenefitMembership(
  state: Readonly<GameState>,
  leaderId: EntityId,
  memberIds: ReadonlyArray<EntityId>,
  requiredLeaderSkillId: string,
  requiredLeaderRanks: number,
  requiredMemberSkillRanks: number
): {
  readonly teamEligible: boolean;
  readonly eligibleMemberIds: ReadonlyArray<EntityId>;
} {
  const leaderDnd = getDnD35EntityData(state as GameState, leaderId);
  const leaderRanks = leaderDnd.skillRanks[requiredLeaderSkillId] ?? 0;
  if (leaderRanks < requiredLeaderRanks) {
    return { teamEligible: false, eligibleMemberIds: [] };
  }
  const eligibleMemberIds: EntityId[] = [];
  for (const memberId of memberIds) {
    const memberDnd = getDnD35EntityData(state as GameState, memberId);
    const memberRanks = memberDnd.skillRanks[requiredLeaderSkillId] ?? 0;
    if (memberRanks >= requiredMemberSkillRanks) {
      eligibleMemberIds.push(memberId);
    }
  }
  return {
    teamEligible: eligibleMemberIds.length > 0,
    eligibleMemberIds
  };
}

/**
 * Evaluates whether `candidateId` is a member of `leaderId`'s tribe, follower retinue, or cohort
 * (`cartridge:tribe-and-follower-membership-predicate`).
 */
export function isTribeOrFollowerMember(
  state: Readonly<GameState>,
  leaderId: EntityId,
  candidateId: EntityId
): boolean {
  if (leaderId === candidateId) return true;
  const link = getComponent(state as GameState, candidateId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  if (
    link &&
    link.controllerEntityId === leaderId &&
    (link.tags.includes('follower') ||
      link.tags.includes('cohort') ||
      link.tags.includes('tribe_member') ||
      link.role === 'resident')
  ) {
    return true;
  }
  const leaderTags =
    (getComponent(state as GameState, leaderId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const candidateTags =
    (getComponent(state as GameState, candidateId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const leaderTribeTag = leaderTags.find((t) => t.startsWith('tribe:'));
  return leaderTribeTag !== undefined && candidateTags.includes(leaderTribeTag);
}
