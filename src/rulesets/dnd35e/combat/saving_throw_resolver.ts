/**
 * @file Acyclic Single-Point-of-Contact (SPOC) Actor Saving Throw Resolver (`resolveActorSavingThrow`).
 * Wraps pure `resolveSavingThrow` (`damage_vitality.ts`) with declarative `Mettle` (`mettle_fort_will_negate`),
 * `Evasion`, and automatic `roll_reroll` resource pool consumption (e.g., Crusader *Zealous Surge*).
 * Intentionally does NOT import `dnd35e_dag_adapter.ts` so `spell_aura_resolver.ts` and all combat/magic
 * modules can call it without circular dependencies.
 */

import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type ItemComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import {
  DND35E_FEATURE_TAG,
  DND35E_PACT_KEY,
  DND35E_PSIONICS_KEY,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG,
  DND35E_VECTOR_TAG
} from '../constants/protocol_keys.constants.ts';
import { isActivationConditionMet, parseParameterizedFeatId, resolveFeatEffectBundle } from '../effect_bundle.ts';
import { collectActorPsiLikeAbilities } from '../magic/psionics_scaling.ts';
import { FEAR_SAVE_EFFECT_TAGS, normalizeSaveTargetStat } from '../modifiers/dag_helpers.ts';
import { evaluateAbilityModifierFormula, resolveDynamicModifierValues } from '../modifiers/dynamic_formulas.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { aggregateProgressionChassis, collectClassFeaturesUpToLevel } from '../progression.ts';
import { buildClassAndDomainEffectModifiers } from '../progression/ledger_modifiers.ts';
import { projectDnD35ActorSemanticTags } from '../semantic_tags.ts';
import { resolveEntitySituationalTagContext } from '../semantic_tags_context.ts';
import { getBardicKnackFloor, resolveActorSkillsSnapshot } from '../skills.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, setDnD35EntityData } from '../srd_registry.ts';
import type { AbilityId, DnD35EntityData, SaveType, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35RuleOverrideEntry } from '../types/dnd35e_system.types.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { collectEquippedItemDAGContributions } from '../cartridge/dnd35e_equipped_item_dag.ts';
import { collectPassiveAuraContributions } from '../cartridge/dnd35e_passive_aura_helper.ts';
import {
  collectActorIncomingDamageMultipliers,
  hasZeroDamageOnSuccessfulRefHalf,
  resolveSavingThrow
} from './damage_vitality.ts';
import { evaluateSaveImmediateReaction } from './immediate_reactions.ts';
import { isSourcePathSuppressed } from './invariant_scaling.ts';
import {
  consumeArmedDeclaredRollBonus,
  tryApplyPostRollSubstitution,
  tryConsumePreRollSubstitution,
  tryExecuteDeclarativeRollReroll
} from './roll_intervention.ts';

export { hasZeroDamageOnSuccessfulRefHalf };

/** Parameters for resolving an actor's saving throw through the canonical SPOC resolver. */
export interface ActorSavingThrowParams {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly saveType: SaveType;
  readonly saveModifier: number;
  readonly dc: number;
  readonly saveEffect?: 'negates' | 'half' | 'partial' | 'disbelief' | 'none' | undefined;
  readonly evasionTier?: 'none' | 'evasion' | 'improved_evasion' | undefined;
  readonly hasMettle?: boolean | undefined;
  readonly forcedNaturalRoll?: number | undefined;
  readonly allowReroll?: boolean | undefined;
  readonly effectId?: string | undefined;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly deliveryVector?: 'ingested' | 'inhaled' | 'injury' | 'contact' | undefined;
  readonly conditionalEffectModsAlreadyApplied?: boolean | undefined;
  readonly sourceEntityId?: number | undefined;
  /** When true, permits `auto_pause_prompt` discharge wards to suspend this save with `deferred: true`. */
  readonly allowAutoPausePrompt?: boolean | undefined;
  /** When true, skips evaluating immediate save reactions (used when replaying a deferred save prompt). */
  readonly skipReactionPrompts?: boolean | undefined;
  /** Optional forced counter d20 roll for deterministic testing. */
  readonly forcedCounterNaturalRoll?: number | undefined;
  /** Optional Counter Stance target stance ID to shift into when a counter fires. */
  readonly switchToStanceId?: string | undefined;
  /** Replay override: replacement total from a deferred counter reaction. */
  readonly forcedReplacementSaveTotal?: number | undefined;
  /** Replay override: replacement natural d20 from a deferred counter reaction. */
  readonly forcedReplacementSaveNaturalRoll?: number | undefined;
  /** Replay override: whether a natural 1 auto-fails the replacement check (false for skill checks). */
  readonly forcedReplacementAllowAutoFailOnOne?: boolean | undefined;
}

/** Result of resolving an actor's saving throw (including updated state if a reroll pool fired). */
export interface ActorSavingThrowResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly naturalRoll: number;
  readonly total: number;
  readonly damageMultiplier: 0 | 0.5 | 1;
  readonly rerolledByFeatureName?: string | undefined;
  readonly deferred?: boolean | undefined;
}

function actorHasDeclarativeMettle(state: GameState, entityId: EntityId): boolean {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return false;
  const dndData = getDnD35EntityData(state, entityId);
  const suppressedIds = dndData.suppressedBundleIds ?? [];

  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    for (const fid of dndData.activeClassFeatures ?? []) {
      if (suppressedIds.includes(fid)) continue;
      const detail = cls.featureDetails[fid];
      if (detail?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.MettleFortWillNegate && r.value === true)) {
        return true;
      }
    }
  }
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressedIds.includes(baseFeatId) || suppressedIds.includes(rawFeat)) continue;
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    const overrides = [...(featDef?.ruleOverrides ?? []), ...(featDef?.effectBundle?.ruleOverrides ?? [])];
    if (overrides.some((r) => r.ruleKey === DND35E_RULE_KEY.MettleFortWillNegate && r.value === true)) {
      return true;
    }
  }
  return false;
}

function resolveActorEvasionTier(
  state: GameState,
  entityId: EntityId,
  effectTags?: ReadonlyArray<string>
): 'none' | 'evasion' | 'improved_evasion' {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, entityId);
  const situationalContext = resolveEntitySituationalTagContext(state, entityId, dndData);
  const selfTags = projectDnD35ActorSemanticTags(
    dndData,
    [],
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
  if (selfTags.includes(DND35E_TRAIT_TAG.ImprovedEvasion) || selfTags.includes('feature:improved_evasion')) {
    return 'improved_evasion';
  }
  if (selfTags.includes(DND35E_FEATURE_TAG.Evasion)) {
    return 'evasion';
  }
  if (
    selfTags.includes(DND35E_TRAIT_TAG.EvasionBreathWeapons) &&
    (effectTags?.some((t) => t === 'breath_weapon' || t === 'trait:breath_weapon') ?? false)
  ) {
    return 'evasion';
  }
  return 'none';
}

/**
 * Evaluates whether `entityId` currently holds an active incoming-damage multiplier
 * with `zeroOnSuccessfulRefHalf: true` (e.g. PHB *Fire Shield* p. 230) covering `effectTags`,
 * taking into account the actor's live stances and semantic tags.
 *
 * @param state Current immutable GameState.
 * @param entityId Saving actor entity ID.
 * @param effectTags Semantic tags of the incoming Reflex-for-half effect.
 * @returns True if a successful Reflex-for-half save reduces incoming damage to `0`.
 */
export function doesActorZeroDamageOnSuccessfulRefHalf(
  state: GameState,
  entityId: EntityId,
  effectTags: ReadonlyArray<string>
): boolean {
  if (effectTags.length === 0) return false;
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const dndData = getDnD35EntityData(state, entityId);
  const situationalContext = resolveEntitySituationalTagContext(state, entityId, dndData);
  const selfTags = projectDnD35ActorSemanticTags(
    dndData,
    [],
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
  const multipliers = collectActorIncomingDamageMultipliers(state, entityId, dndData, selfTags, sysContent);
  return hasZeroDamageOnSuccessfulRefHalf(multipliers, effectTags);
}

const DELIVERY_VECTOR_TAG_MAP: Readonly<Record<NonNullable<ActorSavingThrowParams['deliveryVector']>, string>> = {
  ingested: DND35E_VECTOR_TAG.Ingested,
  inhaled: DND35E_VECTOR_TAG.Inhaled,
  injury: DND35E_VECTOR_TAG.Injury,
  contact: DND35E_VECTOR_TAG.Contact
};

const VALID_SAVE_ABILITY_IDS: ReadonlySet<string> = new Set<AbilityId>(['str', 'dex', 'con', 'int', 'wis', 'cha']);

const SAVE_DEFAULT_ABILITY: Readonly<Record<SaveType, AbilityId>> = {
  fort: 'con',
  ref: 'dex',
  will: 'wis'
};

const SAVE_OVERRIDE_RULE_KEY: Readonly<Record<SaveType, string>> = {
  fort: DND35E_RULE_KEY.SaveAbilityOverrideFort,
  ref: DND35E_RULE_KEY.SaveAbilityOverrideRef,
  will: DND35E_RULE_KEY.SaveAbilityOverrideWill
};

function collectFeatAndClassRuleOverridesForSave(
  dndData: DnD35EntityData,
  sysContent: ReturnType<typeof getDnD35SystemContent>
): ReadonlyArray<DnD35RuleOverrideEntry> {
  if (!sysContent) return [];
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const overrides: DnD35RuleOverrideEntry[] = [];
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    for (const fid of dndData.activeClassFeatures ?? []) {
      if (suppressedIds.includes(fid)) continue;
      const detail = cls.featureDetails[fid];
      if (detail?.ruleOverrides?.length) overrides.push(...detail.ruleOverrides);
    }
  }
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressedIds.includes(rawFeat) || suppressedIds.includes(baseFeatId)) continue;
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    if (featDef.ruleOverrides?.length) overrides.push(...featDef.ruleOverrides);
    if (featDef.effectBundle?.ruleOverrides?.length) overrides.push(...featDef.effectBundle.ruleOverrides);
  }
  return overrides;
}

function resolveEffectiveSaveAbilityModifier(
  state: GameState,
  entityId: EntityId,
  dndData: DnD35EntityData,
  selfTags: ReadonlyArray<string>,
  ability: AbilityId
): number {
  const score = dndData.abilityScores?.[ability];
  const baseEff = score ? computeEffectiveAbilityScore(score) : null;
  if (baseEff === null) return 0;
  const prefixedTarget = `ability:${ability}`;
  const abMods: StatModifier[] = (dndData.statModifiers ?? []).filter(
    (m) => m.targetStat === ability || m.targetStat === prefixedTarget
  );
  const equip = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equip) {
    const mergedItems = getDnD35ItemsRegistry(state.campaign);
    for (const slot of equip.slots) {
      if (slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined) continue;
      const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
      const rawDef = itemComp ? mergedItems[itemComp.itemId] : undefined;
      if (!itemComp || !rawDef) continue;
      const effDef = resolveEffectiveItemDefinition(rawDef, mergedItems, itemComp);
      for (const m of effDef.effectBundle?.modifiers ?? []) {
        if (m.target !== ability && m.target !== prefixedTarget) continue;
        abMods.push({
          targetStat: ability,
          value: m.value,
          bonusType: m.type,
          sourceId: `item:${effDef.id}:${m.id}`,
          sourcePath: `item:${effDef.id}/${m.id}`,
          origin: 'su',
          ...(m.condition !== undefined ? { condition: m.condition } : {})
        });
      }
    }
  }
  const bonus = abMods.length > 0 ? resolveTypedModifiers(abMods, { selfTags }) : 0;
  return computeAbilityModifier(Math.max(0, baseEff + bonus));
}

function computeMarginalConditionalSaveBonus(
  state: GameState,
  entityId: EntityId,
  saveType: SaveType,
  effectiveEffectTags: ReadonlyArray<string>,
  sourceEntityId?: EntityId
): number {
  if (effectiveEffectTags.length === 0 && sourceEntityId === undefined) return 0;
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, entityId);
  const situationalContext = resolveEntitySituationalTagContext(state, entityId, dndData);
  const baseSelfTags = projectDnD35ActorSemanticTags(
    dndData,
    [],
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
  const passiveAuraContrib = collectPassiveAuraContributions(state, entityId, sysContent);
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const preItemSelfTags =
    passiveAuraContrib.grantedTags.length > 0 ? [...baseSelfTags, ...passiveAuraContrib.grantedTags] : baseSelfTags;
  const actorTotalHd = Math.max(
    1,
    dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const equippedItemContrib = collectEquippedItemDAGContributions(
    state,
    entityId,
    suppressedIds,
    preItemSelfTags,
    actorTotalHd
  );
  const selfTags =
    equippedItemContrib.grantedTags.length > 0
      ? [...preItemSelfTags, ...equippedItemContrib.grantedTags]
      : preItemSelfTags;
  const allSaveMods: StatModifier[] = [];
  let hasConditionalMod = false;
  const seen = new Set<string>();
  const pushSaveMod = (rawMod: StatModifier): void => {
    const normalizedTarget = normalizeSaveTargetStat(rawMod.targetStat);
    if (normalizedTarget !== 'saves' && normalizedTarget !== saveType) return;
    const m: StatModifier =
      rawMod.targetStat === 'save_fear' && !rawMod.condition?.effectTagsAny
        ? {
            ...rawMod,
            targetStat: normalizedTarget as StatModifier['targetStat'],
            condition: {
              ...(rawMod.condition ?? {}),
              effectTagsAny: FEAR_SAVE_EFFECT_TAGS
            }
          }
        : normalizedTarget !== rawMod.targetStat
          ? { ...rawMod, targetStat: normalizedTarget as StatModifier['targetStat'] }
          : rawMod;
    const key = `${m.sourcePath ?? m.sourceId}|${m.targetStat}|${m.value}|${m.bonusType}`;
    if (seen.has(key)) return;
    seen.add(key);
    const cond = m.condition;
    if (
      (cond?.effectTagsAll?.length ?? 0) > 0 ||
      (cond?.effectTagsAny?.length ?? 0) > 0 ||
      (cond?.targetTagsAny?.length ?? 0) > 0 ||
      (cond?.targetTagsAll?.length ?? 0) > 0 ||
      (cond?.targetTagsNone?.length ?? 0) > 0
    ) {
      hasConditionalMod = true;
    }
    allSaveMods.push(m);
  };

  const compiledPaths = (dndData.statModifiers ?? [])
    .map((m) => m.sourcePath ?? m.sourceId ?? '')
    .filter((s) => s.length > 0);
  for (const m of dndData.statModifiers ?? []) {
    if (isSourcePathSuppressed(m.sourcePath, m.sourceId, suppressedIds)) continue;
    pushSaveMod(m);
  }
  for (const m of equippedItemContrib.modifiers) pushSaveMod(m);
  for (const m of passiveAuraContrib.modifiers) pushSaveMod(m);
  if (sysContent) {
    for (const rawFeat of dndData.feats ?? []) {
      const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeat);
      if (suppressedIds.includes(rawFeat) || suppressedIds.includes(baseFeatId)) continue;
      const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
      if (!featDef) continue;
      const bundleId = featDef.effectBundle?.bundleId;
      const alreadyCompiled = compiledPaths.some(
        (sp) =>
          sp.startsWith(`feat:${rawFeat}`) ||
          sp.startsWith(`feat:${featDef.id}`) ||
          sp.startsWith(`bundle:${featDef.id}`) ||
          (bundleId !== undefined && sp.startsWith(`bundle:${bundleId}`))
      );
      if (alreadyCompiled) continue;
      const resolvedBundle = resolveFeatEffectBundle(featDef, targetId);
      for (const m of resolvedBundle.modifiers) {
        pushSaveMod({
          targetStat: m.target as StatModifier['targetStat'],
          value: m.value,
          ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
          bonusType: m.type,
          sourceId: `${featDef.id}:${m.id}`,
          sourcePath: `feat:${rawFeat}/${m.id}`,
          origin: 'ex',
          ...(m.condition !== undefined ? { condition: m.condition } : {})
        });
      }
    }
  }

  const resolveEffectiveSaveAbilityMod = (ability: AbilityId): number =>
    resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, ability);

  let targetTags: ReadonlyArray<string> | undefined;
  if (sourceEntityId !== undefined) {
    const sourceDnd = getDnD35EntityData(state, sourceEntityId);
    if (sourceDnd) {
      const sourceCtx = resolveEntitySituationalTagContext(state, sourceEntityId, sourceDnd);
      targetTags = projectDnD35ActorSemanticTags(
        sourceDnd,
        [],
        sourceCtx,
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
    }
  }

  let bonusDelta = 0;
  if (hasConditionalMod && allSaveMods.length > 0) {
    const resolvedSaveMods = resolveDynamicModifierValues(allSaveMods, dndData, sysContent).map((m) => {
      if (m.valueFormula?.kind === 'ability_modifier') {
        const effAbMod = resolveEffectiveSaveAbilityMod(m.valueFormula.ability);
        return { ...m, value: evaluateAbilityModifierFormula(m.valueFormula, effAbMod, dndData.tracks) };
      }
      return m;
    });
    const baseline = resolveTypedModifiers(resolvedSaveMods, { selfTags });
    const withTags = resolveTypedModifiers(resolvedSaveMods, {
      selfTags,
      ...(effectiveEffectTags.length > 0 ? { effectTags: effectiveEffectTags } : {}),
      ...(targetTags !== undefined ? { targetTags } : {})
    });
    bonusDelta += withTags - baseline;
  }

  const ruleKey = SAVE_OVERRIDE_RULE_KEY[saveType];
  const ruleOverrides = collectFeatAndClassRuleOverridesForSave(dndData, sysContent);
  let overrideAbility: AbilityId | undefined;
  let bestPrio = -Infinity;
  for (const ro of ruleOverrides) {
    if (ro.ruleKey !== ruleKey || typeof ro.value !== 'string' || !VALID_SAVE_ABILITY_IDS.has(ro.value)) continue;
    if (!ro.condition?.effectTagsAny?.length) continue;
    if (!matchesEntityTagCondition(ro.condition, targetTags, effectiveEffectTags, selfTags)) continue;
    if (ro.priority >= bestPrio) {
      bestPrio = ro.priority;
      overrideAbility = ro.value as AbilityId;
    }
  }
  if (overrideAbility !== undefined) {
    const defaultAbility = SAVE_DEFAULT_ABILITY[saveType];
    const defaultMod = resolveEffectiveSaveAbilityMod(defaultAbility);
    const overrideMod = resolveEffectiveSaveAbilityMod(overrideAbility);
    bonusDelta += overrideMod - defaultMod;
  }

  return bonusDelta;
}

const PSIONIC_SAVE_EFFECT_TAGS: ReadonlySet<string> = new Set([
  DND35E_PSIONICS_KEY.PoolTagPsionic,
  'origin:psionic',
  'power',
  DND35E_PSIONICS_KEY.PoolTagPsiLikeAbility
]);

const FORCE_OF_WILL_REACTION_KEY = 'substitute_will_for_psionic_saves';

function trySubstituteWillForPsionicSave(
  state: GameState,
  entityId: EntityId,
  saveType: SaveType,
  saveModifier: number,
  effectiveEffectTags: ReadonlyArray<string> | undefined
): { readonly state: GameState; readonly saveType: SaveType; readonly saveModifier: number } {
  if (saveType === 'will' || !effectiveEffectTags?.some((t) => PSIONIC_SAVE_EFFECT_TAGS.has(t))) {
    return { state, saveType, saveModifier };
  }
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, entityId);
  const hasPsionicCapacity =
    Object.values(dndData.knownPsionicPowersByClass ?? {}).some((l) => l.length > 0) ||
    collectActorPsiLikeAbilities(dndData, sysContent).length > 0 ||
    (dndData.scalingPools?.[DND35E_PSIONICS_KEY.PowerPointsPoolId] ?? 0) > 0;
  if (hasPsionicCapacity) return { state, saveType, saveModifier };

  const selfTags = projectDnD35ActorSemanticTags(
    dndData,
    [],
    undefined,
    sysContent?.classes,
    sysContent?.skills,
    sysContent?.domains,
    sysContent?.feats,
    sysContent?.conditionEffects
  );
  const ruleOverrides = collectFeatAndClassRuleOverridesForSave(dndData, sysContent);
  const hasSubRule = ruleOverrides.some(
    (ro) =>
      ro.ruleKey === DND35E_RULE_KEY.SubstituteWillForPsionicSaves &&
      ro.value === true &&
      (!ro.condition || matchesEntityTagCondition(ro.condition, undefined, effectiveEffectTags, selfTags))
  );
  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (!hasSubRule || !canUseTriggeredReactionThisRound(doctrine, FORCE_OF_WILL_REACTION_KEY, 1)) {
    return { state, saveType, saveModifier };
  }

  const conMod = resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'con');
  const dexMod = resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'dex');
  const wisMod = resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'wis');
  const chassis = aggregateProgressionChassis(dndData.tracks ?? [], conMod);
  const origSaveMods = (dndData.statModifiers ?? []).filter((m) => m.targetStat === saveType);
  const willSaveMods = (dndData.statModifiers ?? []).filter((m) => m.targetStat === 'will');
  const origBonus = origSaveMods.length > 0 ? resolveTypedModifiers(origSaveMods, { selfTags }) : 0;
  const willBonus = willSaveMods.length > 0 ? resolveTypedModifiers(willSaveMods, { selfTags }) : 0;
  const rawOriginal = chassis.baseSaves[saveType] + (saveType === 'fort' ? conMod : dexMod) + origBonus;
  const rawWill = chassis.baseSaves.will + wisMod + willBonus;
  const substitutedMod = saveModifier + (rawWill - rawOriginal);
  if (substitutedMod <= saveModifier) {
    return { state, saveType, saveModifier };
  }
  const nextDoctrine = incrementTriggeredReactionUse(doctrine, FORCE_OF_WILL_REACTION_KEY);
  const nextState = addComponent(state, entityId, nextDoctrine);
  return { state: nextState, saveType: 'will', saveModifier: substitutedMod };
}

function computeAcyclicActorSkillBonus(state: GameState, entityId: EntityId, skillId: string): number {
  const sysContent = getDnD35SystemContent(state.campaign);
  const skillDef = sysContent?.skills?.[skillId];
  if (!sysContent || !skillDef) return 0;
  const dndData = getDnD35EntityData(state, entityId);
  const situational = resolveEntitySituationalTagContext(state, entityId, dndData);
  const baseSelfTags = projectDnD35ActorSemanticTags(
    dndData,
    [],
    situational,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats,
    sysContent.conditionEffects,
    sysContent.maneuvers,
    sysContent.creatureTypes,
    sysContent.subtypes,
    sysContent.templates
  );
  const passiveAuraContrib = collectPassiveAuraContributions(state, entityId, sysContent);
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const preItemSelfTags =
    passiveAuraContrib.grantedTags.length > 0 ? [...baseSelfTags, ...passiveAuraContrib.grantedTags] : baseSelfTags;
  const actorTotalHd = Math.max(
    1,
    dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const equippedItemContrib = collectEquippedItemDAGContributions(
    state,
    entityId,
    suppressedIds,
    preItemSelfTags,
    actorTotalHd
  );
  const selfTags =
    equippedItemContrib.grantedTags.length > 0
      ? [...preItemSelfTags, ...equippedItemContrib.grantedTags]
      : preItemSelfTags;

  const classMods = buildClassAndDomainEffectModifiers(
    dndData.tracks,
    dndData.selectedAcfs ?? [],
    dndData.domains ?? [],
    sysContent.classes,
    sysContent.domains,
    suppressedIds,
    selfTags
  );
  const rawMods: StatModifier[] = [
    ...(dndData.statModifiers ?? []).filter((m) => !isSourcePathSuppressed(m.sourcePath, m.sourceId, suppressedIds)),
    ...classMods,
    ...equippedItemContrib.modifiers,
    ...passiveAuraContrib.modifiers
  ];
  const compiledPaths = rawMods.map((m) => m.sourcePath ?? m.sourceId ?? '').filter((s) => s.length > 0);
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeat);
    if (suppressedIds.includes(rawFeat) || suppressedIds.includes(baseFeatId)) continue;
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    const bundleId = featDef.effectBundle?.bundleId;
    const alreadyCompiled = compiledPaths.some(
      (sp) =>
        sp.startsWith(`feat:${rawFeat}`) ||
        sp.startsWith(`feat:${featDef.id}`) ||
        sp.startsWith(`bundle:${featDef.id}`) ||
        (bundleId !== undefined && sp.startsWith(`bundle:${bundleId}`))
    );
    if (alreadyCompiled) continue;
    for (const m of resolveFeatEffectBundle(featDef, targetId).modifiers) {
      rawMods.push({
        targetStat: m.target as StatModifier['targetStat'],
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        bonusType: m.type,
        sourceId: `${featDef.id}:${m.id}`,
        sourcePath: `feat:${rawFeat}/${m.id}`,
        origin: 'ex',
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      });
    }
  }
  const seen = new Set<string>();
  const dedupedMods: StatModifier[] = [];
  for (const m of resolveDynamicModifierValues(rawMods, dndData, sysContent)) {
    const key = `${m.sourcePath ?? m.sourceId}|${m.targetStat}|${m.value}|${m.bonusType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedupedMods.push(m);
  }
  const effectiveAbilityModifiers: Record<AbilityId, number> = {
    str: resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'str'),
    dex: resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'dex'),
    con: resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'con'),
    int: resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'int'),
    wis: resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'wis'),
    cha: resolveEffectiveSaveAbilityModifier(state, entityId, dndData, selfTags, 'cha')
  };
  const minSkillRanksFloor = getBardicKnackFloor(dndData);
  const resolvedSkills = resolveActorSkillsSnapshot({
    skillRanks: dndData.skillRanks ?? {},
    effectiveAbilityModifiers,
    isConNonability: dndData.abilityScores.con?.base === null,
    statModifiers: dedupedMods,
    conditions: dndData.conditions,
    armorCheckPenalty: equippedItemContrib.armorCheckPenalty,
    ...(minSkillRanksFloor !== undefined ? { minSkillRanksFloor } : {}),
    skillRegistry: sysContent.skills,
    conditionRegistry: sysContent.conditionEffects,
    context: { selfTags }
  });
  return resolvedSkills[skillId]?.totalModifier ?? 0;
}

/**
 * Resolves a D&D 3.5e saving throw for `entityId` through one canonical SPOC pipeline:
 * 1. Evaluates immediate save reactions and consumes any armed declared `'save'` roll bonus.
 * 2. Evaluates initial save via `resolveSavingThrow` (`Evasion` / `Improved Evasion` / `Mettle`).
 * 3. When `allowReroll !== false`, routes through `tryExecuteDeclarativeRollReroll` for any active
 *    declarative `roll_reroll` resource pool (e.g., Crusader *Zealous Surge*, Luck Domain, *Protected Destiny*).
 */
export function resolveActorSavingThrow(params: ActorSavingThrowParams): ActorSavingThrowResult {
  const effectiveEffectTags =
    params.deliveryVector !== undefined || (params.effectTags && params.effectTags.length > 0)
      ? Array.from(
          new Set([
            ...(params.effectTags ?? []),
            ...(params.deliveryVector !== undefined ? [DELIVERY_VECTOR_TAG_MAP[params.deliveryVector]] : [])
          ])
        )
      : undefined;
  const psionicSub = trySubstituteWillForPsionicSave(
    params.state,
    params.entityId,
    params.saveType,
    params.saveModifier,
    effectiveEffectTags
  );
  const resolvedSaveType = psionicSub.saveType;
  const marginalConditionalBonus =
    (effectiveEffectTags || params.sourceEntityId !== undefined) && params.conditionalEffectModsAlreadyApplied !== true
      ? computeMarginalConditionalSaveBonus(
          psionicSub.state,
          params.entityId,
          resolvedSaveType,
          effectiveEffectTags ?? [],
          params.sourceEntityId as EntityId | undefined
        )
      : 0;
  const baseSaveWithConditionals = psionicSub.saveModifier + marginalConditionalBonus;

  const reactionRes: {
    readonly state: GameState;
    readonly saveBonus: number;
    readonly promptedForReaction: boolean;
    readonly replacementSaveTotal?: number | undefined;
    readonly replacementSaveNaturalRoll?: number | undefined;
    readonly replacementAllowAutoFailOnOne?: boolean | undefined;
  } =
    params.skipReactionPrompts === true
      ? {
          state: psionicSub.state,
          saveBonus: 0,
          promptedForReaction: false,
          ...(params.forcedReplacementSaveTotal !== undefined
            ? { replacementSaveTotal: params.forcedReplacementSaveTotal }
            : {}),
          ...(params.forcedReplacementSaveNaturalRoll !== undefined
            ? { replacementSaveNaturalRoll: params.forcedReplacementSaveNaturalRoll }
            : {}),
          ...(params.forcedReplacementAllowAutoFailOnOne !== undefined
            ? { replacementAllowAutoFailOnOne: params.forcedReplacementAllowAutoFailOnOne }
            : {})
        }
      : evaluateSaveImmediateReaction(psionicSub.state, params.entityId, resolvedSaveType, {
          dc: params.dc,
          saveModifier: baseSaveWithConditionals,
          ...(params.saveEffect !== undefined ? { saveEffect: params.saveEffect } : {}),
          ...(params.effectId !== undefined ? { effectId: params.effectId } : {}),
          ...(effectiveEffectTags !== undefined ? { effectTags: effectiveEffectTags } : {}),
          ...(params.sourceEntityId !== undefined ? { sourceEntityId: params.sourceEntityId } : {}),
          ...(params.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: params.forcedNaturalRoll } : {}),
          ...(params.forcedCounterNaturalRoll !== undefined
            ? { forcedCounterNaturalRoll: params.forcedCounterNaturalRoll }
            : {}),
          ...(params.switchToStanceId !== undefined ? { switchToStanceId: params.switchToStanceId } : {}),
          resolveSkillBonus: computeAcyclicActorSkillBonus,
          allowAutoPausePrompt: params.allowAutoPausePrompt === true
        });
  let runningState = reactionRes.state;
  if (reactionRes.promptedForReaction) {
    return {
      state: runningState,
      success: false,
      naturalRoll: 0,
      total: 0,
      damageMultiplier: 1,
      deferred: true
    };
  }
  const armedBonus = consumeArmedDeclaredRollBonus(runningState, params.entityId, 'save');
  runningState = armedBonus.state;
  const effectiveSaveModifier = baseSaveWithConditionals + reactionRes.saveBonus + armedBonus.bonusValue;

  const saveEffect = params.saveEffect ?? 'negates';
  const isReflexHalfDamageEffect = resolvedSaveType === 'ref' && (saveEffect === 'half' || saveEffect === 'partial');
  const resolvedEvasionTier =
    params.evasionTier ??
    (resolvedSaveType === 'ref'
      ? resolveActorEvasionTier(runningState, params.entityId, params.effectTags)
      : undefined);
  const isFortOrWillPartialEffect =
    (resolvedSaveType === 'fort' || resolvedSaveType === 'will') && (saveEffect === 'half' || saveEffect === 'partial');
  const hasMettle =
    params.hasMettle ?? (isFortOrWillPartialEffect ? actorHasDeclarativeMettle(runningState, params.entityId) : false);

  let effectiveForcedNaturalRoll = params.forcedNaturalRoll;
  let preSubSkillTotal: number | undefined;
  if (effectiveForcedNaturalRoll === undefined) {
    const preSub = tryConsumePreRollSubstitution({
      state: runningState,
      entityId: params.entityId,
      rollKind: 'save',
      saveType: resolvedSaveType,
      ...(effectiveEffectTags !== undefined ? { effectTags: effectiveEffectTags } : {})
    });
    runningState = preSub.state;
    if (preSub.substituted && preSub.substitutedTotal !== undefined) {
      preSubSkillTotal = preSub.substitutedTotal;
      effectiveForcedNaturalRoll = preSub.substitutedValue;
    } else if (preSub.substituted && preSub.substitutedValue !== undefined) {
      effectiveForcedNaturalRoll = preSub.substitutedValue;
    }
  }

  let rawInitial = resolveSavingThrow({
    saveType: resolvedSaveType,
    baseSave: effectiveSaveModifier,
    abilityModifier: 0,
    dc: params.dc,
    isReflexHalfDamageEffect,
    ...(resolvedEvasionTier !== undefined ? { evasionTier: resolvedEvasionTier } : {}),
    isFortOrWillPartialEffect,
    hasMettle,
    ...(effectiveForcedNaturalRoll !== undefined ? { forcedNaturalRoll: effectiveForcedNaturalRoll } : {})
  });
  if (preSubSkillTotal !== undefined) {
    const skillSuccess = preSubSkillTotal >= params.dc;
    rawInitial = {
      ...rawInitial,
      total: preSubSkillTotal,
      success: skillSuccess,
      damageMultiplier:
        skillSuccess && ((isReflexHalfDamageEffect && resolvedEvasionTier !== undefined) || hasMettle)
          ? 0
          : skillSuccess && (isReflexHalfDamageEffect || isFortOrWillPartialEffect)
            ? 0.5
            : 1
    };
  }

  if (effectiveForcedNaturalRoll === undefined) {
    const postSub = tryApplyPostRollSubstitution({
      state: runningState,
      entityId: params.entityId,
      rollKind: 'save',
      saveType: resolvedSaveType,
      ...(effectiveEffectTags !== undefined ? { effectTags: effectiveEffectTags } : {}),
      initialNaturalRoll: rawInitial.naturalRoll
    });
    runningState = postSub.state;
    if (postSub.substituted) {
      rawInitial = resolveSavingThrow({
        saveType: resolvedSaveType,
        baseSave: effectiveSaveModifier,
        abilityModifier: 0,
        dc: params.dc,
        isReflexHalfDamageEffect,
        ...(resolvedEvasionTier !== undefined ? { evasionTier: resolvedEvasionTier } : {}),
        isFortOrWillPartialEffect,
        hasMettle,
        forcedNaturalRoll: postSub.naturalRoll
      });
    }
  }

  // Generic status-borne save replacement (e.g. Bard Countersong Perform check replacing a sonic/language-dependent save).
  let bestReplacementRoll: number | undefined;
  if (effectiveEffectTags && effectiveEffectTags.length > 0) {
    const statuses = getComponent(runningState, params.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const activeEffects = statuses?.activeEffects ?? [];
    if (activeEffects.length > 0) {
      const suspended = collectSuspendedStatusSets(activeEffects);
      for (const eff of activeEffects) {
        if (eff.saveReplacementRoll === undefined) continue;
        const def = runningState.campaign.status[eff.baseStatusId ?? eff.effectId];
        if (isStatusEffectSuspended(eff, def, suspended)) continue;
        const allowedTags = eff.saveReplacementEffectTagsAny;
        const matchesTag =
          !allowedTags || allowedTags.length === 0 || allowedTags.some((t) => effectiveEffectTags.includes(t));
        if (!matchesTag) continue;
        if (bestReplacementRoll === undefined || eff.saveReplacementRoll > bestReplacementRoll) {
          bestReplacementRoll = eff.saveReplacementRoll;
        }
      }
    }
  }

  const counterReplaceTotal = reactionRes.replacementSaveTotal;
  const counterReplaceNat = reactionRes.replacementSaveNaturalRoll ?? rawInitial.naturalRoll;
  const counterAllowNat1Fail = reactionRes.replacementAllowAutoFailOnOne !== false;
  const hasCounterReplacement = counterReplaceTotal !== undefined;
  const counterSuccess =
    hasCounterReplacement &&
    (counterAllowNat1Fail && counterReplaceNat === 1 ? false : counterReplaceTotal >= params.dc);

  const counterBaseline = hasCounterReplacement
    ? {
        ...rawInitial,
        naturalRoll: counterReplaceNat,
        total: counterReplaceTotal,
        success: counterSuccess,
        damageMultiplier: counterSuccess
          ? isReflexHalfDamageEffect
            ? resolvedEvasionTier === 'evasion' || resolvedEvasionTier === 'improved_evasion'
              ? (0 as const)
              : (0.5 as const)
            : isFortOrWillPartialEffect
              ? hasMettle
                ? (0 as const)
                : (0.5 as const)
              : (0 as const)
          : isReflexHalfDamageEffect && resolvedEvasionTier === 'improved_evasion'
            ? (0.5 as const)
            : (1 as const)
      }
    : rawInitial;

  const useReplacement = bestReplacementRoll !== undefined && bestReplacementRoll > counterBaseline.total;
  const replacedSuccess = useReplacement ? bestReplacementRoll! >= params.dc : counterBaseline.success;
  let replacedDamageMultiplier: 0 | 0.5 | 1 = counterBaseline.damageMultiplier;
  if (useReplacement && replacedSuccess) {
    if (isReflexHalfDamageEffect) {
      replacedDamageMultiplier =
        resolvedEvasionTier === 'evasion' || resolvedEvasionTier === 'improved_evasion' ? 0 : 0.5;
    } else if (isFortOrWillPartialEffect) {
      replacedDamageMultiplier = hasMettle ? 0 : 0.5;
    } else {
      replacedDamageMultiplier = 0;
    }
  }

  const initial = useReplacement
    ? {
        ...counterBaseline,
        total: bestReplacementRoll!,
        success: replacedSuccess,
        damageMultiplier: replacedDamageMultiplier
      }
    : counterBaseline;

  let rerollDamageMultiplier: 0 | 0.5 | 1 | undefined;
  const rerollRes = tryExecuteDeclarativeRollReroll({
    state: runningState,
    entityId: params.entityId,
    rollKind: 'save',
    initialNaturalRoll: initial.naturalRoll,
    initialTotal: initial.total,
    succeeded: initial.success,
    saveType: resolvedSaveType,
    ...(effectiveEffectTags !== undefined ? { effectTags: effectiveEffectTags } : {}),
    ...(params.allowReroll !== undefined ? { allowReroll: params.allowReroll } : {}),
    rollLabel: `${resolvedSaveType.toUpperCase()} save vs DC ${params.dc}`,
    rerollFn: (bonusDelta) => {
      const retry = resolveSavingThrow({
        saveType: resolvedSaveType,
        baseSave: effectiveSaveModifier + bonusDelta,
        abilityModifier: 0,
        dc: params.dc,
        isReflexHalfDamageEffect,
        ...(resolvedEvasionTier !== undefined ? { evasionTier: resolvedEvasionTier } : {}),
        isFortOrWillPartialEffect,
        hasMettle
      });
      rerollDamageMultiplier = retry.damageMultiplier;
      return {
        naturalRoll: retry.naturalRoll,
        total: retry.total,
        succeeded: retry.success
      };
    }
  });

  const zeroOnSuccessfulRefHalf =
    isReflexHalfDamageEffect && effectiveEffectTags !== undefined && effectiveEffectTags.length > 0
      ? doesActorZeroDamageOnSuccessfulRefHalf(runningState, params.entityId, effectiveEffectTags)
      : false;

  if (!rerollRes.rerolled) {
    const withRetry = !initial.success ? maybeScheduleNextRoundSaveRetry(runningState, params) : runningState;
    const effectiveDamageMultiplier: 0 | 0.5 | 1 =
      initial.success && zeroOnSuccessfulRefHalf ? 0 : initial.damageMultiplier;
    return {
      state: withRetry,
      success: initial.success,
      naturalRoll: initial.naturalRoll,
      total: initial.total,
      damageMultiplier: effectiveDamageMultiplier
    };
  }

  const keptInitial = rerollRes.total === initial.total && rerollRes.naturalRoll === initial.naturalRoll;
  const rawFinalDamageMultiplier = keptInitial
    ? initial.damageMultiplier
    : (rerollDamageMultiplier ?? initial.damageMultiplier);
  const finalDamageMultiplier: 0 | 0.5 | 1 =
    rerollRes.succeeded && zeroOnSuccessfulRefHalf ? 0 : rawFinalDamageMultiplier;
  const nextState = !rerollRes.succeeded ? maybeScheduleNextRoundSaveRetry(rerollRes.state, params) : rerollRes.state;

  return {
    state: nextState,
    success: rerollRes.succeeded,
    naturalRoll: rerollRes.naturalRoll,
    total: rerollRes.total,
    damageMultiplier: finalDamageMultiplier,
    ...(rerollRes.rerolledByFeatureName !== undefined ? { rerolledByFeatureName: rerollRes.rerolledByFeatureName } : {})
  };
}

function maybeScheduleNextRoundSaveRetry(state: GameState, params: ActorSavingThrowParams): GameState {
  if (!params.effectId || !params.effectTags || params.effectTags.length === 0) return state;
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return state;
  const dndData = getDnD35EntityData(state, params.entityId);
  const suppressed = dndData.suppressedBundleIds ?? [];

  const matchesRequiredTags = (requiredTagsAny: ReadonlyArray<string>): boolean =>
    requiredTagsAny.some((tag) => params.effectTags!.includes(tag) || params.effectId === tag);

  const scheduleRetry = (grantedById: string): GameState =>
    setDnD35EntityData(state, params.entityId, {
      ...dndData,
      pendingSaveRetry: {
        effectId: params.effectId!,
        dc: params.dc,
        saveType: params.saveType,
        grantedByFeatId: grantedById,
        ...(params.sourceEntityId !== undefined ? { sourceEntityId: params.sourceEntityId } : {}),
        ...(params.effectTags && params.effectTags.length > 0 ? { effectTags: params.effectTags } : {})
      }
    });

  if (sysContent.feats) {
    for (const rawFeatId of dndData.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
      const retrySpec = featDef?.nextRoundSaveRetry;
      if (!featDef || !retrySpec) continue;
      if (
        suppressed.includes(rawFeatId) ||
        suppressed.includes(featDef.id) ||
        (featDef.invariantProfile && suppressed.includes(featDef.invariantProfile.trackId))
      ) {
        continue;
      }
      if (!matchesRequiredTags(retrySpec.requiredTagsAny)) continue;
      return scheduleRetry(featDef.id);
    }
  }

  if (sysContent.classes) {
    const statusComp = getComponent(state, params.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const statusTags: string[] = [];
    for (const eff of statusComp?.activeEffects ?? []) {
      if (eff.grantedTags) {
        statusTags.push(...eff.grantedTags);
      }
    }
    const hasActiveBoundVestige = (dndData.boundVestiges ?? []).some((b) => b.expiresAtTurn > (state.globalTurn ?? 0));
    const preClassTags = hasActiveBoundVestige ? [DND35E_PACT_KEY.TagBoundVestige] : [];
    const projectedTags = projectDnD35ActorSemanticTags(
      dndData,
      preClassTags,
      undefined,
      sysContent.classes,
      sysContent.skills,
      sysContent.domains,
      sysContent.feats
    );
    const activeSelfTags = Array.from(new Set([...projectedTags, ...statusTags]));

    const selectedFeatIds = dndData.feats ?? [];
    for (const track of dndData.tracks) {
      const classDef = sysContent.classes[track.trackId];
      if (!classDef?.featureDetails || suppressed.includes(track.trackId)) continue;
      const levelFeatures = collectClassFeaturesUpToLevel(classDef, track.levels, dndData.selectedAcfs ?? []);
      const candidateFeatures =
        selectedFeatIds.length > 0
          ? Array.from(
              new Set([...levelFeatures, ...selectedFeatIds.filter((id) => classDef.featureDetails[id] !== undefined)])
            )
          : levelFeatures;
      for (const fId of candidateFeatures) {
        const detail = classDef.featureDetails[fId];
        const retrySpec = detail?.nextRoundSaveRetry;
        if (!detail || !retrySpec) continue;
        if (suppressed.includes(fId) || suppressed.includes(`${track.trackId}:${fId}`)) continue;
        if (!isActivationConditionMet(detail.activationCondition, activeSelfTags)) continue;
        if (!matchesRequiredTags(retrySpec.requiredTagsAny)) continue;
        return scheduleRetry(detail.id);
      }
    }
  }
  return state;
}

/**
 * Resolves any pending 1-round delayed save retry (e.g. Lliira's Blessing vs paralysis/hold/entangle)
 * when `entityId`'s next turn starts, clearing the afflicted condition on success.
 */
export function processPendingSaveRetryOnTurnStart(
  state: GameState,
  entityId: EntityId,
  options?: {
    readonly forcedNaturalRoll?: number | undefined;
    readonly liveSaveTotals?: Readonly<Record<SaveType, number>> | undefined;
  }
): GameState {
  const dndData = getDnD35EntityData(state, entityId);
  const pending = dndData.pendingSaveRetry;
  if (!pending) return state;

  const { pendingSaveRetry: _cleared, ...withoutPending } = dndData;
  let nextState = setDnD35EntityData(state, entityId, withoutPending);

  const sysContent = getDnD35SystemContent(nextState.campaign);
  let featName = sysContent?.feats?.[pending.grantedByFeatId]?.name;
  if (!featName && sysContent?.classes) {
    for (const track of dndData.tracks) {
      const detailName = sysContent.classes[track.trackId]?.featureDetails?.[pending.grantedByFeatId]?.name;
      if (detailName) {
        featName = detailName;
        break;
      }
    }
  }
  featName = featName ?? pending.grantedByFeatId;
  let effectiveSaveMod: number;
  if (options?.liveSaveTotals !== undefined) {
    effectiveSaveMod = options.liveSaveTotals[pending.saveType];
  } else {
    const chassis = aggregateProgressionChassis(dndData.tracks, 0);
    const abId = pending.saveType === 'fort' ? 'con' : pending.saveType === 'ref' ? 'dex' : 'wis';
    const abMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores[abId]));
    // Preserve tag projection consistency when invoked directly without pre-evaluated DAG totals.
    void projectDnD35ActorSemanticTags(
      dndData,
      [],
      undefined,
      sysContent?.classes,
      sysContent?.skills,
      sysContent?.domains,
      sysContent?.feats
    );
    effectiveSaveMod = chassis.baseSaves[pending.saveType] + abMod;
  }

  const res = resolveActorSavingThrow({
    state: nextState,
    entityId,
    saveType: pending.saveType,
    saveModifier: effectiveSaveMod,
    dc: pending.dc,
    saveEffect: 'negates',
    allowReroll: false,
    ...(options?.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: options.forcedNaturalRoll } : {})
  });
  nextState = res.state;
  const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);

  if (res.success) {
    const statuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const removedConditions = new Set<string>([pending.effectId]);
    const removedSourcePaths: string[] = [];
    if (statuses) {
      const keptEffects = [];
      for (const eff of statuses.activeEffects) {
        const matchesPending =
          eff.effectId === pending.effectId ||
          eff.effectId === `spell:${pending.effectId}` ||
          eff.linkedConditionId === pending.effectId;
        if (matchesPending) {
          if (eff.linkedConditionId) {
            removedConditions.add(eff.linkedConditionId);
          }
          if (eff.sourcePath) {
            removedSourcePaths.push(eff.sourcePath);
          }
        } else {
          keptEffects.push(eff);
        }
      }
      if (keptEffects.length === 0) {
        nextState = removeComponent(nextState, entityId, ComponentType.StatusEffects);
      } else {
        nextState = addComponent(nextState, entityId, { ...statuses, activeEffects: keptEffects });
      }
    }
    const latestDnd = getDnD35EntityData(nextState, entityId);
    let nextMods = latestDnd.statModifiers ?? [];
    let modsChanged = false;
    for (const sourcePath of removedSourcePaths) {
      const revoked = revokeModifiersByPathPrefix(nextMods, sourcePath);
      if (revoked.length !== nextMods.length) {
        nextMods = revoked;
        modsChanged = true;
      }
    }
    const nextConditions = latestDnd.conditions.filter((c) => !removedConditions.has(c));
    if (modsChanged || nextConditions.length !== latestDnd.conditions.length) {
      nextState = setDnD35EntityData(nextState, entityId, {
        ...latestDnd,
        conditions: nextConditions,
        statModifiers: nextMods
      });
    }
    nextState = addMessage(
      nextState,
      `${featName}: ${actorName} succeeds on next-round retry save (${res.total} vs DC ${pending.dc}) and breaks free of ${pending.effectId}!`,
      MessageLogCategory.CombatHit
    );
  } else {
    nextState = addMessage(
      nextState,
      `${featName}: ${actorName} fails next-round retry save (${res.total} vs DC ${pending.dc}).`,
      MessageLogCategory.CombatMiss
    );
  }

  return nextState;
}
