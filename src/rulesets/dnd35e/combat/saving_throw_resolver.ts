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
import { ComponentType, type StatusEffectsComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { DND35E_RULE_KEY, DND35E_VECTOR_TAG } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { projectDnD35ActorSemanticTags } from '../semantic_tags.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { SaveType, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveSavingThrow } from './damage_vitality.ts';
import { evaluateSaveImmediateReaction } from './immediate_reactions.ts';
import { consumeArmedDeclaredRollBonus, tryExecuteDeclarativeRollReroll } from './roll_intervention.ts';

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

const DELIVERY_VECTOR_TAG_MAP: Readonly<Record<NonNullable<ActorSavingThrowParams['deliveryVector']>, string>> = {
  ingested: DND35E_VECTOR_TAG.Ingested,
  inhaled: DND35E_VECTOR_TAG.Inhaled,
  injury: DND35E_VECTOR_TAG.Injury,
  contact: DND35E_VECTOR_TAG.Contact
};

function computeMarginalConditionalSaveBonus(
  state: GameState,
  entityId: EntityId,
  saveType: SaveType,
  effectiveEffectTags: ReadonlyArray<string>
): number {
  if (effectiveEffectTags.length === 0) return 0;
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, entityId);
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
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const condMods: StatModifier[] = [];
  const seen = new Set<string>();
  const pushCondMod = (m: StatModifier): void => {
    if (m.targetStat !== 'saves' && m.targetStat !== saveType) return;
    if (!m.condition?.effectTagsAny?.length) return;
    const key = `${m.sourcePath ?? m.sourceId}|${m.targetStat}|${m.value}|${m.bonusType}`;
    if (seen.has(key)) return;
    seen.add(key);
    condMods.push(m);
  };

  const compiledPaths = (dndData.statModifiers ?? [])
    .map((m) => m.sourcePath ?? m.sourceId ?? '')
    .filter((s) => s.length > 0);
  for (const m of dndData.statModifiers ?? []) pushCondMod(m);
  if (sysContent) {
    for (const rawFeat of dndData.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeat);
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
      for (const m of [...(featDef.modifiers ?? []), ...(featDef.effectBundle?.modifiers ?? [])]) {
        pushCondMod({
          targetStat: m.target as StatModifier['targetStat'],
          value: m.value,
          bonusType: m.type,
          sourceId: `${featDef.id}:${m.id}`,
          sourcePath: `feat:${featDef.id}/${m.id}`,
          origin: 'ex',
          ...(m.condition !== undefined ? { condition: m.condition } : {})
        });
      }
    }
  }
  if (condMods.length === 0) return 0;
  const baseline = resolveTypedModifiers(condMods, { selfTags });
  const withTags = resolveTypedModifiers(condMods, { selfTags, effectTags: effectiveEffectTags });
  return withTags - baseline;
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
  const marginalConditionalBonus =
    effectiveEffectTags && params.conditionalEffectModsAlreadyApplied !== true
      ? computeMarginalConditionalSaveBonus(params.state, params.entityId, params.saveType, effectiveEffectTags)
      : 0;
  const baseSaveWithConditionals = params.saveModifier + marginalConditionalBonus;

  const reactionRes =
    params.skipReactionPrompts === true
      ? { state: params.state, saveBonus: 0, promptedForReaction: false }
      : evaluateSaveImmediateReaction(params.state, params.entityId, params.saveType, {
          dc: params.dc,
          saveModifier: baseSaveWithConditionals,
          ...(params.saveEffect !== undefined ? { saveEffect: params.saveEffect } : {}),
          ...(params.effectId !== undefined ? { effectId: params.effectId } : {}),
          ...(effectiveEffectTags !== undefined ? { effectTags: effectiveEffectTags } : {}),
          ...(params.sourceEntityId !== undefined ? { sourceEntityId: params.sourceEntityId } : {}),
          ...(params.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: params.forcedNaturalRoll } : {}),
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
  const isReflexHalfDamageEffect = params.saveType === 'ref' && (saveEffect === 'half' || saveEffect === 'partial');
  const isFortOrWillPartialEffect =
    (params.saveType === 'fort' || params.saveType === 'will') && (saveEffect === 'half' || saveEffect === 'partial');
  const hasMettle =
    params.hasMettle ?? (isFortOrWillPartialEffect ? actorHasDeclarativeMettle(runningState, params.entityId) : false);

  const initial = resolveSavingThrow({
    saveType: params.saveType,
    baseSave: effectiveSaveModifier,
    abilityModifier: 0,
    dc: params.dc,
    isReflexHalfDamageEffect,
    ...(params.evasionTier !== undefined ? { evasionTier: params.evasionTier } : {}),
    isFortOrWillPartialEffect,
    hasMettle,
    ...(params.forcedNaturalRoll !== undefined ? { forcedNaturalRoll: params.forcedNaturalRoll } : {})
  });

  let rerollDamageMultiplier: 0 | 0.5 | 1 | undefined;
  const rerollRes = tryExecuteDeclarativeRollReroll({
    state: runningState,
    entityId: params.entityId,
    rollKind: 'save',
    initialNaturalRoll: initial.naturalRoll,
    initialTotal: initial.total,
    succeeded: initial.success,
    saveType: params.saveType,
    ...(effectiveEffectTags !== undefined ? { effectTags: effectiveEffectTags } : {}),
    ...(params.allowReroll !== undefined ? { allowReroll: params.allowReroll } : {}),
    rollLabel: `${params.saveType.toUpperCase()} save vs DC ${params.dc}`,
    rerollFn: (bonusDelta) => {
      const retry = resolveSavingThrow({
        saveType: params.saveType,
        baseSave: effectiveSaveModifier + bonusDelta,
        abilityModifier: 0,
        dc: params.dc,
        isReflexHalfDamageEffect,
        ...(params.evasionTier !== undefined ? { evasionTier: params.evasionTier } : {}),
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

  if (!rerollRes.rerolled) {
    const withRetry = !initial.success ? maybeScheduleNextRoundSaveRetry(runningState, params) : runningState;
    return {
      state: withRetry,
      success: initial.success,
      naturalRoll: initial.naturalRoll,
      total: initial.total,
      damageMultiplier: initial.damageMultiplier
    };
  }

  const keptInitial = rerollRes.total === initial.total && rerollRes.naturalRoll === initial.naturalRoll;
  const finalDamageMultiplier = keptInitial
    ? initial.damageMultiplier
    : (rerollDamageMultiplier ?? initial.damageMultiplier);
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
  if (!sysContent?.feats) return state;
  const dndData = getDnD35EntityData(state, params.entityId);
  const suppressed = dndData.suppressedBundleIds ?? [];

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
    const matchesEffect = retrySpec.requiredTagsAny.some(
      (tag) => params.effectTags!.includes(tag) || params.effectId === tag
    );
    if (!matchesEffect) continue;

    return setDnD35EntityData(state, params.entityId, {
      ...dndData,
      pendingSaveRetry: {
        effectId: params.effectId,
        dc: params.dc,
        saveType: params.saveType,
        grantedByFeatId: featDef.id,
        ...(params.sourceEntityId !== undefined ? { sourceEntityId: params.sourceEntityId } : {}),
        ...(params.effectTags && params.effectTags.length > 0 ? { effectTags: params.effectTags } : {})
      }
    });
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
  const featName = sysContent?.feats?.[pending.grantedByFeatId]?.name ?? pending.grantedByFeatId;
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
