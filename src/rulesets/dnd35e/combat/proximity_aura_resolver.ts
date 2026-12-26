/**
 * @file Canonical Tier 2 D&D 3.5e declarative proximity aura emitter (`evaluateProximityAuras`).
 * Consolidates continuous (`while_in_aura`), lingering (`linger_after_exit`), and detached
 * save-gated auras (Stench, Despair, Fear Aura, Petrifying Gaze, Evil Gaze, Aura of Menace,
 * Aura of Calm, and future True Dragon Frightful Presence) under one SPOC.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { rng } from '../../../core/rng.ts';
import { has3DLineOfSight } from '../../../map/fov_3d.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ActiveStatusAuraAnchor,
  type ActiveStatusModifierEntry,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { exposeActorToAffliction } from '../afflictions/affliction_exposure.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_GAZE_DEFENSE_KEY,
  DND35E_IMMUNITY_KEY,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { collectActorEffectBundles } from '../effect_bundle.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { resolveEffectiveProgressionTier } from '../families/progression_tier_projection.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { hasActorImmunity, projectDnD35ActorSemanticTags } from '../semantic_tags.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId, DnD35EntityData, SaveType } from '../types/dnd35e.types.ts';
import {
  type DnD35ProgressionTier,
  type DnD35ProximityAuraDescriptor,
  type DnD35RaceDefinition,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { getActorTotalHitDice, resolveActorSaveDcBonusFromModifiers } from './invariant_scaling.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';

/** Turns per in-game hour at 6 seconds per round (`600`). */
const TURNS_PER_HOUR = 600;
/** Default Aura of Calm radius in feet when projecting legacy `trait:aura_of_calm` (`20` ft). */
const DEFAULT_PEACE_CALM_AURA_RADIUS_FT = 20;
/** Canonical effect tags for legacy Vow of Peace *Aura of Calm* (receives Vow of Nonviolence `+4` DC). */
const AURA_OF_CALM_EFFECT_TAGS: ReadonlyArray<string> = [
  'aura:calm',
  'mind_affecting',
  'compulsion',
  'damage_mode:nonlethal',
  'nonlethal',
  'save_or_disable'
];
/** Probability threshold for avoiding a gaze attack when averting eyes (50%). */
const AVERT_EYES_AVOID_CHANCE = 0.5;
/** Default detached duration when neither rounds, dice, hours, nor permanent is specified (`1` rd). */
const DEFAULT_DETACHED_DURATION_ROUNDS = 1;
/** Legacy Aura of Menace flat penalty value (`-2`). */
const LEGACY_MENACE_PENALTY = -2;

/** Normalized proximity aura descriptor paired with its `sourcePath` provenance. */
export interface CollectedProximityAura {
  readonly descriptor: DnD35ProximityAuraDescriptor;
  readonly sourcePath: string;
}

/** Optional runtime controls for deterministic testing of proximity aura resolution. */
export interface ProximityAuraEvaluationOptions {
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedAvertRoll?: number | undefined;
}

function buildLegacyMenaceAura(
  tplId: string,
  menace: NonNullable<NonNullable<DnD35SystemContent['templates']>[string]['auraOfMenace']>
): CollectedProximityAura {
  return {
    sourcePath: `template:${tplId}/${menace.auraId}`,
    descriptor: {
      auraId: menace.auraId,
      name: menace.name,
      radiusFt: menace.radiusFt,
      category: 'su',
      recipientScope: 'enemies',
      includeSelf: false,
      requiresLineOfSight: false,
      requireAnchorConscious: true,
      isGazeAttack: false,
      requiredTargetTagsAny: [],
      excludedTargetTagsAny: [],
      blockedByTargetTagsAny: [],
      maxTargetHdBelowSource: false,
      saveGate: {
        saveType: menace.saveType,
        dcBase: 10,
        dcScaling: 'half_hd',
        dcAbility: 'cha',
        dcBonus: 0,
        effectTags: ['aura', 'su', 'mind_affecting'],
        immunityCheckKeys: [],
        immunityOnSaveHours: menace.immunityCooldownHours
      },
      persistence: {
        mode: 'detached_duration',
        durationHours: menace.durationHours,
        isPermanent: false
      },
      payload: {
        statusEffectId: menace.auraId,
        modifiers: [
          { id: 'atk', target: 'attack', value: LEGACY_MENACE_PENALTY, type: 'untyped', effectTags: [] },
          { id: 'ac', target: 'ac', value: LEGACY_MENACE_PENALTY, type: 'untyped', effectTags: [] },
          { id: 'saves', target: 'saves', value: LEGACY_MENACE_PENALTY, type: 'untyped', effectTags: [] }
        ],
        grantedTags: [],
        polarity: 'debuff',
        breakOnHitSource: menace.breakOnTargetHit
      }
    }
  };
}

function buildLegacyAuraOfCalm(): CollectedProximityAura {
  return {
    sourcePath: 'aura:calm',
    descriptor: {
      auraId: 'calm_emotions',
      name: 'Aura of Calm',
      radiusFt: DEFAULT_PEACE_CALM_AURA_RADIUS_FT,
      category: 'su',
      recipientScope: 'enemies',
      includeSelf: false,
      requiresLineOfSight: false,
      requireAnchorConscious: true,
      isGazeAttack: false,
      requiredTargetTagsAny: [],
      excludedTargetTagsAny: [],
      blockedByTargetTagsAny: [],
      maxTargetHdBelowSource: false,
      saveGate: {
        saveType: 'will',
        dcBase: 10,
        dcScaling: 'half_hd',
        dcAbility: 'cha',
        dcBonus: 0,
        effectTags: [...AURA_OF_CALM_EFFECT_TAGS],
        immunityCheckKeys: [DND35E_IMMUNITY_KEY.MindAffecting],
        immunityOnSaveHours: 24
      },
      persistence: {
        mode: 'detached_duration',
        durationRounds: 10,
        isPermanent: false
      },
      payload: {
        statusEffectId: 'calmed',
        conditionId: 'calmed',
        modifiers: [],
        grantedTags: [],
        polarity: 'debuff',
        breakOnHitSource: false
      }
    }
  };
}

/** Default Frightful Presence radius increment per dragon age tier (`30 ft` per tier). */
const FRIGHTFUL_PRESENCE_RADIUS_STEP_FT = 30;
/** Target Hit Dice ceiling for Frightful Presence *panicked* escalation (`<= 4` HD). */
const FRIGHTFUL_PRESENCE_PANIC_HD_CAP = 4;

/**
 * Projects a True Dragon's SRD Frightful Presence `(Ex)` proximity aura (`30 ft * age tier`,
 * affects enemies with `HD < sourceHD`, excludes `type:dragon`, `Will 10 + floor(HD/2) + CHA`
 * negates with 24h per-source save immunity, `4d6` rounds *panicked* if `<= 4 HD` else *shaken*).
 */
export function buildDragonFrightfulPresenceAura(
  raceDef: Pick<DnD35RaceDefinition, 'id'>,
  activeTier: Pick<DnD35ProgressionTier, 'tierId' | 'tierIndex'>
): CollectedProximityAura {
  return {
    sourcePath: `race:${raceDef.id}/tier:${activeTier.tierId}/frightful_presence`,
    descriptor: {
      auraId: 'frightful_presence',
      name: 'Frightful Presence',
      radiusFt: Math.max(FRIGHTFUL_PRESENCE_RADIUS_STEP_FT, activeTier.tierIndex * FRIGHTFUL_PRESENCE_RADIUS_STEP_FT),
      category: 'ex',
      recipientScope: 'enemies',
      includeSelf: false,
      requiresLineOfSight: false,
      requireAnchorConscious: true,
      isGazeAttack: false,
      requiredTargetTagsAny: [],
      excludedTargetTagsAny: ['type:dragon'],
      blockedByTargetTagsAny: [],
      maxTargetHdBelowSource: true,
      saveGate: {
        saveType: 'will',
        dcBase: 10,
        dcScaling: 'half_hd',
        dcAbility: 'cha',
        dcBonus: 0,
        effectTags: ['aura', 'ex', 'fear', 'mind_affecting'],
        immunityCheckKeys: [DND35E_IMMUNITY_KEY.Fear, DND35E_IMMUNITY_KEY.MindAffecting],
        immunityOnSaveHours: 24
      },
      persistence: {
        mode: 'detached_duration',
        durationDice: '4d6',
        isPermanent: false
      },
      payload: {
        statusEffectId: 'frightful_presence',
        conditionId: 'shaken',
        lowHdConditionId: 'panicked',
        lowHdMaxThreshold: FRIGHTFUL_PRESENCE_PANIC_HD_CAP,
        modifiers: [],
        grantedTags: ['effect:fear', 'effect:mind_affecting'],
        polarity: 'debuff',
        breakOnHitSource: false
      }
    }
  };
}

/**
 * Collects all active declarative `DnD35ProximityAuraDescriptor` entries emitted by `sourceId`,
 * respecting bundle suppression and Antimagic suppression for `'su'` / `'sp'` auras.
 * Projects legacy `template.auraOfMenace`, `trait:aura_of_calm`, and True Dragon Frightful Presence through the same schema.
 *
 * @param state Readonly GameState.
 * @param sourceId Emitter entity ID.
 * @param sourceDnd Emitter's `DnD35EntityData`.
 * @param sourceSelfTags Emitter's projected semantic self-tags.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Deduplicated array of active proximity auras.
 */
export function collectActorProximityAuras(
  state: Readonly<GameState>,
  sourceId: EntityId,
  sourceDnd: DnD35EntityData,
  sourceSelfTags: ReadonlyArray<string>,
  sysContent: Readonly<DnD35SystemContent>
): ReadonlyArray<CollectedProximityAura> {
  const suppressed = sourceDnd.suppressedBundleIds ?? [];
  const inAmf = isEntityInAntimagicZone(state, sourceId);
  const out: CollectedProximityAura[] = [];
  const seenIds = new Set<string>();

  const pushAura = (descriptor: DnD35ProximityAuraDescriptor, sourcePath: string, bundleId: string): void => {
    if (suppressed.includes(bundleId) || seenIds.has(descriptor.auraId)) return;
    if (inAmf && (descriptor.category === 'su' || descriptor.category === 'sp')) return;
    seenIds.add(descriptor.auraId);
    out.push({ descriptor, sourcePath });
  };

  for (const { bundle, sourcePathPrefix } of collectActorEffectBundles(sourceDnd, sysContent)) {
    for (const aura of bundle.proximityAuras ?? []) {
      pushAura(aura, `${sourcePathPrefix}/${aura.auraId}`, bundle.bundleId);
    }
  }
  if (sourceDnd.raceId) {
    const raceDef = sysContent.races[sourceDnd.raceId];
    const effTier = resolveEffectiveProgressionTier(state, sourceId, sourceDnd, raceDef, sysContent.classes);
    if (raceDef && effTier?.effective.frightfulPresence === true) {
      const fp = buildDragonFrightfulPresenceAura(raceDef, effTier.effective.tier);
      pushAura(fp.descriptor, fp.sourcePath, `frightful_presence:${raceDef.id}`);
    }
  }
  for (const tplId of sourceDnd.appliedTemplateIds ?? []) {
    if (suppressed.includes(tplId)) continue;
    const tpl = sysContent.templates?.[tplId];
    if (tpl?.auraOfMenace) {
      const legacy = buildLegacyMenaceAura(tplId, tpl.auraOfMenace);
      pushAura(legacy.descriptor, legacy.sourcePath, tplId);
    }
  }
  if (sourceSelfTags.includes(DND35E_TRAIT_TAG.AuraOfCalm)) {
    const legacyCalm = buildLegacyAuraOfCalm();
    pushAura(legacyCalm.descriptor, legacyCalm.sourcePath, 'aura_of_calm');
  }
  return out;
}

function resolveSaveModifier(
  state: GameState,
  targetId: EntityId,
  saveType: SaveType,
  fallbackDnd: DnD35EntityData,
  effectTags: ReadonlyArray<string>,
  sourceSelfTags: ReadonlyArray<string>
): number {
  const dag =
    evaluateDnD35eEntityDAG(state, targetId, {
      ...(effectTags.length > 0 ? { effectTags } : {}),
      ...(sourceSelfTags.length > 0 ? { targetTags: sourceSelfTags } : {})
    }) ?? evaluateDnD35eEntityDAG(state, targetId);
  if (dag) return dag.dagResult.saves[saveType];
  const chassis = aggregateProgressionChassis(fallbackDnd.tracks, 0, fallbackDnd.levelAdjustment ?? 0);
  const ab = saveType === 'fort' ? 'con' : saveType === 'ref' ? 'dex' : 'wis';
  const score = computeEffectiveAbilityScore(fallbackDnd.abilityScores[ab]);
  return chassis.baseSaves[saveType] + (score === null ? 0 : computeAbilityModifier(score));
}

function pruneAndSetImmunity(
  dndData: DnD35EntityData,
  currentTurn: number,
  immunityKey: string,
  immunityHours: number
): Record<string, number> {
  const nextMap: Record<string, number> = {};
  for (const [k, untilTurn] of Object.entries(dndData.auraImmunityUntilTurnBySource ?? {})) {
    if (untilTurn > currentTurn) nextMap[k] = untilTurn;
  }
  if (immunityHours > 0) {
    nextMap[immunityKey] = currentTurn + immunityHours * TURNS_PER_HOUR;
  }
  return nextMap;
}

function convertAuraModifiers(
  aura: DnD35ProximityAuraDescriptor,
  sourcePath: string
): ReadonlyArray<ActiveStatusModifierEntry> {
  const origin: ActiveStatusModifierEntry['origin'] =
    aura.category === 'ex' ? 'ex' : aura.category === 'sp' ? 'sp' : 'su';
  return aura.payload.modifiers.map((m) => ({
    targetStat: m.target,
    value: m.value,
    bonusType: m.type,
    sourceId: `aura:${aura.auraId}:${m.id}`,
    sourcePath: `${sourcePath}/${m.id}`,
    origin
  }));
}

function resolveDetachedDurationTurns(
  persistence: Extract<DnD35ProximityAuraDescriptor['persistence'], { mode: 'detached_duration' }>
): { readonly turns: number; readonly isPermanent: boolean } {
  if (persistence.isPermanent) {
    return { turns: 1, isPermanent: true };
  }
  if (persistence.durationHours !== undefined && persistence.durationHours > 0) {
    return { turns: persistence.durationHours * TURNS_PER_HOUR, isPermanent: false };
  }
  if (persistence.durationDice !== undefined && persistence.durationDice.trim().length > 0) {
    return { turns: Math.max(1, evaluateDiceExpression(persistence.durationDice).total), isPermanent: false };
  }
  return {
    turns: Math.max(1, persistence.durationRounds ?? DEFAULT_DETACHED_DURATION_ROUNDS),
    isPermanent: false
  };
}

function matchesRecipientScope(
  state: Readonly<GameState>,
  sourceId: EntityId,
  targetId: EntityId,
  scope: DnD35ProximityAuraDescriptor['recipientScope'],
  includeSelf: boolean
): boolean {
  if (sourceId === targetId) return includeSelf;
  if (scope === 'all') return true;
  const hostile = isHostile(state, sourceId, targetId);
  return scope === 'enemies' ? hostile : !hostile;
}

function applyAuraPayload(
  state: GameState,
  sourceId: EntityId,
  targetId: EntityId,
  entry: CollectedProximityAura,
  targetHd: number,
  sysContent: Readonly<DnD35SystemContent>,
  appliedDc?: number
): GameState {
  const { descriptor: aura, sourcePath } = entry;
  const { payload, persistence } = aura;
  let nextState = state;
  const sourceName = resolveEntityDisplayName(nextState, sourceId, `Creature #${sourceId}`);
  const targetName = resolveEntityDisplayName(nextState, targetId, `Creature #${targetId}`);

  if (payload.afflictionId) {
    nextState = exposeActorToAffliction({
      state: nextState,
      targetId,
      afflictionId: payload.afflictionId,
      sourceEntityId: sourceId,
      sourcePath
    }).state;
  }

  const chosenCondition =
    payload.lowHdConditionId !== undefined &&
    payload.lowHdMaxThreshold !== undefined &&
    targetHd <= payload.lowHdMaxThreshold
      ? payload.lowHdConditionId
      : payload.conditionId;

  const effectId = payload.statusEffectId ?? chosenCondition ?? aura.auraId;
  const grantedModifiers = convertAuraModifiers(aura, sourcePath);
  const condDef = chosenCondition !== undefined ? sysContent.conditionEffects[chosenCondition] : undefined;
  const hasCondDef = condDef !== undefined;
  const mergedGrantedTags = Array.from(new Set([...(condDef?.grantedTags ?? []), ...payload.grantedTags]));

  if (hasCondDef && chosenCondition) {
    const refreshedTgt = getDnD35EntityData(nextState, targetId);
    nextState = setDnD35EntityData(nextState, targetId, {
      ...refreshedTgt,
      conditions: applyConditionWithEscalation(refreshedTgt.conditions, chosenCondition as DnD35ConditionId)
    });
  }

  if (persistence.mode === 'while_in_aura' || persistence.mode === 'linger_after_exit') {
    const lingerRoundsOnExit = persistence.mode === 'linger_after_exit' ? persistence.lingerRounds : 0;
    const auraAnchor: ActiveStatusAuraAnchor = {
      anchorEntityId: sourceId,
      auraId: aura.auraId,
      radiusFt: aura.radiusFt,
      requireAnchorConscious: aura.requireAnchorConscious,
      requireLineOfSight: aura.requiresLineOfSight,
      lingerRoundsOnExit
    };
    nextState = applyStatusEffect(nextState, targetId, effectId, Math.max(1, lingerRoundsOnExit), sourceId, undefined, {
      displayName: aura.name,
      sourcePath,
      polarity: payload.polarity,
      isPermanent: true,
      replaceExisting: true,
      auraAnchor,
      ...(grantedModifiers.length > 0 ? { grantedModifiers } : {}),
      ...(mergedGrantedTags.length > 0 ? { grantedTags: mergedGrantedTags } : {}),
      ...(chosenCondition !== undefined ? { linkedConditionId: chosenCondition } : {}),
      ...(payload.breakOnHitSource ? { breakOnHitSourceEntityId: sourceId } : {})
    });
  } else {
    const { turns, isPermanent } = resolveDetachedDurationTurns(persistence);
    nextState = applyStatusEffect(nextState, targetId, effectId, turns, sourceId, undefined, {
      displayName: aura.name,
      sourcePath,
      polarity: payload.polarity,
      ...(isPermanent ? { isPermanent: true } : {}),
      replaceExisting: true,
      ...(grantedModifiers.length > 0 ? { grantedModifiers } : {}),
      ...(mergedGrantedTags.length > 0 ? { grantedTags: mergedGrantedTags } : {}),
      ...(chosenCondition !== undefined ? { linkedConditionId: chosenCondition } : {}),
      ...(payload.breakOnHitSource ? { breakOnHitSourceEntityId: sourceId } : {})
    });
  }

  const dcPart = appliedDc !== undefined ? ` (DC ${appliedDc})` : '';
  const label = chosenCondition ? `${aura.name}${dcPart} (${chosenCondition})` : `${aura.name}${dcPart}`;
  const logCat = payload.polarity === 'buff' ? MessageLogCategory.System : MessageLogCategory.CombatHit;
  nextState = addMessage(nextState, `${targetName} is affected by ${sourceName}'s ${label}!`, logCat);
  return nextState;
}

function evaluateSingleSourceAgainstTarget(
  state: GameState,
  sourceId: EntityId,
  targetId: EntityId,
  sysContent: Readonly<DnD35SystemContent>,
  options?: ProximityAuraEvaluationOptions
): GameState {
  const sourceFighter = getComponent(state, sourceId, ComponentType.Fighter) as FighterComponent | undefined;
  const targetFighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  const sourcePos = getComponent(state, sourceId, ComponentType.Position) as PositionComponent | undefined;
  const targetPos = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
  if (!sourceFighter || sourceFighter.hp <= 0 || !targetFighter || targetFighter.hp <= 0 || !sourcePos || !targetPos) {
    return state;
  }

  let nextState = state;
  const sourceDag = evaluateDnD35eEntityDAG(nextState, sourceId);
  const sourceDnd = sourceDag?.dndData ?? getDnD35EntityData(nextState, sourceId);
  const sourceSelfTags =
    sourceDag?.selfTags ??
    projectDnD35ActorSemanticTags(
      sourceDnd,
      [],
      undefined,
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
  const auras = collectActorProximityAuras(nextState, sourceId, sourceDnd, sourceSelfTags, sysContent);
  if (auras.length === 0) return nextState;

  const horizDistFt = measureFootprintToFootprintDistanceFt(
    sourcePos.x,
    sourcePos.y,
    sourcePos.footprintWidth ?? 1,
    sourcePos.footprintHeight ?? 1,
    targetPos.x,
    targetPos.y,
    targetPos.footprintWidth ?? 1,
    targetPos.footprintHeight ?? 1
  );
  const dzFt = Math.abs((sourcePos.z ?? 0) - (targetPos.z ?? 0)) * FEET_PER_GRID_SQUARE;
  const distFt = Math.max(horizDistFt, dzFt);
  const sourceHd = getActorTotalHitDice(sourceDnd);

  for (const entry of auras) {
    const aura = entry.descriptor;
    if (distFt > aura.radiusFt) continue;
    if (!matchesRecipientScope(nextState, sourceId, targetId, aura.recipientScope, aura.includeSelf)) continue;
    if (
      aura.requiresLineOfSight &&
      sourceId !== targetId &&
      !has3DLineOfSight(
        nextState,
        sourcePos.x,
        sourcePos.y,
        sourcePos.z ?? 0,
        targetPos.x,
        targetPos.y,
        targetPos.z ?? 0
      )
    ) {
      continue;
    }

    const targetDag = evaluateDnD35eEntityDAG(nextState, targetId);
    const targetDnd = targetDag?.dndData ?? getDnD35EntityData(nextState, targetId);
    const targetSelfTags =
      targetDag?.selfTags ??
      projectDnD35ActorSemanticTags(
        targetDnd,
        [],
        undefined,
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
    const targetHd = getActorTotalHitDice(targetDnd);

    if (aura.maxTargetHdBelowSource && targetHd >= sourceHd) continue;
    if (aura.requiredTargetTagsAny.length > 0 && !aura.requiredTargetTagsAny.some((t) => targetSelfTags.includes(t))) {
      continue;
    }
    if (aura.excludedTargetTagsAny.some((t) => targetSelfTags.includes(t))) continue;
    if (aura.blockedByTargetTagsAny.some((t) => targetSelfTags.includes(t))) continue;

    // Skip if target already has this exact aura effect active from this source
    const targetStatuses = getComponent(nextState, targetId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const expectedEffectId = aura.payload.statusEffectId ?? aura.payload.conditionId ?? aura.auraId;
    if (
      targetStatuses?.activeEffects.some(
        (e) =>
          (e.effectId === expectedEffectId || e.auraAnchor?.auraId === aura.auraId) &&
          e.sourceEntityId === sourceId &&
          (e.duration > 0 || e.isPermanent === true)
      )
    ) {
      continue;
    }

    const targetImmunities = targetDag?.dndData.immunities ?? targetDnd.immunities;
    if (aura.isGazeAttack) {
      if (
        targetSelfTags.includes('condition:blinded') ||
        targetSelfTags.includes(DND35E_TRAIT_TAG.Sightless) ||
        hasActorImmunity(targetImmunities, targetSelfTags, DND35E_IMMUNITY_KEY.GazeAttacks)
      ) {
        continue;
      }
      if (targetSelfTags.includes(DND35E_GAZE_DEFENSE_KEY.TagAvertingEyes)) {
        const avertRoll = options?.forcedAvertRoll ?? rng.getUniform();
        if (avertRoll < AVERT_EYES_AVOID_CHANCE) {
          const targetName = resolveEntityDisplayName(nextState, targetId, `Creature #${targetId}`);
          nextState = addMessage(
            nextState,
            `${targetName} averts their eyes and avoids ${aura.name}! [Avert Eyes]`,
            MessageLogCategory.CombatMiss
          );
          continue;
        }
      }
    }

    let appliedDc: number | undefined;
    const gate = aura.saveGate;
    if (gate) {
      const immunityKey = `${aura.auraId}:${sourceId}`;
      const immuneUntil = targetDnd.auraImmunityUntilTurnBySource?.[immunityKey] ?? -1;
      if (immuneUntil > nextState.globalTurn) continue;

      if (
        gate.saveType === 'fort' &&
        targetDnd.abilityScores.con.base === null &&
        !gate.effectTags.includes('affects_objects')
      ) {
        continue;
      }
      const isImmune = [...gate.immunityCheckKeys, ...gate.effectTags].some((key) =>
        hasActorImmunity(targetImmunities, targetSelfTags, key)
      );
      if (isImmune) continue;

      const hdPart =
        gate.dcScaling === 'full_hd' ? sourceHd : gate.dcScaling === 'half_hd' ? Math.floor(sourceHd / 2) : 0;
      const abMod = gate.dcAbility
        ? computeAbilityModifier(computeEffectiveAbilityScore(sourceDnd.abilityScores[gate.dcAbility]))
        : 0;
      const featDcBonus = resolveActorSaveDcBonusFromModifiers(
        sourceDnd,
        sysContent,
        sourceSelfTags,
        targetSelfTags,
        gate.effectTags
      );
      const dc = gate.dcBase + hdPart + abMod + gate.dcBonus + featDcBonus;
      const saveMod = resolveSaveModifier(
        nextState,
        targetId,
        gate.saveType,
        targetDnd,
        gate.effectTags,
        sourceSelfTags
      );
      const saveRes = resolveActorSavingThrow({
        state: nextState,
        entityId: targetId,
        saveType: gate.saveType,
        saveModifier: saveMod,
        dc,
        saveEffect: 'negates',
        effectId: aura.auraId,
        effectTags: gate.effectTags,
        sourceEntityId: sourceId,
        ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
      });
      nextState = saveRes.state;

      if (saveRes.success) {
        const refreshedTgt = getDnD35EntityData(nextState, targetId);
        nextState = setDnD35EntityData(nextState, targetId, {
          ...refreshedTgt,
          auraImmunityUntilTurnBySource: pruneAndSetImmunity(
            refreshedTgt,
            nextState.globalTurn,
            immunityKey,
            gate.immunityOnSaveHours
          )
        });
        const targetName = resolveEntityDisplayName(nextState, targetId, `Creature #${targetId}`);
        const sourceName = resolveEntityDisplayName(nextState, sourceId, `Creature #${sourceId}`);
        nextState = addMessage(
          nextState,
          `${targetName} resists ${sourceName}'s ${aura.name} (DC ${dc})!`,
          MessageLogCategory.CombatMiss
        );
        continue;
      }
      appliedDc = dc;
    }

    nextState = applyAuraPayload(nextState, sourceId, targetId, entry, targetHd, sysContent, appliedDc);
  }

  return nextState;
}

/**
 * Evaluates all declarative proximity auras around `subjectId` (both auras emitted by neighbors
 * onto `subjectId` and auras emitted by `subjectId` onto neighbors, plus self if `includeSelf`).
 *
 * @param state Current immutable GameState.
 * @param subjectId Actor whose turn started or who moved.
 * @param options Optional deterministic roll overrides.
 * @returns Updated GameState.
 */
export function evaluateProximityAuras(
  state: GameState,
  subjectId: EntityId,
  options?: ProximityAuraEvaluationOptions
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return state;

  const subjectFighter = getComponent(state, subjectId, ComponentType.Fighter) as FighterComponent | undefined;
  const subjectPos = getComponent(state, subjectId, ComponentType.Position) as PositionComponent | undefined;
  if (!subjectFighter || subjectFighter.hp <= 0 || !subjectPos) return state;

  let nextState = state;
  // Check self-targeting aura (includeSelf)
  nextState = evaluateSingleSourceAgainstTarget(nextState, subjectId, subjectId, sysContent, options);

  for (const otherId of nextState.entities) {
    if (otherId === subjectId) continue;
    const otherFighter = getComponent(nextState, otherId, ComponentType.Fighter) as FighterComponent | undefined;
    const otherPos = getComponent(nextState, otherId, ComponentType.Position) as PositionComponent | undefined;
    if (!otherFighter || otherFighter.hp <= 0 || !otherPos) continue;

    nextState = evaluateSingleSourceAgainstTarget(nextState, otherId, subjectId, sysContent, options);
    nextState = evaluateSingleSourceAgainstTarget(nextState, subjectId, otherId, sysContent, options);
  }

  return nextState;
}
