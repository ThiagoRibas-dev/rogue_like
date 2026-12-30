import {
  BOND_ROLE_TAG_ALLY,
  BOND_ROLE_TAG_KIN,
  BOND_ROLE_TAG_OFFSPRING,
  BOND_ROLE_TAG_PARENT,
  BOND_ROLE_TAG_POLARITY_NEGATIVE,
  BOND_ROLE_TAG_POLARITY_POSITIVE,
  BOND_ROLE_TAG_RIVAL,
  BOND_ROLE_TAG_ROMANTIC,
  BOND_ROLE_TAG_SPOUSE,
  DEFAULT_BOND_SYNERGY_MAX_RANGE_TILES,
  DEFAULT_EXCLUSIVITY_BREACH_AFFECTION_DELTA,
  DEFAULT_EXCLUSIVITY_BREACH_LOYALTY_DELTA,
  DEFAULT_EXCLUSIVITY_BREACH_OPINION_PENALTY,
  DEFAULT_EXCLUSIVITY_BREACH_RESENTMENT_DELTA,
  DEFAULT_GRANTED_BOND_STRENGTH,
  DEFAULT_RIVAL_BOND_SYNERGY_MAX_RANGE_TILES
} from '../../constants/social.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type {
  BondTypeDefinition,
  ExclusivityAllowedScope,
  ExclusivityClause,
  ExclusivityDimension,
  InterpersonalEligibilityCategory
} from '../../types/campaign/social.ts';
import {
  type BondSlotRecord,
  ComponentType,
  type FactionComponent,
  type FighterComponent,
  type NemesisComponent,
  type ScheduleComponent,
  type SocialGraphComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { BondExclusivityBreach, InterpersonalEligibilityResult } from '../../types/ruleset.types.ts';
import { getActorKnownLanguages } from '../language.system.ts';
import { isActorJuvenileByLifeCycle } from '../lifecycle/age_stage.system.ts';
import { shouldSkipTurn } from '../status-effect.system.ts';
import { getActorHousehold } from './household.system.ts';

const DEFAULT_BREACH_AXIS_DELTAS: Readonly<Record<string, number>> = {
  affection: DEFAULT_EXCLUSIVITY_BREACH_AFFECTION_DELTA,
  loyalty: DEFAULT_EXCLUSIVITY_BREACH_LOYALTY_DELTA,
  resentment: DEFAULT_EXCLUSIVITY_BREACH_RESENTMENT_DELTA
};

function createDefaultExclusivityClauses(): ExclusivityClause[] {
  return [
    {
      dimension: 'emotional',
      allowedScope: 'none',
      breachModifierId: 'exclusivity_emotional_betrayal',
      breachModifierLabel: 'Betrayed emotional bond',
      breachOpinionValue: DEFAULT_EXCLUSIVITY_BREACH_OPINION_PENALTY,
      breachAxisDeltas: { ...DEFAULT_BREACH_AXIS_DELTAS },
      witnessAddsPersonalGrudge: true
    },
    {
      dimension: 'physical',
      allowedScope: 'none',
      breachModifierId: 'exclusivity_physical_betrayal',
      breachModifierLabel: 'Caught in physical infidelity',
      breachOpinionValue: DEFAULT_EXCLUSIVITY_BREACH_OPINION_PENALTY,
      breachAxisDeltas: { ...DEFAULT_BREACH_AXIS_DELTAS },
      witnessAddsPersonalGrudge: true
    }
  ];
}

/**
 * Canonical baseline bond definitions (`bond_types.json` fallback).
 * Per `§Q.2`, monogamy (`'strict_dyad'`) is NEVER enforced by default (`allowedScope: 'none'`);
 * exclusivity is activated declaratively via `campaign.bondTypes` or per-bond `BondSlotRecord.exclusivityScope`.
 */
export const DEFAULT_BOND_TYPES: Readonly<Record<string, BondTypeDefinition>> = {
  friend: {
    id: 'friend',
    name: 'Friend',
    category: 'platonic',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: 60,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_ALLY],
    exclusivityClauses: [],
    tacticalSynergies: []
  },
  sworn_friend: {
    id: 'sworn_friend',
    name: 'Sworn Friend',
    category: 'platonic',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: DEFAULT_GRANTED_BOND_STRENGTH,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_ALLY],
    exclusivityClauses: [],
    tacticalSynergies: [
      {
        id: 'shield_wall_oath',
        name: 'Shield-Wall Oath',
        maxRangeTiles: DEFAULT_BOND_SYNERGY_MAX_RANGE_TILES,
        dnd35eModifiers: [
          { targetStat: 'attack', value: 1, bonusType: 'morale' },
          { targetStat: 'ac', value: 1, bonusType: 'morale' }
        ],
        classicAttackBonus: 1,
        classicDefenseBonus: 1
      }
    ]
  },
  oath_kin: {
    id: 'oath_kin',
    name: 'Oath-Kin',
    category: 'platonic',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: 85,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN],
    exclusivityClauses: [],
    tacticalSynergies: [
      {
        id: 'shield_wall_oath',
        name: 'Shield-Wall Oath',
        maxRangeTiles: DEFAULT_BOND_SYNERGY_MAX_RANGE_TILES,
        dnd35eModifiers: [
          { targetStat: 'attack', value: 1, bonusType: 'morale' },
          { targetStat: 'ac', value: 1, bonusType: 'morale' }
        ],
        classicAttackBonus: 1,
        classicDefenseBonus: 1
      }
    ]
  },
  courting: {
    id: 'courting',
    name: 'Courting',
    category: 'romantic',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: 60,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_ROMANTIC],
    exclusivityClauses: createDefaultExclusivityClauses(),
    tacticalSynergies: []
  },
  lover: {
    id: 'lover',
    name: 'Lover',
    category: 'romantic',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: DEFAULT_GRANTED_BOND_STRENGTH,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_ROMANTIC],
    exclusivityClauses: createDefaultExclusivityClauses(),
    tacticalSynergies: [
      {
        id: 'protective_devotion',
        name: 'Protective Devotion',
        maxRangeTiles: DEFAULT_BOND_SYNERGY_MAX_RANGE_TILES,
        dnd35eModifiers: [
          { targetStat: 'ac', value: 1, bonusType: 'morale' },
          { targetStat: 'saves', value: 1, bonusType: 'morale' }
        ],
        classicAttackBonus: 0,
        classicDefenseBonus: 1
      },
      {
        id: 'protective_fury',
        name: 'Protective Fury',
        maxRangeTiles: 6,
        requirePartnerInjured: true,
        dnd35eModifiers: [
          { targetStat: 'attack', value: 2, bonusType: 'morale' },
          { targetStat: 'damage', value: 2, bonusType: 'morale' }
        ],
        classicAttackBonus: 2,
        classicDefenseBonus: 0
      }
    ]
  },
  spouse: {
    id: 'spouse',
    name: 'Spouse',
    category: 'romantic',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: 90,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN, BOND_ROLE_TAG_SPOUSE, BOND_ROLE_TAG_ROMANTIC],
    exclusivityClauses: createDefaultExclusivityClauses(),
    tacticalSynergies: [
      {
        id: 'protective_devotion',
        name: 'Protective Devotion',
        maxRangeTiles: DEFAULT_BOND_SYNERGY_MAX_RANGE_TILES,
        dnd35eModifiers: [
          { targetStat: 'ac', value: 1, bonusType: 'morale' },
          { targetStat: 'saves', value: 1, bonusType: 'morale' }
        ],
        classicAttackBonus: 0,
        classicDefenseBonus: 1
      },
      {
        id: 'protective_fury',
        name: 'Protective Fury',
        maxRangeTiles: 6,
        requirePartnerInjured: true,
        dnd35eModifiers: [
          { targetStat: 'attack', value: 2, bonusType: 'morale' },
          { targetStat: 'damage', value: 2, bonusType: 'morale' }
        ],
        classicAttackBonus: 2,
        classicDefenseBonus: 0
      }
    ]
  },
  consort: {
    id: 'consort',
    name: 'Consort',
    category: 'romantic',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: 70,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_SPOUSE, BOND_ROLE_TAG_ROMANTIC],
    exclusivityClauses: createDefaultExclusivityClauses(),
    tacticalSynergies: []
  },
  concubine: {
    id: 'concubine',
    name: 'Concubine',
    category: 'romantic',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: 70,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_ROMANTIC],
    exclusivityClauses: createDefaultExclusivityClauses(),
    tacticalSynergies: []
  },
  kin: {
    id: 'kin',
    name: 'Kin',
    category: 'familial',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: 85,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN],
    exclusivityClauses: [],
    tacticalSynergies: []
  },
  sibling: {
    id: 'sibling',
    name: 'Sibling',
    category: 'familial',
    polarity: 'positive',
    reciprocalByDefault: true,
    defaultStrength: 85,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN],
    exclusivityClauses: [],
    tacticalSynergies: []
  },
  parent: {
    id: 'parent',
    name: 'Parent',
    category: 'familial',
    polarity: 'positive',
    reciprocalByDefault: false,
    defaultStrength: 85,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN, BOND_ROLE_TAG_PARENT],
    exclusivityClauses: [],
    tacticalSynergies: []
  },
  child: {
    id: 'child',
    name: 'Child',
    category: 'familial',
    polarity: 'positive',
    reciprocalByDefault: false,
    defaultStrength: 85,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN, BOND_ROLE_TAG_OFFSPRING],
    exclusivityClauses: [],
    tacticalSynergies: []
  },
  adopted_child: {
    id: 'adopted_child',
    name: 'Adopted Child',
    category: 'familial',
    polarity: 'positive',
    reciprocalByDefault: false,
    defaultStrength: 85,
    roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN, BOND_ROLE_TAG_OFFSPRING],
    exclusivityClauses: [],
    tacticalSynergies: []
  },
  rival: {
    id: 'rival',
    name: 'Rival',
    category: 'adversarial',
    polarity: 'negative',
    reciprocalByDefault: true,
    defaultStrength: DEFAULT_GRANTED_BOND_STRENGTH,
    roleTags: [BOND_ROLE_TAG_POLARITY_NEGATIVE, BOND_ROLE_TAG_RIVAL],
    exclusivityClauses: [],
    tacticalSynergies: [
      {
        id: 'competitive_fury',
        name: 'Competitive Fury',
        maxRangeTiles: DEFAULT_RIVAL_BOND_SYNERGY_MAX_RANGE_TILES,
        dnd35eModifiers: [
          { targetStat: 'attack', value: 1, bonusType: 'morale' },
          { targetStat: 'damage', value: 1, bonusType: 'morale' }
        ],
        classicAttackBonus: 1,
        classicDefenseBonus: 0
      }
    ]
  },
  nemesis: {
    id: 'nemesis',
    name: 'Nemesis',
    category: 'adversarial',
    polarity: 'negative',
    reciprocalByDefault: true,
    defaultStrength: 90,
    roleTags: [BOND_ROLE_TAG_POLARITY_NEGATIVE, BOND_ROLE_TAG_RIVAL],
    exclusivityClauses: [],
    tacticalSynergies: [
      {
        id: 'competitive_fury',
        name: 'Competitive Fury',
        maxRangeTiles: DEFAULT_RIVAL_BOND_SYNERGY_MAX_RANGE_TILES,
        dnd35eModifiers: [
          { targetStat: 'attack', value: 1, bonusType: 'morale' },
          { targetStat: 'damage', value: 1, bonusType: 'morale' }
        ],
        classicAttackBonus: 1,
        classicDefenseBonus: 0
      }
    ]
  }
};

const NON_VERBAL_BEAST_LANGUAGES: ReadonlySet<string> = new Set(['animal_speech', 'plant_speech']);
const BEAST_CREATURE_TAGS: ReadonlySet<string> = new Set([
  'animal',
  'beast',
  'plant',
  'vermin',
  'type:animal',
  'type:plant',
  'type:vermin',
  'type:magical_beast'
]);
const NON_REPRODUCTIVE_TAGS: ReadonlySet<string> = new Set([
  'undead',
  'construct',
  'ooze',
  'type:undead',
  'type:construct',
  'type:ooze',
  'trait:mindless'
]);

/**
 * Merges `DEFAULT_BOND_TYPES` with any campaign-authored `bond_types.json` (`campaign.bondTypes`).
 *
 * @param campaign Optional campaign data document.
 * @returns Complete dictionary of `BondTypeDefinition`s keyed by bond kind ID.
 */
export function resolveBondTypes(campaign?: Readonly<CampaignData>): Readonly<Record<string, BondTypeDefinition>> {
  if (!campaign?.bondTypes || Object.keys(campaign.bondTypes).length === 0) {
    return DEFAULT_BOND_TYPES;
  }
  return {
    ...DEFAULT_BOND_TYPES,
    ...campaign.bondTypes
  };
}

/**
 * Checks whether an actor uses non-speakable beast/plant communication (`animal_speech` / `plant_speech`)
 * or carries beast/animal/plant creature tags.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns True if the actor is a beast/plant eligible for non-verbal taming/soothing.
 */
export function isBeastOrNonVerbalCreature(state: Readonly<GameState>, entityId: EntityId): boolean {
  const langs = getActorKnownLanguages(state, entityId);
  if (langs.length > 0 && langs.every((l) => NON_VERBAL_BEAST_LANGUAGES.has(l))) {
    return true;
  }
  const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  return tags.some((t) => BEAST_CREATURE_TAGS.has(t.toLowerCase()));
}

/**
 * Evaluates Console Tier 1 baseline interpersonal eligibility for `(initiatorId, targetId, category)`,
 * checking living/conscious status, `rules.lifeSim.intimacyMode`, and beast vs. sentient boundaries.
 *
 * @param state Current readonly GameState.
 * @param initiatorId Initiating actor EntityId.
 * @param targetId Target actor EntityId.
 * @param category Eligibility category (`'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming'`).
 * @param options Optional ontology bypass options for authorized Layer-3 reproduction rules.
 * @returns Structured `InterpersonalEligibilityResult`.
 */
export function evaluateBaselineInterpersonalEligibility(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId,
  category: InterpersonalEligibilityCategory,
  options?: Readonly<{ readonly bypassOntologyGate?: boolean | undefined }>
): InterpersonalEligibilityResult {
  if (initiatorId === targetId) {
    return { allowed: false, reason: 'Cannot target self.' };
  }
  if (
    getComponent(state, initiatorId, ComponentType.Death) !== undefined ||
    getComponent(state, targetId, ComponentType.Death) !== undefined
  ) {
    return { allowed: false, reason: 'Target is deceased.' };
  }
  const targetFighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (targetFighter !== undefined && targetFighter.hp <= 0) {
    return { allowed: false, reason: 'Target is incapacitated.' };
  }
  if (shouldSkipTurn(state as GameState, targetId)) {
    return { allowed: false, reason: 'Target is unable to respond.' };
  }

  const lifeSim = state.campaign?.rules?.lifeSim;
  if (category === 'intimacy' && lifeSim?.intimacyMode === 'off') {
    return { allowed: false, reason: 'Intimacy interactions are disabled in campaign rules.' };
  }
  if (category === 'reproduction' && lifeSim?.fertilityMode === 'off') {
    return { allowed: false, reason: 'Reproduction interactions are disabled in campaign rules.' };
  }

  const initiatorIsBeast = isBeastOrNonVerbalCreature(state, initiatorId);
  const targetIsBeast = isBeastOrNonVerbalCreature(state, targetId);
  if (category === 'taming') {
    if (!targetIsBeast) {
      return { allowed: false, reason: 'Target is not a taming-eligible beast or plant creature.' };
    }
    return { allowed: true };
  }

  const bypassOntology = category === 'reproduction' && options?.bypassOntologyGate === true;
  const initiatorTags = (getComponent(state, initiatorId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const targetTags = (getComponent(state, targetId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  if (
    !bypassOntology &&
    (targetTags.includes('trait:mindless') ||
      targetTags.includes('mindless') ||
      initiatorTags.includes('trait:mindless') ||
      initiatorTags.includes('mindless'))
  ) {
    return { allowed: false, reason: 'Mindless creatures cannot engage in interpersonal relationships.' };
  }

  if (category === 'romance' || category === 'intimacy' || category === 'reproduction') {
    if (isActorJuvenileByLifeCycle(state, initiatorId) || isActorJuvenileByLifeCycle(state, targetId)) {
      return { allowed: false, reason: 'Juvenile actors are not eligible for romance, intimacy, or reproduction.' };
    }
    if (category === 'reproduction') {
      if (!bypassOntology && initiatorIsBeast !== targetIsBeast) {
        return {
          allowed: false,
          reason: 'Sentient actors and non-sentient beasts cannot biologically reproduce together.'
        };
      }
      if (
        !bypassOntology &&
        lifeSim?.fertilityMode !== 'narrative_only' &&
        (targetTags.some((t) => NON_REPRODUCTIVE_TAGS.has(t.toLowerCase())) ||
          initiatorTags.some((t) => NON_REPRODUCTIVE_TAGS.has(t.toLowerCase())))
      ) {
        return { allowed: false, reason: 'Creature ontology does not support biological reproduction.' };
      }
    } else if (initiatorIsBeast || targetIsBeast) {
      return { allowed: false, reason: 'Non-sentient beasts are not eligible for romance or intimacy.' };
    }
  }

  return { allowed: true };
}

/**
 * SPOC delegating interpersonal eligibility evaluation to `activeRuleset.evaluateInterpersonalEligibility`
 * when implemented, or falling back to {@link evaluateBaselineInterpersonalEligibility}.
 *
 * @param state Current readonly GameState.
 * @param initiatorId Initiating actor EntityId.
 * @param targetId Target actor EntityId.
 * @param category Eligibility category (`'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming'`).
 * @param options Optional ontology bypass options for authorized Layer-3 reproduction rules.
 * @returns Structured `InterpersonalEligibilityResult`.
 */
export function evaluateActorInterpersonalEligibility(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId,
  category: InterpersonalEligibilityCategory,
  options?: Readonly<{ readonly bypassOntologyGate?: boolean | undefined }>
): InterpersonalEligibilityResult {
  const ruleset = getActiveRuleset(state as GameState);
  if (ruleset.evaluateInterpersonalEligibility) {
    return ruleset.evaluateInterpersonalEligibility(state, initiatorId, targetId, category, options);
  }
  return evaluateBaselineInterpersonalEligibility(state, initiatorId, targetId, category, options);
}

function resolveEffectiveBondExclusivityScope(
  bond: Readonly<BondSlotRecord>,
  clause: Readonly<ExclusivityClause>
): ExclusivityAllowedScope {
  const validScopes: ReadonlySet<ExclusivityAllowedScope> = new Set([
    'none',
    'strict_dyad',
    'within_household',
    'within_clan_or_faction',
    'within_culture',
    'rank_asymmetric'
  ]);
  if (bond.exclusivityScope && validScopes.has(bond.exclusivityScope as ExclusivityAllowedScope)) {
    return bond.exclusivityScope as ExclusivityAllowedScope;
  }
  const tagScope = bond.roleTags?.find((t) => t.startsWith('exclusivity:'))?.slice('exclusivity:'.length) as
    ExclusivityAllowedScope | undefined;
  if (tagScope && validScopes.has(tagScope)) {
    return tagScope;
  }
  return clause.allowedScope;
}

function getActorHouseholdIdentifier(state: Readonly<GameState>, entityId: EntityId): string | undefined {
  const canonicalHousehold = getActorHousehold(state, entityId);
  if (canonicalHousehold !== undefined) {
    return canonicalHousehold.id;
  }

  const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const householdTag = tags.find((t) => t.startsWith('household:'));
  if (householdTag) return householdTag;

  const schedule = getComponent(state, entityId, ComponentType.Schedule) as ScheduleComponent | undefined;
  const homePlace = schedule?.boundPlaces['place:home'] ?? schedule?.boundPlaces['home'];
  if (homePlace) {
    return `${homePlace.areaId}:${homePlace.x},${homePlace.y},${homePlace.z}`;
  }
  return undefined;
}

function getActorSocialRankScore(state: Readonly<GameState>, entityId: EntityId): number {
  const tags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  for (const tag of tags) {
    if (tag.startsWith('social_rank:')) {
      const parsed = Number.parseInt(tag.slice('social_rank:'.length), 10);
      if (!Number.isNaN(parsed)) return parsed;
    }
  }
  const nemesis = getComponent(state, entityId, ComponentType.Nemesis) as NemesisComponent | undefined;
  if (nemesis !== undefined) return nemesis.tier;
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  return fighter?.level ?? 1;
}

function actorsShareHouseholdOrCoBond(
  state: Readonly<GameState>,
  partnerId: EntityId,
  thirdPartyId: EntityId
): boolean {
  const partnerHome = getActorHouseholdIdentifier(state, partnerId);
  const thirdHome = getActorHouseholdIdentifier(state, thirdPartyId);
  if (partnerHome !== undefined && partnerHome === thirdHome) {
    return true;
  }
  const partnerGraph = getComponent(state, partnerId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  const edgeToThird = partnerGraph?.edges[String(thirdPartyId)];
  return Boolean(
    edgeToThird?.bonds.some((b) => ['spouse', 'lover', 'consort', 'concubine', 'oath_kin', 'kin'].includes(b.bondKind))
  );
}

function actorsShareClanOrFaction(state: Readonly<GameState>, partnerId: EntityId, thirdPartyId: EntityId): boolean {
  const partnerFaction = (getComponent(state, partnerId, ComponentType.Faction) as FactionComponent | undefined)
    ?.factionId;
  const thirdFaction = (getComponent(state, thirdPartyId, ComponentType.Faction) as FactionComponent | undefined)
    ?.factionId;
  if (partnerFaction !== undefined && partnerFaction === thirdFaction) {
    return true;
  }
  const partnerTags = (getComponent(state, partnerId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const thirdTags = (getComponent(state, thirdPartyId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const partnerClans = partnerTags.filter((t) => t.startsWith('clan:'));
  return partnerClans.some((clanTag) => thirdTags.includes(clanTag));
}

function actorsShareCulture(state: Readonly<GameState>, partnerId: EntityId, thirdPartyId: EntityId): boolean {
  const partnerTags = (getComponent(state, partnerId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const thirdTags = (getComponent(state, thirdPartyId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const partnerCultures = partnerTags.filter((t) => t.startsWith('culture:'));
  if (partnerCultures.length > 0 && partnerCultures.some((c) => thirdTags.includes(c))) {
    return true;
  }
  const partnerLangs = getActorKnownLanguages(state, partnerId);
  const thirdLangs = getActorKnownLanguages(state, thirdPartyId);
  if (partnerLangs.length > 0 && thirdLangs.length > 0 && partnerLangs[0] === thirdLangs[0]) {
    return true;
  }
  return actorsShareClanOrFaction(state, partnerId, thirdPartyId);
}

function evaluateSingleActorBondBreaches(
  state: Readonly<GameState>,
  actorId: EntityId,
  otherParticipantId: EntityId,
  dimension: ExclusivityDimension,
  bondTypes: Readonly<Record<string, BondTypeDefinition>>
): ReadonlyArray<BondExclusivityBreach> {
  const graph = getComponent(state, actorId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  if (!graph) return [];

  const breaches: BondExclusivityBreach[] = [];

  for (const edge of Object.values(graph.edges)) {
    const partnerId = edge.targetEntityId;
    if (partnerId === otherParticipantId) continue;
    if (edge.targetMemorial !== undefined) continue;
    if (getComponent(state, partnerId, ComponentType.Death) !== undefined) continue;

    for (const bond of edge.bonds) {
      const bondDef = bondTypes[bond.bondKind];
      const clauses =
        bondDef && bondDef.exclusivityClauses.length > 0
          ? bondDef.exclusivityClauses
          : bond.exclusivityScope !== undefined
            ? createDefaultExclusivityClauses()
            : [];

      for (const clause of clauses) {
        if (clause.dimension !== dimension) continue;
        const scope = resolveEffectiveBondExclusivityScope(bond, clause);
        if (scope === 'none') continue;

        let isAllowed = false;
        switch (scope) {
          case 'strict_dyad': {
            const maxPartners = clause.maxPartners ?? 1;
            const activePartnerEdges = Object.values(graph.edges).filter(
              (e) =>
                e.targetMemorial === undefined &&
                getComponent(state, e.targetEntityId, ComponentType.Death) === undefined &&
                e.bonds.some((b) => b.bondKind === bond.bondKind)
            );
            const alreadyBondedWithOther = activePartnerEdges.some((e) => e.targetEntityId === otherParticipantId);
            const projectedPartnerCount = alreadyBondedWithOther
              ? activePartnerEdges.length
              : activePartnerEdges.length + 1;
            isAllowed = projectedPartnerCount <= maxPartners;
            break;
          }
          case 'within_household':
            isAllowed =
              actorsShareHouseholdOrCoBond(state, partnerId, otherParticipantId) ||
              actorsShareHouseholdOrCoBond(state, actorId, otherParticipantId);
            break;
          case 'within_clan_or_faction':
            isAllowed = actorsShareClanOrFaction(state, partnerId, otherParticipantId);
            break;
          case 'within_culture':
            isAllowed = actorsShareCulture(state, partnerId, otherParticipantId);
            break;
          case 'rank_asymmetric': {
            const maxOffset = clause.requiredPartnerSocialRankMaxOffset ?? 0;
            const actorRank = getActorSocialRankScore(state, actorId);
            const thirdRank = getActorSocialRankScore(state, otherParticipantId);
            // Allowed if thirdParty's rank <= actorRank + maxOffset (e.g., maxOffset: -1 requires lower-rank consort)
            isAllowed = thirdRank <= actorRank + maxOffset;
            break;
          }
          default: {
            const _exhaustive: never = scope;
            isAllowed = Boolean(_exhaustive);
          }
        }

        if (!isAllowed) {
          breaches.push({
            aggrievedPartnerId: partnerId,
            actorWhoBreachedId: actorId,
            thirdPartyId: otherParticipantId,
            bondKind: bond.bondKind,
            dimension,
            allowedScope: scope,
            breachModifierId: clause.breachModifierId,
            breachModifierLabel: clause.breachModifierLabel,
            breachOpinionValue: clause.breachOpinionValue,
            breachAxisDeltas: clause.breachAxisDeltas,
            witnessAddsPersonalGrudge: clause.witnessAddsPersonalGrudge
          });
        }
      }
    }
  }

  return breaches;
}

/**
 * Evaluates all declarative bond exclusivity breaches across both `initiatorId` and `targetId`
 * for an interaction along `dimension` (`'emotional' | 'physical'`, `§Q.2`).
 *
 * @param state Current readonly GameState.
 * @param initiatorId Initiating actor EntityId.
 * @param targetId Target actor EntityId.
 * @param dimension Exclusivity dimension (`'emotional' | 'physical'`).
 * @returns Array of detected `BondExclusivityBreach` records for all aggrieved third-party partners.
 */
export function evaluateBaselineBondExclusivityBreaches(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId,
  dimension: ExclusivityDimension
): ReadonlyArray<BondExclusivityBreach> {
  const bondTypes = resolveBondTypes(state.campaign);
  const initiatorBreaches = evaluateSingleActorBondBreaches(state, initiatorId, targetId, dimension, bondTypes);
  const targetBreaches = evaluateSingleActorBondBreaches(state, targetId, initiatorId, dimension, bondTypes);
  return [...initiatorBreaches, ...targetBreaches];
}

/**
 * SPOC delegating bond exclusivity breach evaluation to `activeRuleset.evaluateBondExclusivityBreach`
 * when implemented, or falling back to {@link evaluateBaselineBondExclusivityBreaches}.
 *
 * @param state Current readonly GameState.
 * @param initiatorId Initiating actor EntityId.
 * @param targetId Target actor EntityId.
 * @param dimension Exclusivity dimension (`'emotional' | 'physical'`).
 * @returns Array of detected `BondExclusivityBreach` records.
 */
export function evaluateActorBondExclusivityBreaches(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  targetId: EntityId,
  dimension: ExclusivityDimension
): ReadonlyArray<BondExclusivityBreach> {
  const ruleset = getActiveRuleset(state as GameState);
  if (ruleset.evaluateBondExclusivityBreach) {
    return ruleset.evaluateBondExclusivityBreach(state, initiatorId, targetId, dimension);
  }
  return evaluateBaselineBondExclusivityBreaches(state, initiatorId, targetId, dimension);
}
