/**
 * @file Pure acyclic D&D 3.5e HD-tiered feat scaling, energy-resistance resolution,
 * invariant profile lookup, and Save DC modifier evaluation helpers.
 * Kept acyclic from spatial/combat resolvers so both DAG and progression ledgers can import safely.
 */

import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { appendSourcePath } from '../modifiers.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { collectClassFeaturesUpToLevel } from '../progression.ts';
import type {
  AbilityId,
  DnD35Alignment,
  DnD35EntityData,
  StatModifier,
  TemporaryDamageReductionEntry
} from '../types/dnd35e.types.ts';
import type { DnD35InvariantProfile, DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Canonical default ability score enhancement order for VoP-style tiered bonuses. */
export const DEFAULT_VOW_ABILITY_ENHANCEMENT_ORDER: ReadonlyArray<AbilityId> = [
  'wis',
  'cha',
  'str',
  'con',
  'dex',
  'int'
];

/** Prefix marking stat modifiers carrying feat-granted energy resistances. */
export const ENERGY_RESISTANCE_STAT_PREFIX = 'energy_resistance:';

/** Default sourcePath prefix marking temporary DR granted by HD-tiered feats. */
export const FEAT_HD_DR_SOURCE_PREFIX = 'feat:hd_dr:';

/** Prefix placed in `suppressedBundleIds` when a class's spellcasting is suppressed by a broken invariant track. */
export const SUPPRESSED_CASTING_PREFIX = 'casting:';

/** Collected declarative invariant profile plus its owning content descriptor. */
export interface CollectedInvariantProfile {
  readonly profile: DnD35InvariantProfile;
  readonly ownerKind: 'feat' | 'template' | 'feature';
  readonly ownerId: string;
  readonly sourcePath: string;
  readonly displayName: string;
}

/** Result of evaluating HD-tiered feat scaling blocks. */
export interface SyncedHdTieredFeatGrants {
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly grantedTags: ReadonlyArray<string>;
  readonly temporaryDamageReductions: ReadonlyArray<TemporaryDamageReductionEntry>;
}

const ALIGNMENT_GRID_COORDS: Readonly<Record<DnD35Alignment, { readonly lc: number; readonly ge: number }>> = {
  LG: { lc: -1, ge: -1 },
  NG: { lc: 0, ge: -1 },
  CG: { lc: 1, ge: -1 },
  LN: { lc: -1, ge: 0 },
  N: { lc: 0, ge: 0 },
  CN: { lc: 1, ge: 0 },
  LE: { lc: -1, ge: 1 },
  NE: { lc: 0, ge: 1 },
  CE: { lc: 1, ge: 1 }
};

/**
 * Checks whether `actorAlignment` is within one step of `targetAlignment` on the 9-point D&D 3.5e
 * Law-Chaos / Good-Evil grid (Manhattan distance <= 1, i.e., identical or orthogonally adjacent).
 */
export function isAlignmentWithinOneStep(
  actorAlignment: DnD35Alignment | undefined,
  targetAlignment: DnD35Alignment | undefined
): boolean {
  if (!actorAlignment || !targetAlignment) return true;
  const a = ALIGNMENT_GRID_COORDS[actorAlignment];
  const b = ALIGNMENT_GRID_COORDS[targetAlignment];
  if (!a || !b) return true;
  return Math.abs(a.lc - b.lc) + Math.abs(a.ge - b.ge) <= 1;
}

/**
 * Returns the canonical spell/effect alignment descriptors (`'chaotic' | 'evil' | 'good' | 'lawful'`)
 * opposed to a given 9-point alignment per PHB p. 33 ("Chaotic, Evil, Good, and Lawful Spells").
 */
export function getOpposedAlignmentDescriptors(alignment: DnD35Alignment | string | undefined): ReadonlyArray<string> {
  if (!alignment || alignment === 'N') return [];
  const opposed: string[] = [];
  if (alignment.startsWith('L')) opposed.push('chaotic', 'chaos');
  if (alignment.startsWith('C')) opposed.push('lawful', 'law');
  if (alignment.endsWith('G')) opposed.push('evil');
  if (alignment.endsWith('E')) opposed.push('good');
  return opposed;
}

/**
 * Computes all bundle, feature, domain, pool, and casting token IDs suppressed when `profile` is violated.
 */
export function computeInvariantProfileSuppressionTokens(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined,
  profile: DnD35InvariantProfile | undefined,
  trackId: string,
  ownerId?: string,
  sourcePathPrefix?: string
): ReadonlyArray<string> {
  const tokens = new Set<string>([trackId]);
  if (ownerId) tokens.add(ownerId);
  if (sourcePathPrefix) {
    const prefixParts = sourcePathPrefix.split(':');
    if (prefixParts.length > 1 && prefixParts[1]) {
      tokens.add(prefixParts[1].split('/')[0]!);
    }
  }
  if (!profile) return Array.from(tokens);

  if (profile.suppressCastingClassId) {
    tokens.add(`${SUPPRESSED_CASTING_PREFIX}${profile.suppressCastingClassId}`);
  }

  if (profile.suppressFeatureClassId && sysContent?.classes) {
    const classDef = sysContent.classes[profile.suppressFeatureClassId];
    if (classDef) {
      const allowedCats = profile.suppressFeatureCategories;
      for (const [fid, detail] of Object.entries(classDef.featureDetails)) {
        if (
          !allowedCats ||
          allowedCats.length === 0 ||
          (allowedCats as ReadonlyArray<string>).includes(detail.category)
        ) {
          tokens.add(fid);
          if (detail.resourcePool?.poolId) {
            tokens.add(detail.resourcePool.poolId);
          }
        }
      }
    }
  }

  if (profile.suppressDomains === true) {
    for (const domId of dndData.domains ?? []) {
      tokens.add(domId);
      const domDef = sysContent?.domains?.[domId];
      if (domDef?.grantedPowerBundle?.bundleId) {
        tokens.add(domDef.grantedPowerBundle.bundleId);
      }
      if (domDef?.resourcePool?.poolId) {
        tokens.add(domDef.resourcePool.poolId);
      }
      if (domDef?.grantedPowerBundle?.resourcePool?.poolId) {
        tokens.add(domDef.grantedPowerBundle.resourcePool.poolId);
      }
    }
  }

  return Array.from(tokens);
}

/**
 * Checks whether spellcasting for `classId` is currently suppressed on `dndData`.
 */
export function isClassCastingSuppressed(dndData: DnD35EntityData, classId: string): boolean {
  const suppressed = dndData.suppressedBundleIds ?? [];
  return suppressed.includes(`${SUPPRESSED_CASTING_PREFIX}${classId}`);
}

/**
 * Computes effective Hit Dice count (`>= 1`) from an actor's tracks.
 */
export function getActorTotalHitDice(dndData: DnD35EntityData): number {
  let total = 0;
  for (const track of dndData.tracks) {
    total += track.levels;
  }
  return Math.max(1, total);
}

/**
 * Collects every declarative `invariantProfile` attached to an actor's feats, templates, and class features.
 */
export function collectActorInvariantProfiles(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined
): ReadonlyArray<CollectedInvariantProfile> {
  if (!sysContent) return [];
  const collected: CollectedInvariantProfile[] = [];
  const seenTrackIds = new Set<string>();

  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseFeatId];
    if (!featDef?.invariantProfile || seenTrackIds.has(featDef.invariantProfile.trackId)) continue;
    seenTrackIds.add(featDef.invariantProfile.trackId);
    collected.push({
      profile: featDef.invariantProfile,
      ownerKind: 'feat',
      ownerId: featDef.id,
      sourcePath: `feat:${featDef.id}`,
      displayName: featDef.name
    });
  }

  for (const templateId of dndData.appliedTemplateIds ?? []) {
    const tplDef = sysContent.templates?.[templateId];
    if (!tplDef?.invariantProfile || seenTrackIds.has(tplDef.invariantProfile.trackId)) continue;
    seenTrackIds.add(tplDef.invariantProfile.trackId);
    collected.push({
      profile: tplDef.invariantProfile,
      ownerKind: 'template',
      ownerId: tplDef.templateId,
      sourcePath: `template:${tplDef.templateId}`,
      displayName: tplDef.name
    });
  }

  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const classDef = sysContent.classes?.[track.trackId];
    if (!classDef) continue;
    const featureIds = Array.from(
      new Set([
        ...collectClassFeaturesUpToLevel(classDef, track.levels, dndData.selectedAcfs ?? []),
        ...(dndData.activeClassFeatures ?? [])
      ])
    );
    for (const fid of featureIds) {
      const detail = classDef.featureDetails[fid];
      if (!detail?.invariantProfile || seenTrackIds.has(detail.invariantProfile.trackId)) continue;
      seenTrackIds.add(detail.invariantProfile.trackId);
      collected.push({
        profile: detail.invariantProfile,
        ownerKind: 'feature',
        ownerId: detail.id,
        sourcePath: `class:${track.trackId}/${detail.id}`,
        displayName: detail.name
      });
    }
  }

  return collected;
}

/**
 * Merges base `dndData.energyResistance` with any active `StatModifier` entries targeting
 * `energy_resistance:<element>` (e.g., from HD-tiered feats like Vow of Poverty), respecting suppression.
 */
export function resolveEffectiveEnergyResistance(dndData: DnD35EntityData): Readonly<Record<string, number>> {
  const merged: Record<string, number> = { ...dndData.energyResistance };
  const suppressed = dndData.suppressedBundleIds ?? [];
  for (const mod of dndData.statModifiers ?? []) {
    if (!mod.targetStat.startsWith(ENERGY_RESISTANCE_STAT_PREFIX)) continue;
    const sp = mod.sourcePath ?? '';
    if (
      suppressed.some(
        (sid) =>
          sp.startsWith(`feat:${sid}/`) ||
          sp.startsWith(`feat:${sid}:`) ||
          sp.startsWith(`template:${sid}/`) ||
          mod.sourceId.startsWith(`feat:${sid}:`)
      )
    ) {
      continue;
    }
    const elem = mod.targetStat.slice(ENERGY_RESISTANCE_STAT_PREFIX.length);
    if (!elem || mod.value <= 0) continue;
    merged[elem] = Math.max(merged[elem] ?? 0, mod.value);
  }
  return merged;
}

/**
 * Evaluates active `hdTieredEffects` across all non-suppressed feats on an actor, emitting tiered
 * `StatModifier`s (including enhancement bonuses distributed along `vowEnhancementAbilityOrder`),
 * semantic `grantedTags`, and `temporaryDamageReductions`.
 */
export function syncFeatHdTieredGrantsAndModifiers(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined,
  totalHdOverride?: number
): SyncedHdTieredFeatGrants {
  if (!sysContent?.feats) {
    return {
      statModifiers: [],
      grantedTags: [],
      temporaryDamageReductions: (dndData.temporaryDamageReductions ?? []).filter(
        (dr) => !dr.sourcePath.startsWith(FEAT_HD_DR_SOURCE_PREFIX)
      )
    };
  }

  const totalHd = totalHdOverride ?? getActorTotalHitDice(dndData);
  const suppressed = dndData.suppressedBundleIds ?? [];
  const statModifiers: StatModifier[] = [];
  const grantedTagsSet = new Set<string>();
  const nonFeatDr = (dndData.temporaryDamageReductions ?? []).filter(
    (dr) => !dr.sourcePath.startsWith(FEAT_HD_DR_SOURCE_PREFIX)
  );
  const featDrs: TemporaryDamageReductionEntry[] = [];

  const order = dndData.vowEnhancementAbilityOrder ?? DEFAULT_VOW_ABILITY_ENHANCEMENT_ORDER;
  const eligibleAbilities = order.filter((ab) => dndData.abilityScores[ab]?.base !== null);

  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
    if (!featDef || featDef.hdTieredEffects.length === 0) continue;
    if (
      suppressed.includes(rawFeatId) ||
      suppressed.includes(featDef.id) ||
      (featDef.invariantProfile && suppressed.includes(featDef.invariantProfile.trackId))
    ) {
      continue;
    }

    const featRoot = `feat:${featDef.id}`;
    for (const tier of featDef.hdTieredEffects) {
      if (totalHd < tier.minHd) continue;
      if (tier.maxHd !== undefined && totalHd > tier.maxHd) continue;

      for (const mod of tier.modifiers) {
        statModifiers.push({
          targetStat: mod.target,
          value: mod.value,
          ...(mod.valueFormula !== undefined ? { valueFormula: mod.valueFormula } : {}),
          ...(mod.capByActorMetric !== undefined ? { capByActorMetric: mod.capByActorMetric } : {}),
          ...(mod.sameSourceStackKey !== undefined ? { sameSourceStackKey: mod.sameSourceStackKey } : {}),
          ...(mod.stackWithSameTypeGroup !== undefined ? { stackWithSameTypeGroup: mod.stackWithSameTypeGroup } : {}),
          ...(mod.targetPoolTag !== undefined ? { targetPoolTag: mod.targetPoolTag } : {}),
          bonusType: mod.type,
          sourceId: `${featRoot}:hd${tier.minHd}:${mod.id}`,
          sourcePath: appendSourcePath(featRoot, `hd${tier.minHd}/${mod.id}`),
          origin: 'su',
          ...(mod.effectTags !== undefined ? { effectTags: mod.effectTags } : {}),
          ...(mod.condition !== undefined ? { condition: mod.condition } : {})
        });
      }

      for (const gTag of tier.grantedTags) {
        grantedTagsSet.add(gTag);
      }

      if (tier.damageReduction && tier.damageReduction.amount > 0) {
        featDrs.push({
          sourcePath: `${FEAT_HD_DR_SOURCE_PREFIX}${featDef.id}`,
          amount: tier.damageReduction.amount,
          bypassTags: tier.damageReduction.bypassTags
        });
      }

      for (const [elem, resistVal] of Object.entries(tier.energyResistances ?? {})) {
        if (resistVal <= 0) continue;
        statModifiers.push({
          targetStat: `${ENERGY_RESISTANCE_STAT_PREFIX}${elem}`,
          value: resistVal,
          bonusType: 'untyped',
          sourceId: `${featRoot}:hd${tier.minHd}:res_${elem}`,
          sourcePath: appendSourcePath(featRoot, `hd${tier.minHd}/res_${elem}`),
          origin: 'su'
        });
      }

      for (let idx = 0; idx < tier.abilityEnhancementBonuses.length; idx++) {
        const ab = eligibleAbilities[idx];
        const bonusVal = tier.abilityEnhancementBonuses[idx];
        if (!ab || !bonusVal || bonusVal <= 0) continue;
        statModifiers.push({
          targetStat: ab,
          value: bonusVal,
          bonusType: 'enhancement',
          sourceId: `${featRoot}:hd${tier.minHd}:ab_${ab}`,
          sourcePath: appendSourcePath(featRoot, `hd${tier.minHd}/ab_${ab}`),
          origin: 'su'
        });
      }
    }
  }

  return {
    statModifiers,
    grantedTags: Array.from(grantedTagsSet),
    temporaryDamageReductions: [...nonFeatDr, ...featDrs]
  };
}

/**
 * Evaluates active `save_dc` modifiers on an effect originator (`statModifiers` with optional `condition`),
 * such as Vow of Nonviolence's `+4` to Save DC on nonlethal/incapacitating spells, psionics, or breath weapons.
 */
export function resolveActorSaveDcBonusFromModifiers(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined,
  selfTags: ReadonlyArray<string>,
  targetTags: ReadonlyArray<string> | undefined,
  effectTags: ReadonlyArray<string> | undefined
): number {
  const suppressed = dndData.suppressedBundleIds ?? [];
  const mods: StatModifier[] = [...(dndData.statModifiers ?? []).filter((m) => m.targetStat === 'save_dc')];

  const seenSourceIds = new Set<string>(mods.map((m) => m.sourceId));
  if (sysContent?.feats) {
    for (const rawFeat of dndData.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeat);
      const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
      if (!featDef) continue;
      if (
        suppressed.includes(rawFeat) ||
        suppressed.includes(featDef.id) ||
        (featDef.invariantProfile && suppressed.includes(featDef.invariantProfile.trackId))
      ) {
        continue;
      }
      for (const m of [...featDef.modifiers, ...(featDef.effectBundle?.modifiers ?? [])]) {
        if (m.target !== 'save_dc') continue;
        const sourceId = `feat:${featDef.id}:${m.id}`;
        if (seenSourceIds.has(sourceId)) continue;
        seenSourceIds.add(sourceId);
        mods.push({
          targetStat: m.target,
          value: m.value,
          bonusType: m.type,
          sourceId,
          sourcePath: `feat:${featDef.id}/${m.id}`,
          origin: 'su',
          ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
          ...(m.condition !== undefined ? { condition: m.condition } : {})
        });
      }
    }
  }

  if (mods.length === 0) return 0;
  return resolveTypedModifiers(
    mods.filter((m) => (m.condition ? matchesEntityTagCondition(m.condition, targetTags, effectTags, selfTags) : true)),
    {
      selfTags,
      ...(targetTags !== undefined ? { targetTags } : {}),
      ...(effectTags !== undefined ? { effectTags } : {})
    }
  );
}
