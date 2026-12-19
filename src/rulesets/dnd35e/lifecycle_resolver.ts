/**
 * @file D&D 3.5e Cartridge lifecycle, reproduction, crossbreeding synthesis, and Wild Empathy / Rearing
 * taming resolvers (`RulesetContract` hooks for Milestone 212).
 */

import {
  DEFAULT_BASELINE_FERTILITY,
  DEFAULT_BASELINE_VIRILITY,
  REARED_BEAST_INITIAL_BOND_STRENGTH,
  STAT_TARGET_FERTILITY,
  STAT_TARGET_VIRILITY,
  TAG_CAPABILITY_WILD_EMPATHY,
  TAG_PREFIX_SPECIES,
  WILD_EMPATHY_BASE_DC,
  WILD_EMPATHY_BOND_GAIN,
  WILD_EMPATHY_MAGICAL_BEAST_MAX_INT,
  WILD_EMPATHY_MAGICAL_BEAST_PENALTY
} from '../../constants/lifecycle.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { rng } from '../../core/rng.ts';
import { collectActiveLifeStageEffects } from '../../systems/lifecycle/age_stage.system.ts';
import {
  resolveActorSpeciesKey,
  resolveEffectiveFertilityAndVirility
} from '../../systems/lifecycle/reproduction.system.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import {
  ComponentType,
  type RulesetDataComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { LifeStageTable, SpeciesCompatibilityRule } from '../../types/lifecycle.types.ts';
import type { HusbandryProfile } from '../../types/campaign/settlement.ts';
import type {
  DemographicProfileDefinition,
  SettlementCategoryDefinition
} from '../../types/campaign/settlement_demographics.ts';
import type {
  OffspringSynthesisContext,
  RulesetReproductionParams,
  RulesetTamingCheckOutcome
} from '../../types/ruleset.types.ts';
import { getDnD35Archetype, hydrateArchetypeData, hydrateRaceAsArchetype } from './archetype_resolver.ts';
import { evaluateDnD35eEntityDAG } from './cartridge/dnd35e_dag_adapter.ts';
import { DND35E_SCALING_POOL_KEY, DND35E_TAG_PREFIX } from './constants/protocol_keys.constants.ts';
import { rearWildCreatureCheck } from './handle_animal_resolver.ts';
import { resolveTypedModifiersWithBreakdown } from './modifiers.ts';
import { evaluateDnD35eInterpersonalEligibility } from './skills/attitude_projection.ts';
import {
  getDnD35EntityData,
  getDnD35Race,
  getDnD35Template,
  resolveDnD35eRulesetOptions,
  setDnD35EntityData
} from './srd_registry.ts';
import { applyCreatureTemplate } from './templates.ts';
import type { DnD35EntityData } from './types/dnd35e.types.ts';
import { getDnD35SystemContent } from './types/dnd35e_system.types.ts';

/** SRD PHB p. 75 Handle Animal rank threshold granting +2 synergy bonus on Wild Empathy checks. */
const HANDLE_ANIMAL_WILD_EMPATHY_SYNERGY_RANKS = 5;

/** SRD PHB p. 75 Handle Animal synergy bonus applied to Wild Empathy checks. */
const HANDLE_ANIMAL_WILD_EMPATHY_SYNERGY_BONUS = 2;

/** Minimum effective class level contributed when an actor holds the Wild Empathy capability tag. */
const MIN_WILD_EMPATHY_EFFECTIVE_LEVEL = 1;

/** Standard 20-sided die minimum roll. */
const D20_MIN = 1;

/** Standard 20-sided die maximum roll. */
const D20_MAX = 20;

function hasExplicitDnD35EntityData(state: Readonly<GameState>, entityId: EntityId): boolean {
  const rc = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  return rc !== undefined && rc.rulesetId === 'dnd35e' && rc.payload['archetypeId'] !== undefined;
}

/**
 * Resolves a D&D 3.5e ruleset-authored `LifeStageTable` by ID from `systemContent.stageTables`.
 *
 * Epistemic Provenance Note (`LifecycleProvenanceSchema` vs. `ContentSourceOriginSchema`):
 * Life-stage aging thresholds and crossbreeding tables use `LifecycleProvenanceSchema`
 * (`'canonical' | 'simulation_assumption' | 'homebrew'`), which is intentionally orthogonal to
 * copyright/publication source tags (`ContentSourceOriginSchema`: `'srd' | 'non_srd' | 'homebrew'`).
 * Published D&D 3.5e rules establish mature/venerable aging tables for PC races (`PHB`/`SRD`) and
 * true-dragon age categories (`Draconomicon`/`SRD`), leaving juvenile milestones, lifespans for
 * unprinted monsters, and most cross-species fertility ratios unspecified; `'simulation_assumption'`
 * transparently flags engine extrapolations while requiring `'canonical'` entries to carry a
 * non-empty `sourceReference`.
 *
 * @param state Current readonly GameState.
 * @param stageTableId Canonical stage table identifier (e.g. `'human'`, `'elf'`, `'dragon_external'`).
 * @returns Matching `LifeStageTable` or `undefined`.
 */
export function resolveDnD35eLifeStageTable(
  state: Readonly<GameState>,
  stageTableId: string
): LifeStageTable | undefined {
  return getDnD35SystemContent(state.campaign)?.stageTables?.[stageTableId];
}

/**
 * Returns all D&D 3.5e ruleset-authored `SpeciesCompatibilityRule`s from `systemContent.speciesCompatibility`.
 * Entries preserve `provenance` (`LifecycleProvenanceSchema`) + optional `sourceReference` so callers
 * and validators can distinguish canonical SRD/supplement hybrids (e.g., Half-Elf, Half-Orc, Half-Dragon)
 * from simulation assumptions.
 *
 * @param state Current readonly GameState.
 * @returns Readonly array of compatibility rules.
 */
export function resolveDnD35eSpeciesCompatibilityRules(
  state: Readonly<GameState>
): ReadonlyArray<SpeciesCompatibilityRule> {
  const table = getDnD35SystemContent(state.campaign)?.speciesCompatibility;
  return table ? Object.values(table) : [];
}

/**
 * Resolves a D&D 3.5e DMG Table 5–2 `SettlementCategoryDefinition` from `systemContent.settlementCategories`.
 */
export function resolveDnD35eSettlementCategory(
  state: Readonly<GameState>,
  categoryId: string
): SettlementCategoryDefinition | undefined {
  return getDnD35SystemContent(state.campaign)?.settlementCategories?.[categoryId];
}

/**
 * Returns all D&D 3.5e DMG Table 5–2 `SettlementCategoryDefinition` entries from `systemContent.settlementCategories`.
 */
export function resolveDnD35eAllSettlementCategories(
  state: Readonly<GameState>
): Readonly<Record<string, SettlementCategoryDefinition>> {
  return getDnD35SystemContent(state.campaign)?.settlementCategories ?? {};
}

/**
 * Resolves a D&D 3.5e cultural `DemographicProfileDefinition` from `systemContent.demographicProfiles`.
 */
export function resolveDnD35eDemographicProfile(
  state: Readonly<GameState>,
  profileId: string
): DemographicProfileDefinition | undefined {
  return getDnD35SystemContent(state.campaign)?.demographicProfiles?.[profileId];
}

/**
 * Returns all D&D 3.5e cultural `DemographicProfileDefinition` entries from `systemContent.demographicProfiles`.
 */
export function resolveDnD35eAllDemographicProfiles(
  state: Readonly<GameState>
): Readonly<Record<string, DemographicProfileDefinition>> {
  return getDnD35SystemContent(state.campaign)?.demographicProfiles ?? {};
}

/**
 * Queries whether an actor currently possesses an active declarative `RuleOverride` matching `ruleKey`
 * in their live D&D 3.5e DAG evaluation (e.g. `freeze_aging_penalties` from *Timeless Body*).
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @param ruleKey Canonical `RuleOverride.ruleKey` identifier.
 * @returns True if an active truthy `RuleOverride` with `ruleKey` is present.
 */
export function hasDnD35eActiveRuleOverride(state: Readonly<GameState>, entityId: EntityId, ruleKey: string): boolean {
  const evaluated = evaluateDnD35eEntityDAG(state as GameState, entityId);
  if (!evaluated?.ruleOverrides) return false;
  return evaluated.ruleOverrides.some((ov) => ov.ruleKey === ruleKey && Boolean(ov.value));
}

/**
 * Projects an actor's effective D&D 3.5e semantic `selfTags` from their cached DAG evaluation
 * (used by Tier 1 tag-gated systems such as capture snares and Wild Empathy UI visibility).
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Effective semantic tag list.
 */
export function resolveDnD35eActorEffectiveTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  return evaluateDnD35eEntityDAG(state as GameState, entityId)?.selfTags ?? [];
}

/**
 * Resolves a race-hydrated D&D 3.5e actor's default `HusbandryProfile` from its `raceId`
 * (`races/<id>.json#defaultHusbandryProfile`) when its `EntityTemplate` omits an explicit override.
 *
 * @param state Current readonly GameState.
 * @param entityId Actor EntityId.
 * @returns Default `HusbandryProfile` or `undefined`.
 */
export function resolveDnD35eActorHusbandryProfile(
  state: Readonly<GameState>,
  entityId: EntityId
): HusbandryProfile | undefined {
  let raceId: string | undefined;
  if (hasExplicitDnD35EntityData(state, entityId)) {
    const rawRaceId = getDnD35EntityData(state, entityId).raceId;
    if (rawRaceId && rawRaceId.trim().length > 0) {
      raceId = rawRaceId;
    }
  }
  if (!raceId) {
    const tplComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
    const tplRulesetData = tplComp ? state.campaign.entities[tplComp.templateId]?.rulesetData : undefined;
    const tplRaceId = tplRulesetData?.['raceId'];
    if (typeof tplRaceId === 'string' && tplRaceId.trim().length > 0) {
      raceId = tplRaceId;
    }
  }
  if (!raceId) return undefined;
  return getDnD35Race(state.campaign.systemContent, raceId)?.defaultHusbandryProfile;
}

function resolveActorDnD35eSpeciesKey(state: Readonly<GameState>, entityId: EntityId): string {
  if (hasExplicitDnD35EntityData(state, entityId)) {
    const dndData = getDnD35EntityData(state, entityId);
    if (dndData.raceId && dndData.raceId.trim().length > 0) {
      return dndData.raceId;
    }
  }
  return resolveActorSpeciesKey(state, entityId);
}

function resolveActorDnD35eFertilityAndVirility(
  state: Readonly<GameState>,
  entityId: EntityId
): { readonly fertility: number; readonly virility: number; readonly selfTags?: ReadonlyArray<string> | undefined } {
  const evaluated = evaluateDnD35eEntityDAG(state as GameState, entityId);
  const stageProjection = collectActiveLifeStageEffects(state, entityId);
  if (stageProjection && !stageProjection.canReproduce) {
    return {
      fertility: 0,
      virility: 0,
      ...(evaluated?.selfTags !== undefined ? { selfTags: evaluated.selfTags } : {})
    };
  }

  if (!evaluated) {
    return resolveEffectiveFertilityAndVirility(state, entityId);
  }

  const mods = evaluated.statModifiers ?? [];
  const fertilityMods = mods.filter((m) => m.targetStat === STAT_TARGET_FERTILITY);
  const virilityMods = mods.filter((m) => m.targetStat === STAT_TARGET_VIRILITY);

  const fertilityBonus =
    fertilityMods.length > 0
      ? resolveTypedModifiersWithBreakdown(fertilityMods, { selfTags: evaluated.selfTags }).total
      : 0;
  const virilityBonus =
    virilityMods.length > 0
      ? resolveTypedModifiersWithBreakdown(virilityMods, { selfTags: evaluated.selfTags }).total
      : 0;

  return {
    fertility: DEFAULT_BASELINE_FERTILITY + fertilityBonus,
    virility: DEFAULT_BASELINE_VIRILITY + virilityBonus,
    selfTags: evaluated.selfTags
  };
}

/**
 * Resolves D&D 3.5e biological reproduction parameters for two parents, aggregating additive
 * `'fertility'` and `'virility'` `StatModifier`s through the stacking engine (`Rule #17`) and enforcing
 * ontological eligibility (`evaluateDnD35eInterpersonalEligibility`).
 *
 * @param state Current readonly GameState.
 * @param parentAId First parent EntityId.
 * @param parentBId Second parent EntityId.
 * @returns Resolved `RulesetReproductionParams`.
 */
export function resolveDnD35eReproductionParams(
  state: Readonly<GameState>,
  parentAId: EntityId,
  parentBId: EntityId
): RulesetReproductionParams {
  const speciesKeyA = resolveActorDnD35eSpeciesKey(state, parentAId);
  const speciesKeyB = resolveActorDnD35eSpeciesKey(state, parentBId);

  const eligibility = evaluateDnD35eInterpersonalEligibility(state, parentAId, parentBId, 'reproduction');
  if (!eligibility.allowed) {
    return {
      fertilityA: 0,
      virilityA: 0,
      fertilityB: 0,
      virilityB: 0,
      speciesKeyA,
      speciesKeyB,
      blockedReason: eligibility.reason ?? 'Parents are ontologically ineligible to reproduce.'
    };
  }

  const statsA = resolveActorDnD35eFertilityAndVirility(state, parentAId);
  const statsB = resolveActorDnD35eFertilityAndVirility(state, parentBId);

  return {
    fertilityA: statsA.fertility,
    virilityA: statsA.virility,
    fertilityB: statsB.fertility,
    virilityB: statsB.virility,
    speciesKeyA,
    speciesKeyB,
    ...(statsA.selfTags !== undefined ? { tagsA: statsA.selfTags } : {}),
    ...(statsB.selfTags !== undefined ? { tagsB: statsB.selfTags } : {})
  };
}

/**
 * Hydrates a newly born/hatched D&D 3.5e offspring's `raceId` and applies any inherited SRD creature
 * templates (e.g., `half_dragon_red`, `half_celestial`) declared on `context.outcome.appliedTemplateIds`.
 *
 * @param state Current GameState after Tier 1 spawned the newborn actor.
 * @param offspringId Newly spawned offspring EntityId.
 * @param context Parent lineage and resolved `GestationOutcomeSnapshot`.
 * @returns Updated GameState.
 */
export function onDnD35eOffspringSynthesized(
  state: GameState,
  offspringId: EntityId,
  context: OffspringSynthesisContext
): GameState {
  const sysContentRaw = state.campaign.systemContent;
  const parsedSysContent = getDnD35SystemContent(state.campaign);
  const targetRaceId = context.outcome.raceId;
  const templateIds = context.outcome.appliedTemplateIds ?? [];

  if (targetRaceId === undefined && templateIds.length === 0) {
    return state;
  }

  let dndData: DnD35EntityData;
  if (hasExplicitDnD35EntityData(state, offspringId)) {
    dndData = getDnD35EntityData(state, offspringId);
    if (targetRaceId !== undefined && dndData.raceId !== targetRaceId) {
      const raceDef = getDnD35Race(sysContentRaw, targetRaceId);
      if (raceDef) {
        const hydratedArch = hydrateRaceAsArchetype(sysContentRaw, raceDef, {
          classLevels: []
        });
        const raceBase = hydrateArchetypeData(hydratedArch, undefined, sysContentRaw);
        dndData = {
          ...raceBase,
          raceId: targetRaceId,
          archetypeId: targetRaceId
        };
      } else {
        dndData = { ...dndData, raceId: targetRaceId };
      }
    }
  } else {
    const raceDef = targetRaceId !== undefined ? getDnD35Race(sysContentRaw, targetRaceId) : undefined;
    if (raceDef) {
      const hydratedArch = hydrateRaceAsArchetype(sysContentRaw, raceDef, { classLevels: [] });
      dndData = {
        ...hydrateArchetypeData(hydratedArch, undefined, sysContentRaw),
        raceId: targetRaceId,
        archetypeId: targetRaceId ?? hydratedArch.archetypeId
      };
    } else {
      const fallbackArch = getDnD35Archetype(sysContentRaw, 'default_creature');
      if (!fallbackArch) return state;
      dndData = {
        ...hydrateArchetypeData(fallbackArch, undefined, sysContentRaw),
        ...(targetRaceId !== undefined ? { raceId: targetRaceId } : {})
      };
    }
  }

  const rulesetOptions = resolveDnD35eRulesetOptions(state.campaign);
  for (const tplId of templateIds) {
    const tplDef = getDnD35Template(sysContentRaw, tplId);
    if (!tplDef) continue;
    dndData = applyCreatureTemplate(dndData, tplDef, {
      ...(parsedSysContent ? { sysContent: parsedSysContent } : {}),
      rulesetOptions
    });
  }

  let nextState = setDnD35EntityData(state, offspringId, dndData);
  if (targetRaceId !== undefined) {
    const speciesTag = `${TAG_PREFIX_SPECIES}${targetRaceId}`;
    const existingTags =
      (getComponent(nextState, offspringId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    if (!existingTags.includes(speciesTag)) {
      nextState = addComponent(nextState, offspringId, {
        type: ComponentType.Tags,
        tags: [...existingTags, speciesTag]
      });
    }
  }

  return nextState;
}

function classifyTargetBeastCategory(
  state: Readonly<GameState>,
  targetId: EntityId
): {
  readonly category: 'animal' | 'magical_beast' | 'vermin' | 'other';
  readonly isExplicitlyBeastLike: boolean;
  readonly targetInt: number | null;
} {
  const tagsComp = getComponent(state, targetId, ComponentType.Tags) as TagsComponent | undefined;
  const tplComp = getComponent(state, targetId, ComponentType.Template) as TemplateComponent | undefined;
  const template = tplComp ? state.campaign.entities[tplComp.templateId] : undefined;
  const hasBeastTemplateProfile = template?.tamingProfile !== undefined || template?.husbandryProfile !== undefined;

  if (hasExplicitDnD35EntityData(state, targetId)) {
    const evaluated = evaluateDnD35eEntityDAG(state as GameState, targetId);
    const dndData = evaluated?.dndData ?? getDnD35EntityData(state, targetId);
    const cType = dndData.creatureType;
    const targetInt = evaluated?.dagResult.effectiveAbilities.int.base ?? dndData.abilityScores.int.base;
    if (cType === 'animal') {
      return { category: 'animal', isExplicitlyBeastLike: true, targetInt };
    }
    if (cType === 'magical_beast') {
      return { category: 'magical_beast', isExplicitlyBeastLike: true, targetInt };
    }
    if (cType === 'vermin') {
      return { category: 'vermin', isExplicitlyBeastLike: hasBeastTemplateProfile, targetInt };
    }
    return { category: 'other', isExplicitlyBeastLike: hasBeastTemplateProfile, targetInt };
  }

  const tags = tagsComp?.tags ?? [];
  if (tags.includes(`${DND35E_TAG_PREFIX.Type}magical_beast`)) {
    return { category: 'magical_beast', isExplicitlyBeastLike: true, targetInt: 2 };
  }
  if (tags.includes(`${DND35E_TAG_PREFIX.Type}animal`) || hasBeastTemplateProfile) {
    return { category: 'animal', isExplicitlyBeastLike: true, targetInt: 2 };
  }
  if (tags.includes(`${DND35E_TAG_PREFIX.Type}vermin`)) {
    return { category: 'vermin', isExplicitlyBeastLike: hasBeastTemplateProfile, targetInt: null };
  }
  return { category: 'other', isExplicitlyBeastLike: false, targetInt: 10 };
}

/**
 * Resolves D&D 3.5e beast taming checks routed from Tier 1 `executeSocialAction`:
 * - `'wild_empathy'`: SRD PHB p. 35 `1d20 + effectiveWildEmpathyLevel + CHA mod (+2 Handle Animal synergy)`
 *   against DC `15`, with `-4` penalty vs INT 1–2 magical beasts (blocked for INT > 2 or non-beasts).
 * - `'rear_wild'`: delegates directly to M211 `rearWildCreatureCheck` (`DC 15 + HD` Animal / Epic DCs).
 *
 * @param state Current GameState.
 * @param handlerId Handler actor EntityId.
 * @param targetId Target wild creature EntityId.
 * @param mode Taming check mode (`'wild_empathy' | 'rear_wild'`).
 * @returns Structured `RulesetTamingCheckOutcome`.
 */
export function resolveDnD35eTamingCheck(
  state: GameState,
  handlerId: EntityId,
  targetId: EntityId,
  mode: 'wild_empathy' | 'rear_wild'
): RulesetTamingCheckOutcome {
  const targetInfo = classifyTargetBeastCategory(state, targetId);

  if (mode === 'rear_wild') {
    const res = rearWildCreatureCheck(state, handlerId, targetId, targetInfo.category);
    return {
      state: res.state,
      allowed: true,
      success: res.success,
      roll: res.roll,
      modifier: res.modifier,
      total: res.total,
      dc: res.dc,
      bondDelta: res.success ? REARED_BEAST_INITIAL_BOND_STRENGTH : 0,
      ...(res.success ? { domesticated: true } : {}),
      message: res.message
    };
  }

  // Wild Empathy (SRD PHB p. 35 — Druid, Ranger, Totemist via declarative scalingPoolContribution + grantedTags)
  const handlerDag = evaluateDnD35eEntityDAG(state, handlerId);
  const effectiveLevel = handlerDag?.dndData.scalingPools?.[DND35E_SCALING_POOL_KEY.WildEmpathyEffectiveLevel] ?? 0;
  const hasCapabilityTag = handlerDag?.selfTags.includes(TAG_CAPABILITY_WILD_EMPATHY) === true;
  const targetName = resolveEntityDisplayName(state, targetId, 'Wild Creature');

  if (effectiveLevel <= 0 && !hasCapabilityTag) {
    const msg = `Wild Empathy requires the Wild Empathy class feature.`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      allowed: false,
      blockedReason: msg,
      success: false,
      roll: 0,
      modifier: 0,
      total: 0,
      dc: WILD_EMPATHY_BASE_DC,
      bondDelta: 0,
      message: msg
    };
  }

  if (targetInfo.category === 'magical_beast') {
    if (targetInfo.targetInt === null || targetInfo.targetInt > WILD_EMPATHY_MAGICAL_BEAST_MAX_INT) {
      const msg = `${targetName} is too intelligent for Wild Empathy (Magical Beasts require INT 1–2).`;
      return {
        state: addMessage(state, msg, MessageLogCategory.System),
        allowed: false,
        blockedReason: msg,
        success: false,
        roll: 0,
        modifier: 0,
        total: 0,
        dc: WILD_EMPATHY_BASE_DC,
        bondDelta: 0,
        message: msg
      };
    }
  } else if (targetInfo.category !== 'animal') {
    const msg = `Wild Empathy only works on animals and low-intelligence magical beasts, not ${targetName}.`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      allowed: false,
      blockedReason: msg,
      success: false,
      roll: 0,
      modifier: 0,
      total: 0,
      dc: WILD_EMPATHY_BASE_DC,
      bondDelta: 0,
      message: msg
    };
  }

  const chaMod = handlerDag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
  const handleAnimalRanks = handlerDag?.dndData.skillRanks?.['handle_animal'] ?? 0;
  const synergyBonus =
    handleAnimalRanks >= HANDLE_ANIMAL_WILD_EMPATHY_SYNERGY_RANKS ? HANDLE_ANIMAL_WILD_EMPATHY_SYNERGY_BONUS : 0;
  const magicalBeastPenalty = targetInfo.category === 'magical_beast' ? WILD_EMPATHY_MAGICAL_BEAST_PENALTY : 0;
  const modifier =
    Math.max(MIN_WILD_EMPATHY_EFFECTIVE_LEVEL, effectiveLevel) + chaMod + synergyBonus + magicalBeastPenalty;

  const roll = rng.getUniformInt(D20_MIN, D20_MAX);
  const total = roll + modifier;
  const dc = WILD_EMPATHY_BASE_DC;
  const success = total >= dc;

  const penaltyNote = magicalBeastPenalty !== 0 ? ` (${magicalBeastPenalty} magical beast)` : '';
  const msg = `Wild Empathy (${targetName}): d20(${roll}) + ${modifier}${penaltyNote} = ${total} vs DC ${dc} — ${success ? 'SUCCESS' : 'FAILURE'}.`;
  const nextState = addMessage(state, msg, MessageLogCategory.System);

  return {
    state: nextState,
    allowed: true,
    success,
    roll,
    modifier,
    total,
    dc,
    bondDelta: success ? WILD_EMPATHY_BOND_GAIN : 0,
    message: msg
  };
}
