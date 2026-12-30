/**
 * @file Tier 2 Unified Capability Effect Bridge (`capability_effect_bridge.ts`).
 * Single shared bridge allowing Spells, SLAs, Psionic Powers/PLAs, Martial Maneuvers
 * (Strikes, Boosts, Counters), Shadow Mysteries, and Truename Utterances to share ONE
 * effect-application pipeline (`applyResolvedSpellEffectsToTarget` + `executeAoESavePayloadLoop`).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { ComponentType, type PositionComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { executeAoESavePayloadLoop, resolveTargetEvasionTier } from '../combat/aoe_save_payload_engine.ts';
import { resolveManeuverSaveAbilityMod, resolveManeuverStatBonus } from '../combat/maneuver_initiation_helpers.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import type { MetamagicSpellModifiers } from '../magic/metamagic_dispel.ts';
import { executePlanarTransitEffect } from '../magic/planar_transit_resolver.ts';
import { applyResolvedSpellEffectsToTarget } from '../magic/spell_cast_effects.ts';
import { isPlacementOrFieldUnit } from '../magic/spell_cast_helpers.ts';
import { EXTEND_METAMAGIC_DURATION_MULTIPLIER, parseSpellDurationTurns } from '../magic/spell_duration.ts';
import { evaluateSpellScalingRule } from '../magic/spell_effects.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import type { CapabilityClassification, SaveType, StatModifier } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type ContentSourceOrigin,
  type DnD35DamageType,
  type DnD35EffectBundle,
  type DnD35ManeuverCounterProfile,
  type DnD35ManeuverDefinition,
  type DnD35SpellDefinition,
  type DnD35SpellEffectUnit,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Minimal capability descriptor mapped into a canonical `DnD35SpellDefinition` by `buildSyntheticCapabilitySpell`. */
export interface UnifiedCapabilitySpellDescriptor {
  readonly id: string;
  readonly name: string;
  readonly sourceOrigin?: ContentSourceOrigin | undefined;
  readonly description?: string | undefined;
  readonly level: number;
  readonly school: string;
  readonly descriptors?: ReadonlyArray<string> | undefined;
  readonly classification: CapabilityClassification;
  readonly actionCost: DnD35SpellDefinition['castingTime'] | 'move' | 'free' | 'none';
  readonly rangeType?:
    'personal' | 'touch' | 'close' | 'medium' | 'long' | 'fixed' | 'fixed_ft' | 'unlimited' | undefined;
  readonly duration?: string | undefined;
  readonly allowsResistance?: boolean | undefined;
  readonly saveType?: SaveType | 'none' | undefined;
  readonly saveEffect?: 'negates' | 'half' | 'partial' | 'disbelief' | 'harmless' | 'none' | undefined;
  readonly aoeShape?: DnD35SpellDefinition['aoeShape'] | 'burst_self' | undefined;
  readonly aoeRadiusFt?: number | undefined;
  readonly damageDice?: string | undefined;
  readonly damageType?: DnD35DamageType | undefined;
  readonly effectBundle?: DnD35EffectBundle | undefined;
  readonly effectUnits?: ReadonlyArray<DnD35SpellEffectUnit> | undefined;
  readonly tags?: ReadonlyArray<string> | undefined;
}

/**
 * Adapts any D&D 3.5e capability descriptor (Psionic Power, PLA, Martial Maneuver, Shadow Mystery,
 * Truename Utterance, or Pool Ability) into a canonical `DnD35SpellDefinition`.
 */
export function buildSyntheticCapabilitySpell(descriptor: UnifiedCapabilitySpellDescriptor): DnD35SpellDefinition {
  const normalizedCastingTime: DnD35SpellDefinition['castingTime'] =
    descriptor.actionCost === 'move'
      ? 'standard'
      : descriptor.actionCost === 'free' || descriptor.actionCost === 'none'
        ? 'swift'
        : descriptor.actionCost;
  const normalizedRange: DnD35SpellDefinition['range'] =
    descriptor.rangeType === 'fixed_ft' ? 'fixed' : (descriptor.rangeType ?? 'close');
  const normalizedShape: DnD35SpellDefinition['aoeShape'] =
    descriptor.aoeShape === 'burst_self' ? 'burst' : (descriptor.aoeShape ?? 'single');

  return {
    id: descriptor.id,
    name: descriptor.name,
    sourceOrigin: descriptor.sourceOrigin ?? 'non_srd',
    description: descriptor.description ?? descriptor.name,
    level: Math.max(0, Math.min(9, descriptor.level)),
    levelByClass: {},
    levelByDomain: {},
    levelByAccessTag: {},
    school: descriptor.school,
    descriptors: [...(descriptor.descriptors ?? [])],
    classification: descriptor.classification,
    castingTime: normalizedCastingTime,
    range: normalizedRange,
    duration: descriptor.duration ?? 'instantaneous',
    components: {
      verbal: false,
      somatic: false,
      material: false,
      focus: false,
      divineFocus: false,
      xpCost: 0,
      sacrifice: false,
      corrupt: false,
      casterCosts: []
    },
    allowsSpellResistance: descriptor.allowsResistance ?? false,
    ...(descriptor.saveType !== undefined
      ? { savingThrow: { saveType: descriptor.saveType, effect: descriptor.saveEffect ?? 'negates' } }
      : {}),
    aoeShape: normalizedShape,
    aoeRadiusFt: descriptor.aoeRadiusFt ?? 0,
    ...(descriptor.damageDice !== undefined ? { damageDice: descriptor.damageDice } : {}),
    ...(descriptor.damageType !== undefined ? { damageType: descriptor.damageType } : {}),
    ...(descriptor.effectBundle !== undefined ? { effectBundle: descriptor.effectBundle } : {}),
    effectUnits: [...(descriptor.effectUnits ?? [])],
    tags: [...(descriptor.tags ?? [])]
  };
}

/** Optional AoE save+damage configuration routed through `executeAoESavePayloadLoop`. */
export interface UnifiedCapabilityAoESavePayload {
  readonly damageDice: string;
  readonly damageTypes: ReadonlyArray<string>;
  readonly damageTags: ReadonlyArray<string>;
  readonly saveType?: SaveType | undefined;
  readonly saveEffect: 'negates' | 'half' | 'partial' | 'disbelief' | 'none';
  readonly saveDc: number;
  readonly checkAntimagicCone?: boolean | undefined;
  readonly excludedTargetTagsAny?: ReadonlyArray<string> | undefined;
  readonly immunityTokens?: ReadonlyArray<string> | undefined;
  readonly forcedSaveRoll?: number | undefined;
}

/** Parameters for `executeUnifiedCapabilityEffects`. */
export interface ExecuteUnifiedCapabilityEffectsParams {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly casterLevel: number;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly targetIds: ReadonlyArray<EntityId>;
  readonly descriptor: UnifiedCapabilitySpellDescriptor;
  readonly castId: string;
  readonly effectiveSaveDc: number;
  readonly casterAbilityMod: number;
  readonly totalBab: number;
  readonly sourcePathOverride?: string | undefined;
  readonly statusIdOverride?: string | undefined;
  readonly metamagic?: MetamagicSpellModifiers | undefined;
  readonly casterStatModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly casterSelfTags?: ReadonlyArray<string> | undefined;
  readonly saveResultByTargetId?: Readonly<Record<string, Readonly<Record<string, boolean>>>> | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly aoeSavePayload?: UnifiedCapabilityAoESavePayload | undefined;
  readonly sysContent?: DnD35SystemContent | undefined;
}

function executeCapabilityPlanarTransitUnit(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetId: EntityId;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly synthSpell: DnD35SpellDefinition;
  readonly unit: Extract<DnD35SpellEffectUnit, { readonly type: 'planar_transit' }>;
  readonly casterLevel: number;
  readonly castId: string;
  readonly metamagic: MetamagicSpellModifiers;
  readonly sourcePathOverride?: string | undefined;
  readonly statusIdOverride?: string | undefined;
}): { readonly state: GameState; readonly success: boolean } {
  const extend = params.metamagic.extend === true;
  const baseRounds = params.unit.durationRoundsScaling
    ? evaluateSpellScalingRule(params.unit.durationRoundsScaling, params.casterLevel)
    : parseSpellDurationTurns(params.synthSpell.duration, params.casterLevel, { extend: false }).durationTurns;
  return executePlanarTransitEffect({
    state: params.state,
    casterId: params.casterId,
    targetId: params.targetId,
    targetPos: params.targetPos,
    effectId: params.statusIdOverride ?? `spell:${params.synthSpell.id}`,
    effectName: params.synthSpell.name,
    descriptor: {
      transitKind: params.unit.transitKind,
      endsCasterTurnAfterTransit: params.unit.endsCasterTurnAfterTransit,
      createSilverCord: params.unit.transitKind === 'astral_projection',
      gestationDays: 0,
      linkedWillingMaxTargets: 0,
      ...(params.unit.maxRangeFt !== undefined ? { maxRangeFt: params.unit.maxRangeFt } : {})
    },
    casterOrManifesterLevel: params.casterLevel,
    sourcePath: params.sourcePathOverride ?? `spell:${params.synthSpell.id}:${params.castId}`,
    durationRoundsOverride: Math.max(1, baseRounds * (extend ? EXTEND_METAMAGIC_DURATION_MULTIPLIER : 1))
  });
}

/**
 * Executes declarative `effectUnits`, `effectBundle`, and optional AoE save payloads for any
 * capability through `applyResolvedSpellEffectsToTarget` and `executeAoESavePayloadLoop`.
 */
export function executeUnifiedCapabilityEffects(params: ExecuteUnifiedCapabilityEffectsParams): {
  readonly state: GameState;
  readonly affectedTargetIds: ReadonlyArray<EntityId>;
  readonly success: boolean;
} {
  const synthSpell = buildSyntheticCapabilitySpell(params.descriptor);
  const placementUnits = synthSpell.effectUnits.filter(isPlacementOrFieldUnit);
  const targetUnits = synthSpell.effectUnits.filter((u) => !isPlacementOrFieldUnit(u));
  const placementTransitUnits = placementUnits.filter(
    (u): u is Extract<DnD35SpellEffectUnit, { readonly type: 'planar_transit' }> => u.type === 'planar_transit'
  );
  const nonTransitPlacementUnits = placementUnits.filter((u) => u.type !== 'planar_transit');
  const targetTransitUnits = targetUnits.filter(
    (u): u is Extract<DnD35SpellEffectUnit, { readonly type: 'planar_transit' }> => u.type === 'planar_transit'
  );
  const nonTransitTargetUnits = targetUnits.filter((u) => u.type !== 'planar_transit');
  const metamagic: MetamagicSpellModifiers = params.metamagic ?? {};
  const sharedOpts = {
    casterId: params.casterId,
    targetPos: params.targetPos,
    spell: synthSpell,
    casterLevel: params.casterLevel,
    castId: params.castId,
    metamagic,
    effectiveSaveDc: params.effectiveSaveDc,
    casterAbilityMod: params.casterAbilityMod,
    totalBab: params.totalBab,
    sysContent: params.sysContent,
    ...(params.sourcePathOverride !== undefined ? { sourcePathOverride: params.sourcePathOverride } : {}),
    ...(params.statusIdOverride !== undefined ? { statusIdOverride: params.statusIdOverride } : {}),
    ...(params.casterStatModifiers !== undefined ? { casterStatModifiers: params.casterStatModifiers } : {}),
    ...(params.casterSelfTags !== undefined ? { casterSelfTags: params.casterSelfTags } : {})
  };
  let runningState = params.state;
  let transitFailed = false;

  if (nonTransitPlacementUnits.length > 0) {
    runningState = applyResolvedSpellEffectsToTarget({
      ...sharedOpts,
      state: runningState,
      targetId: params.casterId,
      units: nonTransitPlacementUnits,
      saveResultByUnitId: {}
    });
  }

  for (const transitUnit of placementTransitUnits) {
    const transitRes = executeCapabilityPlanarTransitUnit({
      state: runningState,
      casterId: params.casterId,
      targetId: params.casterId,
      targetPos: params.targetPos,
      synthSpell,
      unit: transitUnit,
      casterLevel: params.casterLevel,
      castId: params.castId,
      metamagic,
      sourcePathOverride: params.sourcePathOverride,
      statusIdOverride: params.statusIdOverride
    });
    runningState = transitRes.state;
    if (!transitRes.success) {
      transitFailed = true;
    }
  }

  let affectedTargetIds: ReadonlyArray<EntityId> = [];
  let aoeSavedSet: ReadonlySet<EntityId> = new Set();
  if (params.aoeSavePayload !== undefined) {
    const payload = params.aoeSavePayload;
    const casterName = resolveEntityDisplayName(runningState, params.casterId, 'Initiator');
    const aoeRes = executeAoESavePayloadLoop({
      state: runningState,
      attackerId: params.casterId,
      attackerName: casterName,
      effectName: params.descriptor.name,
      effectId: params.descriptor.id,
      targetIds: params.targetIds,
      effectTags: payload.damageTags,
      ...(params.casterSelfTags !== undefined ? { attackerSelfTags: params.casterSelfTags } : {}),
      checkAntimagicCone: payload.checkAntimagicCone ?? isOriginSuppressedByAntimagic(synthSpell.classification),
      ...(payload.excludedTargetTagsAny !== undefined ? { excludedTargetTagsAny: payload.excludedTargetTagsAny } : {}),
      ...(payload.immunityTokens !== undefined ? { immunityTokens: payload.immunityTokens } : {}),
      ...(payload.saveType !== undefined ? { saveType: payload.saveType } : {}),
      saveDc: payload.saveDc,
      saveEffect: payload.saveEffect,
      ...(payload.forcedSaveRoll !== undefined ? { forcedSaveRoll: payload.forcedSaveRoll } : {}),
      damagePayload: {
        rollBaseDamage: (): number => Math.max(0, evaluateDiceExpression(payload.damageDice).total),
        damageTypes: payload.damageTypes,
        damageTags: payload.damageTags,
        logOnDamage: (targetName, amount, types, saveSucceeded): string =>
          `${casterName}'s ${params.descriptor.name} hits ${targetName} for ${amount} ${types.join('/')} damage${saveSucceeded ? ' (save for half)' : ''}.`,
        logOnEvaded: (targetName): string => `${targetName} evades ${casterName}'s ${params.descriptor.name}!`
      },
      immuneLogCategory: MessageLogCategory.CombatMiss
    });
    runningState = aoeRes.state;
    affectedTargetIds = aoeRes.affectedTargetIds;
    aoeSavedSet = new Set(aoeRes.savedTargetIds);
  }

  if (targetUnits.length > 0 || synthSpell.effectBundle !== undefined) {
    const unitTargets = params.aoeSavePayload !== undefined ? affectedTargetIds : params.targetIds;
    const appliedIds: EntityId[] = [...affectedTargetIds];
    const shouldRollDirectSaves =
      params.aoeSavePayload === undefined &&
      params.descriptor.saveType !== undefined &&
      params.descriptor.saveType !== 'none' &&
      params.descriptor.saveEffect !== 'harmless' &&
      params.descriptor.saveEffect !== 'none';
    const effectTags = params.descriptor.tags ?? [];

    for (const targetId of unitTargets) {
      const explicitSaveMap = params.saveResultByTargetId?.[String(targetId)];
      let resolvedSaveMap: Record<string, boolean> = explicitSaveMap ? { ...explicitSaveMap } : {};

      if (params.aoeSavePayload !== undefined && aoeSavedSet.has(targetId)) {
        if (resolvedSaveMap['top_level'] === undefined) resolvedSaveMap['top_level'] = true;
        for (const unit of targetUnits) {
          if (resolvedSaveMap[unit.unitId] === undefined) {
            resolvedSaveMap[unit.unitId] = true;
          }
        }
      } else if (shouldRollDirectSaves && explicitSaveMap === undefined) {
        const saveType = params.descriptor.saveType as SaveType;
        const saveEffect: 'negates' | 'half' | 'partial' | 'disbelief' | 'none' =
          params.descriptor.saveEffect ?? 'negates';
        const targetDag =
          evaluateDnD35eEntityDAG(runningState, targetId, {
            effectTags,
            ...(params.casterSelfTags !== undefined ? { targetTags: params.casterSelfTags } : {})
          }) ?? evaluateDnD35eEntityDAG(runningState, targetId);
        const saveMod = targetDag?.dagResult.saves[saveType] ?? 0;
        const evasionTier = resolveTargetEvasionTier(saveType, targetDag?.selfTags);
        const saveRes = resolveActorSavingThrow({
          state: runningState,
          entityId: targetId,
          saveType,
          saveModifier: saveMod,
          dc: params.effectiveSaveDc,
          saveEffect,
          evasionTier,
          effectId: params.descriptor.id,
          effectTags,
          sourceEntityId: params.casterId,
          ...(params.forcedSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedSaveRoll } : {})
        });
        runningState = saveRes.state;
        if (saveRes.success) {
          resolvedSaveMap = { top_level: true };
          for (const unit of targetUnits) {
            resolvedSaveMap[unit.unitId] = true;
          }
        }
      }

      if (nonTransitTargetUnits.length > 0 || synthSpell.effectBundle !== undefined) {
        runningState = applyResolvedSpellEffectsToTarget({
          ...sharedOpts,
          state: runningState,
          targetId,
          units: nonTransitTargetUnits,
          saveResultByUnitId: resolvedSaveMap
        });
        if (!appliedIds.includes(targetId)) appliedIds.push(targetId);
      }

      for (const transitUnit of targetTransitUnits) {
        if (resolvedSaveMap[transitUnit.unitId] === true) continue;
        const transitRes = executeCapabilityPlanarTransitUnit({
          state: runningState,
          casterId: params.casterId,
          targetId,
          targetPos: params.targetPos,
          synthSpell,
          unit: transitUnit,
          casterLevel: params.casterLevel,
          castId: params.castId,
          metamagic,
          sourcePathOverride: params.sourcePathOverride,
          statusIdOverride: params.statusIdOverride
        });
        runningState = transitRes.state;
        if (!transitRes.success) {
          transitFailed = true;
        } else if (!appliedIds.includes(targetId)) {
          appliedIds.push(targetId);
        }
      }
    }
    affectedTargetIds = appliedIds;
  }

  const requiresTargets =
    placementUnits.length === 0 &&
    params.aoeSavePayload === undefined &&
    (targetUnits.length > 0 || synthSpell.effectBundle !== undefined);
  const success = !transitFailed && (!requiresTargets || affectedTargetIds.length > 0);
  return { state: runningState, affectedTargetIds, success };
}

/**
 * Applies an `immediate_buff_or_effect` martial counter via `executeUnifiedCapabilityEffects`
 * (when declarative `effectBundle`/`effectUnits` exist) or a timed status buff, never mutating
 * permanent `DnD35EntityData.statModifiers`.
 */
export function applyImmediateManeuverBuffEffect(params: {
  readonly state: GameState;
  readonly reactorId: EntityId;
  readonly maneuverDef: DnD35ManeuverDefinition;
  readonly counterProfile: DnD35ManeuverCounterProfile;
  readonly initiatorLevel: number;
  readonly selfTags: ReadonlyArray<string>;
  readonly statModifiers: ReadonlyArray<StatModifier>;
}): GameState {
  const { state, reactorId, maneuverDef, counterProfile, initiatorLevel, selfTags, statModifiers } = params;
  const sourcePath = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverDef.id}`;
  const mergedEffectUnits = [...(counterProfile.effectUnits ?? []), ...(maneuverDef.effectUnits ?? [])];
  const hasUnifiedPayload = counterProfile.effectBundle !== undefined || mergedEffectUnits.length > 0;
  if (!hasUnifiedPayload) {
    return applyStatusEffect(state, reactorId, sourcePath, counterProfile.statusDurationRounds, reactorId, undefined, {
      displayName: maneuverDef.name,
      sourcePath,
      casterLevel: initiatorLevel,
      replaceExisting: true,
      polarity: 'buff'
    });
  }
  const pos = getComponent(state, reactorId, ComponentType.Position) as PositionComponent | undefined;
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const reactorEval = evaluateDnD35eEntityDAG(state, reactorId);
  const counterTags = ['maneuver:counter', `discipline:${maneuverDef.discipline}`, ...(maneuverDef.tags ?? [])];
  const casterAbilityMod = resolveManeuverSaveAbilityMod(reactorEval, maneuverDef.saveDcAbility);
  const saveDcBonus = resolveManeuverStatBonus(reactorEval, 'maneuver_save_dc', counterTags);
  const effectiveSaveDc = 10 + maneuverDef.level + casterAbilityMod + saveDcBonus;
  const totalBab = reactorEval?.dagResult.effectiveBab ?? 0;
  return executeUnifiedCapabilityEffects({
    state,
    casterId: reactorId,
    casterLevel: initiatorLevel,
    targetPos: pos ? { x: pos.x, y: pos.y, z: pos.z } : { x: 0, y: 0 },
    targetIds: [reactorId],
    descriptor: {
      id: maneuverDef.id,
      name: maneuverDef.name,
      level: maneuverDef.level,
      school: maneuverDef.discipline,
      classification: maneuverDef.classification ?? 'ex',
      actionCost: maneuverDef.actionCost,
      rangeType: 'personal',
      duration: `${counterProfile.statusDurationRounds} rounds`,
      ...(counterProfile.effectBundle !== undefined ? { effectBundle: counterProfile.effectBundle } : {}),
      ...(mergedEffectUnits.length > 0 ? { effectUnits: mergedEffectUnits } : {}),
      tags: counterTags
    },
    castId: `counter:${maneuverDef.id}:${state.globalTurn}`,
    effectiveSaveDc,
    casterAbilityMod,
    totalBab,
    sourcePathOverride: sourcePath,
    statusIdOverride: sourcePath,
    casterStatModifiers: statModifiers,
    casterSelfTags: selfTags,
    ...(sysContent !== undefined ? { sysContent } : {})
  }).state;
}
