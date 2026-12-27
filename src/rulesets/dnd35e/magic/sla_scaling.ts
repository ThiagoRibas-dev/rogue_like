/**
 * @file Pure Acyclic Spell-Like Ability (SLA) & Meta-SLA Scaling Helpers (`sla_scaling.ts`).
 * Safe leaf module imported cleanly by `sla_resolver.ts`, `ledger_resource_pools.ts`,
 * `dnd35e_turn_budget.ts`, and `dnd35e_quickcast_model.ts` with zero circular dependencies.
 */

import { computeCalendarDayFromState } from '../../../core/ecs/ecs_lifecycle.ts';
import { DND35E_SLA_KEY } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { DRAGON_AGE_CATEGORY_INDEX_BY_ID, resolveActiveProgressionTier } from '../families/progression_tier_lookup.ts';
import { foldProgressionTierSnapshot } from '../families/progression_tier_projection.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { collectRaceSlaUnlocks, mergeSlaUsesPerDay } from '../races.ts';
import type { DnD35ActorSpellLikeAbilityEntry, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35MetaSlaDescriptor, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35SpellDefinition } from '../types/system/spell_system.types.ts';

/** Parsed Spell-Like Ability effect ID (`'sla:<spellId>'` or `'sla:<spellId>|meta=f1,f2'`). */
export interface ParsedSlaEffectId {
  readonly spellId: string;
  readonly metaFeatIds: ReadonlyArray<string>;
}

/** Meta-SLA feat descriptor resolved on an actor. */
export interface ActorMetaSlaFeatEntry {
  readonly featId: string;
  readonly featName: string;
  readonly descriptor: DnD35MetaSlaDescriptor;
}

/** Validation outcome for applying one or more Meta-SLA feats onto an SLA invocation. */
export interface ValidatedMetaSlaResult {
  readonly valid: boolean;
  readonly shortLabel?: string | undefined;
  readonly reason?: string | undefined;
  readonly appliedFeatIds: ReadonlyArray<string>;
  readonly actionOverride?: 'swift' | 'full_round' | undefined;
  readonly damageMultiplier?: number | undefined;
  readonly alignmentDamageProfile?: DnD35MetaSlaDescriptor['alignmentDamageProfile'] | undefined;
}

/** Canonical tactical action cost accepted by the 6-second round action budget. */
export type TacticalActionCost = 'free' | 'swift' | 'immediate' | 'move' | 'standard' | 'full_round';

/**
 * Normalizes a spell's declarative `castingTime` (which may include multi-round ritual durations like
 * `'1_round'`, `'1_minute'`, `'10_minutes'`, or `'1_hour'`) into a tactical round `TacticalActionCost`.
 *
 * @param castingTime Optional spell casting time or tactical action cost.
 * @returns Canonical `TacticalActionCost` (`'full_round'` for multi-round casting times, `'standard'` if undefined).
 */
export function normalizeSpellCastingTimeToActionCost(
  castingTime?: DnD35SpellDefinition['castingTime'] | TacticalActionCost
): TacticalActionCost {
  switch (castingTime) {
    case 'free':
    case 'swift':
    case 'immediate':
    case 'move':
    case 'standard':
    case 'full_round':
      return castingTime;
    case '1_round':
    case '1_minute':
    case '10_minutes':
    case '1_hour':
      return 'full_round';
    default:
      return 'standard';
  }
}

/**
 * Parses an `'sla:<spellId>'` or `'sla:<spellId>|meta=<id1>,<id2>'` effect ID into structured fields.
 *
 * @param effectId Effect or hotbar ID string.
 * @returns Parsed `ParsedSlaEffectId` or `undefined` if not an SLA effect ID.
 */
export function parseSlaEffectId(effectId: string): ParsedSlaEffectId | undefined {
  if (!effectId.startsWith(DND35E_SLA_KEY.EffectPrefix)) return undefined;
  const rest = effectId.slice(DND35E_SLA_KEY.EffectPrefix.length);
  if (rest.length === 0) return undefined;

  const metaIdx = rest.indexOf('|meta=');
  if (metaIdx === -1) {
    return { spellId: rest, metaFeatIds: [] };
  }
  const spellId = rest.slice(0, metaIdx);
  if (spellId.length === 0) return undefined;
  const rawMeta = rest.slice(metaIdx + '|meta='.length);
  const metaFeatIds = rawMeta
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return { spellId, metaFeatIds };
}

/**
 * Formats an SLA effect ID with optional Meta-SLA feat IDs (`'sla:<spellId>'` or `'sla:<spellId>|meta=...'`).
 *
 * @param spellId Canonical spell ID.
 * @param metaFeatIds Optional list of Meta-SLA feat IDs to activate.
 * @returns Encoded SLA effect ID.
 */
export function buildSlaEffectId(spellId: string, metaFeatIds?: ReadonlyArray<string>): string {
  const base = `${DND35E_SLA_KEY.EffectPrefix}${spellId}`;
  if (!metaFeatIds || metaFeatIds.length === 0) return base;
  return `${base}|meta=${metaFeatIds.join(',')}`;
}

/**
 * Resolves the canonical `ResourcePoolComponent` key (`'sla:<sharedPoolId | spellId>'`) backing an SLA entry.
 */
export function resolveSlaResourcePoolId(entry: {
  readonly spellId: string;
  readonly sharedPoolId?: string | undefined;
}): string {
  return `${DND35E_SLA_KEY.PoolPrefix}${entry.sharedPoolId ?? entry.spellId}`;
}

/**
 * Collects all effective Spell-Like Abilities granted to an actor across `dndData.spellLikeAbilities`,
 * live `race.slaUnlocksByTier`, and applied `template.slaUnlocksByHd` entries.
 *
 * @param dndData Actor D&D 3.5e entity data.
 * @param sysContent Optional system content registry.
 * @returns Deduplicated array of `DnD35ActorSpellLikeAbilityEntry` records.
 */
export function collectActorSpellLikeAbilities(
  dndData: Partial<DnD35EntityData>,
  sysContent?: Readonly<DnD35SystemContent>
): ReadonlyArray<DnD35ActorSpellLikeAbilityEntry> {
  const tracks = dndData.tracks ?? [];
  const totalHd = Math.max(1, aggregateProgressionChassis(tracks, 0).totalHD);
  let merged: ReadonlyArray<DnD35ActorSpellLikeAbilityEntry> | undefined = dndData.spellLikeAbilities;

  if (dndData.raceId && sysContent?.races?.[dndData.raceId]) {
    const race = sysContent.races[dndData.raceId]!;
    const activeTier = resolveActiveProgressionTier(
      { ageCategoryId: dndData.ageCategoryId, tracks },
      race,
      sysContent.classes
    );
    merged = collectRaceSlaUnlocks(race, totalHd, activeTier, merged);
  }

  const slaMap = new Map<string, DnD35ActorSpellLikeAbilityEntry>();
  for (const entry of merged ?? []) {
    slaMap.set(entry.spellId, entry);
  }

  for (const tplId of dndData.appliedTemplateIds ?? []) {
    const tpl = sysContent?.templates?.[tplId];
    if (!tpl?.slaUnlocksByHd) continue;
    for (const [hdStr, grants] of Object.entries(tpl.slaUnlocksByHd)) {
      const minHd = Number(hdStr);
      if (Number.isNaN(minHd) || totalHd < minHd) continue;
      for (const grant of grants) {
        const prev = slaMap.get(grant.spellId);
        const resolvedFormula: DnD35ActorSpellLikeAbilityEntry['casterLevelFormula'] =
          grant.casterLevelFormula ?? (grant.casterLevel !== undefined ? 'fixed' : 'total_hd');
        const resolvedSharedPoolId = grant.sharedPoolId ?? prev?.sharedPoolId;
        slaMap.set(grant.spellId, {
          spellId: grant.spellId,
          usesPerDay: mergeSlaUsesPerDay(prev?.usesPerDay, grant.usesPerDay),
          ...(resolvedSharedPoolId !== undefined ? { sharedPoolId: resolvedSharedPoolId } : {}),
          casterLevelFormula: resolvedFormula,
          ...(grant.casterLevel !== undefined
            ? { fixedCasterLevel: grant.casterLevel }
            : prev?.fixedCasterLevel !== undefined
              ? { fixedCasterLevel: prev.fixedCasterLevel }
              : {}),
          scalingAbility: grant.scalingAbility,
          sourceId: tpl.templateId
        });
      }
    }
  }

  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent?.feats?.[rawFeatId] ?? sysContent?.feats?.[baseFeatId];
    if (!featDef) continue;
    const abilities = [...(featDef.activatedAbilities ?? []), ...(featDef.effectBundle?.activatedAbilities ?? [])];
    for (const ab of abilities) {
      if (!ab.spellLikeSpellId) continue;
      if (sysContent?.spells && !sysContent.spells[ab.spellLikeSpellId]) continue;
      const prev = slaMap.get(ab.spellLikeSpellId);
      const usesPerDay = mergeSlaUsesPerDay(prev?.usesPerDay, ab.usesPerDay ?? 1);
      const rawFormula = ab.casterLevelFormula;
      const casterLevelFormula: DnD35ActorSpellLikeAbilityEntry['casterLevelFormula'] =
        ab.spellLikeCasterLevel !== undefined || rawFormula === 'fixed_1'
          ? 'fixed'
          : rawFormula === 'class_level' || rawFormula === 'half_class_level'
            ? 'class_level'
            : rawFormula === 'racial_hd'
              ? 'racial_hd'
              : 'total_hd';
      const fixedCasterLevel =
        ab.spellLikeCasterLevel ?? (ab.casterLevelFormula === 'fixed_1' ? 1 : prev?.fixedCasterLevel);
      slaMap.set(ab.spellLikeSpellId, {
        spellId: ab.spellLikeSpellId,
        usesPerDay,
        casterLevelFormula,
        ...(fixedCasterLevel !== undefined ? { fixedCasterLevel } : {}),
        scalingAbility: ab.scalingAbility ?? prev?.scalingAbility ?? 'cha',
        sourceId: featDef.id
      });
    }
  }

  for (const temp of dndData.temporaryGrantedSlas ?? []) {
    if (temp.usesRemaining <= 0) continue;
    if (sysContent?.spells && !sysContent.spells[temp.spellId]) continue;
    const prev = slaMap.get(temp.spellId);
    if (!prev) {
      slaMap.set(temp.spellId, {
        spellId: temp.spellId,
        usesPerDay: temp.maxUses,
        casterLevelFormula: 'fixed',
        fixedCasterLevel: temp.casterLevel,
        scalingAbility: 'cha',
        sourceId: temp.sourcePath
      });
    } else {
      slaMap.set(temp.spellId, {
        ...prev,
        usesPerDay: mergeSlaUsesPerDay(prev.usesPerDay, temp.maxUses)
      });
    }
  }

  return Array.from(slaMap.values());
}

/**
 * Resolves an actor's effective Caster Level (`>= 1`) for an SLA entry using its declarative `casterLevelFormula`.
 *
 * @param entry SLA entry (`spellLikeAbilities`).
 * @param dndData Actor D&D 3.5e entity data.
 * @param sysContent Optional system content registry for resolving progression tier indexes and innate CL.
 * @returns Effective SLA caster level (`>= 1`).
 */
export function resolveSlaCasterLevel(
  entry: DnD35ActorSpellLikeAbilityEntry,
  dndData: Partial<DnD35EntityData>,
  sysContent?: Readonly<DnD35SystemContent>
): number {
  const tracks = dndData.tracks ?? [];
  const totalHd = Math.max(1, aggregateProgressionChassis(tracks, 0).totalHD);
  switch (entry.casterLevelFormula) {
    case 'fixed':
      return Math.max(1, entry.fixedCasterLevel ?? totalHd);
    case 'tier_or_caster_level': {
      const raceDef = dndData.raceId && sysContent ? sysContent.races?.[dndData.raceId] : undefined;
      const activeTier = raceDef
        ? resolveActiveProgressionTier({ ageCategoryId: dndData.ageCategoryId, tracks }, raceDef, sysContent?.classes)
        : undefined;
      const folded = activeTier && raceDef ? foldProgressionTierSnapshot(raceDef, activeTier.tierId) : undefined;
      const tierIndex =
        folded?.tier.tierIndex ??
        activeTier?.tierIndex ??
        (dndData.ageCategoryId !== undefined ? (DRAGON_AGE_CATEGORY_INDEX_BY_ID[dndData.ageCategoryId] ?? 1) : 1);
      const innateClassId = entry.classId ?? folded?.innateCastingClassId ?? 'sorcerer';
      const spellbookCl = dndData.spellbooksByClass?.[innateClassId]?.effectiveCasterLevel ?? 0;
      const innateTierCl = folded?.innateCasterLevel ?? 0;
      return Math.max(1, tierIndex, spellbookCl, innateTierCl);
    }
    case 'racial_hd': {
      const rhd = tracks
        .filter((t) => t.trackCategory === 'racial_hd' || t.trackId.startsWith('racial_'))
        .reduce((sum, t) => sum + t.levels, 0);
      return Math.max(1, rhd);
    }
    case 'class_level': {
      if (entry.classId) {
        const clsLevels = tracks.filter((t) => t.trackId === entry.classId).reduce((sum, t) => sum + t.levels, 0);
        return Math.max(1, clsLevels);
      }
      const classTracks = tracks.filter((t) => t.trackCategory !== 'racial_hd' && !t.trackId.startsWith('racial_'));
      const highestClass = classTracks.reduce((mx, t) => Math.max(mx, t.levels), 0);
      return Math.max(1, highestClass > 0 ? highestClass : totalHd);
    }
    case 'total_hd':
    default:
      return totalHd;
  }
}

/**
 * Returns remaining daily Meta-SLA uses for `(featId, spellId)` on the actor, resetting to
 * `descriptor.usesPerDayPerAbility` when a new calendar day has begun (`currentDay > metaSlaLastRefreshedDay`).
 *
 * @param dndData Actor D&D 3.5e entity data.
 * @param featId Canonical Meta-SLA feat ID.
 * @param spellId Target SLA spell ID.
 * @param descriptor Meta-SLA feat descriptor.
 * @param currentDay Optional current calendar day from `computeCalendarDayFromState`.
 * @returns Remaining daily applications (`>= 0`).
 */
export function resolveMetaSlaBudgetRemaining(
  dndData: Partial<DnD35EntityData>,
  featId: string,
  spellId: string,
  descriptor: DnD35MetaSlaDescriptor,
  currentDay?: number
): number {
  if (
    currentDay !== undefined &&
    dndData.metaSlaLastRefreshedDay !== undefined &&
    currentDay > dndData.metaSlaLastRefreshedDay
  ) {
    return descriptor.usesPerDayPerAbility;
  }
  const key = `${featId}:${spellId}`;
  return dndData.metaSlaUsesRemainingByKey?.[key] ?? descriptor.usesPerDayPerAbility;
}

/**
 * Collects all Meta-SLA feats (`metaSlaDescriptor !== undefined`) owned by an actor.
 *
 * @param dndData Actor D&D 3.5e entity data.
 * @param sysContent System content registry.
 * @returns Array of owned Meta-SLA feat entries.
 */
export function collectActorMetaSlaFeats(
  dndData: Partial<DnD35EntityData>,
  sysContent?: Readonly<DnD35SystemContent>
): ReadonlyArray<ActorMetaSlaFeatEntry> {
  if (!sysContent?.feats) return [];
  const results: ActorMetaSlaFeatEntry[] = [];
  const seen = new Set<string>();
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
    if (!featDef?.metaSlaDescriptor || seen.has(featDef.id)) continue;
    seen.add(featDef.id);
    results.push({
      featId: featDef.id,
      featName: featDef.name,
      descriptor: featDef.metaSlaDescriptor
    });
  }
  return results;
}

/**
 * Validates applying one or more Meta-SLA feats to an SLA cast:
 * verifies feat ownership, per-SLA daily budget remaining, and the D&D 3.5e `<= floor(CL/2) - bump` cap.
 *
 * @param dndData Actor D&D 3.5e entity data.
 * @param spellDef Target spell definition.
 * @param slaCasterLevel Resolved caster level of the SLA.
 * @param requestedFeatIds Requested Meta-SLA feat IDs.
 * @param sysContent System content registry.
 * @param currentDay Optional current calendar day (`computeCalendarDayFromState`).
 * @returns Validation outcome and aggregated metamagic effects.
 */
export function validateMetaSlaApplication(
  dndData: Partial<DnD35EntityData>,
  spellDef: DnD35SpellDefinition,
  slaCasterLevel: number,
  requestedFeatIds: ReadonlyArray<string>,
  sysContent: Readonly<DnD35SystemContent> | undefined,
  currentDay?: number
): ValidatedMetaSlaResult {
  if (requestedFeatIds.length === 0) {
    return { valid: true, appliedFeatIds: [] };
  }

  const ownedFeats = new Set<string>();
  for (const f of dndData.feats ?? []) {
    ownedFeats.add(f);
    ownedFeats.add(parseParameterizedFeatId(f).baseFeatId);
  }

  const appliedFeatIds: string[] = [];
  let totalCapBump = 0;
  let actionOverride: 'swift' | 'full_round' | undefined;
  let damageMultiplier: number | undefined;
  let alignmentDamageProfile: DnD35MetaSlaDescriptor['alignmentDamageProfile'] | undefined;

  for (const featId of requestedFeatIds) {
    const baseId = parseParameterizedFeatId(featId).baseFeatId;
    const featDef = sysContent?.feats?.[featId] ?? sysContent?.feats?.[baseId];
    const desc = featDef?.metaSlaDescriptor;
    if (!featDef || !desc) {
      return {
        valid: false,
        shortLabel: 'Invalid Meta-SLA',
        reason: `${featId} is not a valid Meta-SLA feat.`,
        appliedFeatIds: []
      };
    }
    if (!ownedFeats.has(featDef.id) && !ownedFeats.has(featId)) {
      return {
        valid: false,
        shortLabel: 'Missing Feat',
        reason: `Caster does not possess ${featDef.name}.`,
        appliedFeatIds: []
      };
    }
    const rem = resolveMetaSlaBudgetRemaining(dndData, featDef.id, spellDef.id, desc, currentDay);
    if (rem <= 0) {
      return {
        valid: false,
        shortLabel: '0 Meta-SLA Uses',
        reason: `${featDef.name} has no remaining daily uses for ${spellDef.name} (${desc.usesPerDayPerAbility}/day).`,
        appliedFeatIds: []
      };
    }
    if (desc.maxHalfClCap) {
      totalCapBump += desc.effectiveLevelBump;
      const maxSpellLevelForCl = Math.floor(slaCasterLevel / 2) - totalCapBump;
      if (spellDef.level > maxSpellLevelForCl) {
        return {
          valid: false,
          shortLabel: 'CL Too Low',
          reason: `${featDef.name} requires Caster Level >= ${(spellDef.level + totalCapBump) * 2} for ${spellDef.name} (Level ${spellDef.level}; current CL ${slaCasterLevel}).`,
          appliedFeatIds: []
        };
      }
    }
    appliedFeatIds.push(featDef.id);
    if (desc.metamagicActionOverride === 'swift') {
      actionOverride = 'swift';
    } else if (desc.metamagicActionOverride === 'full_round' && actionOverride !== 'swift') {
      actionOverride = 'full_round';
    }
    if (desc.damageMultiplier !== undefined) {
      damageMultiplier = (damageMultiplier ?? 1) * desc.damageMultiplier;
    }
    if (desc.alignmentDamageProfile) {
      alignmentDamageProfile = desc.alignmentDamageProfile;
    }
  }

  return {
    valid: true,
    appliedFeatIds,
    ...(actionOverride !== undefined ? { actionOverride } : {}),
    ...(damageMultiplier !== undefined ? { damageMultiplier } : {}),
    ...(alignmentDamageProfile !== undefined ? { alignmentDamageProfile } : {})
  };
}

/**
 * Helper to read current calendar day without leaking `ecs_lifecycle` directly to callers.
 *
 * @param state Readonly GameState.
 * @returns 1-based calendar day number.
 */
export function getSlaCalendarDay(state: Parameters<typeof computeCalendarDayFromState>[0]): number {
  return computeCalendarDayFromState(state);
}
