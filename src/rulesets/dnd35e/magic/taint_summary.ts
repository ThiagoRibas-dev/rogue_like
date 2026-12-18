/**
 * @file Leaf Heroes of Horror Taint Threshold, Immunity, Summary & Aura Detection Helpers (`Gap 10`).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { ComponentType, type PositionComponent, type RulesetDataComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeEffectiveAbilityScore } from '../abilities.ts';
import {
  DND35E_ALIGNMENT_TAG,
  DND35E_CREATURE_TYPE_TAG,
  DND35E_RULE_KEY,
  DND35E_STAT_TARGET,
  DND35E_SUBTYPE_TAG,
  DND35E_TAINT_TAG
} from '../constants/protocol_keys.constants.ts';
import { evaluateEffectBundle, parseParameterizedFeatId } from '../effect_bundle.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import type { AbilityId, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import { type DnD35RuleOverrideEntry, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Canonical Heroes of Horror taint severity tier. */
export type TaintSeverityTier = 'none' | 'mild' | 'moderate' | 'severe';

/** Computed pre-taint thresholds for Corruption and Depravity severity progression. */
export interface ActorTaintThresholds {
  readonly corruptionAbility: AbilityId;
  readonly depravityAbility: AbilityId;
  readonly corruptionBaseScore: number;
  readonly depravityBaseScore: number;
  readonly moderateCorruptionMin: number;
  readonly severeCorruptionMin: number;
  readonly moderateDepravityMin: number;
  readonly severeDepravityMin: number;
}

/** Complete projected taint summary for an actor (`resolveActorTaintSummary`). */
export interface ActorTaintSummary {
  readonly corruption: number;
  readonly depravity: number;
  readonly corruptionSeverity: TaintSeverityTier;
  readonly depravitySeverity: TaintSeverityTier;
  readonly maxSeverity: TaintSeverityTier;
  readonly isTainted: boolean;
  readonly isImmune: boolean;
  readonly thresholds: ActorTaintThresholds;
  readonly emittedTags: ReadonlyArray<string>;
  readonly severityModifiers: ReadonlyArray<StatModifier>;
}

/** Detected taint aura entry returned by `detectActorTaintAura`. */
export interface TaintAuraDetectionEntry {
  readonly entityId: EntityId;
  readonly name: string;
  readonly distanceFt: number;
  readonly corruption: number;
  readonly depravity: number;
  readonly maxSeverity: TaintSeverityTier;
}

const SEVERITY_ORDER: Readonly<Record<TaintSeverityTier, number>> = { none: 0, mild: 1, moderate: 2, severe: 3 };
const MILD_PENALTY = -1;
const MODERATE_PENALTY = -2;
const SEVERE_PENALTY = -4;

function scoreSeverity(score: number, moderateMin: number, severeMin: number): TaintSeverityTier {
  if (score <= 0) return DND35E_TAINT_TAG.SeverityNone;
  if (score >= severeMin) return DND35E_TAINT_TAG.SeveritySevere;
  if (score >= moderateMin) return DND35E_TAINT_TAG.SeverityModerate;
  return DND35E_TAINT_TAG.SeverityMild;
}

function hasRuleTrue(rules: ReadonlyArray<DnD35RuleOverrideEntry> | undefined, key: string): boolean {
  return rules?.some((r) => r.ruleKey === key && r.value === true) ?? false;
}

/** Reads raw `DnD35EntityData` from `RulesetDataComponent` on `entityId`. */
export function readTaintEntityData(state: Readonly<GameState>, entityId: EntityId): DnD35EntityData | undefined {
  const comp = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  if (comp && comp.rulesetId === 'dnd35e' && comp.payload['archetypeId'] !== undefined) {
    return comp.payload as unknown as DnD35EntityData;
  }
  return undefined;
}

function buildAxisSeverityModifier(
  axis: 'corruption' | 'depravity',
  severity: TaintSeverityTier,
  abilityTarget: AbilityId
): StatModifier | undefined {
  if (severity === DND35E_TAINT_TAG.SeverityNone) return undefined;
  const isMild = severity === DND35E_TAINT_TAG.SeverityMild;
  const targetStat = isMild ? (axis === 'corruption' ? DND35E_STAT_TARGET.SkillConcentration : 'will') : abilityTarget;
  const value = isMild
    ? MILD_PENALTY
    : severity === DND35E_TAINT_TAG.SeverityModerate
      ? MODERATE_PENALTY
      : SEVERE_PENALTY;
  return {
    targetStat,
    value,
    bonusType: 'untyped',
    sourceId: `taint:${axis}:${severity}`,
    sourcePath: `taint:${axis}/${severity}`,
    origin: 'ex'
  };
}

/** Resolves whether an actor is immune to Taint gain via rule overrides, semantic tags, or active feats. */
export function isActorTaintImmune(
  state: Readonly<GameState>,
  dndData: DnD35EntityData,
  ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry>,
  selfTags?: ReadonlyArray<string>
): boolean {
  if (
    hasRuleTrue(ruleOverrides, DND35E_RULE_KEY.TaintImmunity) ||
    selfTags?.includes(DND35E_TAINT_TAG.Immune) ||
    dndData.immunities.includes(DND35E_RULE_KEY.TaintImmunity)
  ) {
    return true;
  }
  const sysContent = getDnD35SystemContent(state.campaign);
  const suppressed = dndData.suppressedBundleIds ?? [];
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    if (suppressed.includes(rawFeatId) || suppressed.includes(baseFeatId)) continue;
    const featDef = sysContent?.feats?.[rawFeatId] ?? sysContent?.feats?.[baseFeatId];
    if (!featDef) continue;
    if ((featDef.ruleOverrides ?? []).some((r) => r.ruleKey === DND35E_RULE_KEY.TaintImmunity && r.value === true)) {
      return true;
    }
    if (featDef.effectBundle) {
      const ev = evaluateEffectBundle(featDef.effectBundle, `feat:${baseFeatId}`, suppressed);
      if (
        ev.grantedTags.includes(DND35E_TAINT_TAG.Immune) ||
        hasRuleTrue(ev.ruleOverrides, DND35E_RULE_KEY.TaintImmunity)
      ) {
        return true;
      }
    }
  }
  return false;
}

function resolveActorTaintThresholds(
  dndData: DnD35EntityData,
  ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry>,
  selfTags?: ReadonlyArray<string>
): ActorTaintThresholds {
  const isUndead = dndData.creatureType === 'undead' || Boolean(selfTags?.includes(DND35E_CREATURE_TYPE_TAG.Undead));
  const isEvilOutsider =
    (dndData.creatureType === 'outsider' || Boolean(selfTags?.includes(DND35E_CREATURE_TYPE_TAG.Outsider))) &&
    ((dndData.subtypes ?? []).includes('evil') ||
      Boolean(selfTags?.includes(DND35E_SUBTYPE_TAG.Evil)) ||
      Boolean(selfTags?.includes(DND35E_ALIGNMENT_TAG.Evil)));
  const useCha =
    isUndead ||
    isEvilOutsider ||
    hasRuleTrue(ruleOverrides, DND35E_RULE_KEY.TaintUseChaThresholds) ||
    Boolean(selfTags?.includes(DND35E_TAINT_TAG.UseChaThresholds));

  const corruptionAbility: AbilityId = useCha ? 'cha' : 'con';
  const depravityAbility: AbilityId = useCha ? 'cha' : 'wis';
  const readScore = (ab: AbilityId): number =>
    Math.max(1, (dndData.abilityScores?.[ab] ? computeEffectiveAbilityScore(dndData.abilityScores[ab]) : null) ?? 10);
  const cScore = readScore(corruptionAbility);
  const dScore = readScore(depravityAbility);

  return {
    corruptionAbility,
    depravityAbility,
    corruptionBaseScore: cScore,
    depravityBaseScore: dScore,
    moderateCorruptionMin: Math.max(2, Math.floor(cScore / 2)),
    severeCorruptionMin: Math.max(3, cScore),
    moderateDepravityMin: Math.max(2, Math.floor(dScore / 2)),
    severeDepravityMin: Math.max(3, dScore)
  };
}

/** Evaluates an actor's full Taint summary (thresholds, severities, emitted tags, and severity penalties). */
export function resolveActorTaintSummary(
  dndData: DnD35EntityData,
  ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry>,
  selfTags?: ReadonlyArray<string>,
  explicitImmune?: boolean
): ActorTaintSummary {
  const isImmune =
    explicitImmune ??
    (hasRuleTrue(ruleOverrides, DND35E_RULE_KEY.TaintImmunity) || Boolean(selfTags?.includes(DND35E_TAINT_TAG.Immune)));
  const thresholds = resolveActorTaintThresholds(dndData, ruleOverrides, selfTags);
  const corruption = isImmune ? 0 : Math.max(0, dndData.taint?.corruption ?? 0);
  const depravity = isImmune ? 0 : Math.max(0, dndData.taint?.depravity ?? 0);
  const corruptionSeverity = scoreSeverity(
    corruption,
    thresholds.moderateCorruptionMin,
    thresholds.severeCorruptionMin
  );
  const depravitySeverity = scoreSeverity(depravity, thresholds.moderateDepravityMin, thresholds.severeDepravityMin);
  const maxSeverity =
    SEVERITY_ORDER[corruptionSeverity] >= SEVERITY_ORDER[depravitySeverity] ? corruptionSeverity : depravitySeverity;
  const isTainted = !isImmune && (corruption >= 1 || depravity >= 1);

  const emittedTags: string[] = [
    `${DND35E_TAINT_TAG.CorruptionPrefix}${corruptionSeverity}`,
    `${DND35E_TAINT_TAG.DepravityPrefix}${depravitySeverity}`,
    ...(isTainted ? [DND35E_TAINT_TAG.Tainted] : [])
  ];
  const cMod = buildAxisSeverityModifier('corruption', corruptionSeverity, thresholds.corruptionAbility);
  const dMod = buildAxisSeverityModifier('depravity', depravitySeverity, thresholds.depravityAbility);
  return {
    corruption,
    depravity,
    corruptionSeverity,
    depravitySeverity,
    maxSeverity,
    isTainted,
    isImmune,
    thresholds,
    emittedTags,
    severityModifiers: [...(cMod ? [cMod] : []), ...(dMod ? [dMod] : [])]
  };
}

/** Scans actors within `rangeFt` of `observerId` for nonzero Corruption or Depravity auras. */
export function detectActorTaintAura(
  state: Readonly<GameState>,
  observerId: EntityId,
  rangeFt: number
): ReadonlyArray<TaintAuraDetectionEntry> {
  const obsPos = getComponent(state, observerId, ComponentType.Position) as PositionComponent | undefined;
  const detected: TaintAuraDetectionEntry[] = [];
  for (const eid of state.entities) {
    if (!getComponent(state, eid, ComponentType.Fighter)) continue;
    const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
    const distFt =
      obsPos && pos ? measureDnD35Distance3DFt(obsPos.x, obsPos.y, obsPos.z ?? 0, pos.x, pos.y, pos.z ?? 0) : 0;
    if (eid !== observerId && obsPos && (!pos || distFt > rangeFt)) continue;
    const dndData = readTaintEntityData(state, eid);
    if (!dndData) continue;
    const summary = resolveActorTaintSummary(dndData, undefined, undefined, isActorTaintImmune(state, dndData));
    if (!summary.isTainted) continue;
    detected.push({
      entityId: eid,
      name: resolveEntityDisplayName(state, eid, `Entity #${eid}`),
      distanceFt: distFt,
      corruption: summary.corruption,
      depravity: summary.depravity,
      maxSeverity: summary.maxSeverity
    });
  }
  return detected;
}
