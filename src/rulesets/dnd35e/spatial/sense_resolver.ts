import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_SENSE_STAT_KEY, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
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
import { measureFootprintToFootprintDistanceFt } from './footprint_resolver.ts';

const DEFAULT_TAG_DARKVISION_FT = 60;
const DEFAULT_TAG_TREMORSENSE_FT = 60;
const DEFAULT_TAG_SCENT_FT = 30;
const ROUNDS_PER_MINUTE = 10;
const DOWNWIND_SCENT_MULTIPLIER = 2;
const UPWIND_SCENT_MULTIPLIER = 0.5;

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

  const seeInDarkness = tags.includes(DND35E_TRAIT_TAG.SeeInDarkness);
  return {
    lowLightVision,
    darkvisionRangeFt,
    blindsenseRangeFt,
    blindsightRangeFt,
    tremorsenseRangeFt,
    scentRangeFt,
    ...(seeInDarkness ? { seeInDarkness: true } : {})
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
