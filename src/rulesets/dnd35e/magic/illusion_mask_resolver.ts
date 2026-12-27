/**
 * @file Canonical Tier 2 D&D 3.5e Illusion & Divination Countermeasure SPOC (`illusion_mask_resolver.ts`).
 * Evaluates active `ActiveStatusEffect.illusionMask`, `ItemComponent.itemOverlays`, `PropertyOverlayComponent`,
 * overlapping `FieldComponent.illusionMask`, `divination` immunity (*Mind Blank*), and `divination_ward_dc`
 * caster-level checks (*Nondetection*) for both `executeInformationQuery` (`interceptInformationQuery`)
 * and `executeAuraDetectionSweep`.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { extractPropertyOverlayLayers } from '../../../core/ecs/property_overlay.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type ActiveStatusIllusionMask,
  type FieldComponent,
  type IllusionMaskKind,
  type ItemComponent,
  type PositionComponent,
  type PropertyOverlayComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { InformationQueryFinding, InformationQueryKind } from '../../../types/events.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveSavingThrow } from '../combat/damage_vitality.ts';
import { DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import {
  type DnD35IllusionMaskProfile,
  type DnD35SpellDefinition,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { isEntityInAntimagicZone } from './antimagic_zone.ts';

/** Canonical immunity token blocking divination spells and queries (*Mind Blank*). */
const DIVINATION_IMMUNITY_KEY = 'divination';
/** Semantic tag mirroring `divination` immunity. */
const DIVINATION_IMMUNITY_TAG = 'immune:divination';
/** Sentinel `maskedAuraSchool` value indicating a completely suppressed/nonmagical aura. */
const MASKED_AURA_NONE = 'none';
/** Base spell save DC constant (`10 + spellLevel + mod`). */
const BASE_ILLUSION_SAVE_DC = 10;
/** Default Will disbelief DC fallback when an overlay mask has no stored DC or spell level. */
const DEFAULT_DISBELIEF_DC = 15;
/** Default caster ability modifier fallback when deriving disbelief DC from a spell level alone. */
const DEFAULT_OVERLAY_ABILITY_MOD = 2;
/** Default field radius in feet when a `FieldComponent` omits `radiusFt`. */
const DEFAULT_FIELD_RADIUS_FT = 15;
/** Default deceptive scrying summary for `false_scrying` (*False Vision*). */
const DEFAULT_FALSE_VISION_SUMMARY = 'Your scrying reveals an unremarkable, mundane scene.';
/** Default deceptive summary for `sensory_screen` (*Screen*, *Veil*, *Hallucinatory Terrain*, *Mirage Arcana*). */
const DEFAULT_SENSORY_SCREEN_SUMMARY = 'Your divination reveals only an ordinary, unremarkable scene.';
/** Default prefix applied to `figment_field` perceptions when the observer has not disbelieved. */
const DEFAULT_FIGMENT_NOTE_PREFIX = 'Illusory figment perceived:';
/** Default summary when `aura_mask` hides a magical item from `identify_items`. */
const DEFAULT_MASKED_NONMAGICAL_SUMMARY = 'Item appears completely nonmagical.';

/** Divination query kinds intercepted by `false_scrying` (*False Vision*). */
const FALSE_SCRYING_QUERY_KINDS: ReadonlySet<InformationQueryKind> = new Set([
  'remote_perception',
  'locate_target',
  'surface_thoughts'
]);

/** Divination query kinds intercepted by `sensory_screen` (*Screen*, *Veil*, *Hallucinatory Terrain*, *Mirage Arcana*). */
const SENSORY_SCREEN_QUERY_KINDS: ReadonlySet<InformationQueryKind> = new Set([
  'remote_perception',
  'locate_target',
  'detect_hidden'
]);

/** Divination query kinds intercepted by `figment_field` (*Persistent Image*, *Permanent Image*). */
const FIGMENT_FIELD_QUERY_KINDS: ReadonlySet<InformationQueryKind> = new Set(['detect_hidden', 'remote_perception']);

/** Priority rank when multiple active illusion masks cover the same entity/position. */
const MASK_KIND_PRIORITY: Readonly<Record<IllusionMaskKind, number>> = {
  false_scrying: 4,
  sensory_screen: 3,
  aura_mask: 2,
  figment_field: 1
};

/** Input query descriptor matching `RulesetContract.interceptInformationQuery`. */
export interface DivinationInterceptRequest {
  readonly sourceId: string;
  readonly queryKind: InformationQueryKind;
  readonly rangeFt?: number | undefined;
  readonly targetEntityId?: EntityId | undefined;
  readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly maxItems?: number | undefined;
  readonly revealTargetLore?: boolean | undefined;
}

/** Structured evaluation of divination countermeasures protecting a single target entity. */
export interface EntityDivinationMaskEvaluation {
  readonly blockedByImmunity: boolean;
  readonly blockedByWard: boolean;
  readonly activeMask?: ActiveStatusIllusionMask | undefined;
  readonly observerDisbelieved: boolean;
}

/** Structured aura-masking evaluation consumed by `aura_detection_resolver.ts`. */
export interface AuraMaskResolutionResult {
  readonly suppressed: boolean;
  readonly overriddenSchool?: string | undefined;
  readonly blockedByDivinationImmunity?: boolean | undefined;
}

function extractSpellIllusionMaskProfile(
  spell: DnD35SpellDefinition | undefined
): DnD35IllusionMaskProfile | undefined {
  if (!spell) return undefined;
  if (spell.effectBundle?.illusionMaskProfile !== undefined) {
    return spell.effectBundle.illusionMaskProfile;
  }
  for (const unit of spell.effectUnits) {
    if (unit.type === 'stat_bundle' && unit.effectBundle.illusionMaskProfile !== undefined) {
      return unit.effectBundle.illusionMaskProfile;
    }
    if (unit.type === 'item_overlay' && unit.effectBundle?.illusionMaskProfile !== undefined) {
      return unit.effectBundle.illusionMaskProfile;
    }
    if (unit.type === 'spatial_field' && unit.illusionMaskProfile !== undefined) {
      return unit.illusionMaskProfile;
    }
  }
  return undefined;
}

function extractSpellIdFromSourcePath(source: string): string | undefined {
  if (!source.startsWith('spell:')) return undefined;
  const parts = source.split(':');
  return parts[1] && parts[1].length > 0 ? parts[1] : undefined;
}

function buildMaskFromSpellProfile(
  profile: DnD35IllusionMaskProfile,
  spell: DnD35SpellDefinition | undefined
): ActiveStatusIllusionMask {
  const derivedDc =
    spell !== undefined ? BASE_ILLUSION_SAVE_DC + spell.level + DEFAULT_OVERLAY_ABILITY_MOD : DEFAULT_DISBELIEF_DC;
  return {
    maskKind: profile.maskKind,
    ...(profile.maskedAuraSchool !== undefined ? { maskedAuraSchool: profile.maskedAuraSchool } : {}),
    willDisbeliefDc: derivedDc,
    ...(profile.falseSceneSummary !== undefined ? { falseSceneSummary: profile.falseSceneSummary } : {})
  };
}

function collectFieldIllusionMasksAtPos(
  state: Readonly<GameState>,
  pos: { readonly x: number; readonly y: number; readonly z?: number | undefined }
): ReadonlyArray<ActiveStatusIllusionMask> {
  const masks: ActiveStatusIllusionMask[] = [];
  for (const fid of state.entities) {
    const field = getComponent(state as GameState, fid, ComponentType.Field) as FieldComponent | undefined;
    if (!field || field.duration <= 0 || field.illusionMask === undefined) continue;
    const anchorPos =
      field.anchorEntityId !== undefined
        ? ((getComponent(state as GameState, field.anchorEntityId, ComponentType.Position) as
            PositionComponent | undefined) ??
          (getComponent(state as GameState, fid, ComponentType.Position) as PositionComponent | undefined))
        : (getComponent(state as GameState, fid, ComponentType.Position) as PositionComponent | undefined);
    if (!anchorPos) continue;
    const distFt = measureDnD35Distance3DFt(anchorPos.x, anchorPos.y, anchorPos.z ?? 0, pos.x, pos.y, pos.z ?? 0);
    const radiusFt = field.radiusFt ?? DEFAULT_FIELD_RADIUS_FT;
    if (distFt <= radiusFt) {
      masks.push(field.illusionMask);
    }
  }
  return masks;
}

function collectEntityIllusionMasks(
  state: Readonly<GameState>,
  targetId: EntityId,
  sys: DnD35SystemContent | null
): ReadonlyArray<ActiveStatusIllusionMask> {
  const masks: ActiveStatusIllusionMask[] = [];
  const inAmf = isEntityInAntimagicZone(state, targetId);

  const statusComp = getComponent(state as GameState, targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (statusComp && !inAmf) {
    const suspended = collectSuspendedStatusSets(statusComp.activeEffects);
    for (const eff of statusComp.activeEffects) {
      if (eff.duration <= 0 && eff.isPermanent !== true) continue;
      if (eff.illusionMask === undefined) continue;
      const statusDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
      if (isStatusEffectSuspended(eff, statusDef, suspended)) continue;
      masks.push(eff.illusionMask);
    }
  }

  const itemComp = getComponent(state as GameState, targetId, ComponentType.Item) as ItemComponent | undefined;
  if (itemComp?.itemOverlays && !inAmf) {
    for (const ov of itemComp.itemOverlays) {
      if (ov.isPermanent !== true && ov.remainingTurns <= 0) continue;
      const backingSpell = sys?.spells?.[ov.sourceId];
      const profile = extractSpellIllusionMaskProfile(backingSpell);
      if (profile !== undefined) {
        masks.push(buildMaskFromSpellProfile(profile, backingSpell));
      }
    }
  }

  const propOverlay = getComponent(state as GameState, targetId, ComponentType.PropertyOverlay) as
    PropertyOverlayComponent | undefined;
  if (propOverlay && !inAmf) {
    for (const layer of extractPropertyOverlayLayers(propOverlay)) {
      const spellId = extractSpellIdFromSourcePath(layer.source);
      if (!spellId) continue;
      const backingSpell = sys?.spells?.[spellId];
      const profile = extractSpellIllusionMaskProfile(backingSpell);
      if (profile !== undefined) {
        masks.push(buildMaskFromSpellProfile(profile, backingSpell));
      }
    }
  }

  const targetPos = getComponent(state as GameState, targetId, ComponentType.Position) as PositionComponent | undefined;
  if (targetPos) {
    masks.push(...collectFieldIllusionMasksAtPos(state, targetPos));
  }

  return masks;
}

function resolveObserverCasterLevel(state: Readonly<GameState>, observerId: EntityId): number {
  const obsDag = evaluateDnD35eEntityDAG(state as GameState, observerId);
  if (!obsDag) return 1;
  let bestCl = 0;
  for (const book of Object.values(obsDag.dndData.spellbooksByClass ?? {})) {
    if (book.effectiveCasterLevel > bestCl) {
      bestCl = book.effectiveCasterLevel;
    }
  }
  if (bestCl > 0) return bestCl;
  return Math.max(1, aggregateProgressionChassis(obsDag.dndData.tracks, 0).totalHD);
}

function doesMaskApplyToQuery(maskKind: IllusionMaskKind, queryKind: InformationQueryKind): boolean {
  switch (maskKind) {
    case 'false_scrying':
      return FALSE_SCRYING_QUERY_KINDS.has(queryKind);
    case 'sensory_screen':
      return SENSORY_SCREEN_QUERY_KINDS.has(queryKind);
    case 'aura_mask':
      return queryKind === 'identify_items';
    case 'figment_field':
      return FIGMENT_FIELD_QUERY_KINDS.has(queryKind);
    default:
      return assertNever(maskKind);
  }
}

function selectHighestPriorityMask(
  masks: ReadonlyArray<ActiveStatusIllusionMask>,
  queryKind: InformationQueryKind
): ActiveStatusIllusionMask | undefined {
  let chosen: ActiveStatusIllusionMask | undefined;
  let bestRank = -1;
  for (const mask of masks) {
    if (!doesMaskApplyToQuery(mask.maskKind, queryKind)) continue;
    const rank = MASK_KIND_PRIORITY[mask.maskKind];
    if (rank > bestRank) {
      bestRank = rank;
      chosen = mask;
    }
  }
  return chosen;
}

function rollObserverWillDisbelief(state: Readonly<GameState>, observerId: EntityId, dc: number): boolean {
  const obsDag = evaluateDnD35eEntityDAG(state as GameState, observerId, {
    effectTags: ['school:illusion', 'illusion']
  });
  const willBonus = obsDag?.dagResult.saves.will ?? 0;
  return resolveSavingThrow({
    saveType: 'will',
    baseSave: willBonus,
    abilityModifier: 0,
    miscBonus: 0,
    dc
  }).success;
}

function evaluateTargetDivinationProtection(
  state: Readonly<GameState>,
  observerId: EntityId | undefined,
  targetId: EntityId
): { readonly blockedByImmunity: boolean; readonly blockedByWard: boolean } {
  const targetDag = evaluateDnD35eEntityDAG(state as GameState, targetId);
  if (!targetDag) {
    return { blockedByImmunity: false, blockedByWard: false };
  }
  const hasImmunity =
    targetDag.dndData.immunities.includes(DIVINATION_IMMUNITY_KEY) ||
    targetDag.selfTags.includes(DIVINATION_IMMUNITY_TAG);
  if (hasImmunity) {
    return { blockedByImmunity: true, blockedByWard: false };
  }

  const divWardMods = (targetDag.statModifiers ?? []).filter(
    (m) => m.targetStat === DND35E_STAT_TARGET.DivinationWardDc
  );
  if (divWardMods.length === 0) {
    return { blockedByImmunity: false, blockedByWard: false };
  }
  const obsDag = observerId !== undefined ? evaluateDnD35eEntityDAG(state as GameState, observerId) : undefined;
  const wardDc = resolveTypedModifiers(divWardMods, {
    selfTags: targetDag.selfTags,
    ...(obsDag !== undefined ? { targetTags: obsDag.selfTags } : {}),
    effectTags: ['school:divination', 'divination']
  });
  if (wardDc <= 0) {
    return { blockedByImmunity: false, blockedByWard: false };
  }
  const observerCl = observerId !== undefined ? resolveObserverCasterLevel(state, observerId) : 1;
  const clRoll = rollD20('caster_level_check', observerCl);
  return {
    blockedByImmunity: false,
    blockedByWard: clRoll.total < wardDc
  };
}

/**
 * Evaluates active divination protections (*Mind Blank*, *Nondetection*) and illusion masks
 * (*False Vision*, *Screen*, *Magic Aura*, *Persistent/Permanent Image*, *Veil*, *Hallucinatory Terrain*,
 * *Mirage Arcana*) protecting `targetId` against `observerId` for `queryKind`.
 *
 * @param state Current immutable GameState.
 * @param observerId Divining actor EntityId.
 * @param targetId Protected subject EntityId (creature or item).
 * @param queryKind Tier 1 `InformationQueryKind` being executed.
 * @returns Structured divination mask evaluation.
 */
export function evaluateEntityDivinationMask(
  state: Readonly<GameState>,
  observerId: EntityId,
  targetId: EntityId,
  queryKind: InformationQueryKind
): EntityDivinationMaskEvaluation {
  if (targetId !== observerId) {
    const protection = evaluateTargetDivinationProtection(state, observerId, targetId);
    if (protection.blockedByImmunity || protection.blockedByWard) {
      return {
        blockedByImmunity: protection.blockedByImmunity,
        blockedByWard: protection.blockedByWard,
        observerDisbelieved: false
      };
    }
  }

  const sys = getDnD35SystemContent(state.campaign);
  const masks = collectEntityIllusionMasks(state, targetId, sys);
  const activeMask = selectHighestPriorityMask(masks, queryKind);
  if (!activeMask) {
    return {
      blockedByImmunity: false,
      blockedByWard: false,
      observerDisbelieved: false
    };
  }

  const allowsDisbelief = activeMask.maskKind !== 'false_scrying' && activeMask.willDisbeliefDc !== undefined;
  const observerDisbelieved =
    allowsDisbelief && activeMask.willDisbeliefDc !== undefined
      ? rollObserverWillDisbelief(state, observerId, activeMask.willDisbeliefDc)
      : false;

  return {
    blockedByImmunity: false,
    blockedByWard: false,
    activeMask,
    observerDisbelieved
  };
}

/**
 * Intercepts findings returned by Tier 1 `executeInformationQuery` (`RulesetContract.interceptInformationQuery`),
 * filtering out entities protected by *Mind Blank* (`divination` immunity) or *Nondetection* (`divination_ward_dc`),
 * and substituting deceptive findings for active *False Vision*, *Screen*, *Magic Aura*, and figment illusions.
 *
 * @param state Current immutable GameState.
 * @param observerId Actor performing the information query.
 * @param request Query parameters.
 * @param findings Raw findings collected prior to knowledge recording.
 * @returns Updated state and countermeasure-adjusted findings array.
 */
export function evaluateDivinationCountermeasures(
  state: GameState,
  observerId: EntityId,
  request: DivinationInterceptRequest,
  findings: ReadonlyArray<InformationQueryFinding>
): {
  readonly state: GameState;
  readonly findings: ReadonlyArray<InformationQueryFinding>;
} {
  const evalCache = new Map<EntityId, EntityDivinationMaskEvaluation>();
  const getEntityEval = (eid: EntityId): EntityDivinationMaskEvaluation => {
    const cached = evalCache.get(eid);
    if (cached !== undefined) return cached;
    const res = evaluateEntityDivinationMask(state, observerId, eid, request.queryKind);
    evalCache.set(eid, res);
    return res;
  };

  const out: InformationQueryFinding[] = [];
  let emittedFalseScrying = false;
  let emittedSensoryScreen = false;

  const emitFalseVisionFinding = (mask: ActiveStatusIllusionMask): void => {
    if (emittedFalseScrying) return;
    emittedFalseScrying = true;
    out.push({
      id: 'false_vision:deception',
      knowledgeType: 'location',
      summary: mask.falseSceneSummary ?? DEFAULT_FALSE_VISION_SUMMARY,
      tags: ['illusion_deception', 'false_scrying']
    });
  };

  const emitSensoryScreenFinding = (
    mask: ActiveStatusIllusionMask,
    knowledgeType: InformationQueryFinding['knowledgeType']
  ): void => {
    if (emittedSensoryScreen) return;
    emittedSensoryScreen = true;
    out.push({
      id: 'sensory_screen:deception',
      knowledgeType,
      summary: mask.falseSceneSummary ?? DEFAULT_SENSORY_SCREEN_SUMMARY,
      tags: ['illusion_deception', 'sensory_screen']
    });
  };

  for (const finding of findings) {
    if (finding.targetEntityId !== undefined) {
      const ev = getEntityEval(finding.targetEntityId);
      if (ev.blockedByImmunity || ev.blockedByWard) {
        continue;
      }
      if (ev.activeMask && !ev.observerDisbelieved) {
        switch (ev.activeMask.maskKind) {
          case 'false_scrying':
            emitFalseVisionFinding(ev.activeMask);
            continue;
          case 'sensory_screen':
            emitSensoryScreenFinding(ev.activeMask, finding.knowledgeType);
            continue;
          case 'aura_mask': {
            const school = ev.activeMask.maskedAuraSchool;
            const summary =
              ev.activeMask.falseSceneSummary ??
              (school !== undefined && school !== MASKED_AURA_NONE
                ? `Item registers a faint ${school} aura.`
                : DEFAULT_MASKED_NONMAGICAL_SUMMARY);
            out.push({
              id: `aura_mask:${finding.targetEntityId}`,
              knowledgeType: finding.knowledgeType,
              summary,
              tags: ['illusion_deception', 'aura_mask'],
              targetEntityId: finding.targetEntityId
            });
            continue;
          }
          case 'figment_field': {
            out.push({
              ...finding,
              summary: ev.activeMask.falseSceneSummary ?? `${DEFAULT_FIGMENT_NOTE_PREFIX} ${finding.summary}`,
              tags: Array.from(new Set([...finding.tags, 'illusion_deception', 'figment_field']))
            });
            continue;
          }
          default:
            return assertNever(ev.activeMask.maskKind);
        }
      }
    } else if (finding.position !== undefined) {
      const posMask = selectHighestPriorityMask(
        collectFieldIllusionMasksAtPos(state, finding.position),
        request.queryKind
      );
      if (posMask !== undefined) {
        const disbelieved =
          posMask.maskKind !== 'false_scrying' && posMask.willDisbeliefDc !== undefined
            ? rollObserverWillDisbelief(state, observerId, posMask.willDisbeliefDc)
            : false;
        if (!disbelieved) {
          if (posMask.maskKind === 'false_scrying') {
            emitFalseVisionFinding(posMask);
            continue;
          }
          if (posMask.maskKind === 'sensory_screen') {
            emitSensoryScreenFinding(posMask, finding.knowledgeType);
            continue;
          }
          if (posMask.maskKind === 'figment_field') {
            out.push({
              ...finding,
              summary: posMask.falseSceneSummary ?? `${DEFAULT_FIGMENT_NOTE_PREFIX} ${finding.summary}`,
              tags: Array.from(new Set([...finding.tags, 'illusion_deception', 'figment_field']))
            });
            continue;
          }
        }
      }
    }
    out.push(finding);
  }

  // If the query targeted a coordinate directly covered by False Vision / Screen (even when no entities produced findings),
  // substitute the deceptive scene cleanly.
  if (request.targetPos !== undefined && !emittedFalseScrying && !emittedSensoryScreen) {
    const areaMask = selectHighestPriorityMask(
      collectFieldIllusionMasksAtPos(state, request.targetPos),
      request.queryKind
    );
    if (areaMask !== undefined) {
      const disbelieved =
        areaMask.maskKind !== 'false_scrying' && areaMask.willDisbeliefDc !== undefined
          ? rollObserverWillDisbelief(state, observerId, areaMask.willDisbeliefDc)
          : false;
      if (!disbelieved) {
        if (areaMask.maskKind === 'false_scrying') {
          out.length = 0;
          emitFalseVisionFinding(areaMask);
        } else if (areaMask.maskKind === 'sensory_screen' && out.length === 0) {
          emitSensoryScreenFinding(areaMask, 'location');
        }
      }
    }
  }

  return { state, findings: out };
}

/**
 * Evaluates whether an entity's or item's magical aura is suppressed or overridden by *Magic Aura*
 * (`aura_mask`), *Mind Blank* (`divination` immunity), or *Nondetection* (`divination_ward_dc`).
 * Consumed by `executeAuraDetectionSweep` (`aura_detection_resolver.ts`).
 *
 * @param state Current readonly GameState.
 * @param entityId Item or creature EntityId being scanned.
 * @param observerId Optional observer EntityId for *Nondetection* caster-level checks.
 * @returns `{ suppressed, overriddenSchool?, blockedByDivinationImmunity? }`.
 */
export function resolveItemOrEntityAuraMask(
  state: Readonly<GameState>,
  entityId: EntityId,
  observerId?: EntityId
): AuraMaskResolutionResult {
  if (observerId === undefined || entityId !== observerId) {
    const protection = evaluateTargetDivinationProtection(state, observerId, entityId);
    if (protection.blockedByImmunity || protection.blockedByWard) {
      return {
        suppressed: true,
        ...(protection.blockedByImmunity ? { blockedByDivinationImmunity: true } : {})
      };
    }
  }

  const sys = getDnD35SystemContent(state.campaign);
  const masks = collectEntityIllusionMasks(state, entityId, sys);
  const auraMask = masks.find((m) => m.maskKind === 'aura_mask');
  if (!auraMask) {
    return { suppressed: false };
  }
  if (auraMask.maskedAuraSchool === undefined || auraMask.maskedAuraSchool === MASKED_AURA_NONE) {
    return { suppressed: true };
  }
  return {
    suppressed: false,
    overriddenSchool: auraMask.maskedAuraSchool
  };
}
