/**
 * @file D&D 3.5e Multi-Domain Command Authority Profile Resolution (`battle`, `work`, `schedule`, `mount`).
 */

import { CanonicalMoodTier, RelationshipAxisKey } from '../../../constants/personality.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import {
  evaluateCommandAuthorityMatrix,
  resolveEffectiveCommandAuthorityMatrix
} from '../../../systems/companion_commands.system.ts';
import { classifyMoodTier } from '../../../systems/psychology/thoughts.system.ts';
import { resolveControllerLinkRoleProfile } from '../../../utils/companion_profiles.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import { getDirectedSocialEdge } from '../../../systems/social/social_graph.system.ts';
import type {
  CommandAuthorityFactContext,
  CommandAuthorityProfile,
  CommandGranularityTier
} from '../../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type MemoryComponent,
  type RulesetDataComponent,
  type StatusEffectsComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_COMMAND_AUTHORITY_MATRIX, STARTER_CLASS_COMPANION_TRICKS } from '../constants/leadership.constants.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { computeHandleAnimalCheckContext } from '../handle_animal_resolver.ts';
import { getDnD35EntityData } from '../srd_registry.ts';

const DEFAULT_UNHYDRATED_INT_SCORE = 10;

/**
 * Checks whether an entity has explicit hydrated D&D 3.5e ruleset data attached.
 */
export function hasExplicitDnD35EntityData(state: Readonly<GameState>, entityId: EntityId): boolean {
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

  const roleProfile = resolveControllerLinkRoleProfile(link?.role);
  const isLinkedToLeader = link !== undefined && link.controllerEntityId === leaderId;
  const isResident =
    labor !== undefined ||
    roleProfile.isSettlementResidentRole ||
    (tagsComp?.tags ?? []).some((t) => t === 'role:resident' || t === 'resident');
  const isControlledOrResident = targetId !== leaderId && (isLinkedToLeader || isResident);
  const isHostileOrDead =
    death !== undefined ||
    (fighter !== undefined && fighter.hp <= 0) ||
    isHostile(state as GameState, targetId, leaderId);
  const isLivestock = roleProfile.isLivestock;

  const activeEffects = statusComp?.activeEffects ?? [];
  const suspendedSets = collectSuspendedStatusSets(activeEffects);
  const unsuspendedEffects = activeEffects.filter(
    (e) => !isStatusEffectSuspended(e, state.campaign.status[e.baseStatusId ?? e.effectId], suspendedSets)
  );
  const statusIds = unsuspendedEffects.map((e) => e.effectId);
  const conditionIds: ReadonlyArray<string> = targetDag?.dndData.conditions ?? targetDnd?.conditions ?? [];
  const isDominated =
    statusIds.some((id: string) => id.includes('dominate')) ||
    conditionIds.includes('dominated') ||
    (link?.tags ?? []).includes('dominated') ||
    (targetDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.MindControlled && r.value === true) ?? false);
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
