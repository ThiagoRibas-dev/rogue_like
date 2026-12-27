import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_RULE_KEY,
  DND35E_SENSE_STAT_KEY,
  DND35E_STAT_TARGET,
  DND35E_STATUS_TAG,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { evaluateActiveSpellAuraContributions } from '../magic/spell_aura_resolver.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis, collectClassFeaturesUpToLevel } from '../progression.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData, SensoryProfile, StatModifier } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35PoolActionDescriptor,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import {
  evaluateConcealmentAndSenses,
  evaluateSpatialObscurementAlongRay,
  resolveTileLightReading,
  TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT
} from './cover_senses.ts';
import { measureFootprintToFootprintDistanceFt } from './footprint_resolver.ts';

const DEFAULT_TAG_DARKVISION_FT = 60;
const DEFAULT_TAG_TREMORSENSE_FT = 60;
const DEFAULT_TAG_SCENT_FT = 30;
const DEFAULT_TRUE_SEEING_RANGE_FT = 120;
const DUSTED_TAG_ID = 'dusted';
const DUSTED_INVISIBLE_CONCEALMENT_PERCENT = 20;
const ROUNDS_PER_MINUTE = 10;
const DOWNWIND_SCENT_MULTIPLIER = 2;
const UPWIND_SCENT_MULTIPLIER = 0.5;

/** Standard D&D 3.5e attack bonus granted to an attacker who is unseen by their defender (PHB p. 151–152). */
export const UNSEEN_ATTACKER_ATTACK_BONUS = 2;

/** Outcome of evaluating whether an attacker is unseen by their defender (PHB p. 151–152). */
export interface UnseenAttackerEvaluationResult {
  readonly attackerUnseenByDefender: boolean;
  readonly denyDefenderDex: boolean;
  readonly unseenAttackBonus: number;
}

type SenseOverlayAction = Extract<DnD35PoolActionDescriptor, { readonly kind: 'sense_overlay' }>;
type ProximitySweepAction = Extract<DnD35PoolActionDescriptor, { readonly kind: 'proximity_sense_sweep' }>;

function collectActiveSenseOverlayGrants(
  dndData: DnD35EntityData,
  statusComp: StatusEffectsComponent | undefined,
  sysContent: DnD35SystemContent | null
): ReadonlyArray<SenseOverlayAction> {
  const activeStatusIds = new Set(
    (statusComp?.activeEffects ?? []).filter((e) => e.duration > 0 || e.isPermanent === true).map((e) => e.effectId)
  );
  if (activeStatusIds.size === 0 || !sysContent) return [];

  const matched: SenseOverlayAction[] = [];
  const considerPoolAction = (pa: DnD35PoolActionDescriptor | undefined): void => {
    if (pa?.kind === 'sense_overlay' && activeStatusIds.has(pa.statusId)) {
      matched.push(pa);
    }
  };

  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    considerPoolAction(featDef?.effectBundle?.resourcePool?.poolAction);
  }
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    for (const fid of collectClassFeaturesUpToLevel(cls, track.levels, dndData.selectedAcfs ?? [])) {
      considerPoolAction(cls.featureDetails[fid]?.resourcePool?.poolAction);
    }
  }
  return matched;
}

/**
 * Resolves an actor's unified effective `SensoryProfile` by merging innate `dndData.senses`,
 * active spell aura `grantedSenses`, active `sense_overlay` status effects, `sense_range:*`
 * DAG stat modifiers, and semantic sense tags.
 */
export function resolveActorEffectiveSensoryProfile(
  state: GameState,
  entityId: EntityId,
  preEval?: DnD35EntityDAGResult | null
): SensoryProfile {
  const dag = preEval === undefined ? evaluateDnD35eEntityDAG(state, entityId) : preEval;
  const dndData = dag?.dndData ?? getDnD35EntityData(state, entityId);
  const directSenses = dndData.senses;
  const tags = dag?.selfTags ?? [];
  const sysContent = getDnD35SystemContent(state.campaign);
  const aura = evaluateActiveSpellAuraContributions(state, entityId, tags);
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const overlayGrants = collectActiveSenseOverlayGrants(dndData, statusComp, sysContent);
  const statMods = dag?.statModifiers ?? dndData.statModifiers ?? [];

  const senseModMax = (targetStat: string): number =>
    resolveTypedModifiers(
      statMods.filter((m) => m.targetStat === targetStat),
      { selfTags: tags }
    );

  let lowLightVision =
    (directSenses?.lowLightVision ?? false) || aura.lowLightVision || tags.includes(DND35E_TRAIT_TAG.LowLightVision);
  let darkvisionRangeFt = Math.max(
    directSenses?.darkvisionRangeFt ?? (tags.includes(DND35E_TRAIT_TAG.Darkvision) ? DEFAULT_TAG_DARKVISION_FT : 0),
    aura.darkvisionRangeFt,
    senseModMax(DND35E_SENSE_STAT_KEY.Darkvision)
  );
  let blindsenseRangeFt = Math.max(
    directSenses?.blindsenseRangeFt ?? 0,
    aura.blindsenseRangeFt,
    senseModMax(DND35E_SENSE_STAT_KEY.Blindsense)
  );
  let blindsightRangeFt = Math.max(
    directSenses?.blindsightRangeFt ?? 0,
    aura.blindsightRangeFt,
    senseModMax(DND35E_SENSE_STAT_KEY.Blindsight)
  );
  let tremorsenseRangeFt = Math.max(
    directSenses?.tremorsenseRangeFt ?? (tags.includes(DND35E_TRAIT_TAG.Tremorsense) ? DEFAULT_TAG_TREMORSENSE_FT : 0),
    aura.tremorsenseRangeFt,
    senseModMax(DND35E_SENSE_STAT_KEY.Tremorsense)
  );
  let scentRangeFt = Math.max(
    directSenses?.scentRangeFt ?? (tags.includes(DND35E_TRAIT_TAG.Scent) ? DEFAULT_TAG_SCENT_FT : 0),
    aura.scentRangeFt,
    senseModMax(DND35E_SENSE_STAT_KEY.Scent)
  );

  for (const grant of overlayGrants) {
    switch (grant.senseType) {
      case 'low_light':
        lowLightVision = true;
        break;
      case 'darkvision':
        darkvisionRangeFt = Math.max(darkvisionRangeFt, grant.rangeFt);
        break;
      case 'blindsense':
        blindsenseRangeFt = Math.max(blindsenseRangeFt, grant.rangeFt);
        break;
      case 'blindsight':
        blindsightRangeFt = Math.max(blindsightRangeFt, grant.rangeFt);
        break;
      case 'tremorsense':
        tremorsenseRangeFt = Math.max(tremorsenseRangeFt, grant.rangeFt);
        break;
      case 'scent':
        scentRangeFt = Math.max(scentRangeFt, grant.rangeFt);
        break;
    }
  }

  const seeInDarkness = directSenses?.seeInDarkness === true || tags.includes(DND35E_TRAIT_TAG.SeeInDarkness);
  const seeInvisibility =
    directSenses?.seeInvisibility === true ||
    tags.includes(DND35E_STATUS_TAG.SenseSeeInvisibility) ||
    (dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SeeInvisibilityActive && r.value === true) ?? false);
  const trueSeeingRangeFt = Math.max(
    directSenses?.trueSeeingRangeFt ?? 0,
    tags.includes(DND35E_STATUS_TAG.SenseTrueSeeing) || tags.includes(DND35E_TRAIT_TAG.TrueSeeing)
      ? DEFAULT_TRUE_SEEING_RANGE_FT
      : 0
  );
  return {
    lowLightVision,
    darkvisionRangeFt,
    blindsenseRangeFt,
    blindsightRangeFt,
    tremorsenseRangeFt,
    scentRangeFt,
    ...(seeInDarkness ? { seeInDarkness: true } : {}),
    ...(seeInvisibility ? { seeInvisibility: true } : {}),
    ...(trueSeeingRangeFt > 0 ? { trueSeeingRangeFt } : {})
  };
}

/** Resolved visual concealment + non-visual miss chance returned by the canonical combat perception SPOC. */
export interface ActorCombatConcealmentResult {
  readonly visualConcealmentPercent: number;
  readonly nonVisualMissChancePercent: number;
  readonly visible: boolean;
  readonly pinpointed: boolean;
  readonly blocksAoO: boolean;
}

function hasRuleFlag(evalResult: DnD35EntityDAGResult | null | undefined, ruleKey: string): boolean {
  return evalResult?.ruleOverrides?.some((r) => r.ruleKey === ruleKey && r.value === true) ?? false;
}

function isTargetPhysicallyDusted(state: GameState, targetId: EntityId): boolean {
  const statusComp = getComponent(state, targetId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (
    statusComp?.activeEffects.some(
      (e) =>
        (e.duration > 0 || e.isPermanent === true) && (e.effectId === DUSTED_TAG_ID || e.baseStatusId === DUSTED_TAG_ID)
    )
  ) {
    return true;
  }
  const tags = getComponent(state, targetId, ComponentType.Tags) as TagsComponent | undefined;
  return tags?.tags.includes(DUSTED_TAG_ID) ?? false;
}

/**
 * Canonical SPOC resolving visual concealment (`0 | 20 | 50`) and independent non-visual miss chance
 * (e.g., *Incorporeal* 50%) between an observer/attacker and a target/defender.
 * Used uniformly by melee, ranged, spell-strike, and stealth checks.
 */
export function resolveActorCombatConcealment(params: {
  readonly state: GameState;
  readonly observerId: EntityId;
  readonly targetId: EntityId;
  readonly observerEval?: DnD35EntityDAGResult | null | undefined;
  readonly targetEval?: DnD35EntityDAGResult | null | undefined;
  readonly observerPos?: PositionComponent | undefined;
  readonly targetPos?: PositionComponent | undefined;
  readonly attackEffectTags?: ReadonlyArray<string> | undefined;
  readonly explicitNaturalConcealmentPercent?: number | undefined;
  readonly observerAvertingGaze?: boolean | undefined;
  readonly targetGrounded?: boolean | undefined;
}): ActorCombatConcealmentResult {
  const { state, observerId, targetId } = params;
  const obsEval = params.observerEval !== undefined ? params.observerEval : evaluateDnD35eEntityDAG(state, observerId);
  const tgtEval = params.targetEval !== undefined ? params.targetEval : evaluateDnD35eEntityDAG(state, targetId);
  const obsPos =
    params.observerPos ?? (getComponent(state, observerId, ComponentType.Position) as PositionComponent | undefined);
  const tgtPos =
    params.targetPos ?? (getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined);

  const obsSelfTags = obsEval?.selfTags ?? [];
  const tgtSelfTags = tgtEval?.selfTags ?? [];

  // Resolve non-visual miss chance (e.g. Incorporeal 50%) honoring attack effectTags (force, ghost_touch).
  let nonVisualMissChancePercent = 0;
  if (tgtEval) {
    const nonVisualMods = (tgtEval.statModifiers ?? []).filter(
      (m) => m.targetStat === DND35E_STAT_TARGET.NonVisualMissChance
    );
    if (nonVisualMods.length > 0) {
      nonVisualMissChancePercent = Math.min(
        100,
        Math.max(
          0,
          resolveTypedModifiers(nonVisualMods, {
            selfTags: tgtSelfTags,
            targetTags: obsSelfTags,
            effectTags: params.attackEffectTags ?? []
          })
        )
      );
    } else if (tgtEval.dagResult.nonVisualMissChancePercent !== undefined) {
      nonVisualMissChancePercent = tgtEval.dagResult.nonVisualMissChancePercent;
    }
  }

  // Strictly directional flags: observer piercing vs. target outlining/suppression.
  const observerBlinded =
    obsSelfTags.includes(DND35E_STATUS_TAG.ConditionBlinded) ||
    (obsEval?.dndData?.conditions?.includes('blinded') ?? false);
  const pierceMagicalConcealment = hasRuleFlag(obsEval, DND35E_RULE_KEY.PierceMagicalConcealment);
  const pierceNaturalConcealment = hasRuleFlag(obsEval, DND35E_RULE_KEY.PierceNaturalConcealment);

  const suppressTargetInvisibility =
    hasRuleFlag(tgtEval, DND35E_RULE_KEY.SuppressTargetInvisibility) ||
    hasRuleFlag(tgtEval, DND35E_RULE_KEY.NegateInvisibilityConcealment);
  const suppressTargetMagicalConcealment = hasRuleFlag(tgtEval, DND35E_RULE_KEY.SuppressTargetMagicalConcealment);
  const suppressTargetDarknessConcealment = hasRuleFlag(tgtEval, DND35E_RULE_KEY.SuppressTargetDarknessConcealment);

  const dagMagicalConcealment = tgtEval?.dagResult.magicalConcealmentPercent ?? 0;
  const dagNaturalConcealment = Math.max(
    tgtEval?.dagResult.naturalConcealmentPercent ?? 0,
    params.explicitNaturalConcealmentPercent ?? 0
  );
  const targetInvisible =
    tgtSelfTags.includes(DND35E_TRAIT_TAG.Invisible) ||
    tgtSelfTags.includes(DND35E_STATUS_TAG.ConditionInvisible) ||
    tgtSelfTags.includes(DND35E_STATUS_TAG.Invisible) ||
    hasRuleFlag(tgtEval, DND35E_RULE_KEY.Invisible);
  const targetDusted = isTargetPhysicallyDusted(state, targetId);

  if (!obsPos || !tgtPos) {
    let fallbackVisual = 0;
    if (observerBlinded) {
      fallbackVisual = TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT;
    } else {
      const magSurvives = !pierceMagicalConcealment && !suppressTargetMagicalConcealment ? dagMagicalConcealment : 0;
      const natSurvives = !pierceNaturalConcealment ? dagNaturalConcealment : 0;
      fallbackVisual = Math.max(magSurvives, natSurvives);
      if (targetInvisible && !suppressTargetInvisibility) {
        const obsSenses = resolveActorEffectiveSensoryProfile(state, observerId, obsEval);
        const seesInvis =
          obsSenses.seeInvisibility === true ||
          (obsSenses.trueSeeingRangeFt ?? 0) > 0 ||
          obsSenses.blindsightRangeFt > 0;
        if (!seesInvis) {
          fallbackVisual = Math.max(
            fallbackVisual,
            targetDusted ? DUSTED_INVISIBLE_CONCEALMENT_PERCENT : TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT
          );
        }
      }
    }
    if (params.observerAvertingGaze === true) {
      fallbackVisual = Math.max(fallbackVisual, TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT);
    }
    return {
      visualConcealmentPercent: fallbackVisual,
      nonVisualMissChancePercent,
      visible: fallbackVisual < TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT,
      pinpointed: fallbackVisual < TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT,
      blocksAoO: fallbackVisual >= TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT
    };
  }

  const distanceFt = measureFootprintToFootprintDistanceFt(
    obsPos.x,
    obsPos.y,
    obsPos.footprintWidth ?? 1,
    obsPos.footprintHeight ?? 1,
    tgtPos.x,
    tgtPos.y,
    tgtPos.footprintWidth ?? 1,
    tgtPos.footprintHeight ?? 1
  );
  const spatialObscurement = evaluateSpatialObscurementAlongRay(state, obsPos, tgtPos, distanceFt);
  const tileLight = resolveTileLightReading(state, tgtPos.x, tgtPos.y, undefined, tgtPos.z ?? 0);
  const rawObserverSenses = resolveActorEffectiveSensoryProfile(state, observerId, obsEval);
  const effScentRangeFt = resolveEffectiveScentDetectionRangeFt({
    baseScentRangeFt: rawObserverSenses.scentRangeFt,
    targetModifiers: tgtEval?.statModifiers,
    targetSelfTags: tgtSelfTags
  });
  const observerSenses: SensoryProfile = { ...rawObserverSenses, scentRangeFt: effScentRangeFt };
  const targetBlurred = tgtSelfTags.includes(DND35E_TRAIT_TAG.Blurred);

  const combinedMagical = Math.max(dagMagicalConcealment, spatialObscurement.magicalVisualPercent);
  const combinedNatural = Math.max(dagNaturalConcealment, spatialObscurement.naturalPhysicalPercent);

  const sensory = evaluateConcealmentAndSenses(tileLight.level, obsPos, tgtPos, observerSenses, {
    ...(observerBlinded ? { observerBlinded: true } : {}),
    ...(targetInvisible ? { targetInvisible: true } : {}),
    ...(targetBlurred ? { targetBlurred: true } : {}),
    ...(targetDusted ? { targetDusted: true } : {}),
    ...(params.targetGrounded !== undefined ? { targetGrounded: params.targetGrounded } : {}),
    ...(suppressTargetInvisibility ? { suppressTargetInvisibility: true } : {}),
    ...(suppressTargetMagicalConcealment ? { suppressTargetMagicalConcealment: true } : {}),
    ...(suppressTargetDarknessConcealment ? { suppressTargetDarknessConcealment: true } : {}),
    ...(pierceMagicalConcealment ? { pierceMagicalConcealment: true } : {}),
    ...(pierceNaturalConcealment ? { pierceNaturalConcealment: true } : {}),
    ...(combinedMagical > 0 ? { targetMagicalConcealmentPercent: combinedMagical } : {}),
    ...(combinedNatural > 0 ? { targetNaturalConcealmentPercent: combinedNatural } : {}),
    ...(tileLight.isMagicalDarkness === true ? { isMagicalDarkness: true } : {})
  });

  let visualConcealmentPercent: number = sensory.missChancePercent;
  if (params.observerAvertingGaze === true) {
    visualConcealmentPercent = Math.max(visualConcealmentPercent, TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT);
  }

  return {
    visualConcealmentPercent,
    nonVisualMissChancePercent,
    visible: visualConcealmentPercent < TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT,
    pinpointed: sensory.pinpointed,
    blocksAoO: visualConcealmentPercent >= TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT
  };
}

/**
 * Evaluates whether `attackerId` is visually unseen by `defenderId` via the canonical
 * `resolveActorCombatConcealment` SPOC (in reverse: defender observing attacker).
 *
 * Per PHB p. 151–152, an unseen attacker denies the defender's Dex bonus to AC (honoring
 * Uncanny Dodge downstream via `flatFootedAC`) and gains a `+2` attack bonus — suppressed
 * when the defender is already `blinded` (`-2 AC`) to avoid double-dipping.
 *
 * @param params Structured attacker/defender perception inputs.
 * @returns Unseen status, Dex-denial flag, and applicable unseen attack bonus (`0` or `2`).
 */
export function evaluateUnseenAttackerStatus(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly attackerEval?: DnD35EntityDAGResult | null | undefined;
  readonly defenderEval?: DnD35EntityDAGResult | null | undefined;
  readonly attackerPos?: PositionComponent | undefined;
  readonly defenderPos?: PositionComponent | undefined;
}): UnseenAttackerEvaluationResult {
  const { state, attackerId, defenderId } = params;
  const atkEval = params.attackerEval !== undefined ? params.attackerEval : evaluateDnD35eEntityDAG(state, attackerId);
  const defEval = params.defenderEval !== undefined ? params.defenderEval : evaluateDnD35eEntityDAG(state, defenderId);

  const reversePerception = resolveActorCombatConcealment({
    state,
    observerId: defenderId,
    targetId: attackerId,
    observerEval: defEval,
    targetEval: atkEval,
    ...(params.defenderPos ? { observerPos: params.defenderPos } : {}),
    ...(params.attackerPos ? { targetPos: params.attackerPos } : {})
  });

  if (reversePerception.visualConcealmentPercent < TOTAL_CONCEALMENT_MISS_CHANCE_PERCENT) {
    return {
      attackerUnseenByDefender: false,
      denyDefenderDex: false,
      unseenAttackBonus: 0
    };
  }

  const defenderSelfTags = defEval?.selfTags ?? [];
  const defenderBlinded =
    defenderSelfTags.includes(DND35E_STATUS_TAG.ConditionBlinded) ||
    (defEval?.dndData.conditions.includes('blinded') ?? false);

  return {
    attackerUnseenByDefender: true,
    denyDefenderDex: true,
    unseenAttackBonus: defenderBlinded ? 0 : UNSEEN_ATTACKER_ATTACK_BONUS
  };
}

/**
 * Resolves effective Scent detection distance in feet against a target, applying downwind/upwind/water rules
 * and target-side `incoming_scent_range_delta` / `incoming_scent_range_multiplier` modifiers (e.g., *Pass Without Trace*).
 */
export function resolveEffectiveScentDetectionRangeFt(params: {
  readonly baseScentRangeFt: number;
  readonly targetModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly targetSelfTags?: ReadonlyArray<string> | undefined;
  readonly windCondition?: 'none' | 'downwind' | 'upwind' | undefined;
  readonly submerged?: boolean | undefined;
  readonly hasAquaticScent?: boolean | undefined;
}): number {
  if (params.baseScentRangeFt <= 0) return 0;
  if (params.submerged === true && params.hasAquaticScent !== true) return 0;

  let range = params.baseScentRangeFt;
  if (params.windCondition === 'downwind') range *= DOWNWIND_SCENT_MULTIPLIER;
  else if (params.windCondition === 'upwind') range *= UPWIND_SCENT_MULTIPLIER;

  const mods = params.targetModifiers ?? [];
  const multMods = mods.filter((m) => m.targetStat === DND35E_SENSE_STAT_KEY.IncomingScentMultiplier);
  if (multMods.length > 0) {
    for (const m of multMods) {
      if (
        m.condition &&
        !matchesEntityTagCondition(m.condition, params.targetSelfTags ?? [], [], params.targetSelfTags ?? [])
      ) {
        continue;
      }
      range *= Math.max(0, m.value);
    }
  }
  const deltaMods = mods.filter((m) => m.targetStat === DND35E_SENSE_STAT_KEY.IncomingScentDelta);
  if (deltaMods.length > 0) {
    range += resolveTypedModifiers(deltaMods, { selfTags: params.targetSelfTags ?? [] });
  }

  return Math.max(0, Math.floor(range));
}

/**
 * Executes a `'sense_overlay'` resource-pool ability, applying a temporary sensory status
 * for `durationMinutesPerHd * max(1, HD)` minutes.
 */
export function executeSenseOverlayPoolAction(
  state: GameState,
  actorId: EntityId,
  action: SenseOverlayAction,
  abilityLabel: string
): GameState {
  const dndData = getDnD35EntityData(state, actorId);
  const totalHd = Math.max(1, aggregateProgressionChassis(dndData.tracks, 0).totalHD);
  const durationRounds = Math.max(1, Math.round(action.durationMinutesPerHd * totalHd * ROUNDS_PER_MINUTE));
  const grantedTags = action.grantsSelfTag ? [action.grantsSelfTag] : [`sense_overlay:${action.senseType}`];

  const nextState = applyStatusEffect(state, actorId, action.statusId, durationRounds, actorId, undefined, {
    displayName: abilityLabel,
    polarity: 'buff',
    replaceExisting: true,
    grantedTags
  });

  return addMessage(
    nextState,
    `${abilityLabel}: ${resolveEntityDisplayName(nextState, actorId, 'Actor')} gains ${action.senseType} (${action.rangeFt} ft) for ${durationRounds} rounds.`,
    MessageLogCategory.System
  );
}

/**
 * Executes a `'proximity_sense_sweep'` resource-pool ability, sweeping nearby enemies within
 * the declared sense radius (honoring `requiredSelfTagsAny` and `maxDarkvisionOverrideFt`).
 */
export function executeProximitySenseSweep(
  state: GameState,
  actorId: EntityId,
  action: ProximitySweepAction,
  abilityLabel: string
): GameState {
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  const selfTags = dag?.selfTags ?? [];
  if (action.requiredSelfTagsAny.length > 0 && !action.requiredSelfTagsAny.some((t) => selfTags.includes(t))) {
    return addMessage(
      state,
      `${abilityLabel}: Prerequisites for sense sweep not met (requires ${action.requiredSelfTagsAny.join(' or ')}).`,
      MessageLogCategory.System
    );
  }

  const effectiveRangeFt =
    action.maxDarkvisionOverrideFt !== undefined
      ? Math.max(action.rangeFt, action.maxDarkvisionOverrideFt)
      : action.rangeFt;
  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const detectedNames: string[] = [];

  if (actorPos) {
    for (const eid of state.entities) {
      if (eid === actorId) continue;
      const fighter = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
      const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || !pos || !isHostile(state, actorId, eid)) continue;
      if (
        measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          pos.x,
          pos.y,
          pos.footprintWidth ?? 1,
          pos.footprintHeight ?? 1
        ) <= effectiveRangeFt
      ) {
        detectedNames.push(resolveEntityDisplayName(state, eid, `Entity #${eid}`));
      }
    }
  }

  const summary =
    detectedNames.length > 0
      ? `Detected ${detectedNames.length} hostile(s) within ${effectiveRangeFt} ft: ${detectedNames.join(', ')}.`
      : `No hostiles detected within ${effectiveRangeFt} ft (${action.senseType}).`;
  return addMessage(state, `${abilityLabel}: ${summary}`, MessageLogCategory.System);
}
