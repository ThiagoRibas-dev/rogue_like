/**
 * @file Pure acyclic D&D 3.5e HD-tiered feat scaling, energy-resistance resolution,
 * invariant profile lookup, and Save DC modifier evaluation helpers.
 * Kept acyclic from spatial/combat resolvers so both DAG and progression ledgers can import safely.
 */

import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { DND35E_ENERGY_RESISTANCE_STAT_PREFIX } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { resolveActiveProgressionTier } from '../families/progression_tier_lookup.ts';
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
import type {
  DnD35ClassDefinition,
  DnD35InvariantProfile,
  DnD35SpellDefinition,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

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
export const ENERGY_RESISTANCE_STAT_PREFIX = DND35E_ENERGY_RESISTANCE_STAT_PREFIX;

/** Default sourcePath prefix marking temporary DR granted by HD-tiered feats. */
export const FEAT_HD_DR_SOURCE_PREFIX = 'feat:hd_dr:';

/** Prefix placed in `suppressedBundleIds` when a class's spellcasting is suppressed by a broken invariant track. */
export const SUPPRESSED_CASTING_PREFIX = 'casting:';

/** Prefix placed in `suppressedBundleIds` when further advancement in a class is blocked by a violated invariant. */
export const BLOCK_PROGRESSION_PREFIX = 'block_progression:';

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

const LONG_TO_SHORT_ALIGNMENT: Readonly<Record<string, DnD35Alignment>> = {
  lawful_good: 'LG',
  neutral_good: 'NG',
  chaotic_good: 'CG',
  lawful_neutral: 'LN',
  neutral: 'N',
  true_neutral: 'N',
  chaotic_neutral: 'CN',
  lawful_evil: 'LE',
  neutral_evil: 'NE',
  chaotic_evil: 'CE'
};

/**
 * Normalizes any D&D 3.5e alignment string (e.g. `'NG'`, `'neutral_good'`, `'True Neutral'`)
 * into its canonical 9-point `DnD35Alignment` code (`'LG' | 'NG' | ... | 'CE'`), or `undefined` if unrecognized.
 */
export function normalizeDnD35AlignmentCode(raw: string | undefined): DnD35Alignment | undefined {
  if (!raw) return undefined;
  const upper = raw.trim().toUpperCase();
  if (upper in ALIGNMENT_GRID_COORDS) return upper as DnD35Alignment;
  const snake = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return LONG_TO_SHORT_ALIGNMENT[snake];
}

/**
 * Checks whether `actorAlignment` is within one step of `targetAlignment` on the 9-point D&D 3.5e
 * Law-Chaos / Good-Evil grid (Manhattan distance <= 1, i.e., identical or orthogonally adjacent).
 *
 * When `disallowTrueNeutralForNonNeutralDeity` is `true` (SRD PHB p. 32 Cleric rule), a True Neutral (`'N'`)
 * character may only worship a True Neutral (`'N'`) deity — being adjacent (`'LN'`, `'NG'`, `'CN'`, `'NE'`)
 * does not qualify.
 */
export function isAlignmentWithinOneStep(
  actorAlignment: DnD35Alignment | string | undefined,
  targetAlignment: DnD35Alignment | string | undefined,
  disallowTrueNeutralForNonNeutralDeity = false
): boolean {
  const normActor = normalizeDnD35AlignmentCode(actorAlignment);
  const normTarget = normalizeDnD35AlignmentCode(targetAlignment);
  if (!normActor || !normTarget) return true;
  if (disallowTrueNeutralForNonNeutralDeity && normActor === 'N' && normTarget !== 'N') {
    return false;
  }
  const a = ALIGNMENT_GRID_COORDS[normActor];
  const b = ALIGNMENT_GRID_COORDS[normTarget];
  if (!a || !b) return true;
  return Math.abs(a.lc - b.lc) + Math.abs(a.ge - b.ge) <= 1;
}

/**
 * Returns the canonical spell/effect alignment descriptors (`'chaotic' | 'evil' | 'good' | 'lawful'`)
 * opposed to a given 9-point alignment per PHB p. 33 ("Chaotic, Evil, Good, and Lawful Spells").
 */
export function getOpposedAlignmentDescriptors(alignment: DnD35Alignment | string | undefined): ReadonlyArray<string> {
  const norm = normalizeDnD35AlignmentCode(alignment);
  if (!norm || norm === 'N') return [];
  const opposed: string[] = [];
  if (norm.startsWith('L')) opposed.push('chaotic', 'chaos');
  if (norm.startsWith('C')) opposed.push('lawful', 'law');
  if (norm.endsWith('G')) opposed.push('evil');
  if (norm.endsWith('E')) opposed.push('good');
  return opposed;
}

/**
 * Single Point of Control checking whether a spell's alignment descriptors (`[Good]`, `[Evil]`,
 * `[Lawful]`, `[Chaotic]`) are forbidden by `classDef.forbidOpposedAlignmentSpells` relative to
 * the actor's alignment and optional patron deity alignment (PHB p. 33).
 */
export function isSpellOpposedToActorAlignmentPolicy(
  spell: Pick<DnD35SpellDefinition, 'descriptors'>,
  actorAlignment: DnD35Alignment | undefined,
  classDef: DnD35ClassDefinition | undefined,
  deityAlignment?: DnD35Alignment
): { readonly allowed: boolean; readonly reason?: string } {
  if (!classDef?.forbidOpposedAlignmentSpells) {
    return { allowed: true };
  }
  const descriptors = (spell.descriptors ?? []).map((d) => d.toLowerCase());
  if (descriptors.length === 0) return { allowed: true };

  const opposed = new Set<string>([
    ...getOpposedAlignmentDescriptors(actorAlignment),
    ...getOpposedAlignmentDescriptors(deityAlignment)
  ]);
  if (opposed.size === 0) return { allowed: true };

  if (opposed.has('evil') && descriptors.includes('evil')) {
    return { allowed: false, reason: "Cannot cast [Evil] spells opposed to your or your patron deity's ethos" };
  }
  if (opposed.has('good') && descriptors.includes('good')) {
    return { allowed: false, reason: "Cannot cast [Good] spells opposed to your or your patron deity's ethos" };
  }
  if (
    (opposed.has('chaotic') || opposed.has('chaos')) &&
    (descriptors.includes('chaotic') || descriptors.includes('chaos'))
  ) {
    return { allowed: false, reason: "Cannot cast [Chaotic] spells opposed to your or your patron deity's ethos" };
  }
  if (
    (opposed.has('lawful') || opposed.has('law')) &&
    (descriptors.includes('lawful') || descriptors.includes('law'))
  ) {
    return { allowed: false, reason: "Cannot cast [Lawful] spells opposed to your or your patron deity's ethos" };
  }
  return { allowed: true };
}

/**
 * Checks whether a modifier's `sourcePath` or `sourceId` matches any active suppression token.
 */
export function isSourcePathSuppressed(
  sourcePath: string | undefined,
  sourceId: string | undefined,
  suppressedIds: ReadonlyArray<string>
): boolean {
  if (suppressedIds.length === 0) return false;
  const sp = sourcePath ?? '';
  const sidAttr = sourceId ?? '';
  return suppressedIds.some(
    (sid) =>
      sp === sid ||
      sp.startsWith(`feat:${sid}/`) ||
      sp.startsWith(`feat:${sid}:`) ||
      sp.startsWith(`template:${sid}/`) ||
      sp.startsWith(`class:${sid}:`) ||
      sp.startsWith(`class:${sid}/`) ||
      sp.includes(`/feature:${sid}/`) ||
      sp.includes(`/domain:${sid}/`) ||
      sp.startsWith(`domain:${sid}/`) ||
      sp.startsWith(`bundle:${sid}/`) ||
      sp.startsWith(`bundle:${sid}:`) ||
      sidAttr.startsWith(`feat:${sid}:`)
  );
}

/**
 * Computes all bundle, feature, domain, scaling-pool, progression-block, and casting token IDs
 * suppressed when `profile` is violated (`violationScope`: `'temporary'` preserves progression/companions).
 */
export function computeInvariantProfileSuppressionTokens(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined,
  profile: DnD35InvariantProfile | undefined,
  trackId: string,
  ownerId?: string,
  sourcePathPrefix?: string,
  violationScope: 'temporary' | 'full' = 'full'
): ReadonlyArray<string> {
  const tokens = new Set<string>([trackId]);
  const hasClassFeatureScope = profile?.suppressFeatureClassId !== undefined;
  if (ownerId && !hasClassFeatureScope) {
    tokens.add(ownerId);
    const featDef = sysContent?.feats?.[ownerId];
    if (featDef?.effectBundle?.bundleId) {
      tokens.add(featDef.effectBundle.bundleId);
    }
    if (featDef?.scalingPoolContribution?.poolId) {
      tokens.add(featDef.scalingPoolContribution.poolId);
    }
  }
  if (sourcePathPrefix && !hasClassFeatureScope) {
    const prefixParts = sourcePathPrefix.split(':');
    if (prefixParts.length > 1 && prefixParts[1]) {
      tokens.add(prefixParts[1].split('/')[0]!);
    }
  }
  if (!profile) return Array.from(tokens);

  if (profile.suppressCastingClassId) {
    tokens.add(`${SUPPRESSED_CASTING_PREFIX}${profile.suppressCastingClassId}`);
  }

  if (violationScope !== 'temporary' && profile.blocksClassProgressionId) {
    tokens.add(`${BLOCK_PROGRESSION_PREFIX}${profile.blocksClassProgressionId}`);
  }

  if (profile.suppressFeatureClassId && sysContent?.classes) {
    const classDef = sysContent.classes[profile.suppressFeatureClassId];
    if (classDef) {
      const allowedCats =
        violationScope === 'full' &&
        profile.fullScopeSuppressFeatureCategories !== undefined &&
        profile.fullScopeSuppressFeatureCategories.length > 0
          ? profile.fullScopeSuppressFeatureCategories
          : profile.suppressFeatureCategories;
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
          if (detail.scalingPoolContribution?.poolId) {
            tokens.add(detail.scalingPoolContribution.poolId);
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
 * Checks whether taking new levels in `classId` is blocked by an active violated invariant on `dndData`.
 */
export function isClassProgressionBlocked(dndData: DnD35EntityData, classId: string): boolean {
  const suppressed = dndData.suppressedBundleIds ?? [];
  return suppressed.includes(`${BLOCK_PROGRESSION_PREFIX}${classId}`);
}

/**
 * Collects all normalized language IDs granted across an actor's explicit languages,
 * active class features (e.g. `druidic`), domains, races, templates, and feats while skipping suppressed sources.
 */
export function collectActorGrantedLanguages(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined,
  suppressedIds: ReadonlyArray<string> = dndData.suppressedBundleIds ?? []
): ReadonlyArray<string> {
  const langs = new Set<string>();
  const addLang = (raw: string): void => {
    const norm = raw.trim().toLowerCase();
    if (norm.length > 0) langs.add(norm);
  };

  for (const l of dndData.languages ?? []) addLang(l);
  if (!sysContent) return Array.from(langs);

  if (dndData.raceId) {
    const race = sysContent.races?.[dndData.raceId];
    if (race) {
      for (const l of race.automaticLanguages ?? []) addLang(l);
      for (const tb of race.traitBundles ?? []) {
        if (!suppressedIds.includes(tb.bundleId)) {
          for (const l of tb.grantedLanguages ?? []) addLang(l);
        }
      }
      const tiers = race.rhdProgression?.tiers ?? [];
      const curTier = resolveActiveProgressionTier(dndData, race, sysContent.classes);
      if (curTier) {
        for (const t of tiers) {
          if (t.tierIndex > curTier.tierIndex) continue;
          for (const ub of t.unlockedBundles ?? []) {
            if (!suppressedIds.includes(ub.bundleId)) {
              for (const l of ub.grantedLanguages ?? []) addLang(l);
            }
          }
        }
      }
    }
  }

  for (const tplId of dndData.appliedTemplateIds ?? []) {
    if (suppressedIds.includes(tplId)) continue;
    const tpl = sysContent.templates?.[tplId];
    if (!tpl) continue;
    for (const sq of tpl.specialQualityBundles ?? []) {
      if (!suppressedIds.includes(sq.bundleId)) {
        for (const l of sq.grantedLanguages ?? []) addLang(l);
      }
    }
  }

  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes?.[track.trackId];
    if (!cls) continue;
    for (const fid of collectClassFeaturesUpToLevel(cls, track.levels, dndData.selectedAcfs ?? [])) {
      if (suppressedIds.includes(fid)) continue;
      for (const l of cls.featureDetails[fid]?.grantedLanguages ?? []) addLang(l);
    }
  }

  const tradedPowers = new Set(dndData.tradedDomainPowers ?? []);
  for (const domId of dndData.domains ?? []) {
    if (suppressedIds.includes(domId) || tradedPowers.has(domId)) continue;
    const bundle = sysContent.domains?.[domId]?.grantedPowerBundle;
    if (bundle && !suppressedIds.includes(bundle.bundleId)) {
      for (const l of bundle.grantedLanguages ?? []) addLang(l);
    }
  }

  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseFeatId];
    if (!featDef) continue;
    if (
      suppressedIds.includes(rawFeatId) ||
      suppressedIds.includes(featDef.id) ||
      (featDef.effectBundle && suppressedIds.includes(featDef.effectBundle.bundleId)) ||
      (featDef.invariantProfile && suppressedIds.includes(featDef.invariantProfile.trackId))
    ) {
      continue;
    }
    for (const l of featDef.effectBundle?.grantedLanguages ?? []) addLang(l);
  }

  return Array.from(langs);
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
 * `energy_resistance:<element>` (from `dndData.statModifiers` and optional DAG-projected modifiers
 * such as martial stances, pact augmentations, active buffs, and HD-tiered feats), respecting
 * suppression and tag conditions.
 */
export function resolveEffectiveEnergyResistance(
  dndData: DnD35EntityData,
  dagModifiers?: ReadonlyArray<StatModifier>,
  selfTags?: ReadonlyArray<string>
): Readonly<Record<string, number>> {
  const merged: Record<string, number> = { ...dndData.energyResistance };
  const suppressed = dndData.suppressedBundleIds ?? [];
  const candidates: ReadonlyArray<StatModifier> =
    dagModifiers && dagModifiers.length > 0
      ? [...(dndData.statModifiers ?? []), ...dagModifiers]
      : (dndData.statModifiers ?? []);
  for (const mod of candidates) {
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
    if (mod.condition && !matchesEntityTagCondition(mod.condition, undefined, mod.effectTags, selfTags)) {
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
