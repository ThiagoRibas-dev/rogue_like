import { DEFAULT_RENOWN_SKILL_MODIFIERS, type RenownTierSkillBonus } from '../../../constants/reputation.constants.ts';
import { resolveActiveStatusCapabilitySource } from '../capabilities/capability_status_source.ts';
import { getCapabilityUnit, isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { MOOD_BREAKING_MORALE_PENALTY, MOOD_ECSTATIC_MORALE_BONUS } from '../../../constants/personality.constants.ts';
import { getComponent, isPlayerEntity } from '../../../core/ecs/ecs_core.ts';
import { computeActorWantedSummary } from '../../../systems/crime.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  classifyFameTier,
  classifyInfamyTier,
  getEffectiveFame,
  getEffectiveInfamy
} from '../../../systems/reputation.system.ts';
import {
  collectActiveBondTacticalSynergies,
  computeBondSynergyCacheSignature
} from '../../../systems/social/bond_synergies.ts';
import { classifyDeityFavorTier, collectActiveDeityFavorBoons } from '../../../systems/religion.system.ts';
import {
  collectActiveLifeStageEffects,
  computeLifeStageCacheSignature
} from '../../../systems/lifecycle/age_stage.system.ts';
import {
  projectActorEnvironmentContextTags,
  projectSettlementContextTags,
  resolveActorSurfaceLayerContext
} from '../../../systems/environment_tags.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from '../../../systems/status-effect.system.ts';
import { resolveStatusMovementSpeedMultiplier } from '../../../systems/status/status_condition_semantics.ts';
import { resolveAreaEnvironmentProfile } from '../../../systems/world_clock.system.ts';
import {
  ComponentType,
  type AttitudeComponent,
  type ControllerLinkComponent,
  type DelayedDamageBufferComponent,
  type EquipmentComponent,
  type FactionComponent,
  type FieldComponent,
  type FighterComponent,
  type IdentityComponent,
  type InventoryComponent,
  type ItemComponent,
  type MemoryComponent,
  type PointAllocationComponent,
  type PositionComponent,
  type PropertyOverlayComponent,
  type ReligionComponent,
  type ResourcePoolComponent,
  type RulesetDataComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { EffectiveStats } from '../../../types/ruleset.types.ts';
import { isHandWieldSlot } from '../../../utils/equipment.ts';
import {
  type DnD35ResolvedAttackRoutine,
  evaluateTacticalDoctrineModifiers,
  extractActorTacticalDials,
  resolveActorAttackRoutine
} from '../combat/attack_resolver.ts';
import { collectRageAndFrenzyModifiers } from '../combat/combat_acf_riders.ts';
import {
  collectActorGrantedLanguages,
  isSourcePathSuppressed,
  syncFeatHdTieredGrantsAndModifiers
} from '../combat/invariant_scaling.ts';
import { computeActorCarriedWeightLbs, computeEncumbranceState } from '../combat/tactical_doctrine.ts';
import { collectActiveTacticalLedgerModifiers, collectActorTacticalOptions } from '../combat/tactical_options.ts';
import { evaluateActiveSpellAuraContributions } from '../magic/spell_aura_resolver.ts';
import { collectActorAntimagicCones, isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { DND35E_GAZE_DEFENSE_STANCE_OPTIONS, resolveActorGazeDefenseMode } from '../combat/gaze_defense.ts';
import { collectActiveSpellStanceOptions } from '../magic/spell_effects.ts';
import { collectActorIncarnumDAGContributions } from '../magic/incarnum.ts';
import { collectActorPactMagicDAGContributions } from '../magic/pact_magic_dag.ts';
import { evaluateEffectBundle } from '../effect_bundle.ts';
import { resolveShadowcasterClassState } from '../magic/shadow_magic.ts';
import { resolveTruenamerLevel } from '../magic/truename_magic.ts';
import { isActorTaintImmune, resolveActorTaintSummary } from '../magic/taint_summary.ts';
import { projectConsoleStanceSelfTags } from '../../../systems/stance.system.ts';
import {
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_FEATURE_TAG,
  DND35E_GAZE_DEFENSE_KEY,
  DND35E_MARTIAL_STANCE_TAG,
  DND35E_PACT_KEY,
  DND35E_RULE_KEY,
  DND35E_SHADOW_MAGIC_KEY,
  DND35E_STATUS_TAG,
  DND35E_TAG_PREFIX,
  DND35E_TAINT_TAG,
  DND35E_TRAIT_TAG,
  DND35E_TRUENAME_KEY,
  DND35E_WIELDING_TAG
} from '../constants/protocol_keys.constants.ts';
import { collectWeaponDisciplineTags } from '../combat/initiator.ts';
import { resolveActiveMartialStancesFromDoctrine } from '../combat/maneuver_stance_helpers.ts';
import {
  buildConditionStatModifiers,
  collectConditionAbilityPenalties,
  collectConditionRuleOverrides
} from '../combat/condition_registry.ts';
import {
  type ResolvedActorWeapons,
  resolveAllEquippedWeaponProfiles,
  resolveEquippedWeaponProfile
} from '../equipment_physics.ts';
import {
  buildCombatRuleOverridesFromActiveRules,
  buildFeatEffectModifiers,
  buildSkillTrickEffectModifiers,
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides
} from '../level_ledger.ts';
import { isActivationConditionMet } from '../effect_bundle.ts';
import {
  type EffectiveProgressionTierResult,
  resolveEffectiveProgressionTier
} from '../families/progression_tier_projection.ts';
import { DND35E_BASE_AC, evaluateDnD35ActorStatDAG } from '../modifiers.ts';
import { resolveDynamicModifierValues } from '../modifiers/dynamic_formulas.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis, collectClassFeaturesUpToLevel } from '../progression.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import {
  collectPassiveAuraContributions,
  computePassiveAuraSourcesCacheSignature,
  resolveSaveAbilityOverrides
} from './dnd35e_passive_aura_helper.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { hasAdjacentLivingAlly } from '../semantic_tags_context.ts';
import { getBardicKnackFloor } from '../skills.ts';
import {
  buildKnowledgeDevotionModifiers,
  buildSkillRankThresholdModifiers,
  resolveActorSkillsSnapshot
} from '../skills/skill_synergies.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, getEquippedItemBonuses } from '../srd_registry.ts';
import type {
  DnD35ConditionId,
  DnD35EntityData,
  DnD35ResolvedActorStats,
  DnD35SkillResolution,
  StatModifier,
  StatQueryContext
} from '../types/dnd35e.types.ts';
import { type DnD35RuleOverrideEntry, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import { buildActorNaturalWeaponLimbs, collectEquippedItemDAGContributions } from './dnd35e_equipped_item_dag.ts';

/** Default movement speed for uninitialized entities. */
const DND35E_DEFAULT_SPEED = 100;

/** Full entity DAG evaluation result including hydrated `DnD35EntityData` and tactical doctrine attack eligibility. */
export interface DnD35EntityDAGResult {
  readonly dndData: DnD35EntityData;
  readonly dagResult: DnD35ResolvedActorStats;
  readonly selfTags: ReadonlyArray<string>;
  readonly canAttack: boolean;
  readonly canCharge: boolean;
  readonly resolvedWeapons: ResolvedActorWeapons;
  readonly attackRoutine: DnD35ResolvedAttackRoutine;
  readonly resolvedSkills: Readonly<Record<string, DnD35SkillResolution>>;
  readonly armorCheckPenalty: number;
  readonly hasBlindFight: boolean;
  readonly hasCleave: boolean;
  readonly hasGreatCleave: boolean;
  readonly chargeIgnoresDifficultTerrain?: boolean | undefined;
  readonly statModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry> | undefined;
  readonly equippedItemEnergyAbsorption?: Readonly<Record<string, number>> | undefined;
}

interface ActiveFieldSnapshotEntry {
  readonly entityId: EntityId;
  readonly field: FieldComponent;
  readonly pos: PositionComponent | undefined;
  readonly sourceFactionId: string | undefined;
}

interface CachedEntityDAGEntry {
  readonly rawDndData: DnD35EntityData | undefined;
  readonly isPlayer: boolean;
  readonly fighterLevel: number;
  readonly fighterAttack: number;
  readonly fighterDefense: number;
  readonly fighterMaxHp: number;
  readonly actorSpeed: number | undefined;
  readonly overlayRef: PropertyOverlayComponent | undefined;
  readonly tagsRef: TagsComponent | undefined;
  readonly doctrineRef: TacticalDoctrineComponent | undefined;
  readonly statusRef: StatusEffectsComponent | undefined;
  readonly poolRef: ResourcePoolComponent | undefined;
  readonly pointAllocationRef: PointAllocationComponent | undefined;
  readonly delayedBufferRef: DelayedDamageBufferComponent | undefined;
  readonly tacticalDeckRef: TacticalDeckComponent | undefined;
  readonly equipmentRef: EquipmentComponent | undefined;
  readonly equippedItemRefs: ReadonlyArray<ItemComponent | undefined>;
  readonly inventoryRef: InventoryComponent | undefined;
  readonly inventoryItemRefs: ReadonlyArray<ItemComponent | undefined>;
  readonly templateRef: TemplateComponent | undefined;
  readonly identityName: string | undefined;
  readonly factionRef: FactionComponent | undefined;
  readonly attitudeRef: AttitudeComponent | undefined;
  readonly isSqueezing: boolean;
  readonly posX: number | undefined;
  readonly posY: number | undefined;
  readonly surfaceLayerKey: string;
  readonly areaId: string;
  readonly settlementSignature: string;
  readonly envType: string;
  readonly envIllum: string;
  readonly envSun: boolean;
  readonly envPhase: string;
  readonly envDay: number;
  readonly moodTier: MemoryComponent['moodTier'];
  readonly bondSynergySignature: string;
  readonly renownSignature: string;
  readonly religionSignature: string;
  readonly lifeStageSignature: string;
  readonly passiveAuraSignature: string;
  readonly antimagicConeSignature: string;
  readonly hasAdjacentAlly: boolean;
  readonly p1SituationalKey: string;
  readonly fieldEntries: ReadonlyArray<ActiveFieldSnapshotEntry>;
  readonly result: DnD35EntityDAGResult | undefined;
}

const activeFieldsByComponentsCache = new WeakMap<object, ReadonlyArray<ActiveFieldSnapshotEntry>>();
const campaignEntityDagCache = new WeakMap<object, Map<EntityId, CachedEntityDAGEntry>>();

function getActiveFieldsForComponents(state: GameState): ReadonlyArray<ActiveFieldSnapshotEntry> {
  const cached = activeFieldsByComponentsCache.get(state.components);
  if (cached !== undefined) return cached;

  const entries: ActiveFieldSnapshotEntry[] = [];
  for (const id of state.entities) {
    const field = getComponent(state, id, ComponentType.Field) as FieldComponent | undefined;
    if (!field) continue;
    const pos = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    const sourceFactionId =
      field.sourceEntityId !== undefined
        ? (getComponent(state, field.sourceEntityId, ComponentType.Faction) as FactionComponent | undefined)?.factionId
        : undefined;
    entries.push({ entityId: id, field, pos, sourceFactionId });
  }
  activeFieldsByComponentsCache.set(state.components, entries);
  return entries;
}

function isSameStructuralDndData(a: DnD35EntityData | undefined, b: DnD35EntityData | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aRec = a as unknown as Record<string, unknown>;
  const bRec = b as unknown as Record<string, unknown>;
  const keysA = Object.keys(aRec);
  const keysB = Object.keys(bRec);
  for (const key of keysA) {
    if (key === 'actionBudget' || key === 'flankingRelations') continue;
    if (aRec[key] !== bRec[key]) return false;
  }
  for (const key of keysB) {
    if (key === 'actionBudget' || key === 'flankingRelations') continue;
    if (aRec[key] !== bRec[key]) return false;
  }
  return true;
}

function areFieldSnapshotsEqual(
  a: ReadonlyArray<ActiveFieldSnapshotEntry>,
  b: ReadonlyArray<ActiveFieldSnapshotEntry>
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ea = a[i]!;
    const eb = b[i]!;
    if (
      ea.entityId !== eb.entityId ||
      ea.field !== eb.field ||
      ea.pos !== eb.pos ||
      ea.sourceFactionId !== eb.sourceFactionId
    ) {
      return false;
    }
  }
  return true;
}

function areEquippedItemsEqual(
  a: ReadonlyArray<ItemComponent | undefined>,
  b: ReadonlyArray<ItemComponent | undefined>
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function areStatusEffectsStructurallyEqual(
  a: StatusEffectsComponent | undefined,
  b: StatusEffectsComponent | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const listA = a.activeEffects;
  const listB = b.activeEffects;
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i++) {
    const ea = listA[i]!;
    const eb = listB[i]!;
    const activeA = ea.duration > 0 || ea.isPermanent === true;
    const activeB = eb.duration > 0 || eb.isPermanent === true;
    if (
      ea.effectId !== eb.effectId ||
      ea.baseStatusId !== eb.baseStatusId ||
      activeA !== activeB ||
      ea.sourcePath !== eb.sourcePath ||
      ea.polarity !== eb.polarity ||
      ea.isPermanent !== eb.isPermanent ||
      ea.linkedConditionId !== eb.linkedConditionId ||
      ea.remainingTurnLevels !== eb.remainingTurnLevels ||
      ea.modalRequiredStanceTag !== eb.modalRequiredStanceTag ||
      ea.expireTurningWhenDepleted !== eb.expireTurningWhenDepleted ||
      ea.modalSpellId !== eb.modalSpellId ||
      ea.activeModeId !== eb.activeModeId ||
      ea.dynamicEnergyResistances !== eb.dynamicEnergyResistances ||
      ea.energyAbsorptionRemaining !== eb.energyAbsorptionRemaining ||
      ea.grantedBreathModes !== eb.grantedBreathModes ||
      ea.ongoingBurn !== eb.ongoingBurn ||
      ea.grantedModifiers !== eb.grantedModifiers
    ) {
      return false;
    }
    const tagsA = ea.grantedTags ?? [];
    const tagsB = eb.grantedTags ?? [];
    if (tagsA.length !== tagsB.length) return false;
    for (let j = 0; j < tagsA.length; j++) {
      if (tagsA[j] !== tagsB[j]) return false;
    }
  }
  return true;
}

function collectEquippedItemRefs(
  state: GameState,
  equipment: EquipmentComponent | undefined
): ReadonlyArray<ItemComponent | undefined> {
  if (!equipment || !Array.isArray(equipment.slots) || equipment.slots.length === 0) return [];
  const refs: Array<ItemComponent | undefined> = [];
  for (const slot of equipment.slots) {
    if (slot.equippedItem === null) continue;
    refs.push(getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined);
  }
  return refs;
}

function collectInventoryItemRefs(
  state: GameState,
  inventory: InventoryComponent | undefined
): ReadonlyArray<ItemComponent | undefined> {
  if (!inventory || !Array.isArray(inventory.items) || inventory.items.length === 0) return [];
  return inventory.items.map((itemId) => getComponent(state, itemId, ComponentType.Item) as ItemComponent | undefined);
}

function minDefined(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function computeRenownCacheSignature(state: Readonly<GameState>, entityId: EntityId): string {
  const fameTier = classifyFameTier(getEffectiveFame(state, entityId));
  const infamyTier = classifyInfamyTier(getEffectiveInfamy(state, entityId));
  const wantedTier = computeActorWantedSummary(state, entityId).wantedTier;
  return `${fameTier}:${infamyTier}:${wantedTier}`;
}

function computeReligionCacheSignature(state: Readonly<GameState>, entityId: EntityId): string {
  const rel = getComponent(state, entityId, ComponentType.Religion) as ReligionComponent | undefined;
  if (!rel) return '';
  return `${rel.deityOrPatronId}:${classifyDeityFavorTier(rel)}:${rel.penanceDebt > 0 ? 1 : 0}`;
}

function appendRenownTierSkillModifiers(
  out: StatModifier[],
  bonus: RenownTierSkillBonus | undefined,
  sourceId: string,
  sourcePath: string
): void {
  if (!bonus) return;
  const entries: ReadonlyArray<readonly [string, number]> = [
    ['skill:diplomacy', bonus.diplomacy],
    ['skill:gather_information', bonus.gatherInformation],
    ['skill:intimidate', bonus.intimidate]
  ];
  for (const [targetStat, value] of entries) {
    if (value === 0) continue;
    out.push({
      targetStat,
      value,
      bonusType: 'circumstance',
      sourceId,
      sourcePath,
      origin: 'ex'
    });
  }
}

/**
 * Collects declarative Layer B `StatModifier`s projecting Fame, Infamy, and Wanted tiers
 * (`state.campaign.rules.reputation?.renownSkillModifiers ?? DEFAULT_RENOWN_SKILL_MODIFIERS`).
 */
export function collectRenownAndWantedModifiers(
  state: Readonly<GameState>,
  entityId: EntityId
): ReadonlyArray<StatModifier> {
  const table = state.campaign.rules.reputation?.renownSkillModifiers ?? DEFAULT_RENOWN_SKILL_MODIFIERS;
  const fameTier = classifyFameTier(getEffectiveFame(state, entityId));
  const infamyTier = classifyInfamyTier(getEffectiveInfamy(state, entityId));
  const wantedTier = computeActorWantedSummary(state, entityId).wantedTier;

  const mods: StatModifier[] = [];
  appendRenownTierSkillModifiers(mods, table.fame?.[fameTier], 'reputation_fame', `reputation:renown/${fameTier}`);
  appendRenownTierSkillModifiers(
    mods,
    table.infamy?.[infamyTier],
    'reputation_infamy',
    `reputation:infamy/${infamyTier}`
  );
  appendRenownTierSkillModifiers(mods, table.wanted?.[wantedTier], 'crime_wanted', `crime:wanted/${wantedTier}`);
  return mods;
}

/**
 * Projects D&D 3.5e Layer A semantic tags (`type:<creatureType>`, `subtype:<s>`, `alignment:<code>`, `race:<id>`)
 * for Tier 1 `projectDeedTargetTags` (`DeedReactionRule` matching).
 */
export function projectDnD35eActorSemanticTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const dndData = getDnD35EntityData(state as GameState, entityId);
  const tags: string[] = [];
  if (dndData.creatureType) {
    tags.push(`type:${dndData.creatureType}`);
  }
  for (const sub of dndData.subtypes ?? []) {
    tags.push(`subtype:${sub}`);
  }
  if (dndData.alignment) {
    const code = dndData.alignment.toUpperCase();
    tags.push(`alignment:${dndData.alignment.toLowerCase()}`);
    if (code.includes('L')) tags.push('alignment:lawful');
    if (code.includes('C')) tags.push('alignment:chaotic');
    if (code.includes('G')) tags.push('alignment:good');
    if (code.includes('E')) tags.push('alignment:evil');
    if (code.includes('N')) tags.push('alignment:neutral');
  }
  if (dndData.raceId) {
    tags.push(`race:${dndData.raceId}`);
  }
  for (const envTag of projectActorEnvironmentContextTags(state, entityId)) {
    if (!tags.includes(envTag)) {
      tags.push(envTag);
    }
  }
  return tags;
}

function mergeTransientDndData(base: DnD35EntityData, fresh: DnD35EntityData | undefined): DnD35EntityData {
  if (!fresh || fresh === base) return base;
  const next: Record<string, unknown> = { ...base };
  if (fresh.actionBudget !== undefined) {
    next['actionBudget'] = fresh.actionBudget;
  } else {
    delete next['actionBudget'];
  }
  if (fresh.flankingRelations !== undefined) {
    next['flankingRelations'] = fresh.flankingRelations;
  } else {
    delete next['flankingRelations'];
  }
  return next as unknown as DnD35EntityData;
}

/**
 * Evaluates the full 4-Stage Topological Sub-Stat DAG for an entity in `GameState`,
 * incorporating active `PropertyOverlayComponent`s, equipped item bonuses, `TacticalDoctrineComponent`,
 * condition penalties, and optional contextual query flags (e.g. `targetTags` during combat).
 */
export function evaluateDnD35eEntityDAG(
  state: GameState,
  entityId: EntityId,
  contextOverride?: StatQueryContext,
  prehydrated?: { readonly dndData: DnD35EntityData; readonly selfTags: ReadonlyArray<string> }
): DnD35EntityDAGResult | undefined {
  const canUseCache = contextOverride === undefined && prehydrated === undefined;
  if (!canUseCache) {
    return evaluateDnD35eEntityDAGInternal(state, entityId, contextOverride, prehydrated);
  }

  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return undefined;

  const actor = getComponent(state, entityId, ComponentType.Actor);
  const rulesetComp = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  const rawDndData =
    rulesetComp && rulesetComp.rulesetId === 'dnd35e' && rulesetComp.payload['archetypeId'] !== undefined
      ? (rulesetComp.payload as unknown as DnD35EntityData)
      : undefined;
  const isPlayer = isPlayerEntity(state, entityId);
  const overlayRef = getComponent(state, entityId, ComponentType.PropertyOverlay) as
    PropertyOverlayComponent | undefined;
  const tagsRef = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  const doctrineRef = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const statusRef = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const poolRef = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const pointAllocationRef = getComponent(state, entityId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;
  const delayedBufferRef = getComponent(state, entityId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  const tacticalDeckRef = getComponent(state, entityId, ComponentType.TacticalDeck) as
    TacticalDeckComponent | undefined;
  const equipmentRef = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const equippedItemRefs = collectEquippedItemRefs(state, equipmentRef);
  const inventoryRef = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const inventoryItemRefs = collectInventoryItemRefs(state, inventoryRef);
  const templateRef = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const identityRef = getComponent(state, entityId, ComponentType.Identity) as IdentityComponent | undefined;
  const factionRef = getComponent(state, entityId, ComponentType.Faction) as FactionComponent | undefined;
  const attitudeRef = getComponent(state, entityId, ComponentType.Attitude) as AttitudeComponent | undefined;
  const posRef = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  const moodTier = (getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined)?.moodTier;
  const bondSynergySignature = computeBondSynergyCacheSignature(state, entityId);
  const renownSignature = computeRenownCacheSignature(state, entityId);
  const religionSignature = computeReligionCacheSignature(state, entityId);
  const lifeStageSignature = computeLifeStageCacheSignature(state, entityId);
  const isSqueezing = posRef?.isSqueezing === true;
  const envProfile = resolveAreaEnvironmentProfile(state);
  const fieldEntries = getActiveFieldsForComponents(state);
  const passiveAuraSignature = computePassiveAuraSourcesCacheSignature(state, getDnD35SystemContent(state.campaign));
  const activeCones = collectActorAntimagicCones(state);
  const antimagicConeSignature =
    activeCones.length > 0
      ? activeCones
          .map(
            (c) =>
              `${c.emitterId}:${c.originX},${c.originY},${c.originZ}:${c.dirX.toFixed(3)},${c.dirY.toFixed(3)}:${c.profile.rangeFt}:${c.profile.halfAngleDeg}`
          )
          .join('|')
      : '';
  const posDependent = fieldEntries.length > 0 || passiveAuraSignature.length > 0 || antimagicConeSignature.length > 0;
  const posX = posDependent ? posRef?.x : undefined;
  const posY = posDependent ? posRef?.y : undefined;
  const surfaceLayer = resolveActorSurfaceLayerContext(state, entityId);
  const surfaceLayerKey = surfaceLayer ? `${surfaceLayer.material}:${surfaceLayer.depthInches}` : '';
  const settlementSignature = projectSettlementContextTags(state).join('|');
  const hasAdjacentAlly = hasAdjacentLivingAlly(state, entityId);
  const hasFreeHandSlot =
    equipmentRef?.slots?.some((s) => isHandWieldSlot(s) && s.equippedItem === null && s.suppressed !== true) === true;
  const p1SituationalKey = `${fighter.maxHp > 0 && fighter.hp <= Math.floor(fighter.maxHp / 2) ? '1' : '0'}:${(rawDndData?.actionBudget?.distanceMovedThisRoundFt ?? 0) >= 10 ? '1' : '0'}:${(rawDndData?.actionBudget?.distanceMovedThisRoundFt ?? 0) >= 15 ? '1' : '0'}:${hasFreeHandSlot ? '1' : '0'}:${rawDndData?.actionBudget?.droppedFoeThisTurn === true ? '1' : '0'}:${state.activeTurnEntityId === entityId ? '1' : '0'}`;

  const stateCache = campaignEntityDagCache.get(state.campaign);
  const cached = stateCache?.get(entityId);
  if (
    cached !== undefined &&
    cached.isPlayer === isPlayer &&
    cached.fighterLevel === fighter.level &&
    cached.fighterAttack === fighter.attack &&
    cached.fighterDefense === fighter.defense &&
    cached.fighterMaxHp === fighter.maxHp &&
    cached.actorSpeed === actor?.speed &&
    cached.overlayRef === overlayRef &&
    cached.tagsRef === tagsRef &&
    cached.doctrineRef === doctrineRef &&
    areStatusEffectsStructurallyEqual(cached.statusRef, statusRef) &&
    cached.poolRef === poolRef &&
    cached.pointAllocationRef === pointAllocationRef &&
    cached.delayedBufferRef === delayedBufferRef &&
    cached.tacticalDeckRef === tacticalDeckRef &&
    cached.equipmentRef === equipmentRef &&
    cached.inventoryRef === inventoryRef &&
    cached.templateRef === templateRef &&
    cached.identityName === identityRef?.name &&
    cached.isSqueezing === isSqueezing &&
    cached.surfaceLayerKey === surfaceLayerKey &&
    cached.areaId === state.currentAreaId &&
    cached.settlementSignature === settlementSignature &&
    cached.envType === envProfile.environmentType &&
    cached.envIllum === envProfile.illumination &&
    cached.envSun === envProfile.isNaturalSunlight &&
    cached.envPhase === envProfile.clock.phaseId &&
    cached.envDay === envProfile.clock.day &&
    cached.moodTier === moodTier &&
    cached.bondSynergySignature === bondSynergySignature &&
    cached.renownSignature === renownSignature &&
    cached.religionSignature === religionSignature &&
    cached.lifeStageSignature === lifeStageSignature &&
    cached.passiveAuraSignature === passiveAuraSignature &&
    cached.antimagicConeSignature === antimagicConeSignature &&
    cached.hasAdjacentAlly === hasAdjacentAlly &&
    cached.p1SituationalKey === p1SituationalKey &&
    cached.factionRef === (posDependent ? factionRef : undefined) &&
    cached.attitudeRef === (posDependent ? attitudeRef : undefined) &&
    cached.posX === posX &&
    cached.posY === posY &&
    areFieldSnapshotsEqual(cached.fieldEntries, fieldEntries) &&
    areEquippedItemsEqual(cached.equippedItemRefs, equippedItemRefs) &&
    areEquippedItemsEqual(cached.inventoryItemRefs, inventoryItemRefs) &&
    isSameStructuralDndData(cached.rawDndData, rawDndData)
  ) {
    if (!cached.result || cached.rawDndData === rawDndData) {
      return cached.result;
    }
    return {
      ...cached.result,
      dndData: mergeTransientDndData(cached.result.dndData, rawDndData)
    };
  }

  const result = evaluateDnD35eEntityDAGInternal(state, entityId, contextOverride, prehydrated);
  let targetCache = stateCache;
  if (!targetCache) {
    targetCache = new Map<EntityId, CachedEntityDAGEntry>();
    campaignEntityDagCache.set(state.campaign, targetCache);
  }
  targetCache.set(entityId, {
    rawDndData,
    isPlayer,
    fighterLevel: fighter.level,
    fighterAttack: fighter.attack,
    fighterDefense: fighter.defense,
    fighterMaxHp: fighter.maxHp,
    actorSpeed: actor?.speed,
    overlayRef,
    tagsRef,
    doctrineRef,
    statusRef,
    poolRef,
    pointAllocationRef,
    delayedBufferRef,
    tacticalDeckRef,
    equipmentRef,
    equippedItemRefs,
    inventoryRef,
    inventoryItemRefs,
    templateRef,
    identityName: identityRef?.name,
    factionRef: posDependent ? factionRef : undefined,
    attitudeRef: posDependent ? attitudeRef : undefined,
    isSqueezing,
    posX,
    posY,
    surfaceLayerKey,
    areaId: state.currentAreaId,
    settlementSignature,
    envType: envProfile.environmentType,
    envIllum: envProfile.illumination,
    envSun: envProfile.isNaturalSunlight,
    envPhase: envProfile.clock.phaseId,
    envDay: envProfile.clock.day,
    moodTier,
    bondSynergySignature,
    renownSignature,
    religionSignature,
    lifeStageSignature,
    passiveAuraSignature,
    antimagicConeSignature,
    hasAdjacentAlly,
    p1SituationalKey,
    fieldEntries,
    result
  });
  return result;
}

/**
 * Canonical SPOC helper determining whether an evaluated actor is immune to being caught flat-footed
 * (e.g., *Foresight* `never_flat_footed` ruleOverride or granted semantic tag).
 * @param evalResult Evaluated DAG snapshot (or subset containing `ruleOverrides` and `selfTags`).
 * @returns True if the actor cannot be caught flat-footed.
 */
export function isDnD35ActorImmuneToFlatFooted(
  evalResult:
    | {
        readonly ruleOverrides?: ReadonlyArray<{ readonly ruleKey: string; readonly value: unknown }> | undefined;
        readonly selfTags: ReadonlyArray<string>;
      }
    | undefined
): boolean {
  if (!evalResult) return false;
  return (
    evalResult.selfTags.includes(DND35E_RULE_KEY.NeverFlatFooted) ||
    (evalResult.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.NeverFlatFooted && r.value === true) ?? false)
  );
}

function evaluateDnD35eEntityDAGInternal(
  state: GameState,
  entityId: EntityId,
  contextOverride?: StatQueryContext,
  prehydrated?: { readonly dndData: DnD35EntityData; readonly selfTags: ReadonlyArray<string> }
): DnD35EntityDAGResult | undefined {
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return undefined;
  const actor = getComponent(state, entityId, ComponentType.Actor);

  const overlayComp = getComponent(state, entityId, ComponentType.PropertyOverlay) as
    PropertyOverlayComponent | undefined;
  const dndData =
    prehydrated?.dndData ?? resolveEffectiveEntityDataWithOverlays(getDnD35EntityData(state, entityId), overlayComp);
  const baseTags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const overlayGrantedTags: string[] = [
    ...(overlayComp?.grantedTags ?? []),
    ...(overlayComp?.layers?.flatMap((l) => l.grantedTags ?? []) ?? [])
  ];
  const overlaySuppressedTags = new Set<string>([
    ...(overlayComp?.suppressedTags ?? []),
    ...(overlayComp?.layers?.flatMap((l) => l.suppressedTags ?? []) ?? [])
  ]);
  const existingTags =
    overlayGrantedTags.length > 0 || overlaySuppressedTags.size > 0
      ? Array.from(new Set([...baseTags, ...overlayGrantedTags])).filter((t) => !overlaySuppressedTags.has(t))
      : baseTags;
  const inAntimagicField = contextOverride?.inAntimagicField === true || isEntityInAntimagicZone(state, entityId);
  const situationalContext = resolveEntitySituationalTagContext(
    state,
    entityId,
    dndData,
    inAntimagicField ? { inAntimagicField: true } : undefined
  );
  const sysContent = getDnD35SystemContent(state.campaign);
  const hasActiveBoundVestige = (dndData.boundVestiges ?? []).some((b) => b.expiresAtTurn > (state.globalTurn ?? 0));
  const ctrlLink = getComponent(state, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const isSummoned = ctrlLink?.tags?.includes('summon') === true;
  const preClassTags = [...existingTags];
  if (hasActiveBoundVestige && !preClassTags.includes(DND35E_PACT_KEY.TagBoundVestige)) {
    preClassTags.push(DND35E_PACT_KEY.TagBoundVestige);
  }
  if (isSummoned && !preClassTags.includes(DND35E_STATUS_TAG.OriginSummoned)) {
    preClassTags.push(DND35E_STATUS_TAG.OriginSummoned);
  }
  const selfTags =
    prehydrated?.selfTags ??
    projectDnD35ActorSemanticTags(
      dndData,
      preClassTags,
      situationalContext,
      sysContent?.classes,
      sysContent?.skills,
      sysContent?.domains,
      sysContent?.feats,
      sysContent?.conditionEffects,
      sysContent?.maneuvers,
      sysContent?.creatureTypes,
      sysContent?.subtypes,
      sysContent?.templates
    );
  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const suspendedStatusSets = statusComp ? collectSuspendedStatusSets(statusComp.activeEffects) : undefined;
  const activeUnsuspendedLinkedConditions = new Set<string>();
  const suspendedLinkedConditions = new Set<string>();
  const statusConditionFlagIds = new Set<string>();
  for (const activeEffect of statusComp?.activeEffects ?? []) {
    if (activeEffect.duration <= 0 && activeEffect.isPermanent !== true) continue;
    const sDef = state.campaign.status[activeEffect.baseStatusId ?? activeEffect.effectId];
    const isSuspended =
      suspendedStatusSets !== undefined && isStatusEffectSuspended(activeEffect, sDef, suspendedStatusSets);
    if (activeEffect.linkedConditionId) {
      if (isSuspended) {
        suspendedLinkedConditions.add(activeEffect.linkedConditionId);
      } else {
        activeUnsuspendedLinkedConditions.add(activeEffect.linkedConditionId);
      }
    }
    if (!isSuspended && sDef?.conditionFlags) {
      for (const flagId of sDef.conditionFlags) {
        if (sysContent?.conditionEffects?.[flagId] !== undefined) {
          statusConditionFlagIds.add(flagId);
        }
      }
    }
  }
  const filteredBaseConditions: ReadonlyArray<DnD35ConditionId> =
    suspendedLinkedConditions.size > 0
      ? (dndData.conditions ?? []).filter(
          (c) => !suspendedLinkedConditions.has(c) || activeUnsuspendedLinkedConditions.has(c)
        )
      : (dndData.conditions ?? []);
  const baseEffectiveConditions: ReadonlyArray<DnD35ConditionId> =
    statusConditionFlagIds.size > 0
      ? Array.from(
          new Set<DnD35ConditionId>([
            ...filteredBaseConditions,
            ...(Array.from(statusConditionFlagIds) as DnD35ConditionId[])
          ])
        )
      : filteredBaseConditions;
  const neverFlatFooted =
    selfTags.includes(DND35E_RULE_KEY.NeverFlatFooted) ||
    (statusComp?.activeEffects ?? []).some((eff) => {
      if (eff.duration <= 0 && eff.isPermanent !== true) return false;
      const sDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
      if (suspendedStatusSets && isStatusEffectSuspended(eff, sDef, suspendedStatusSets)) return false;
      const capSource = resolveActiveStatusCapabilitySource(eff.effectId, sysContent, { sourcePath: eff.sourcePath });
      const isSuppressedSource =
        capSource !== undefined
          ? getCapabilityUnit(capSource.classification).isSuppressedInAntimagic(inAntimagicField)
          : inAntimagicField && eff.sourcePath?.startsWith('spell:') === true;
      if (isSuppressedSource) return false;
      if (eff.grantedTags?.includes(DND35E_RULE_KEY.NeverFlatFooted)) return true;
      const bundleHasOverride =
        capSource?.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.NeverFlatFooted && r.value === true) ??
        false;
      if (bundleHasOverride) return true;
      return (
        capSource?.effectUnits.some(
          (u) =>
            u.type === 'stat_bundle' &&
            u.effectBundle.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.NeverFlatFooted && r.value === true)
        ) ?? false
      );
    });
  const unflattenedConditions: ReadonlyArray<DnD35ConditionId> = neverFlatFooted
    ? baseEffectiveConditions.filter((c) => c !== 'flat_footed')
    : baseEffectiveConditions;
  const eyesClosed = resolveActorGazeDefenseMode(doctrine) === DND35E_GAZE_DEFENSE_KEY.CloseEyes;
  const effectiveConditions: ReadonlyArray<DnD35ConditionId> =
    eyesClosed && !unflattenedConditions.includes('blinded')
      ? [...unflattenedConditions, 'blinded']
      : unflattenedConditions;
  const condAbilityPenalties = collectConditionAbilityPenalties(effectiveConditions, sysContent?.conditionEffects);
  const condRuleOverrides = collectConditionRuleOverrides(effectiveConditions, sysContent?.conditionEffects);
  const condStatModifiers = buildConditionStatModifiers(effectiveConditions, sysContent?.conditionEffects);

  const rawChassis = aggregateProgressionChassis(dndData.tracks, 0);
  const { equipAttackBonus, equipArmorBonus, equipDamageBonus } = getEquippedItemBonuses(state, entityId);
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const mainHandProfile = resolveEquippedWeaponProfile(state, entityId, 'main_hand');
  const resolvedWeapons = resolveAllEquippedWeaponProfiles(state, entityId, dndData.sizeCategory);
  const itemsReg = sysContent?.items ?? {};
  const preItemTags = neverFlatFooted ? selfTags.filter((t) => t !== 'condition:flat_footed') : [...selfTags];
  for (const wpn of [resolvedWeapons.primaryWeapon, ...resolvedWeapons.offHandWeapons]) {
    if (!wpn.isArmed) continue;
    if (wpn.weaponItemId) preItemTags.push(`wielding:${wpn.weaponItemId}`);
    if (wpn.baseWeaponId) preItemTags.push(`wielding:${wpn.baseWeaponId}`);
    const wpnDef =
      (wpn.weaponItemId ? itemsReg[wpn.weaponItemId] : undefined) ??
      (wpn.baseWeaponId ? itemsReg[wpn.baseWeaponId] : undefined);
    for (const disc of collectWeaponDisciplineTags(wpnDef, wpn.baseWeaponId, wpn.weaponItemId)) {
      preItemTags.push(`${DND35E_MARTIAL_STANCE_TAG.WieldingDisciplinePrefix}${disc}`);
    }
  }
  const isMonkWeaponOrUnarmed = (wpn: typeof resolvedWeapons.primaryWeapon): boolean =>
    !wpn.isArmed || (wpn.maneuverTags?.includes('monk') ?? false);
  if (
    isMonkWeaponOrUnarmed(resolvedWeapons.primaryWeapon) &&
    resolvedWeapons.offHandWeapons.every((offWpn) => offWpn.maneuverTags?.includes('monk') === true)
  ) {
    preItemTags.push(DND35E_WIELDING_TAG.WieldingMonkWeapon);
  }
  const activeStanceDefs = resolveActiveMartialStancesFromDoctrine(doctrine, sysContent, inAntimagicField);
  for (const activeStanceDef of activeStanceDefs) {
    if (prehydrated?.selfTags !== undefined) {
      preItemTags.push(DND35E_MARTIAL_STANCE_TAG.Active);
      preItemTags.push(`${DND35E_MARTIAL_STANCE_TAG.DisciplinePrefix}${activeStanceDef.discipline}`);
      for (const sTag of activeStanceDef.stanceProfile?.grantedTags ?? []) {
        preItemTags.push(sTag);
      }
    }
    for (const cTag of activeStanceDef.stanceProfile?.conditionalGrantedTags ?? []) {
      if (cTag.minSkillRanks && (dndData.skillRanks[cTag.minSkillRanks.skillId] ?? 0) < cTag.minSkillRanks.ranks) {
        continue;
      }
      if (cTag.condition && !matchesEntityTagCondition(cTag.condition, undefined, undefined, preItemTags)) {
        continue;
      }
      if (!preItemTags.includes(cTag.tag)) {
        preItemTags.push(cTag.tag);
      }
    }
  }
  if (dndData.deityFavoredWeaponId) {
    const matchesFavored = (wpn: typeof resolvedWeapons.primaryWeapon): boolean =>
      wpn.isArmed &&
      (wpn.weaponItemId === dndData.deityFavoredWeaponId || wpn.baseWeaponId === dndData.deityFavoredWeaponId);
    if (matchesFavored(resolvedWeapons.primaryWeapon) || resolvedWeapons.offHandWeapons.some(matchesFavored)) {
      preItemTags.push(DND35E_WIELDING_TAG.DeityFavoredWeapon);
    }
  }
  const activeDials = extractActorTacticalDials(dndData.feats ?? [], sysContent?.feats, suppressedIds, preItemTags);
  const activeTacticalOptions = collectActorTacticalOptions(dndData, sysContent);
  const effectiveDoctrineTags = contextOverride?.selfTags ? [...preItemTags, ...contextOverride.selfTags] : preItemTags;
  const doctrineMod = doctrine
    ? evaluateTacticalDoctrineModifiers(
        doctrine,
        rawChassis.totalBab,
        mainHandProfile.handedness,
        0,
        activeDials,
        effectiveDoctrineTags,
        activeTacticalOptions
      )
    : { attackPenalty: 0, damageBonus: 0, dodgeAcBonus: 0, acPenalty: 0, canAttack: true };
  const itemContrib = collectEquippedItemDAGContributions(
    state,
    entityId,
    suppressedIds,
    preItemTags,
    rawChassis.totalHD
  );
  const incarnumContrib = collectActorIncarnumDAGContributions(dndData, sysContent, preItemTags);
  const pactContrib = collectActorPactMagicDAGContributions(dndData, sysContent, state.globalTurn ?? 0);
  const mantleModifiers: StatModifier[] = [];
  const mantleGrantedTags: string[] = [];
  const mantleRuleOverrides: DnD35RuleOverrideEntry[] = [];
  const mantleImmunities: string[] = [];
  if (!inAntimagicField && sysContent?.mantles) {
    for (const mantleId of dndData.mantles ?? []) {
      if (suppressedIds.includes(mantleId)) continue;
      const mantleDef = sysContent.mantles[mantleId];
      if (!mantleDef) continue;
      for (const t of mantleDef.grantedTags ?? []) {
        if (!mantleGrantedTags.includes(t)) mantleGrantedTags.push(t);
      }
      if (!mantleDef.grantedPowerBundle) continue;
      const evalMantle = evaluateEffectBundle(
        mantleDef.grantedPowerBundle,
        `mantle:${mantleId}`,
        suppressedIds,
        preItemTags
      );
      mantleModifiers.push(...evalMantle.statModifiers);
      for (const t of evalMantle.grantedTags) {
        if (!mantleGrantedTags.includes(t)) mantleGrantedTags.push(t);
      }
      mantleRuleOverrides.push(...evalMantle.ruleOverrides);
      mantleImmunities.push(...evalMantle.immunities);
    }
  }
  const auraContrib = evaluateActiveSpellAuraContributions(state, entityId, preItemTags);
  const passiveAuraContrib = collectPassiveAuraContributions(state, entityId, sysContent);
  const passiveAuraModifiers = passiveAuraContrib.modifiers;
  const passiveAuraGrantedTags = passiveAuraContrib.grantedTags;
  const baseStatMods = (dndData.statModifiers ?? []).filter((m) => {
    const sp = m.sourcePath ?? '';
    if (sp.startsWith('feat:') && sp.includes('/skill:')) return false;
    if (isSourcePathSuppressed(m.sourcePath, m.sourceId, suppressedIds)) {
      return false;
    }
    return true;
  });
  const renownModifiers = collectRenownAndWantedModifiers(state, entityId);
  const extraModifiers: StatModifier[] = [
    ...baseStatMods,
    ...itemContrib.modifiers,
    ...incarnumContrib.modifiers,
    ...pactContrib.modifiers,
    ...mantleModifiers,
    ...auraContrib.modifiers,
    ...passiveAuraModifiers,
    ...renownModifiers,
    ...condStatModifiers
  ];

  for (const activeEffect of statusComp?.activeEffects ?? []) {
    const statusDef = state.campaign.status[activeEffect.baseStatusId ?? activeEffect.effectId];
    if (suspendedStatusSets && isStatusEffectSuspended(activeEffect, statusDef, suspendedStatusSets)) {
      continue;
    }
    if (activeEffect.grantedModifiers && activeEffect.grantedModifiers.length > 0) {
      for (const gm of activeEffect.grantedModifiers) {
        const origin = (gm.origin ?? 'mundane') as StatModifier['origin'];
        if (inAntimagicField && isOriginSuppressedByAntimagic(origin)) continue;
        extraModifiers.push({
          targetStat: gm.targetStat as StatModifier['targetStat'],
          value: gm.value,
          bonusType: gm.bonusType as StatModifier['bonusType'],
          sourceId: gm.sourceId ?? `status:${activeEffect.effectId}`,
          sourcePath: gm.sourcePath ?? `status:${activeEffect.effectId}/${gm.targetStat}`,
          origin
        });
      }
    }
    if (!statusDef) continue;
    if (statusDef.saveModifiers) {
      for (const saveMod of statusDef.saveModifiers) {
        const targetStat: StatModifier['targetStat'] = saveMod.saveType === 'all' ? 'saves' : saveMod.saveType;
        extraModifiers.push({
          targetStat,
          value: saveMod.value,
          bonusType: saveMod.bonusType as StatModifier['bonusType'],
          sourceId: `status:${activeEffect.effectId}`,
          sourcePath: `status:${activeEffect.effectId}/save:${saveMod.saveType}`,
          origin: 'mundane',
          ...(saveMod.effectTagsAll !== undefined && saveMod.effectTagsAll.length > 0
            ? { condition: { effectTagsAny: saveMod.effectTagsAll } }
            : {})
        });
      }
    }
    const coveredCustomTargets = new Set<string>();
    if (statusDef.customStatModifiers) {
      for (const customMod of statusDef.customStatModifiers) {
        coveredCustomTargets.add(customMod.targetStat);
        if (
          customMod.targetStat === 'land_speed' ||
          customMod.targetStat === 'speed:land' ||
          customMod.targetStat === 'speed_all'
        ) {
          coveredCustomTargets.add('speed');
        }
        extraModifiers.push({
          targetStat: customMod.targetStat,
          value: customMod.value,
          bonusType: customMod.bonusType as StatModifier['bonusType'],
          sourceId: `status:${activeEffect.effectId}:${customMod.id}`,
          sourcePath: `status:${activeEffect.effectId}/${customMod.id}`,
          origin: 'mundane'
        });
      }
    }
    if (statusDef.statModifiers) {
      const legacyEntries: ReadonlyArray<readonly [StatModifier['targetStat'], number | undefined]> = [
        ['attack', statusDef.statModifiers.attack],
        ['ac', statusDef.statModifiers.defense],
        ['max_hp', statusDef.statModifiers.maxHp],
        ['speed', statusDef.statModifiers.speed]
      ];
      for (const [targetStat, value] of legacyEntries) {
        if (value === undefined || value === 0 || coveredCustomTargets.has(targetStat)) continue;
        extraModifiers.push({
          targetStat,
          value,
          bonusType: 'untyped',
          sourceId: `status:${activeEffect.effectId}:stat:${targetStat}`,
          sourcePath: `status:${activeEffect.effectId}/stat:${targetStat}`,
          origin: 'mundane'
        });
      }
    }
  }

  if ((dndData.feats ?? []).length > 0 && sysContent?.feats) {
    const missingFeats = (dndData.feats ?? []).filter((fid) => {
      const baseFeatId = fid.split(':')[0]!;
      const featDef = sysContent.feats[fid] ?? sysContent.feats[baseFeatId];
      const bundleId = featDef?.effectBundle?.bundleId;
      return !baseStatMods.some((m) => {
        const sp = m.sourcePath ?? '';
        const sid = m.sourceId ?? '';
        if (
          sp === `feat:${fid}` ||
          sp.startsWith(`feat:${fid}/`) ||
          sp.startsWith(`feat:${fid}#`) ||
          sid.startsWith(`feat:${fid}:`) ||
          sid.startsWith(`feat:${fid}#`)
        ) {
          return true;
        }
        if (
          sp.startsWith(`bundle:${fid}/`) ||
          sp.startsWith(`bundle:feat:${fid}/`) ||
          sp.startsWith(`bundle:${baseFeatId}/`) ||
          sid.startsWith(`${fid}:`) ||
          sid.startsWith(`${baseFeatId}:`)
        ) {
          return true;
        }
        if (bundleId && (sp.startsWith(`bundle:${bundleId}/`) || sid.startsWith(`${bundleId}:`))) {
          return true;
        }
        return false;
      });
    });
    if (missingFeats.length > 0) {
      extraModifiers.push(...buildFeatEffectModifiers(missingFeats, sysContent.feats, suppressedIds, selfTags));
    }
    const hasFeatModsAlready = baseStatMods.some((m) => (m.sourcePath ?? '').startsWith('feat:'));
    if (!hasFeatModsAlready) {
      extraModifiers.push(...syncFeatHdTieredGrantsAndModifiers(dndData, sysContent, rawChassis.totalHD).statModifiers);
    }
  }
  const hasSkillTrickModsAlready = baseStatMods.some((m) => (m.sourcePath ?? '').startsWith('skill_trick:'));
  if (!hasSkillTrickModsAlready && (dndData.learnedSkillTricks ?? []).length > 0 && sysContent?.skillTricks) {
    extraModifiers.push(
      ...buildSkillTrickEffectModifiers(dndData.learnedSkillTricks, sysContent.skillTricks, suppressedIds)
    );
  }
  const hasSkillModsAlready = baseStatMods.some((m) => (m.sourcePath ?? '').startsWith('skill:'));
  if (!hasSkillModsAlready && sysContent?.skills) {
    extraModifiers.push(...buildSkillRankThresholdModifiers(dndData.skillRanks ?? {}, sysContent.skills));
  }

  const pushMod = (
    targetStat: StatModifier['targetStat'],
    value: number,
    bonusType: StatModifier['bonusType'],
    sourceId: string,
    sourcePath: string,
    origin: StatModifier['origin']
  ): void => {
    if (value !== 0) extraModifiers.push({ targetStat, value, bonusType, sourceId, sourcePath, origin });
  };
  pushMod('attack', equipAttackBonus, 'enhancement', 'equipment_attack', 'item:weapon/enhancement', 'mundane');
  pushMod('damage', equipDamageBonus, 'enhancement', 'equipment_damage', 'item:weapon/damage_enhancement', 'mundane');
  if (doctrineMod.dodgeAcBonus > 0) {
    pushMod('ac', doctrineMod.dodgeAcBonus, 'dodge', 'tactical_doctrine', 'stance:doctrine/dodge_ac', 'ex');
  }
  if (doctrineMod.acPenalty < 0) {
    pushMod('ac', doctrineMod.acPenalty, 'untyped', 'tactical_doctrine', 'stance:doctrine/ac_penalty', 'ex');
  }
  pushMod('attack', doctrineMod.attackPenalty, 'untyped', 'tactical_doctrine', 'stance:doctrine/attack_penalty', 'ex');
  pushMod('damage', doctrineMod.damageBonus, 'untyped', 'tactical_doctrine', 'stance:doctrine/damage_bonus', 'ex');
  extraModifiers.push(...collectActiveTacticalLedgerModifiers(dndData, activeTacticalOptions, state.globalTurn));

  const isIncorporeal = dndData.subtypes?.includes('incorporeal') === true;
  const activeSpellStanceOptions = collectActiveSpellStanceOptions(statusComp, sysContent ?? undefined);
  const stanceTags: string[] = [
    ...projectConsoleStanceSelfTags(doctrine, [
      ...auraContrib.stanceGroupOptions,
      ...activeSpellStanceOptions,
      ...DND35E_GAZE_DEFENSE_STANCE_OPTIONS
    ])
  ];
  if (doctrine?.totalDefense === true) stanceTags.push('stance:total_defense');
  else if (doctrine?.fightingDefensively === true) stanceTags.push('stance:fighting_defensively');

  if (resolvedWeapons.offHandWeapons.length > 0) {
    stanceTags.push(DND35E_WIELDING_TAG.TwoWeapons);
  }
  const activeDeityBoons = collectActiveDeityFavorBoons(state, entityId);
  const deityBoonGrantedTags: string[] = [];
  for (const boonEntry of activeDeityBoons) {
    for (const gTag of boonEntry.boon.grantedTags) {
      if (!deityBoonGrantedTags.includes(gTag)) deityBoonGrantedTags.push(gTag);
    }
  }
  const selfLink = getComponent(state, entityId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const isMountedActor =
    selfLink?.mountedOnId !== undefined ||
    state.entities.some((eid) => {
      const mLink = getComponent(state, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      return mLink?.controllerEntityId === entityId && mLink.isMountedByController === true;
    });
  if (isMountedActor) {
    stanceTags.push('mounted:true');
  }
  if (selfLink?.isMountedByController === true && selfLink.controllerEntityId !== undefined && sysContent?.feats) {
    const riderDnd = getDnD35EntityData(state, selfLink.controllerEntityId);
    for (const rawFeatId of riderDnd.feats ?? []) {
      const fDef = sysContent.feats[rawFeatId] ?? sysContent.feats[rawFeatId.split(':')[0] ?? rawFeatId];
      if (!fDef?.mountModifiers) continue;
      for (const m of fDef.mountModifiers) {
        extraModifiers.push({
          targetStat: m.target,
          value: m.value,
          ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
          bonusType: m.type,
          sourceId: `rider_feat:${fDef.id}:${m.id}`,
          sourcePath: `rider_feat:${fDef.id}/${m.id}`,
          origin: 'ex',
          ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
          ...(m.condition !== undefined ? { condition: m.condition } : {})
        });
      }
    }
  }
  let mergedSelfTags = Array.from(
    new Set([
      ...preItemTags,
      ...(inAntimagicField ? itemContrib.mundaneGrantedTags : itemContrib.grantedTags),
      ...(inAntimagicField ? [] : incarnumContrib.grantedTags),
      ...(inAntimagicField ? [] : pactContrib.grantedTags),
      ...(inAntimagicField ? [] : mantleGrantedTags),
      ...(inAntimagicField ? [] : auraContrib.grantedTags),
      ...(resolveShadowcasterClassState(dndData, sysContent).shadowcasterLevel > 0
        ? [DND35E_SHADOW_MAGIC_KEY.TagShadowcaster]
        : []),
      ...(resolveTruenamerLevel(dndData, sysContent) > 0 ? [DND35E_TRUENAME_KEY.TagTruenamer] : []),
      ...passiveAuraGrantedTags,
      ...deityBoonGrantedTags,
      ...stanceTags,
      ...Array.from(statusConditionFlagIds).map((id) => `condition:${id}`),
      ...(contextOverride?.selfTags ?? [])
    ])
  );
  if (dndData.manifestedWeapon) {
    for (const mwTag of dndData.manifestedWeapon.weaponTags) {
      if (!mergedSelfTags.includes(mwTag)) mergedSelfTags.push(mwTag);
    }
  }
  extraModifiers.push(...collectRageAndFrenzyModifiers(mergedSelfTags, doctrine));
  const taintImmune = isActorTaintImmune(state, dndData, undefined, mergedSelfTags);
  const taintSummary = resolveActorTaintSummary(dndData, undefined, mergedSelfTags, taintImmune);
  extraModifiers.push(...taintSummary.severityModifiers);
  if (taintImmune) {
    mergedSelfTags = mergedSelfTags.filter((t) => t !== DND35E_TAINT_TAG.Tainted);
  }
  if (neverFlatFooted || mergedSelfTags.includes(DND35E_RULE_KEY.NeverFlatFooted)) {
    mergedSelfTags = mergedSelfTags.filter((t) => t !== 'condition:flat_footed');
  }
  for (const tTag of taintSummary.emittedTags) {
    if (!mergedSelfTags.includes(tTag)) mergedSelfTags.push(tTag);
  }

  const memoryComp = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (memoryComp?.moodTier === 'ecstatic') {
    pushMod('attack', MOOD_ECSTATIC_MORALE_BONUS, 'morale', 'psychology_mood', 'psychology:mood/ecstatic', 'mundane');
    pushMod('saves', MOOD_ECSTATIC_MORALE_BONUS, 'morale', 'psychology_mood', 'psychology:mood/ecstatic', 'mundane');
    pushMod('skills', MOOD_ECSTATIC_MORALE_BONUS, 'morale', 'psychology_mood', 'psychology:mood/ecstatic', 'mundane');
  } else if (memoryComp?.moodTier === 'breaking' || memoryComp?.moodTier === 'catatonic') {
    pushMod('attack', MOOD_BREAKING_MORALE_PENALTY, 'morale', 'psychology_mood', 'psychology:mood/breaking', 'mundane');
    pushMod('saves', MOOD_BREAKING_MORALE_PENALTY, 'morale', 'psychology_mood', 'psychology:mood/breaking', 'mundane');
    pushMod('skills', MOOD_BREAKING_MORALE_PENALTY, 'morale', 'psychology_mood', 'psychology:mood/breaking', 'mundane');
  }

  for (const bondSynergy of collectActiveBondTacticalSynergies(state, entityId)) {
    pushMod(
      bondSynergy.targetStat as StatModifier['targetStat'],
      bondSynergy.value,
      bondSynergy.bonusType as StatModifier['bonusType'],
      bondSynergy.sourceId,
      bondSynergy.sourcePath,
      'ex'
    );
  }

  for (const boonEntry of activeDeityBoons) {
    for (const mod of boonEntry.boon.statModifiers) {
      pushMod(
        mod.targetStat as StatModifier['targetStat'],
        mod.value,
        mod.bonusType as StatModifier['bonusType'],
        `religion:${boonEntry.deityId}:${boonEntry.tier}`,
        boonEntry.sourcePath,
        'su'
      );
    }
  }

  for (const activeStanceDef of activeStanceDefs) {
    for (const m of activeStanceDef.stanceProfile?.modifiers ?? []) {
      extraModifiers.push({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        bonusType: m.type,
        sourceId: `stance:${activeStanceDef.id}:${m.id}`,
        sourcePath: `maneuver:stance/${activeStanceDef.id}/${m.id}`,
        origin: activeStanceDef.classification,
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      });
    }
    for (const sm of activeStanceDef.stanceProfile?.effectBundle?.modifiers ?? []) {
      extraModifiers.push({
        targetStat: sm.target,
        value: sm.value,
        ...(sm.valueFormula !== undefined ? { valueFormula: sm.valueFormula } : {}),
        bonusType: sm.type,
        sourceId: `stance:${activeStanceDef.id}:${sm.id}`,
        sourcePath: `maneuver:stance/${activeStanceDef.id}/${sm.id}`,
        origin: activeStanceDef.classification,
        ...(sm.effectTags !== undefined ? { effectTags: sm.effectTags } : {}),
        ...(sm.condition !== undefined ? { condition: sm.condition } : {})
      });
    }
  }

  const delayedBuffer = getComponent(state, entityId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  const pointAllocations = getComponent(state, entityId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;

  const featRuleOverrides = collectActiveFeatRuleOverrides(
    dndData.feats ?? [],
    sysContent?.feats,
    suppressedIds,
    mergedSelfTags
  );
  const classDomainRuleOverrides = collectActiveClassAndDomainRuleOverrides(
    dndData.tracks,
    dndData.selectedAcfs ?? [],
    dndData.domains ?? [],
    sysContent?.classes,
    sysContent?.domains,
    suppressedIds,
    mergedSelfTags,
    dndData.tradedDomainPowers ?? [],
    dndData.classFeatureSelections ?? dndData.rogueSpecialAbilities ?? [],
    dndData.classFeatureChoiceValues
  );
  const statusSpellRuleOverrides: DnD35RuleOverrideEntry[] = [];
  const statusSpellImmunities: string[] = [];
  const statusSpellEnergyResistances: Record<string, number> = {};
  const activeStatusIdSet = new Set<string>();
  for (const activeEffect of statusComp?.activeEffects ?? []) {
    if (activeEffect.duration <= 0 && activeEffect.isPermanent !== true) continue;
    const statusDef = state.campaign.status[activeEffect.baseStatusId ?? activeEffect.effectId];
    if (suspendedStatusSets && isStatusEffectSuspended(activeEffect, statusDef, suspendedStatusSets)) continue;
    activeStatusIdSet.add(activeEffect.effectId);
    const capSource = resolveActiveStatusCapabilitySource(activeEffect.effectId, sysContent, {
      sourcePath: activeEffect.sourcePath
    });
    const suppressedInAmf =
      capSource !== undefined && getCapabilityUnit(capSource.classification).isSuppressedInAntimagic(inAntimagicField);
    if (capSource && !suppressedInAmf) {
      statusSpellRuleOverrides.push(...capSource.ruleOverrides);
      statusSpellImmunities.push(...capSource.immunities);
      for (const [elem, val] of Object.entries(capSource.energyResistances)) {
        statusSpellEnergyResistances[elem] = Math.max(statusSpellEnergyResistances[elem] ?? 0, val);
      }
      for (const unit of capSource.effectUnits) {
        if (unit.type !== 'stat_bundle') continue;
        if (
          unit.condition &&
          !matchesEntityTagCondition(
            unit.condition,
            contextOverride?.targetTags,
            contextOverride?.effectTags,
            mergedSelfTags
          )
        ) {
          continue;
        }
        statusSpellRuleOverrides.push(...unit.effectBundle.ruleOverrides);
        statusSpellImmunities.push(...unit.effectBundle.immunities);
        for (const [elem, val] of Object.entries(unit.effectBundle.energyResistances ?? {})) {
          statusSpellEnergyResistances[elem] = Math.max(statusSpellEnergyResistances[elem] ?? 0, val);
        }
      }
    }
    if (!suppressedInAmf) {
      for (const [elem, val] of Object.entries(activeEffect.dynamicEnergyResistances ?? {})) {
        statusSpellEnergyResistances[elem] = Math.max(statusSpellEnergyResistances[elem] ?? 0, val);
      }
    }
  }
  if (activeStatusIdSet.size > 0 && sysContent) {
    for (const track of dndData.tracks) {
      if (track.levels <= 0) continue;
      const cls = sysContent.classes[track.trackId];
      if (!cls) continue;
      for (const fid of collectClassFeaturesUpToLevel(cls, track.levels, dndData.selectedAcfs ?? [])) {
        if (suppressedIds.includes(fid)) continue;
        const pa = cls.featureDetails[fid]?.resourcePool?.poolAction;
        if (pa?.kind === 'status_buff' && activeStatusIdSet.has(pa.statusId) && pa.ruleOverrides.length > 0) {
          statusSpellRuleOverrides.push(...pa.ruleOverrides);
        }
      }
    }
    for (const rawFeatId of dndData.feats ?? []) {
      const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[rawFeatId.split(':')[0] ?? rawFeatId];
      const pa = featDef?.effectBundle?.resourcePool?.poolAction;
      if (pa?.kind === 'status_buff' && activeStatusIdSet.has(pa.statusId) && pa.ruleOverrides.length > 0) {
        statusSpellRuleOverrides.push(...pa.ruleOverrides);
      }
    }
    for (const domId of dndData.domains ?? []) {
      if ((dndData.tradedDomainPowers ?? []).includes(domId) || suppressedIds.includes(domId)) continue;
      const domDef = sysContent.domains[domId];
      const pa = domDef?.grantedPowerBundle?.resourcePool?.poolAction ?? domDef?.resourcePool?.poolAction;
      if (pa?.kind === 'status_buff' && activeStatusIdSet.has(pa.statusId) && pa.ruleOverrides.length > 0) {
        statusSpellRuleOverrides.push(...pa.ruleOverrides);
      }
    }
  }
  const raceAndTemplateRuleOverrides: DnD35RuleOverrideEntry[] = [];
  let effectiveTierRes: EffectiveProgressionTierResult | undefined;
  if (sysContent && dndData.raceId) {
    const raceDef = sysContent.races[dndData.raceId];
    if (raceDef) {
      for (const tb of raceDef.traitBundles ?? []) {
        if (!suppressedIds.includes(tb.bundleId) && tb.ruleOverrides.length > 0) {
          raceAndTemplateRuleOverrides.push(...tb.ruleOverrides);
        }
      }
      effectiveTierRes = resolveEffectiveProgressionTier(state, entityId, dndData, raceDef, sysContent.classes);
      if (effectiveTierRes) {
        const tiers = raceDef.rhdProgression?.tiers ?? [];
        for (let ti = 0; ti <= effectiveTierRes.effective.tierIdx; ti++) {
          const t = tiers[ti]!;
          for (const ub of t.unlockedBundles ?? []) {
            if (!suppressedIds.includes(ub.bundleId) && ub.ruleOverrides.length > 0) {
              raceAndTemplateRuleOverrides.push(...ub.ruleOverrides);
            }
          }
        }
      }
    }
  }
  if (sysContent) {
    for (const tplId of dndData.appliedTemplateIds ?? []) {
      const tpl = sysContent.templates?.[tplId];
      if (!tpl || suppressedIds.includes(tplId)) continue;
      for (const sq of tpl.specialQualityBundles ?? []) {
        if (!suppressedIds.includes(sq.bundleId) && sq.ruleOverrides.length > 0) {
          raceAndTemplateRuleOverrides.push(...sq.ruleOverrides);
        }
      }
    }
    for (const subId of dndData.subtypes ?? []) {
      const subDef = sysContent.subtypes?.[subId];
      if (!subDef || suppressedIds.includes(subId)) continue;
      if (subDef.ruleOverrides && subDef.ruleOverrides.length > 0) {
        raceAndTemplateRuleOverrides.push(...subDef.ruleOverrides);
      }
      for (const tb of subDef.traitBundles ?? []) {
        if (!suppressedIds.includes(tb.bundleId) && tb.ruleOverrides.length > 0) {
          raceAndTemplateRuleOverrides.push(...tb.ruleOverrides);
        }
      }
    }
  }
  const preLifeStageRuleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> = [
    ...featRuleOverrides,
    ...classDomainRuleOverrides,
    ...raceAndTemplateRuleOverrides,
    ...itemContrib.ruleOverrides,
    ...incarnumContrib.ruleOverrides,
    ...mantleRuleOverrides,
    ...pactContrib.ruleOverrides,
    ...statusSpellRuleOverrides,
    ...condRuleOverrides,
    ...activeStanceDefs.flatMap((stanceDef) => [
      ...(stanceDef.stanceProfile?.ruleOverrides ?? []),
      ...(stanceDef.stanceProfile?.effectBundle?.ruleOverrides ?? [])
    ])
  ];
  const tierAbilityModifiers: StatModifier[] = [];
  let dndDataForDynamicFormulas = dndData;
  if (effectiveTierRes && dndData.raceId) {
    const effTier = effectiveTierRes.effective;
    const tierAbilities: ReadonlyArray<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'> = [
      'str',
      'dex',
      'con',
      'int',
      'wis',
      'cha'
    ];
    const shiftedScores = { ...dndData.abilityScores };
    let anyAbilityShift = false;
    for (const ab of tierAbilities) {
      const delta = effTier.abilityDeltaFromBase[ab];
      if (delta === 0) continue;
      anyAbilityShift = true;
      const curScore = dndData.abilityScores[ab];
      if (curScore.base !== null) {
        shiftedScores[ab] = { ...curScore, base: Math.max(1, curScore.base + delta) };
      }
      tierAbilityModifiers.push({
        targetStat: ab,
        value: delta,
        bonusType: 'untyped',
        sourceId: `tier:${dndData.raceId}:${effTier.tier.tierId}:${ab}`,
        sourcePath: `race:${dndData.raceId}/tier:${effTier.tier.tierId}/ability:${ab}`,
        origin: 'ex'
      });
    }
    if (anyAbilityShift) {
      dndDataForDynamicFormulas = { ...dndData, abilityScores: shiftedScores };
    }
  }
  const extraModifiersWithTier =
    tierAbilityModifiers.length > 0 ? [...extraModifiers, ...tierAbilityModifiers] : extraModifiers;
  const tacticalDeckComp = getComponent(state, entityId, ComponentType.TacticalDeck) as
    TacticalDeckComponent | undefined;
  const liveReadiedManeuverIds = tacticalDeckComp
    ? Object.values(tacticalDeckComp.decks).flatMap((deck) => deck.readiedIds)
    : undefined;
  const resolvedExtraModifiers: StatModifier[] = [
    ...resolveDynamicModifierValues(extraModifiersWithTier, dndDataForDynamicFormulas, sysContent, {
      delayedDamageBufferedAmount: delayedBuffer?.bufferedAmount ?? 0,
      ...(pointAllocations !== undefined ? { pointAllocations } : {}),
      currentTurn: state.globalTurn,
      ruleOverrides: preLifeStageRuleOverrides,
      ...(liveReadiedManeuverIds !== undefined ? { readiedManeuverIds: liveReadiedManeuverIds } : {})
    })
  ];
  const hasLiveFreezeAgingOverride = preLifeStageRuleOverrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.FreezeAgingPenalties && r.value === true
  );
  const lifeStageProjection = collectActiveLifeStageEffects(state, entityId, {
    hasLiveFreezeAgingOverride
  });
  if (lifeStageProjection) {
    for (const stageMod of lifeStageProjection.statModifiers) {
      resolvedExtraModifiers.push({
        targetStat: stageMod.targetStat,
        value: stageMod.value,
        bonusType: stageMod.bonusType as StatModifier['bonusType'],
        sourceId: stageMod.sourceId,
        sourcePath: stageMod.sourcePath,
        origin: 'ex'
      });
    }
    if (lifeStageProjection.grantedTags.length > 0) {
      mergedSelfTags = Array.from(new Set([...mergedSelfTags, ...lifeStageProjection.grantedTags]));
    }
  }
  const combinedRuleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> =
    lifeStageProjection && lifeStageProjection.ruleOverrides.length > 0
      ? [
          ...preLifeStageRuleOverrides,
          ...lifeStageProjection.ruleOverrides.map((ov): DnD35RuleOverrideEntry => ({
            id: ov.id,
            ruleKey: ov.ruleKey,
            value: ov.value,
            priority: ov.priority
          }))
        ]
      : preLifeStageRuleOverrides;
  const hasActiveRuleOverride = (ruleKey: string): boolean =>
    combinedRuleOverrides.some(
      (r) =>
        r.ruleKey === ruleKey &&
        r.value === true &&
        (!r.condition ||
          matchesEntityTagCondition(
            r.condition,
            contextOverride?.targetTags,
            contextOverride?.effectTags,
            mergedSelfTags
          ))
    );
  const includeShieldInTouchAc = hasActiveRuleOverride(DND35E_RULE_KEY.AddShieldBonusToTouchAc);
  const babEqualsCharacterLevel = hasActiveRuleOverride(DND35E_RULE_KEY.BabEqualsCharacterLevel);
  const allowFlyInMediumArmorOrLoad = hasActiveRuleOverride(DND35E_RULE_KEY.FlyInMediumArmorOrLoad);
  const swimSpeedStepUp = hasActiveRuleOverride(DND35E_RULE_KEY.SwimSpeedStepUp);
  const halveMovementSpeed = hasActiveRuleOverride(DND35E_RULE_KEY.HalveMovementSpeed);
  const movementSpeedFromLandMultipliers: Partial<Record<'fly' | 'swim' | 'climb' | 'burrow', number>> = {};
  const movementSpeedFixedOverrides: Partial<Record<'land' | 'fly' | 'swim' | 'climb' | 'burrow', number>> = {};
  for (const ov of combinedRuleOverrides) {
    const isLandMult = ov.ruleKey.startsWith(DND35E_RULE_KEY.MovementSpeedFromLandPrefix);
    const isFixed = !isLandMult && ov.ruleKey.startsWith(DND35E_RULE_KEY.MovementSpeedFixedPrefix);
    if (!isLandMult && !isFixed) continue;
    if (typeof ov.value !== 'number' || !Number.isFinite(ov.value) || ov.value <= 0) continue;
    if (
      ov.condition &&
      !matchesEntityTagCondition(ov.condition, contextOverride?.targetTags, contextOverride?.effectTags, mergedSelfTags)
    ) {
      continue;
    }
    const prefixLen = isLandMult
      ? DND35E_RULE_KEY.MovementSpeedFromLandPrefix.length
      : DND35E_RULE_KEY.MovementSpeedFixedPrefix.length;
    const mode = ov.ruleKey.slice(prefixLen);
    if (isLandMult) {
      if (mode !== 'fly' && mode !== 'swim' && mode !== 'climb' && mode !== 'burrow') continue;
      const prev = movementSpeedFromLandMultipliers[mode] ?? 0;
      if (ov.value > prev) {
        movementSpeedFromLandMultipliers[mode] = ov.value;
      }
    } else {
      if (mode !== 'land' && mode !== 'fly' && mode !== 'swim' && mode !== 'climb' && mode !== 'burrow') continue;
      const prev = movementSpeedFixedOverrides[mode] ?? 0;
      if (ov.value > prev) {
        movementSpeedFixedOverrides[mode] = ov.value;
      }
    }
  }
  const hasMovementFromLand = Object.keys(movementSpeedFromLandMultipliers).length > 0;
  const hasMovementFixed = Object.keys(movementSpeedFixedOverrides).length > 0;
  const projectedTier = effectiveTierRes?.effective;
  const effectiveBaseSize = projectedTier?.sizeCategory ?? dndData.sizeCategory;
  const effectiveBaseNaturalArmor = projectedTier
    ? dndData.naturalArmorBonus + projectedTier.naturalArmorDeltaFromBase
    : dndData.naturalArmorBonus;
  const rawBaseMove = projectedTier?.movementModes ?? dndData.movementModes;
  const baseLandSpeed = rawBaseMove?.land ?? actor?.speed ?? DND35E_DEFAULT_SPEED;
  const effectiveBaseMovementSpeeds = hasMovementFixed
    ? {
        ...(rawBaseMove ?? {}),
        land: movementSpeedFixedOverrides.land ?? baseLandSpeed,
        ...(movementSpeedFixedOverrides.fly !== undefined
          ? { fly: Math.max(rawBaseMove?.fly ?? 0, movementSpeedFixedOverrides.fly) }
          : {}),
        ...(movementSpeedFixedOverrides.swim !== undefined
          ? { swim: Math.max(rawBaseMove?.swim ?? 0, movementSpeedFixedOverrides.swim) }
          : {}),
        ...(movementSpeedFixedOverrides.climb !== undefined
          ? { climb: Math.max(rawBaseMove?.climb ?? 0, movementSpeedFixedOverrides.climb) }
          : {}),
        ...(movementSpeedFixedOverrides.burrow !== undefined
          ? { burrow: Math.max(rawBaseMove?.burrow ?? 0, movementSpeedFixedOverrides.burrow) }
          : {})
      }
    : rawBaseMove;
  const ignoreRapidShotPenalty = hasActiveRuleOverride(DND35E_RULE_KEY.IgnoreRapidShotPenalty);
  const retainBucklerShieldAcOnOffhand = hasActiveRuleOverride(DND35E_RULE_KEY.RetainBucklerShieldAcOnOffhand);
  const hasOffHandOrTwoHandedWeapon =
    resolvedWeapons.offHandWeapons.length > 0 || resolvedWeapons.primaryWeapon.handedness === 'two_handed';
  if (ignoreRapidShotPenalty && !mergedSelfTags.includes(DND35E_TRAIT_TAG.IgnoreRapidShotPenalty)) {
    mergedSelfTags = [...mergedSelfTags, DND35E_TRAIT_TAG.IgnoreRapidShotPenalty];
  }
  const retainShieldAcOnBash = hasActiveRuleOverride(DND35E_RULE_KEY.RetainShieldAcOnBash);
  const hasShieldBashStatus = (statusComp?.activeEffects ?? []).some(
    (e) => e.effectId === DND35E_COMBAT_EFFECT_TAG.ShieldBashAcSuppressed
  );
  if (
    hasOffHandOrTwoHandedWeapon &&
    !retainBucklerShieldAcOnOffhand &&
    !mergedSelfTags.includes(DND35E_COMBAT_EFFECT_TAG.BucklerOffhandSuppressed)
  ) {
    mergedSelfTags = [...mergedSelfTags, DND35E_COMBAT_EFFECT_TAG.BucklerOffhandSuppressed];
  }
  if (
    hasShieldBashStatus &&
    !retainShieldAcOnBash &&
    !mergedSelfTags.includes(DND35E_COMBAT_EFFECT_TAG.ShieldBashAcSuppressed)
  ) {
    mergedSelfTags = [...mergedSelfTags, DND35E_COMBAT_EFFECT_TAG.ShieldBashAcSuppressed];
  }

  const saveAbilityOverrides = resolveSaveAbilityOverrides(
    combinedRuleOverrides,
    mergedSelfTags,
    contextOverride?.targetTags,
    contextOverride?.effectTags
  );
  let dagContext: StatQueryContext = {
    ...contextOverride,
    selfTags: mergedSelfTags,
    ...(includeShieldInTouchAc ? { includeShieldInTouchAc: true } : {})
  };
  const statusMovementSpeedMultiplier = resolveStatusMovementSpeedMultiplier(state, entityId);
  const buildDagInput = (
    mods: ReadonlyArray<StatModifier>,
    ctx: StatQueryContext,
    maxDexCap: number | undefined
  ): Parameters<typeof evaluateDnD35ActorStatDAG>[0] => ({
    baseSize: effectiveBaseSize,
    rawAbilities: {
      str: {
        ...dndData.abilityScores.str,
        tempPenalty: dndData.abilityScores.str.tempPenalty + condAbilityPenalties.strPenalty
      },
      dex: {
        ...dndData.abilityScores.dex,
        tempPenalty: dndData.abilityScores.dex.tempPenalty + condAbilityPenalties.dexPenalty
      },
      con: dndData.abilityScores.con,
      int: dndData.abilityScores.int,
      wis: dndData.abilityScores.wis,
      cha: dndData.abilityScores.cha
    },
    tracks: dndData.tracks,
    baseNaturalArmor: effectiveBaseNaturalArmor,
    armorBonus: itemContrib.hasStructuredArmorOrShield
      ? dndData.armorBonus
      : Math.max(dndData.armorBonus, equipArmorBonus),
    shieldBonus: dndData.shieldBonus,
    maxDexBonus: maxDexCap,
    baseMaxHp: fighter.maxHp > 0 ? fighter.maxHp : undefined,
    ...(babEqualsCharacterLevel ? { babEqualsCharacterLevel: true } : {}),
    baseSpeed: actor?.speed ?? DND35E_DEFAULT_SPEED,
    ...(effectiveBaseMovementSpeeds !== undefined ? { baseMovementSpeeds: effectiveBaseMovementSpeeds } : {}),
    isIncorporeal,
    hasUncannyDodge:
      (!combinedRuleOverrides.some((r) => r.ruleKey === 'loses_dex_to_ac' && r.value === true) &&
        (!mergedSelfTags.includes('self:balancing') ||
          mergedSelfTags.includes(DND35E_TRAIT_TAG.BalanceUncannyFlatFooted))) ||
      (mergedSelfTags.includes(DND35E_FEATURE_TAG.UncannyDodge) &&
        (!mergedSelfTags.includes('armor:heavy') ||
          combinedRuleOverrides.some(
            (r) =>
              r.ruleKey === DND35E_RULE_KEY.IgnoreArmorForUncannyDodge &&
              r.value === true &&
              (!r.condition ||
                matchesEntityTagCondition(r.condition, contextOverride?.targetTags, undefined, mergedSelfTags))
          ))),
    ...(saveAbilityOverrides !== undefined ? { saveAbilityOverrides } : {}),
    ...(allowFlyInMediumArmorOrLoad ? { allowFlyInMediumArmorOrLoad: true } : {}),
    ...(swimSpeedStepUp ? { swimSpeedStepUp: true } : {}),
    ...(halveMovementSpeed ? { halveMovementSpeed: true } : {}),
    ...(statusMovementSpeedMultiplier !== 1 ? { movementSpeedMultiplier: statusMovementSpeedMultiplier } : {}),
    ...(hasMovementFromLand ? { movementSpeedFromLandMultipliers } : {}),
    statModifiers: mods,
    context: ctx
  });

  let dagResult = evaluateDnD35ActorStatDAG(
    buildDagInput(resolvedExtraModifiers, dagContext, itemContrib.maxDexBonusCap)
  );

  const carriedWeightLb = computeActorCarriedWeightLbs(state, entityId);
  const effectiveStrScore = dagResult.effectiveAbilities.str.base ?? 10;
  const effectiveEncumbrance = computeEncumbranceState(
    effectiveStrScore,
    dagResult.effectiveSize,
    carriedWeightLb,
    undefined,
    dndData.anatomyBodyPlan === 'quadruped'
  );
  const effectiveMaxDexCap = minDefined(itemContrib.maxDexBonusCap, effectiveEncumbrance.maxDexBonus);
  const acpReductionMods = resolvedExtraModifiers.filter((m) => m.targetStat === 'armor_check_penalty_reduction');
  const acpReduction =
    acpReductionMods.length > 0 ? Math.max(0, resolveTypedModifiers(acpReductionMods, dagContext)) : 0;
  const reducedItemAcp =
    itemContrib.armorCheckPenalty < 0 ? Math.min(0, itemContrib.armorCheckPenalty + acpReduction) : 0;
  const effectiveAcp = Math.min(reducedItemAcp, effectiveEncumbrance.acp);
  const effectiveLoadTag = `${DND35E_TAG_PREFIX.Load}${effectiveEncumbrance.loadTier}`;
  const loadTierChanged = !mergedSelfTags.includes(effectiveLoadTag);

  if (loadTierChanged || effectiveMaxDexCap !== itemContrib.maxDexBonusCap) {
    if (loadTierChanged) {
      mergedSelfTags = [...mergedSelfTags.filter((t) => !t.startsWith(DND35E_TAG_PREFIX.Load)), effectiveLoadTag];
      dagContext = {
        ...contextOverride,
        selfTags: mergedSelfTags
      };
    }
    dagResult = evaluateDnD35ActorStatDAG(buildDagInput(resolvedExtraModifiers, dagContext, effectiveMaxDexCap));
  }

  const ignoreHideSizePenalty = combinedRuleOverrides.some(
    (ro) =>
      ro.ruleKey === DND35E_RULE_KEY.IgnoreSkillSizePenaltyHide &&
      ro.value === true &&
      (!ro.condition || matchesEntityTagCondition(ro.condition, contextOverride?.targetTags, undefined, mergedSelfTags))
  );
  const passiveNegLevelMods = resolvedExtraModifiers.filter((m) => m.targetStat === 'negative_levels');
  const passiveNegativeLevels =
    passiveNegLevelMods.length > 0
      ? Math.max(0, Math.floor(resolveTypedModifiers(passiveNegLevelMods, dagContext)))
      : 0;

  const skillModifiersWithHideSize: StatModifier[] = [
    ...resolvedExtraModifiers,
    ...(SIZE_METRICS[dagResult.effectiveSize].hideModifier !== 0 && !ignoreHideSizePenalty
      ? [
          {
            targetStat: 'skill:hide' as const,
            value: SIZE_METRICS[dagResult.effectiveSize].hideModifier,
            bonusType: 'size' as const,
            sourceId: 'size_effect_provider',
            sourcePath: 'size/hide_size_mod',
            origin: 'ex' as const
          }
        ]
      : []),
    ...(passiveNegativeLevels > 0
      ? [
          {
            targetStat: 'skill_all' as const,
            value: -passiveNegativeLevels,
            bonusType: 'untyped' as const,
            sourceId: 'condition:negative_level:passive:skills',
            sourcePath: 'condition:negative_level/passive/skills'
          }
        ]
      : [])
  ];

  const skillRankFloors: Record<string, number> = {};
  for (const ro of combinedRuleOverrides) {
    if (ro.ruleKey !== DND35E_RULE_KEY.SkillFloorByClassLevel || typeof ro.value !== 'string') continue;
    if (
      ro.condition &&
      !matchesEntityTagCondition(ro.condition, contextOverride?.targetTags, undefined, mergedSelfTags)
    ) {
      continue;
    }
    const colonIdx = ro.value.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawSkillSpec = ro.value.slice(0, colonIdx);
    const classId = ro.value.slice(colonIdx + 1);
    const classLvl = dndData.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    if (classLvl <= 0) continue;
    if (rawSkillSpec.endsWith('*')) {
      const prefix = rawSkillSpec.slice(0, -1);
      const matchingSkillIds = Object.keys(sysContent?.skills ?? {}).filter((sid) => sid.startsWith(prefix));
      for (const sid of matchingSkillIds) {
        if (classLvl > (skillRankFloors[sid] ?? 0)) {
          skillRankFloors[sid] = classLvl;
        }
      }
    } else if (classLvl > (skillRankFloors[rawSkillSpec] ?? 0)) {
      skillRankFloors[rawSkillSpec] = classLvl;
    }
  }
  const resolvedSkills = resolveActorSkillsSnapshot({
    skillRanks: dndData.skillRanks ?? {},
    effectiveAbilityModifiers: dagResult.effectiveAbilityModifiers,
    isConNonability: dndData.abilityScores.con.base === null,
    statModifiers: skillModifiersWithHideSize,
    conditions: effectiveConditions,
    armorCheckPenalty: effectiveAcp,
    minSkillRanksFloor: getBardicKnackFloor(dndData),
    ruleOverrides: combinedRuleOverrides,
    ...(Object.keys(skillRankFloors).length > 0 ? { skillRankFloors } : {}),
    skillRegistry: sysContent?.skills,
    conditionRegistry: sysContent?.conditionEffects,
    context: dagContext
  });

  if ((dndData.feats ?? []).length > 0 && sysContent?.feats && sysContent?.skills) {
    const kdMods = buildKnowledgeDevotionModifiers(
      dndData.feats ?? [],
      dndData.skillRanks ?? {},
      dndData.abilityScores,
      sysContent.feats,
      sysContent.skills,
      suppressedIds,
      resolvedSkills,
      resolvedExtraModifiers
    );
    if (kdMods.length > 0) {
      resolvedExtraModifiers.push(...kdMods);
      dagResult = evaluateDnD35ActorStatDAG(buildDagInput(resolvedExtraModifiers, dagContext, effectiveMaxDexCap));
    }
  }

  const finalWeapons = resolveAllEquippedWeaponProfiles(
    state,
    entityId,
    dagResult.effectiveSize,
    combinedRuleOverrides
  );
  const statusGrantedNaturalWeapons = (statusComp?.activeEffects ?? []).flatMap((eff) =>
    eff.duration > 0 || eff.isPermanent === true
      ? (eff.grantedNaturalWeapons ?? []).map((nw) => ({
          id: nw.id,
          name: nw.name,
          naturalType: nw.naturalType as Parameters<typeof buildActorNaturalWeaponLimbs>[5] extends
            ReadonlyArray<infer U> | undefined
            ? U extends { readonly naturalType: infer NT }
              ? NT
              : never
            : never,
          isPrimary: nw.isPrimary,
          count: nw.count,
          damageDice: nw.damageDice,
          damageType: nw.damageType as Parameters<typeof buildActorNaturalWeaponLimbs>[5] extends
            ReadonlyArray<infer U> | undefined
            ? U extends { readonly damageType: infer DT }
              ? DT
              : never
            : never,
          critThreatMin: nw.critThreatMin,
          critMultiplier: nw.critMultiplier,
          ...(nw.reachFt !== undefined ? { reachFt: nw.reachFt } : {}),
          ...(nw.limbGroupId !== undefined ? { limbGroupId: nw.limbGroupId } : {})
        }))
      : []
  );
  const naturalLimbs = buildActorNaturalWeaponLimbs(
    state,
    entityId,
    dndData,
    dagResult.effectiveSize,
    resolvedExtraModifiers,
    [...incarnumContrib.grantedNaturalWeapons, ...pactContrib.grantedNaturalWeapons, ...statusGrantedNaturalWeapons]
  );

  const strMod = dagResult.effectiveAbilityModifiers.str;
  const dexMod = dagResult.effectiveAbilityModifiers.dex;
  const baseActorAttackBonus = dagResult.attackBonus - equipAttackBonus - doctrineMod.attackPenalty;
  const nonStrNonDoctrineFlatDamage = dagResult.damageBonus - strMod - equipDamageBonus - doctrineMod.damageBonus;

  const offHandIsLight =
    finalWeapons.offHandWeapons.length > 0 && finalWeapons.offHandWeapons.every((w) => w.handedness === 'light');
  const equippedWeaponEffectTags: string[] = [];
  const mergedItemsForCombatRules = getDnD35ItemsRegistry(state.campaign);
  for (const wpn of [finalWeapons.primaryWeapon, ...finalWeapons.offHandWeapons]) {
    if (!wpn.isArmed) continue;
    if (wpn.baseWeaponId) equippedWeaponEffectTags.push(`${DND35E_TAG_PREFIX.Weapon}${wpn.baseWeaponId}`);
    if (wpn.weaponItemId) equippedWeaponEffectTags.push(`${DND35E_TAG_PREFIX.Weapon}${wpn.weaponItemId}`);
    const wpnDef = wpn.weaponItemId ? mergedItemsForCombatRules[wpn.weaponItemId] : undefined;
    for (const disc of collectWeaponDisciplineTags(wpnDef, wpn.baseWeaponId, wpn.weaponItemId)) {
      equippedWeaponEffectTags.push(`${DND35E_MARTIAL_STANCE_TAG.WieldingDisciplinePrefix}${disc}`);
    }
  }
  const activeCombatRules = buildCombatRuleOverridesFromActiveRules(combinedRuleOverrides, offHandIsLight, {
    selfTags: mergedSelfTags,
    ...(equippedWeaponEffectTags.length > 0 ? { effectTags: Array.from(new Set(equippedWeaponEffectTags)) } : {}),
    ...(contextOverride?.targetTags !== undefined ? { targetTags: contextOverride.targetTags } : {})
  });

  const effectiveTotalBab = babEqualsCharacterLevel
    ? Math.max(rawChassis.totalBab, rawChassis.totalHD)
    : rawChassis.totalBab;
  const attackRoutine = resolveActorAttackRoutine({
    resolvedWeapons: finalWeapons,
    naturalWeapons: naturalLimbs,
    defaultNaturalReachFt: SIZE_METRICS[dagResult.effectiveSize].naturalReachLongFt,
    ...(dndData.ephemeralWeapon !== undefined ? { ephemeralWeapon: dndData.ephemeralWeapon } : {}),
    ...(dndData.manifestedWeapon !== undefined ? { manifestedWeapon: dndData.manifestedWeapon } : {}),
    totalBab: effectiveTotalBab,
    baseAttackModifier: baseActorAttackBonus,
    strModifier: strMod,
    dexModifier: dexMod,
    hasWeaponFinesse: activeCombatRules.hasWeaponFinesse,
    doctrine,
    flatDamageBonus: nonStrNonDoctrineFlatDamage,
    hasTwoWeaponFightingFeat: activeCombatRules.combatOverrides.twfPrimaryPenalty !== undefined,
    hasMultiattackFeat: activeCombatRules.combatOverrides.secondaryNaturalPenalty !== undefined,
    overrides: activeCombatRules.combatOverrides,
    statModifiers: resolvedExtraModifiers,
    selfTags: mergedSelfTags,
    targetTags: contextOverride?.targetTags,
    deityFavoredWeaponId: dndData.deityFavoredWeaponId,
    abilityModifiers: dagResult.effectiveAbilityModifiers,
    ruleOverrides: combinedRuleOverrides,
    tacticalDials: activeDials,
    tacticalOptions: activeTacticalOptions
  });

  const classFeatureDrEntries: Array<{
    readonly sourcePath: string;
    readonly amount: number;
    readonly bypassTags: ReadonlyArray<string>;
    readonly requireAllTags?: boolean | undefined;
  }> = [];
  let classCreatureTypeOverride: string | undefined;
  const classGrantedSubtypes: string[] = [];
  if (sysContent?.classes) {
    for (const featId of dndData.activeClassFeatures ?? []) {
      if (suppressedIds.includes(featId)) continue;
      for (const track of dndData.tracks) {
        const detail = sysContent.classes[track.trackId]?.featureDetails?.[featId];
        if (!detail) continue;
        if (!isActivationConditionMet(detail.activationCondition, mergedSelfTags)) continue;
        const drSuppressedByAmf = inAntimagicField && (detail.category === 'su' || detail.category === 'sp');
        if (!drSuppressedByAmf && detail.damageReduction && detail.damageReduction.amount > 0) {
          classFeatureDrEntries.push({
            sourcePath: `class:${track.trackId}/${featId}/dr`,
            amount: detail.damageReduction.amount,
            bypassTags: detail.damageReduction.bypassTags,
            ...(detail.damageReduction.requireAllTags !== undefined
              ? { requireAllTags: detail.damageReduction.requireAllTags }
              : {})
          });
        }
        if (detail.creatureTypeOverride) {
          classCreatureTypeOverride = detail.creatureTypeOverride;
        }
        for (const sub of detail.grantedSubtypes ?? []) {
          if (!classGrantedSubtypes.includes(sub)) {
            classGrantedSubtypes.push(sub);
          }
        }
      }
    }
  }
  const stanceDrEntries: Array<{
    readonly sourcePath: string;
    readonly amount: number;
    readonly bypassTags: ReadonlyArray<string>;
    readonly requireAllTags?: boolean | undefined;
  }> = [];
  for (const stanceDef of activeStanceDefs) {
    const bundle = stanceDef.stanceProfile?.effectBundle;
    if (!bundle?.damageReduction || bundle.damageReduction.amount <= 0) continue;
    if (
      bundle.damageReductionCondition &&
      !matchesEntityTagCondition(
        bundle.damageReductionCondition,
        contextOverride?.targetTags,
        contextOverride?.effectTags,
        mergedSelfTags
      )
    ) {
      continue;
    }
    stanceDrEntries.push({
      sourcePath: `maneuver:stance/${stanceDef.id}/dr`,
      amount: bundle.damageReduction.amount,
      bypassTags: bundle.damageReduction.bypassTags,
      ...(bundle.damageReduction.requireAllTags !== undefined
        ? { requireAllTags: bundle.damageReduction.requireAllTags }
        : {})
    });
  }
  const effectiveCreatureType = classCreatureTypeOverride ?? dndData.creatureType;
  const mergedSubtypes = Array.from(new Set([...(dndData.subtypes ?? []), ...classGrantedSubtypes]));

  const effectiveItemImmunities = inAntimagicField ? itemContrib.mundaneImmunities : itemContrib.immunities;
  const effectiveIncarnumImmunities = inAntimagicField ? [] : [...incarnumContrib.immunities, ...mantleImmunities];
  const effectiveStatusSpellImmunities = inAntimagicField ? [] : statusSpellImmunities;
  const creatureTypeAndSubtypeImmunities: string[] = [];
  if (sysContent) {
    const ctDef = effectiveCreatureType ? sysContent.creatureTypes?.[effectiveCreatureType] : undefined;
    if (ctDef) {
      creatureTypeAndSubtypeImmunities.push(...(ctDef.immunities ?? []));
      for (const tb of ctDef.traitBundles ?? []) {
        if (!suppressedIds.includes(tb.bundleId)) {
          creatureTypeAndSubtypeImmunities.push(...(tb.immunities ?? []));
        }
      }
    }
    for (const subId of mergedSubtypes) {
      const subDef = sysContent.subtypes?.[subId];
      if (!subDef || suppressedIds.includes(subId)) continue;
      creatureTypeAndSubtypeImmunities.push(...(subDef.immunities ?? []));
      for (const tb of subDef.traitBundles ?? []) {
        if (!suppressedIds.includes(tb.bundleId)) {
          creatureTypeAndSubtypeImmunities.push(...(tb.immunities ?? []));
        }
      }
    }
    for (const tplId of dndData.appliedTemplateIds ?? []) {
      const tpl = sysContent.templates?.[tplId];
      if (!tpl || suppressedIds.includes(tplId)) continue;
      for (const sq of tpl.specialQualityBundles ?? []) {
        if (!suppressedIds.includes(sq.bundleId)) {
          creatureTypeAndSubtypeImmunities.push(...(sq.immunities ?? []));
        }
      }
    }
  }
  const mergedImmunities = Array.from(
    new Set([
      ...(dndData.immunities ?? []),
      ...creatureTypeAndSubtypeImmunities,
      ...effectiveItemImmunities,
      ...effectiveIncarnumImmunities,
      ...effectiveStatusSpellImmunities
    ])
  );
  const subtypeEnergyResistances: Record<string, number> = {};
  if (sysContent) {
    for (const subId of mergedSubtypes) {
      const subDef = sysContent.subtypes?.[subId];
      if (!subDef || suppressedIds.includes(subId)) continue;
      for (const [elem, val] of Object.entries(subDef.energyResistances ?? {})) {
        if (val > (subtypeEnergyResistances[elem] ?? 0)) subtypeEnergyResistances[elem] = val;
      }
      for (const tb of subDef.traitBundles ?? []) {
        if (suppressedIds.includes(tb.bundleId)) continue;
        for (const [elem, val] of Object.entries(tb.energyResistances ?? {})) {
          if (val > (subtypeEnergyResistances[elem] ?? 0)) subtypeEnergyResistances[elem] = val;
        }
      }
    }
  }
  const mergedEnergyResistance: Record<string, number> = { ...(dndData.energyResistance ?? {}) };
  let hasExtraEnergyRes = false;
  for (const sourceRes of [
    subtypeEnergyResistances,
    statusSpellEnergyResistances,
    itemContrib.energyResistances,
    dagResult.energyResistances ?? {}
  ]) {
    for (const [elem, val] of Object.entries(sourceRes)) {
      if (val > (mergedEnergyResistance[elem] ?? 0)) {
        mergedEnergyResistance[elem] = val;
        hasExtraEnergyRes = true;
      }
    }
  }
  const canCharge = !combinedRuleOverrides.some(
    (r) =>
      (r.ruleKey === 'blocks_charge' && r.value === true) || (r.ruleKey === 'can_take_actions' && r.value === false)
  );
  const grantedLangs = collectActorGrantedLanguages(dndData, sysContent ?? undefined, suppressedIds);
  const existingLangs = dndData.languages ?? [];
  const mergedLanguages = Array.from(new Set([...existingLangs, ...grantedLangs, ...itemContrib.grantedLanguages]));
  const hasExtraLanguages = mergedLanguages.length > existingLangs.length;
  const existingImmunities = dndData.immunities ?? [];
  const hasExtraImmunities =
    effectiveItemImmunities.length > 0 ||
    effectiveIncarnumImmunities.length > 0 ||
    effectiveStatusSpellImmunities.length > 0 ||
    creatureTypeAndSubtypeImmunities.some((imm) => !existingImmunities.includes(imm));
  const hasExtraDrEntries =
    itemContrib.temporaryDamageReductions.length > 0 || classFeatureDrEntries.length > 0 || stanceDrEntries.length > 0;
  const mergedTempDr = hasExtraDrEntries
    ? [
        ...(dndData.temporaryDamageReductions ?? []),
        ...itemContrib.temporaryDamageReductions,
        ...classFeatureDrEntries,
        ...stanceDrEntries
      ]
    : undefined;
  const hasCreatureTypeChange =
    classCreatureTypeOverride !== undefined && classCreatureTypeOverride !== dndData.creatureType;
  const hasSubtypeAdditions = mergedSubtypes.length > (dndData.subtypes?.length ?? 0);
  const effectiveTierSr = projectedTier?.spellResistance;
  const effectiveBaseSr = effectiveTierRes !== undefined ? effectiveTierSr : dndData.spellResistance;
  const effectiveItemSr = Math.max(effectiveBaseSr ?? 0, itemContrib.spellResistance);
  const hasTierOverride = effectiveTierRes !== undefined;
  const hasSrOverride = hasTierOverride && effectiveBaseSr !== dndData.spellResistance;
  const hasExtraItemSr = itemContrib.spellResistance > (effectiveBaseSr ?? 0);
  const baseForMerged: DnD35EntityData =
    projectedTier !== undefined
      ? (() => {
          const { damageReduction: _dr, spellResistance: _sr, ...rest } = dndData;
          return rest;
        })()
      : dndData;
  const mergedDndData: DnD35EntityData =
    hasExtraImmunities ||
    hasExtraEnergyRes ||
    hasExtraLanguages ||
    hasExtraDrEntries ||
    hasExtraItemSr ||
    hasSrOverride ||
    hasTierOverride ||
    hasCreatureTypeChange ||
    hasSubtypeAdditions
      ? {
          ...baseForMerged,
          ...(projectedTier !== undefined
            ? {
                ageCategoryId: projectedTier.tier.tierId,
                sizeCategory: projectedTier.sizeCategory,
                naturalWeapons: [...projectedTier.naturalWeapons],
                weaponBypassTags: [...projectedTier.weaponBypassTags],
                movementModes: projectedTier.movementModes,
                cr: projectedTier.cr,
                ...(projectedTier.damageReduction !== undefined
                  ? { damageReduction: projectedTier.damageReduction }
                  : {})
              }
            : {}),
          ...(hasCreatureTypeChange && effectiveCreatureType !== undefined
            ? { creatureType: effectiveCreatureType }
            : {}),
          ...(hasSubtypeAdditions ? { subtypes: mergedSubtypes } : {}),
          ...(hasExtraImmunities ? { immunities: mergedImmunities } : {}),
          ...(hasExtraEnergyRes ? { energyResistance: mergedEnergyResistance } : {}),
          ...(hasExtraLanguages ? { languages: mergedLanguages } : {}),
          ...(mergedTempDr !== undefined ? { temporaryDamageReductions: mergedTempDr } : {}),
          ...(hasExtraItemSr
            ? { spellResistance: effectiveItemSr }
            : effectiveBaseSr !== undefined
              ? { spellResistance: effectiveBaseSr }
              : {})
        }
      : dndData;

  return {
    dndData: mergedDndData,
    dagResult,
    selfTags: mergedSelfTags,
    canAttack:
      doctrineMod.canAttack &&
      !combinedRuleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.CanAttack && r.value === false),
    canCharge,
    resolvedWeapons: finalWeapons,
    attackRoutine,
    resolvedSkills,
    armorCheckPenalty: effectiveAcp,
    hasBlindFight: activeCombatRules.hasBlindFight,
    hasCleave: activeCombatRules.hasCleave,
    hasGreatCleave: activeCombatRules.hasGreatCleave,
    chargeIgnoresDifficultTerrain: activeCombatRules.chargeIgnoresDifficultTerrain,
    statModifiers: resolvedExtraModifiers,
    ruleOverrides: combinedRuleOverrides,
    ...(Object.keys(itemContrib.energyAbsorption).length > 0
      ? { equippedItemEnergyAbsorption: itemContrib.energyAbsorption }
      : {})
  };
}

/**
 * Computes effective actor stats (`attack`, `defense`, `maxHp`, `speed`) for the `dnd35e`
 * ruleset cartridge using the 4-Stage Topological Sub-Stat DAG.
 */
export function computeDnD35eEffectiveStats(
  state: GameState,
  entityId: EntityId,
  contextOverride?: StatQueryContext
): EffectiveStats {
  const evaluated = evaluateDnD35eEntityDAG(state, entityId, contextOverride);
  if (!evaluated) {
    const actor = getComponent(state, entityId, ComponentType.Actor);
    return {
      attack: 0,
      defense: 0,
      maxHp: 0,
      speed: actor?.speed ?? DND35E_DEFAULT_SPEED
    };
  }

  const { dagResult } = evaluated;
  return {
    attack: dagResult.attackBonus,
    defense: dagResult.acBreakdown.fullAC - DND35E_BASE_AC,
    maxHp: dagResult.maxHp,
    speed: dagResult.speed
  };
}
