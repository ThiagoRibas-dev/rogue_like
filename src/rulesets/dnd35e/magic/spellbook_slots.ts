/**
 * @file D&D 3.5e Spellbook Slot & Spontaneous Casting Resolver.
 * Computes Level 0..9 slot matrices, ability bonus slots, specialist school slots,
 * domain bonus slots, and spontaneous conversion targets.
 */

import { computeAbilityModifier } from '../abilities.ts';
import { canCastSpellOfLevel, computeBonusSpellSlots } from './spellcasting.ts';
import type {
  AbilityScoresRecord,
  DnD35ClassSpellbookState,
  DnD35EntityData,
  DnD35PreparedSlotEntry
} from '../types/dnd35e.types.ts';
import type { DnD35SpontaneousConversionMode, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { collectClassFeaturesUpToLevel } from '../progression.ts';

const MAX_SPELL_LEVEL = 9;

export interface SpellLevelSlotSummary {
  readonly spellLevel: number;
  readonly baseSlots: number;
  readonly bonusSlots: number;
  readonly generalSlots: number;
  readonly domainSlots: number;
  readonly specialistSlots: number;
  readonly totalSlots: number;
  readonly saveDc: number;
  readonly canCast: boolean;
}

/** Returns true if `spellId` is granted at `spellLevel` by ANY domain in `actorDomains`. */
export function isActorDomainSpellAtLevel(
  spellId: string,
  spellDef: { readonly levelByDomain?: Readonly<Record<string, number>> } | undefined,
  spellLevel: number,
  actorDomains: ReadonlyArray<string> | undefined,
  domainRegistry:
    Readonly<Record<string, { readonly domainSpells?: Readonly<Record<string, string>> } | undefined>> | undefined
): boolean {
  if (!actorDomains || actorDomains.length === 0) return false;
  const lvlKey = String(spellLevel);
  for (const domId of actorDomains) {
    if (spellDef?.levelByDomain?.[domId] === spellLevel) return true;
    if (domainRegistry?.[domId]?.domainSpells?.[lvlKey] === spellId) return true;
  }
  return false;
}

/** Collects all spell IDs granted by ANY domain in `actorDomains` up to `maxSpellLevel`. */
export function collectActorDomainSpellIds(
  actorDomains: ReadonlyArray<string> | undefined,
  domainRegistry:
    Readonly<Record<string, { readonly domainSpells?: Readonly<Record<string, string>> } | undefined>> | undefined,
  spellRegistry?: Readonly<
    Record<string, { readonly id?: string; readonly levelByDomain?: Readonly<Record<string, number>> } | undefined>
  >,
  maxSpellLevel = MAX_SPELL_LEVEL
): ReadonlyArray<string> {
  if (!actorDomains || actorDomains.length === 0) return [];
  const ids = new Set<string>();
  for (const domId of actorDomains) {
    for (const [lvlKey, spId] of Object.entries(domainRegistry?.[domId]?.domainSpells ?? {})) {
      const lvl = Number(lvlKey);
      if (!Number.isNaN(lvl) && lvl <= maxSpellLevel && spId) ids.add(spId);
    }
  }
  if (spellRegistry) {
    for (const [spKey, sp] of Object.entries(spellRegistry)) {
      if (!sp?.levelByDomain) continue;
      for (const domId of actorDomains) {
        const domLvl = sp.levelByDomain[domId];
        if (domLvl !== undefined && domLvl <= maxSpellLevel) ids.add(sp.id ?? spKey);
      }
    }
  }
  return Array.from(ids);
}

/** Computes slot matrix across all levels (0..9) for a class track. */
export function computeClassLevelSlotSummaries(
  book: DnD35ClassSpellbookState,
  dndData: Partial<DnD35EntityData>,
  effectiveAbilities: AbilityScoresRecord | undefined,
  systemContent: DnD35SystemContent | undefined
): ReadonlyArray<SpellLevelSlotSummary> {
  const maxSpellAbilityId = book.governingAbility;
  const bonusSlotAbilityId = book.bonusSlotsAbility ?? book.governingAbility;
  const saveDcAbilityId = book.saveDcAbility ?? book.governingAbility;
  const abScore = effectiveAbilities?.[maxSpellAbilityId]?.base ?? 10;
  const bonusSlotScore = effectiveAbilities?.[bonusSlotAbilityId]?.base ?? abScore;
  const saveDcScore = effectiveAbilities?.[saveDcAbilityId]?.base ?? abScore;
  const saveDcMod = computeAbilityModifier(saveDcScore);
  const classDef = systemContent?.classes?.[book.classId];
  const rawTrackLevel = dndData.tracks?.find((t) => t.trackId === book.classId)?.levels ?? 1;
  const effectiveProgressionLevel = Math.max(
    1,
    Math.min(classDef?.maxLevel ?? 20, Math.max(rawTrackLevel, book.effectiveCasterLevel))
  );
  const progRow = classDef?.progression?.[effectiveProgressionLevel - 1];
  const summaries: SpellLevelSlotSummary[] = [];

  for (let lvl = 0; lvl <= MAX_SPELL_LEVEL; lvl++) {
    const lvlKey = String(lvl);
    const baseRaw = progRow?.spellsPerDay?.[lvlKey];
    if (baseRaw === undefined && lvl > 0) continue;
    const baseSlots = baseRaw ?? 0;
    const canCast = canCastSpellOfLevel(abScore, lvl) && (baseSlots > 0 || (lvl > 0 && baseRaw !== undefined));
    const bonusSlots = canCast && lvl > 0 ? computeBonusSpellSlots(bonusSlotScore, lvl) : 0;
    const ledgerBonus = canCast ? (book.bonusSlotsByLevel?.[lvlKey] ?? 0) : 0;
    const ledgerSacrificed = canCast ? (book.sacrificedSlotsByLevel?.[lvlKey] ?? 0) : 0;
    const generalSlots = canCast ? Math.max(0, baseSlots + bonusSlots + ledgerBonus - ledgerSacrificed) : 0;
    const progDomainSlots = progRow?.domainSpellSlots?.[lvlKey] ?? book.domainSpellSlots?.[lvlKey] ?? 0;
    const domainSlots = progDomainSlots > 0 && (dndData.domains?.length ?? 0) > 0 && canCast ? progDomainSlots : 0;
    const specialistSlots =
      classDef?.supportsArcaneSchoolSpecialization === true &&
      lvl > 0 &&
      canCast &&
      generalSlots > 0 &&
      dndData.arcaneSchool &&
      dndData.arcaneSchool !== 'universal'
        ? 1
        : 0;
    summaries.push({
      spellLevel: lvl,
      baseSlots,
      bonusSlots: bonusSlots + ledgerBonus,
      generalSlots,
      domainSlots,
      specialistSlots,
      totalSlots: generalSlots + domainSlots + specialistSlots,
      saveDc: 10 + lvl + saveDcMod,
      canCast
    });
  }
  return summaries;
}

/** Reconciles structured `preparedSlots` array with current slot capacities. */
export function reconcilePreparedSlots(
  book: DnD35ClassSpellbookState,
  summaries: ReadonlyArray<SpellLevelSlotSummary>,
  spellsRegistry?: Readonly<Record<string, { readonly levelByClass?: Readonly<Record<string, number>> } | undefined>>
): ReadonlyArray<DnD35PreparedSlotEntry> {
  const existingMap = new Map<string, DnD35PreparedSlotEntry>();
  for (const s of book.preparedSlots ?? []) existingMap.set(s.slotId, s);
  const legacyPool =
    (book.preparedSlots === undefined || book.preparedSlots.length === 0) && book.preparedSpellIds.length > 0
      ? [...book.preparedSpellIds]
      : [];

  const takeLegacySpell = (spellLevel: number): string | undefined => {
    if (legacyPool.length === 0) return undefined;
    if (!spellsRegistry) return spellLevel === 0 ? legacyPool.shift() : undefined;
    const idx = legacyPool.findIndex((spId) => {
      const def = spellsRegistry[spId];
      return (
        (def?.levelByClass?.[book.classId] ??
          book.expandedSpellLevels?.[spId] ??
          def?.levelByClass?.['sorcerer_wizard']) === spellLevel
      );
    });
    return idx === -1 ? undefined : legacyPool.splice(idx, 1)[0];
  };

  const result: DnD35PreparedSlotEntry[] = [];
  for (const sum of summaries) {
    if (!sum.canCast) continue;
    for (let i = 0; i < sum.generalSlots; i++) {
      const slotId = `lv${sum.spellLevel}_gen_${i}`;
      const existing = existingMap.get(slotId);
      const seeded = existing ? undefined : takeLegacySpell(sum.spellLevel);
      result.push(
        existing ?? {
          slotId,
          spellLevel: sum.spellLevel,
          slotKind: 'general',
          ...(seeded ? { preparedSpellId: seeded } : {}),
          expended: false
        }
      );
    }
    for (let i = 0; i < sum.domainSlots; i++) {
      const slotId = `lv${sum.spellLevel}_dom_${i}`;
      result.push(
        existingMap.get(slotId) ?? { slotId, spellLevel: sum.spellLevel, slotKind: 'domain', expended: false }
      );
    }
    for (let i = 0; i < sum.specialistSlots; i++) {
      const slotId = `lv${sum.spellLevel}_spec_${i}`;
      result.push(
        existingMap.get(slotId) ?? { slotId, spellLevel: sum.spellLevel, slotKind: 'specialist', expended: false }
      );
    }
  }
  return result;
}

const CURE_SPELLS_BY_LEVEL: Readonly<Record<number, string>> = {
  0: 'cure_minor_wounds',
  1: 'cure_light_wounds',
  2: 'cure_moderate_wounds',
  3: 'cure_serious_wounds',
  4: 'cure_critical_wounds',
  5: 'cure_light_wounds_mass',
  6: 'cure_moderate_wounds_mass',
  7: 'cure_serious_wounds_mass',
  8: 'cure_critical_wounds_mass'
};

const INFLICT_SPELLS_BY_LEVEL: Readonly<Record<number, string>> = {
  0: 'inflict_minor_wounds',
  1: 'inflict_light_wounds',
  2: 'inflict_moderate_wounds',
  3: 'inflict_serious_wounds',
  4: 'inflict_critical_wounds',
  5: 'inflict_light_wounds_mass',
  6: 'inflict_moderate_wounds_mass',
  7: 'inflict_serious_wounds_mass',
  8: 'inflict_critical_wounds_mass'
};

const SUMMON_NATURES_ALLY_BY_LEVEL: Readonly<Record<number, string>> = {
  1: 'summon_natures_ally_i',
  2: 'summon_natures_ally_ii',
  3: 'summon_natures_ally_iii',
  4: 'summon_natures_ally_iv',
  5: 'summon_natures_ally_v',
  6: 'summon_natures_ally_vi',
  7: 'summon_natures_ally_vii',
  8: 'summon_natures_ally_viii',
  9: 'summon_natures_ally_ix'
};

export interface SpontaneousConversionOption {
  readonly spellId: string;
  readonly label: string;
}

/** Optional filter narrowing spontaneous conversion targets to a specific active toggle or domain. */
export interface SpontaneousConversionFilter {
  readonly mode?: DnD35SpontaneousConversionMode | undefined;
  readonly polarity?: 'positive' | 'negative' | undefined;
  readonly domainId?: string | undefined;
}

/** Resolves all domain IDs eligible for spontaneous domain conversion on an actor. */
export function resolveEligibleSpontaneousDomainIds(dndData: Partial<DnD35EntityData>): ReadonlyArray<string> {
  const owned = dndData.domains ?? [];
  if (dndData.spontaneousDomainId) {
    if (owned.length === 0 || owned.includes(dndData.spontaneousDomainId)) {
      return [dndData.spontaneousDomainId];
    }
  }
  return owned;
}

/** Resolves active spontaneous conversion modes for a class from its declarative `featureDetails`. */
export function resolveActiveSpontaneousConversionModes(
  classId: string,
  dndData: Partial<DnD35EntityData>,
  systemContent: DnD35SystemContent | undefined
): ReadonlyArray<DnD35SpontaneousConversionMode> {
  const classDef = systemContent?.classes?.[classId];
  const featureDetails = classDef?.featureDetails;
  if (classDef && featureDetails && Object.keys(featureDetails).length > 0) {
    const level = Math.max(1, dndData.tracks?.find((t) => t.trackId === classId)?.levels ?? 1);
    const matchingExplicit = (dndData.activeClassFeatures ?? []).filter((f) => featureDetails[f] !== undefined);
    const activeFeatures =
      matchingExplicit.length > 0
        ? matchingExplicit
        : collectClassFeaturesUpToLevel(classDef, level, dndData.selectedAcfs ?? []);
    const modes = new Set<DnD35SpontaneousConversionMode>();
    for (const featId of activeFeatures) {
      const mode = featureDetails[featId]?.spontaneousConversionMode;
      if (mode) modes.add(mode);
    }
    if (modes.size > 0) return Array.from(modes);
  }
  return [];
}

/** Returns true if `spellId` is eligible to be prepared into a `domain` spell slot at `spellLevel`. */
export function canPrepareSpellInDomainSlot(
  spellId: string,
  spellDef: { readonly levelByDomain?: Readonly<Record<string, number>> } | undefined,
  spellLevel: number,
  dndData: Partial<DnD35EntityData>,
  systemContent: DnD35SystemContent | undefined,
  classId: string
): boolean {
  if (isActorDomainSpellAtLevel(spellId, spellDef, spellLevel, dndData.domains, systemContent?.domains)) return true;
  if (!resolveActiveSpontaneousConversionModes(classId, dndData, systemContent).includes('domain')) return false;
  const isGood = dndData.alignment?.endsWith('G') ?? false;
  const isEvil = dndData.alignment?.endsWith('E') ?? false;
  return (
    (!isEvil && CURE_SPELLS_BY_LEVEL[spellLevel] === spellId) ||
    (!isGood && INFLICT_SPELLS_BY_LEVEL[spellLevel] === spellId)
  );
}

/** Returns available spontaneous conversion spells for a prepared slot. */
export function getSpontaneousConversionTargets(
  classId: string,
  spellLevel: number,
  dndData: Partial<DnD35EntityData>,
  systemContent: DnD35SystemContent | undefined,
  filterOrPolarity?: 'positive' | 'negative' | SpontaneousConversionFilter
): ReadonlyArray<SpontaneousConversionOption> {
  const filter: SpontaneousConversionFilter =
    typeof filterOrPolarity === 'string' ? { polarity: filterOrPolarity } : (filterOrPolarity ?? {});
  const preferredPolarity = filter.polarity;
  const options: SpontaneousConversionOption[] = [];
  const seenSpells = new Set<string>();
  const hasSpell = (id: string): boolean =>
    !systemContent?.spells || Object.keys(systemContent.spells).length === 0 || systemContent.spells[id] !== undefined;
  const modes = resolveActiveSpontaneousConversionModes(classId, dndData, systemContent);

  if (modes.includes('domain') && (filter.mode === undefined || filter.mode === 'domain')) {
    const targetDomains =
      filter.domainId !== undefined ? [filter.domainId] : resolveEligibleSpontaneousDomainIds(dndData);
    for (const domId of targetDomains) {
      const domDef = systemContent?.domains?.[domId];
      const domName = domDef?.name ?? domId;
      for (let lvl = spellLevel; lvl >= 1; lvl--) {
        const spId = domDef?.domainSpells?.[String(lvl)];
        if (spId && !seenSpells.has(spId) && hasSpell(spId)) {
          seenSpells.add(spId);
          const spName = systemContent?.spells?.[spId]?.name ?? spId.replace(/_/g, ' ');
          options.push({ spellId: spId, label: `${spName} (${domName})` });
        }
        for (const [candKey, candDef] of Object.entries(systemContent?.spells ?? {})) {
          const resolvedId = candDef.id ?? candKey;
          if (!seenSpells.has(resolvedId) && candDef.levelByDomain?.[domId] === lvl) {
            seenSpells.add(resolvedId);
            const spName = candDef.name ?? resolvedId.replace(/_/g, ' ');
            options.push({ spellId: resolvedId, label: `${spName} (${domName})` });
          }
        }
      }
    }
  }

  if (modes.includes('cure_or_inflict') && (filter.mode === undefined || filter.mode === 'cure_or_inflict')) {
    const isGood = dndData.alignment?.endsWith('G') ?? false;
    const isEvil = dndData.alignment?.endsWith('E') ?? false;
    const cureSp = CURE_SPELLS_BY_LEVEL[spellLevel];
    const inflictSp = INFLICT_SPELLS_BY_LEVEL[spellLevel];
    if (
      (isGood || (!isEvil && preferredPolarity !== 'negative')) &&
      cureSp &&
      !seenSpells.has(cureSp) &&
      hasSpell(cureSp)
    ) {
      seenSpells.add(cureSp);
      options.push({ spellId: cureSp, label: 'Cure Wounds' });
    }
    if (
      (isEvil || (!isGood && preferredPolarity !== 'positive')) &&
      inflictSp &&
      !seenSpells.has(inflictSp) &&
      hasSpell(inflictSp)
    ) {
      seenSpells.add(inflictSp);
      options.push({ spellId: inflictSp, label: 'Inflict Wounds' });
    }
  }

  if (modes.includes('summon_nature_ally') && (filter.mode === undefined || filter.mode === 'summon_nature_ally')) {
    const targetSpell = SUMMON_NATURES_ALLY_BY_LEVEL[spellLevel];
    if (targetSpell && !seenSpells.has(targetSpell) && hasSpell(targetSpell)) {
      seenSpells.add(targetSpell);
      options.push({ spellId: targetSpell, label: "Summon Nature's Ally" });
    }
  }
  return options;
}
