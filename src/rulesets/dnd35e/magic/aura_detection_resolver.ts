/**
 * @file Declarative 3-Round Concentration Aura & Substance Detection SPOC (`aura_detection_resolver.ts` — Gap 23).
 * Scans nearby actors/items/tiles when `detect_magic_active` / `senses:detect_magic` is active,
 * escalating across Round 1 (presence), Round 2 (aura count & strongest potency), and Round 3
 * (schools/substances & potency grades from declarative `substanceDetectionProfiles[]`).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type ItemComponent,
  type PositionComponent,
  type RulesetDataComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_DETECT_KEY } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import {
  type DnD35SubstanceDetectionProfile,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { isEntityInAntimagicZone } from './antimagic_zone.ts';
import { resolveItemOrEntityAuraMask } from './illusion_mask_resolver.ts';

/** Detected magical/psionic aura entry returned by `executeAuraDetectionSweep`. */
export interface DetectedMagicAuraEntry {
  readonly entityId: EntityId;
  readonly name: string;
  readonly distanceFt: number;
  readonly auraCount: number;
  readonly strongestPotencyLabel: 'faint' | 'moderate' | 'strong' | 'overwhelming';
  readonly schools: ReadonlyArray<string>;
}

/** Detected custom substance entry matched against a `DnD35SubstanceDetectionProfile` (`Gap 23`). */
export interface DetectedSubstanceEntry {
  readonly entityId: EntityId;
  readonly name: string;
  readonly substanceId: string;
  readonly amount: number;
  readonly potencyLabel: string;
  readonly distanceFt: number;
}

/** Detected alignment aura entry returned by `executeAuraDetectionSweep` (e.g. Paladin *Detect Evil*). */
export interface DetectedAlignmentAuraEntry {
  readonly entityId: EntityId;
  readonly name: string;
  readonly alignmentAxis: 'evil' | 'good' | 'lawful' | 'chaotic';
  readonly distanceFt: number;
  readonly auraStrength: 'faint' | 'moderate' | 'strong' | 'overwhelming';
}

/** Alignment axes detectable by SRD Detect Evil/Good/Law/Chaos sweeps. */
export type AlignmentAuraAxis = 'evil' | 'good' | 'lawful' | 'chaotic';

/** Structured result of `executeAuraDetectionSweep`. */
export interface AuraDetectionSweepResult {
  readonly state: GameState;
  readonly round: 1 | 2 | 3;
  readonly detectMagicActive: boolean;
  readonly detectEvilActive: boolean;
  readonly activeAlignmentAxes: ReadonlyArray<AlignmentAuraAxis>;
  readonly magicAuras: ReadonlyArray<DetectedMagicAuraEntry>;
  readonly alignmentAuras: ReadonlyArray<DetectedAlignmentAuraEntry>;
  readonly substances: ReadonlyArray<DetectedSubstanceEntry>;
}

function readDndData(state: Readonly<GameState>, eid: EntityId): DnD35EntityData | undefined {
  const c = getComponent(state as GameState, eid, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  return c?.rulesetId === 'dnd35e' ? (c.payload as unknown as DnD35EntityData) : undefined;
}

function collectSubstanceProfiles(
  state: Readonly<GameState>,
  observerId: EntityId,
  dndData: DnD35EntityData | undefined,
  sys: DnD35SystemContent | null
): ReadonlyArray<DnD35SubstanceDetectionProfile> {
  if (!sys) return [];
  const out: DnD35SubstanceDetectionProfile[] = [];
  if (dndData && sys.feats) {
    for (const rawFeatId of dndData.feats ?? []) {
      const fDef = sys.feats[rawFeatId] ?? sys.feats[parseParameterizedFeatId(rawFeatId).baseFeatId];
      if (!fDef) continue;
      out.push(...(fDef.substanceDetectionProfiles ?? []), ...(fDef.effectBundle?.substanceDetectionProfiles ?? []));
    }
  }
  const statusComp = getComponent(state as GameState, observerId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (statusComp && sys.spells) {
    const suspended = collectSuspendedStatusSets(statusComp.activeEffects);
    const inAmf = isEntityInAntimagicZone(state, observerId);
    for (const eff of statusComp.activeEffects) {
      if (eff.duration <= 0 && eff.isPermanent !== true) continue;
      const statusDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
      if (isStatusEffectSuspended(eff, statusDef, suspended)) continue;
      const spellId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
      const spDef = sys.spells[spellId];
      if (!spDef) continue;
      if (inAmf && spDef.classification !== 'ex') continue;
      if (spDef.effectBundle?.substanceDetectionProfiles?.length) {
        out.push(...spDef.effectBundle.substanceDetectionProfiles);
      }
      for (const unit of spDef.effectUnits ?? []) {
        if (unit.type === 'stat_bundle' && unit.effectBundle.substanceDetectionProfiles?.length) {
          out.push(...unit.effectBundle.substanceDetectionProfiles);
        }
      }
    }
  }
  return out;
}

function resolveMagicAuraPotency(casterLevel: number): 'faint' | 'moderate' | 'strong' | 'overwhelming' {
  if (casterLevel >= 21) return 'overwhelming';
  if (casterLevel >= 12) return 'strong';
  if (casterLevel >= 4) return 'moderate';
  return 'faint';
}

interface AlignmentDetectAxisSpec {
  readonly axis: AlignmentAuraAxis;
  readonly senseTag: string;
  readonly alignmentCode: 'E' | 'G' | 'L' | 'C';
  readonly alignmentPos: 'law_chaos' | 'good_evil';
  readonly subtype: string;
  readonly tagName: string;
}

const ALIGNMENT_DETECT_SPECS: ReadonlyArray<AlignmentDetectAxisSpec> = [
  {
    axis: 'evil',
    senseTag: DND35E_DETECT_KEY.SenseDetectEvil,
    alignmentCode: 'E',
    alignmentPos: 'good_evil',
    subtype: 'evil',
    tagName: 'evil'
  },
  {
    axis: 'good',
    senseTag: DND35E_DETECT_KEY.SenseDetectGood,
    alignmentCode: 'G',
    alignmentPos: 'good_evil',
    subtype: 'good',
    tagName: 'good'
  },
  {
    axis: 'lawful',
    senseTag: DND35E_DETECT_KEY.SenseDetectLaw,
    alignmentCode: 'L',
    alignmentPos: 'law_chaos',
    subtype: 'lawful',
    tagName: 'lawful'
  },
  {
    axis: 'chaotic',
    senseTag: DND35E_DETECT_KEY.SenseDetectChaos,
    alignmentCode: 'C',
    alignmentPos: 'law_chaos',
    subtype: 'chaotic',
    tagName: 'chaotic'
  }
];

function resolveAlignmentAuraStrength(
  dnd: DnD35EntityData,
  targetTags: ReadonlyArray<string>,
  axis: AlignmentAuraAxis
): 'faint' | 'moderate' | 'strong' | 'overwhelming' {
  const totalHd = Math.max(1, aggregateProgressionChassis(dnd.tracks, 0).totalHD);
  const isOutsiderOrElemental =
    dnd.creatureType === 'outsider' ||
    dnd.creatureType === 'elemental' ||
    targetTags.includes('type:outsider') ||
    targetTags.includes('type:elemental');
  const clericLevels = dnd.tracks.find((t) => t.trackId === 'cleric')?.levels ?? 0;
  const auraPoolLevel = dnd.scalingPools?.[`aura_${axis}_effective_level`] ?? 0;
  const divineAuraLevel = clericLevels + auraPoolLevel;
  if (isOutsiderOrElemental || divineAuraLevel > 0) {
    const effLevel = divineAuraLevel > 0 ? Math.max(isOutsiderOrElemental ? totalHd : 0, divineAuraLevel) : totalHd;
    if (effLevel >= 11) return 'overwhelming';
    if (effLevel >= 5) return 'strong';
    if (effLevel >= 2) return 'moderate';
    return 'faint';
  }
  if (axis === 'evil') {
    const isUndead = dnd.creatureType === 'undead' || targetTags.includes('type:undead');
    if (isUndead) {
      if (totalHd >= 21) return 'overwhelming';
      if (totalHd >= 9) return 'strong';
      if (totalHd >= 3) return 'moderate';
      return 'faint';
    }
  }
  if (totalHd >= 51) return 'overwhelming';
  if (totalHd >= 26) return 'strong';
  if (totalHd >= 11) return 'moderate';
  return 'faint';
}

function resolveSubstanceAmount(state: Readonly<GameState>, eid: EntityId, substanceId: string): number {
  const dnd = readDndData(state, eid);
  let best = Math.max(0, dnd?.substancePotencies?.[substanceId] ?? 0);
  const tagComp = getComponent(state as GameState, eid, ComponentType.Tags) as TagsComponent | undefined;
  const prefix = `${DND35E_DETECT_KEY.SubstanceTagPrefix}${substanceId}:`;
  for (const t of tagComp?.tags ?? []) {
    if (t.startsWith(prefix)) {
      const n = Number(t.slice(prefix.length));
      if (Number.isFinite(n) && n > best) best = n;
    }
  }
  return best;
}

function matchPotencyLabel(profile: DnD35SubstanceDetectionProfile, amount: number): string {
  for (const th of profile.potencyThresholds) {
    if (amount >= th.minAmount && (th.maxAmount === undefined || amount <= th.maxAmount)) {
      return th.label;
    }
  }
  return 'present';
}

/**
 * Evaluates a Detect Magic / Substance Detection concentration sweep at `round` (`1 | 2 | 3`)
 * within `rangeFt` (default `60 ft`), revealing presence, aura counts/potency, and schools/substances.
 */
export function executeAuraDetectionSweep(
  state: GameState,
  observerId: EntityId,
  options?: { readonly concentrationRound?: number | undefined; readonly rangeFt?: number | undefined }
): AuraDetectionSweepResult {
  const clampedRound = Math.max(1, Math.min(3, Math.floor(options?.concentrationRound ?? 1))) as 1 | 2 | 3;
  const rangeFt = options?.rangeFt ?? 60;
  const sys = getDnD35SystemContent(state.campaign);
  const obsDag = evaluateDnD35eEntityDAG(state, observerId);
  const obsDnd = obsDag?.dndData ?? readDndData(state, observerId);
  const detectMagicActive =
    (obsDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_DETECT_KEY.RuleDetectMagicActive && r.value === true) ??
      false) ||
    (obsDag?.selfTags.includes(DND35E_DETECT_KEY.SenseDetectMagic) ?? false);
  const activeSpecs = ALIGNMENT_DETECT_SPECS.filter((spec) => obsDag?.selfTags.includes(spec.senseTag) ?? false);
  const activeAlignmentAxes: AlignmentAuraAxis[] = activeSpecs.map((spec) => spec.axis);
  const detectEvilActive = activeAlignmentAxes.includes('evil');
  const profiles = collectSubstanceProfiles(state, observerId, obsDnd, sys);
  const obsPos = getComponent(state, observerId, ComponentType.Position) as PositionComponent | undefined;

  const magicAuras: DetectedMagicAuraEntry[] = [];
  const alignmentAuras: DetectedAlignmentAuraEntry[] = [];
  const substances: DetectedSubstanceEntry[] = [];

  for (const eid of state.entities) {
    const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
    const distFt =
      obsPos && pos ? measureDnD35Distance3DFt(obsPos.x, obsPos.y, obsPos.z ?? 0, pos.x, pos.y, pos.z ?? 0) : 0;
    if (eid !== observerId && obsPos && (!pos || distFt > rangeFt)) continue;

    const auraMask =
      detectMagicActive || (activeSpecs.length > 0 && eid !== observerId)
        ? resolveItemOrEntityAuraMask(state, eid, observerId)
        : undefined;

    if (detectMagicActive && auraMask?.suppressed !== true) {
      const statuses = getComponent(state, eid, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
      const itemComp = getComponent(state, eid, ComponentType.Item) as ItemComponent | undefined;
      const activeBuffs = (statuses?.activeEffects ?? []).filter(
        (e) => (e.duration > 0 || e.isPermanent) && e.sourcePath
      );
      const itemCl = itemComp?.casterLevel ?? 0;
      const auraCount = activeBuffs.length + (itemCl > 0 ? 1 : 0);
      if (auraCount > 0 || auraMask?.overriddenSchool !== undefined) {
        const effectiveAuraCount = Math.max(1, auraCount);
        const maxCl = auraCount > 0 ? Math.max(itemCl, ...activeBuffs.map((e) => e.casterLevel ?? 1), 1) : 1;
        const schools =
          clampedRound >= 3
            ? auraMask?.overriddenSchool !== undefined
              ? [auraMask.overriddenSchool]
              : Array.from(new Set(activeBuffs.map((e) => sys?.spells?.[e.effectId]?.school ?? 'universal')))
            : [];
        magicAuras.push({
          entityId: eid,
          name: resolveEntityDisplayName(state, eid, `Target #${eid}`),
          distanceFt: distFt,
          auraCount: clampedRound >= 2 ? effectiveAuraCount : 1,
          strongestPotencyLabel: resolveMagicAuraPotency(maxCl),
          schools
        });
      }
    }

    if (activeSpecs.length > 0 && eid !== observerId && auraMask?.blockedByDivinationImmunity !== true) {
      const targetDnd = readDndData(state, eid);
      if (targetDnd) {
        const targetDag = evaluateDnD35eEntityDAG(state, eid);
        const targetTags = targetDag?.selfTags ?? [];
        for (const spec of activeSpecs) {
          const matchesAlignment =
            spec.alignmentPos === 'good_evil'
              ? (targetDnd.alignment?.endsWith(spec.alignmentCode) ?? false)
              : (targetDnd.alignment?.startsWith(spec.alignmentCode) ?? false);
          const hasAura =
            matchesAlignment ||
            targetTags.includes(`alignment:${spec.tagName}`) ||
            targetTags.includes(`subtype:${spec.subtype}`) ||
            targetTags.includes(`aura:${spec.tagName}`) ||
            (targetDnd.subtypes?.includes(spec.subtype) ?? false);
          if (hasAura) {
            alignmentAuras.push({
              entityId: eid,
              name: resolveEntityDisplayName(state, eid, `Target #${eid}`),
              alignmentAxis: spec.axis,
              distanceFt: distFt,
              auraStrength: resolveAlignmentAuraStrength(targetDnd, targetTags, spec.axis)
            });
          }
        }
      }
    }

    for (const profile of profiles) {
      if (profile.requiresDetectMagicActive && !detectMagicActive) continue;
      if (clampedRound < profile.revealPresenceRound || distFt > profile.rangeFt) continue;
      const amount = resolveSubstanceAmount(state, eid, profile.substanceId);
      if (amount <= 0) continue;
      substances.push({
        entityId: eid,
        name: resolveEntityDisplayName(state, eid, `Target #${eid}`),
        substanceId: profile.substanceId,
        amount,
        potencyLabel: clampedRound >= profile.revealPotencyRound ? matchPotencyLabel(profile, amount) : 'present',
        distanceFt: distFt
      });
    }
  }

  const nextState = addMessage(
    state,
    `Detect Auras (Round ${clampedRound}): ${magicAuras.length} magic aura(s), ${alignmentAuras.length} alignment aura(s), ${substances.length} substance source(s).`,
    MessageLogCategory.System
  );
  return {
    state: nextState,
    round: clampedRound,
    detectMagicActive,
    detectEvilActive,
    activeAlignmentAxes,
    magicAuras,
    alignmentAuras,
    substances
  };
}
