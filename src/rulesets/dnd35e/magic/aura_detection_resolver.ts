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

/** Structured result of `executeAuraDetectionSweep`. */
export interface AuraDetectionSweepResult {
  readonly state: GameState;
  readonly round: 1 | 2 | 3;
  readonly detectMagicActive: boolean;
  readonly detectEvilActive: boolean;
  readonly magicAuras: ReadonlyArray<DetectedMagicAuraEntry>;
  readonly alignmentAuras: ReadonlyArray<DetectedAlignmentAuraEntry>;
  readonly substances: ReadonlyArray<DetectedSubstanceEntry>;
}

function readDndData(state: Readonly<GameState>, eid: EntityId): DnD35EntityData | undefined {
  const c = getComponent(state as GameState, eid, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  return c?.rulesetId === 'dnd35e' ? (c.payload as unknown as DnD35EntityData) : undefined;
}

function collectSubstanceProfiles(
  dndData: DnD35EntityData | undefined,
  sys: DnD35SystemContent | null
): ReadonlyArray<DnD35SubstanceDetectionProfile> {
  if (!dndData || !sys?.feats) return [];
  const out: DnD35SubstanceDetectionProfile[] = [];
  for (const rawFeatId of dndData.feats ?? []) {
    const fDef = sys.feats[rawFeatId] ?? sys.feats[parseParameterizedFeatId(rawFeatId).baseFeatId];
    if (!fDef) continue;
    out.push(...(fDef.substanceDetectionProfiles ?? []), ...(fDef.effectBundle?.substanceDetectionProfiles ?? []));
  }
  return out;
}

function resolveMagicAuraPotency(casterLevel: number): 'faint' | 'moderate' | 'strong' | 'overwhelming' {
  if (casterLevel >= 21) return 'overwhelming';
  if (casterLevel >= 12) return 'strong';
  if (casterLevel >= 4) return 'moderate';
  return 'faint';
}

function resolveEvilAuraStrength(
  dnd: DnD35EntityData,
  targetTags: ReadonlyArray<string>
): 'faint' | 'moderate' | 'strong' | 'overwhelming' {
  const totalHd = Math.max(1, aggregateProgressionChassis(dnd.tracks, 0).totalHD);
  const isEvilOutsiderOrElemental =
    dnd.creatureType === 'outsider' ||
    dnd.creatureType === 'elemental' ||
    targetTags.includes('type:outsider') ||
    targetTags.includes('type:elemental');
  const clericLevels = dnd.tracks.find((t) => t.trackId === 'cleric')?.levels ?? 0;
  if (isEvilOutsiderOrElemental || clericLevels > 0) {
    const effLevel = clericLevels > 0 ? Math.max(totalHd, clericLevels) : totalHd;
    if (effLevel >= 11) return 'overwhelming';
    if (effLevel >= 5) return 'strong';
    if (effLevel >= 2) return 'moderate';
    return 'faint';
  }
  const isUndead = dnd.creatureType === 'undead' || targetTags.includes('type:undead');
  if (isUndead) {
    if (totalHd >= 21) return 'overwhelming';
    if (totalHd >= 9) return 'strong';
    if (totalHd >= 3) return 'moderate';
    return 'faint';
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
  const detectEvilActive = obsDag?.selfTags.includes(DND35E_DETECT_KEY.SenseDetectEvil) ?? false;
  const profiles = collectSubstanceProfiles(obsDnd, sys);
  const obsPos = getComponent(state, observerId, ComponentType.Position) as PositionComponent | undefined;

  const magicAuras: DetectedMagicAuraEntry[] = [];
  const alignmentAuras: DetectedAlignmentAuraEntry[] = [];
  const substances: DetectedSubstanceEntry[] = [];

  for (const eid of state.entities) {
    const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
    const distFt =
      obsPos && pos ? measureDnD35Distance3DFt(obsPos.x, obsPos.y, obsPos.z ?? 0, pos.x, pos.y, pos.z ?? 0) : 0;
    if (eid !== observerId && obsPos && (!pos || distFt > rangeFt)) continue;

    if (detectMagicActive) {
      const statuses = getComponent(state, eid, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
      const itemComp = getComponent(state, eid, ComponentType.Item) as ItemComponent | undefined;
      const activeBuffs = (statuses?.activeEffects ?? []).filter(
        (e) => (e.duration > 0 || e.isPermanent) && e.sourcePath
      );
      const itemCl = itemComp?.casterLevel ?? 0;
      const auraCount = activeBuffs.length + (itemCl > 0 ? 1 : 0);
      if (auraCount > 0) {
        const maxCl = Math.max(itemCl, ...activeBuffs.map((e) => e.casterLevel ?? 1), 1);
        const schools =
          clampedRound >= 3
            ? Array.from(new Set(activeBuffs.map((e) => sys?.spells?.[e.effectId]?.school ?? 'universal')))
            : [];
        magicAuras.push({
          entityId: eid,
          name: resolveEntityDisplayName(state, eid, `Target #${eid}`),
          distanceFt: distFt,
          auraCount: clampedRound >= 2 ? auraCount : 1,
          strongestPotencyLabel: resolveMagicAuraPotency(maxCl),
          schools
        });
      }
    }

    if (detectEvilActive && eid !== observerId) {
      const targetDnd = readDndData(state, eid);
      if (targetDnd) {
        const targetDag = evaluateDnD35eEntityDAG(state, eid);
        const targetTags = targetDag?.selfTags ?? [];
        const isEvil =
          (targetDnd.alignment?.endsWith('E') ?? false) ||
          targetTags.includes('alignment:evil') ||
          targetTags.includes('subtype:evil') ||
          targetTags.includes('aura:evil') ||
          (targetDnd.subtypes?.includes('evil') ?? false);
        if (isEvil) {
          alignmentAuras.push({
            entityId: eid,
            name: resolveEntityDisplayName(state, eid, `Target #${eid}`),
            alignmentAxis: 'evil',
            distanceFt: distFt,
            auraStrength: resolveEvilAuraStrength(targetDnd, targetTags)
          });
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
    magicAuras,
    alignmentAuras,
    substances
  };
}
