import { buildAnatomyEquipmentSlots } from '../../../systems/inventory.system.ts';
import type { CampaignData } from '../../../types/campaign.types.ts';
import type { EquipmentSlotInstance } from '../../../types/components.types.ts';
import { countPhysicalHandSlots } from '../../../utils/equipment.ts';
import { resolveActiveProgressionTier } from '../families/progression_tier_lookup.ts';
import { resolveActorSpellAndPowerResistance } from '../magic/resistance_resolver.ts';
import { resolveSlaCasterLevel } from '../magic/sla_scaling.ts';
import { resolveClassSpellAcquisitionMode } from '../magic/spell_acquisition_mode.ts';
import { dndFloor } from '../math/multipliers.ts';
import { computeEffectiveClassCastingLevel } from '../progression.ts';
import { resolveSpellLevelForActorClass } from '../progression/ledger_features_spells.ts';
import { evaluateRacialModifiers } from '../races.ts';
import type {
  DnD35CharacterLevelRecord,
  DnD35EntityData,
  DnD35SpellSchool,
  HitDieTrack,
  StatModifier
} from '../types/dnd35e.types.ts';
import type { DnD35ClassDefinition, DnD35RaceDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Minimum class level at which half-casters (Paladin, Ranger) gain a Caster Level (`4`). */
const HALF_CASTER_MIN_CLASS_LEVEL = 4;

/** Divisor for half-caster Caster Level (`floor(effectiveClassLevel / 2)`). */
const HALF_CASTER_CL_DIVISOR = 2;

/**
 * Resolves the physical hand count for prerequisite checks from live equipment slots
 * or the actor's declarative Tier 1 anatomy body plan (zero hardcoded body-plan ID branches).
 *
 * @param anatomyBodyPlan Optional anatomy body plan identifier (defaults to `'humanoid_biped'`).
 * @param equipmentSlots Optional live equipment slots (preferred when available).
 * @param campaign Optional CampaignData containing custom `anatomyBodyPlans`.
 * @returns Number of active physical hand-wielding limbs.
 */
export function resolveAnatomyHandCount(
  anatomyBodyPlan?: string,
  equipmentSlots?: ReadonlyArray<EquipmentSlotInstance>,
  campaign?: Readonly<CampaignData>
): number {
  const slots = equipmentSlots ?? buildAnatomyEquipmentSlots(anatomyBodyPlan ?? 'humanoid_biped', campaign);
  return countPhysicalHandSlots(slots);
}

/**
 * Computes the effective Caster Level for a single class track per D&D 3.5e SRD rules.
 */
function computeSingleClassCasterLevel(
  classDef: DnD35ClassDefinition,
  tracks: ReadonlyArray<HitDieTrack>,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>,
  levelHistory?: ReadonlyArray<DnD35CharacterLevelRecord>
): number {
  if (classDef.castingMode === 'none') return 0;
  const effectiveLevel = computeEffectiveClassCastingLevel(tracks, classDef, classRegistry, levelHistory);
  if (effectiveLevel <= 0) return 0;
  const formula = classDef.casterLevelFormula ?? 'full';
  if (formula === 'half_from_4') {
    return effectiveLevel >= HALF_CASTER_MIN_CLASS_LEVEL ? dndFloor(effectiveLevel / HALF_CASTER_CL_DIVISOR) : 0;
  }
  if (formula === 'half') {
    return dndFloor(effectiveLevel / HALF_CASTER_CL_DIVISOR);
  }
  return effectiveLevel;
}

/**
 * Counts how many Metamagic and Item Creation feats the actor possesses.
 */
export function countMetamagicAndItemCreationFeats(
  feats: ReadonlyArray<string>,
  sysContent?: Readonly<DnD35SystemContent>
): number {
  let count = 0;
  for (const featId of feats) {
    const baseId = featId.split(':')[0]!;
    const featDef = sysContent?.feats[baseId];
    if (
      featDef?.metamagicDescriptor !== undefined ||
      featDef?.featCategory === 'metamagic' ||
      featDef?.featCategory === 'item_creation'
    ) {
      count++;
    }
  }
  return count;
}

/**
 * Counts how many feats an actor holds per `featCategory` and per `grantedTags` tag
 * (deduplicated per feat so a feat carrying both `featCategory: 'luck'` and
 * `grantedTags: ['feat_category:luck']` counts once).
 */
export function countFeatsByCategoryAndTag(
  feats: ReadonlyArray<string>,
  sysContent?: Readonly<DnD35SystemContent>
): {
  readonly featCountByCategory: Readonly<Record<string, number>>;
  readonly featCountByTag: Readonly<Record<string, number>>;
} {
  const featCountByCategory: Record<string, number> = {};
  const featCountByTag: Record<string, number> = {};
  if (!sysContent) {
    return { featCountByCategory, featCountByTag };
  }
  for (const rawFeatId of feats) {
    const baseId = rawFeatId.split(':')[0]!;
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseId];
    if (!featDef) continue;
    const seenCategories = new Set<string>();
    const seenTags = new Set<string>();
    if (featDef.featCategory !== undefined) {
      seenCategories.add(featDef.featCategory);
    }
    if (featDef.metamagicDescriptor !== undefined) {
      seenCategories.add('metamagic');
    }
    for (const tag of featDef.effectBundle?.grantedTags ?? []) {
      seenTags.add(tag);
      if (tag.startsWith('feat_category:')) {
        seenCategories.add(tag.slice('feat_category:'.length));
      }
    }
    for (const cat of seenCategories) {
      featCountByCategory[cat] = (featCountByCategory[cat] ?? 0) + 1;
    }
    for (const tag of seenTags) {
      featCountByTag[tag] = (featCountByTag[tag] ?? 0) + 1;
    }
  }
  return { featCountByCategory, featCountByTag };
}

/**
 * Computes casting metrics (caster level, max arcane/divine prepared/spontaneous spell levels,
 * and known/accessible spell counts and max levels by school) across all tracks.
 */
export function computeActorSpellcastingPrereqMetrics(
  tracks: ReadonlyArray<HitDieTrack>,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>,
  levelHistory: ReadonlyArray<DnD35CharacterLevelRecord> | undefined,
  spellbooksByClass: DnD35EntityData['spellbooksByClass'],
  domains: ReadonlyArray<string>,
  addedSpellsForClass?: { readonly classId: string; readonly spellIds: ReadonlyArray<string> },
  sysContent?: Readonly<DnD35SystemContent>
): {
  readonly casterLevel: number;
  readonly maxArcaneSpellLevel: number;
  readonly maxDivineSpellLevel: number;
  readonly maxPreparedArcaneSpellLevel: number;
  readonly maxSpontaneousArcaneSpellLevel: number;
  readonly maxPreparedDivineSpellLevel: number;
  readonly maxSpontaneousDivineSpellLevel: number;
  readonly spellCountBySchool: Readonly<Partial<Record<DnD35SpellSchool, number>>>;
  readonly maxSpellLevelBySchool: Readonly<Partial<Record<DnD35SpellSchool, number>>>;
} {
  let maxArcaneSpellLevel = 0;
  let maxDivineSpellLevel = 0;
  let maxPreparedArcaneSpellLevel = -1;
  let maxSpontaneousArcaneSpellLevel = -1;
  let maxPreparedDivineSpellLevel = -1;
  let maxSpontaneousDivineSpellLevel = -1;
  let highestCasterLevel = 0;

  const spellsBySchool = new Map<DnD35SpellSchool, Set<string>>();
  const maxSpellLevelBySchool: Partial<Record<DnD35SpellSchool, number>> = {};

  const recordSpellSchool = (spellId: string, spellLevel: number): void => {
    const spellDef = sysContent?.spells[spellId];
    if (!spellDef) return;
    const school = spellDef.school as DnD35SpellSchool;
    let set = spellsBySchool.get(school);
    if (!set) {
      set = new Set<string>();
      spellsBySchool.set(school, set);
    }
    set.add(spellId);
    const prevMax = maxSpellLevelBySchool[school] ?? -1;
    if (spellLevel > prevMax) {
      maxSpellLevelBySchool[school] = spellLevel;
    }
  };

  for (const track of tracks) {
    const classDef = classRegistry[track.trackId];
    if (!classDef || classDef.castingMode === 'none') continue;
    const effectiveLevel = computeEffectiveClassCastingLevel(tracks, classDef, classRegistry, levelHistory);
    const classCl = computeSingleClassCasterLevel(classDef, tracks, classRegistry, levelHistory);
    if (classCl > highestCasterLevel) {
      highestCasterLevel = classCl;
    }

    const clampedLevel = Math.min(classDef.maxLevel, effectiveLevel);
    const row = classDef.progression.find((r) => r.level === clampedLevel);
    if (!row || !row.spellsPerDay) continue;
    let highestSlot = -1;
    for (const [lvlKey, slots] of Object.entries(row.spellsPerDay)) {
      const spellLvl = Number(lvlKey);
      if (!Number.isNaN(spellLvl) && slots >= 0 && spellLvl > highestSlot) {
        highestSlot = spellLvl;
      }
    }
    if (highestSlot < 0) continue;

    if (classDef.castingTradition === 'arcane') {
      if (highestSlot > maxArcaneSpellLevel) maxArcaneSpellLevel = highestSlot;
      if (classDef.castingMode === 'prepared' && highestSlot > maxPreparedArcaneSpellLevel) {
        maxPreparedArcaneSpellLevel = highestSlot;
      } else if (classDef.castingMode === 'spontaneous' && highestSlot > maxSpontaneousArcaneSpellLevel) {
        maxSpontaneousArcaneSpellLevel = highestSlot;
      }
    } else if (classDef.castingTradition === 'divine') {
      if (highestSlot > maxDivineSpellLevel) maxDivineSpellLevel = highestSlot;
      if (classDef.castingMode === 'prepared' && highestSlot > maxPreparedDivineSpellLevel) {
        maxPreparedDivineSpellLevel = highestSlot;
      } else if (classDef.castingMode === 'spontaneous' && highestSlot > maxSpontaneousDivineSpellLevel) {
        maxSpontaneousDivineSpellLevel = highestSlot;
      }
    }

    if (sysContent) {
      const bookExpanded = spellbooksByClass?.[classDef.id]?.expandedSpellLevels;
      const acquisitionMode = resolveClassSpellAcquisitionMode(classDef);
      if (acquisitionMode === 'prayerbook_full_list' || acquisitionMode === 'spontaneous_full_list') {
        for (const [spellId, spellDef] of Object.entries(sysContent.spells)) {
          const lvl = resolveSpellLevelForActorClass(spellDef, classDef.id, bookExpanded, classDef.spellListAliasIds);
          if (lvl !== undefined && lvl <= highestSlot) {
            recordSpellSchool(spellId, lvl);
          }
        }
        if (acquisitionMode === 'prayerbook_full_list' || classDef.addsDomainSpellsToKnown === true) {
          for (const domId of domains) {
            const domDef = sysContent.domains[domId];
            if (!domDef) continue;
            for (const [lvlKey, spellId] of Object.entries(domDef.domainSpells)) {
              const lvl = Number(lvlKey);
              if (!Number.isNaN(lvl) && lvl <= highestSlot) {
                recordSpellSchool(spellId, lvl);
              }
            }
          }
        }
      }
      if (acquisitionMode !== 'prayerbook_full_list') {
        const knownIds = new Set<string>(spellbooksByClass?.[classDef.id]?.knownSpellIds ?? []);
        if (addedSpellsForClass && addedSpellsForClass.classId === classDef.id) {
          for (const sId of addedSpellsForClass.spellIds) {
            knownIds.add(sId);
          }
        }
        for (const spellId of knownIds) {
          const spellDef = sysContent.spells[spellId];
          if (!spellDef) continue;
          const lvl =
            resolveSpellLevelForActorClass(spellDef, classDef.id, bookExpanded, classDef.spellListAliasIds) ??
            spellDef.level;
          if (lvl <= highestSlot) {
            recordSpellSchool(spellId, lvl);
          }
        }
      }
    }
  }

  const spellCountBySchool: Partial<Record<DnD35SpellSchool, number>> = {};
  for (const [school, set] of spellsBySchool.entries()) {
    spellCountBySchool[school] = set.size;
  }

  return {
    casterLevel: highestCasterLevel,
    maxArcaneSpellLevel,
    maxDivineSpellLevel,
    maxPreparedArcaneSpellLevel,
    maxSpontaneousArcaneSpellLevel,
    maxPreparedDivineSpellLevel,
    maxSpontaneousDivineSpellLevel,
    spellCountBySchool,
    maxSpellLevelBySchool
  };
}

/**
 * Counts total natural attack weapons on an actor.
 */
export function countActorNaturalAttacks(dndData: DnD35EntityData): number {
  let total = 0;
  for (const nw of dndData.naturalWeapons ?? []) {
    total += nw.count ?? 1;
  }
  return total;
}

/**
 * Collects unique natural weapon types and IDs possessed by an actor for target-specific prerequisite gating.
 */
export function collectActorNaturalWeaponIds(
  naturalWeapons?: ReadonlyArray<{ readonly id: string; readonly naturalType: string }>
): ReadonlyArray<string> {
  const ids = new Set<string>();
  for (const nw of naturalWeapons ?? []) {
    ids.add(nw.naturalType);
    ids.add(nw.id);
  }
  return Array.from(ids);
}

/**
 * Computes maximum Spell-Like Ability (SLA) Caster Level on an actor.
 */
export function computeMaxSlaCasterLevel(
  dndData: Pick<
    DnD35EntityData,
    'raceId' | 'tracks' | 'appliedTemplateIds' | 'spellLikeAbilities' | 'ageCategoryId'
  > & {
    readonly spellbooksByClass?: DnD35EntityData['spellbooksByClass'] | undefined;
  },
  characterLevel: number,
  sysContent?: Readonly<DnD35SystemContent>
): number {
  let maxSlaCl = 0;
  const racialHd = (dndData.tracks ?? [])
    .filter((t) => t.trackCategory === 'racial_hd')
    .reduce((sum, t) => sum + t.levels, 0);
  const classLevel = Math.max(0, characterLevel - racialHd);

  const raceDef = dndData.raceId ? sysContent?.races[dndData.raceId] : undefined;
  const activeTier = raceDef
    ? resolveActiveProgressionTier(
        { ageCategoryId: dndData.ageCategoryId, tracks: dndData.tracks ?? [] },
        raceDef,
        sysContent?.classes
      )
    : undefined;

  const evalSlaCl = (
    formula: 'fixed' | 'total_hd' | 'class_level' | 'racial_hd' | 'tier_or_caster_level' | undefined,
    fixedCl: number | undefined,
    classId?: string | undefined
  ): number => {
    if (formula === 'fixed') return fixedCl ?? 1;
    if (formula === 'tier_or_caster_level') {
      return resolveSlaCasterLevel(
        {
          spellId: '',
          usesPerDay: 1,
          casterLevelFormula: 'tier_or_caster_level',
          scalingAbility: 'cha',
          sourceId: dndData.raceId ?? 'racial',
          ...(classId !== undefined ? { classId } : {})
        },
        dndData,
        sysContent
      );
    }
    if (formula === 'class_level') return Math.max(1, classLevel);
    if (formula === 'racial_hd') return Math.max(1, racialHd);
    return fixedCl !== undefined && formula === undefined ? fixedCl : Math.max(1, characterLevel);
  };

  for (const sla of dndData.spellLikeAbilities ?? []) {
    maxSlaCl = Math.max(maxSlaCl, evalSlaCl(sla.casterLevelFormula, sla.fixedCasterLevel, sla.classId));
  }

  if (raceDef) {
    for (const bundle of raceDef.traitBundles ?? []) {
      if (bundle.category === 'sp' || bundle.usageMode === 'spell_like') {
        maxSlaCl = Math.max(maxSlaCl, characterLevel);
      }
      for (const ab of bundle.activatedAbilities ?? []) {
        if (ab.spellLikeSpellId !== undefined) {
          maxSlaCl = Math.max(maxSlaCl, characterLevel);
        }
      }
    }
    for (const [tierKey, grants] of Object.entries(raceDef.slaUnlocksByTier ?? {})) {
      const numericKey = Number(tierKey);
      const isNumeric = !Number.isNaN(numericKey);
      const matches =
        tierKey === 'all' ||
        (activeTier !== undefined &&
          (tierKey === activeTier.tierId || (isNumeric && numericKey <= activeTier.tierIndex))) ||
        (activeTier === undefined && isNumeric && numericKey <= characterLevel);
      if (!matches) continue;
      for (const grant of grants) {
        maxSlaCl = Math.max(maxSlaCl, evalSlaCl(grant.casterLevelFormula, grant.casterLevel));
      }
    }
  }

  for (const tplId of dndData.appliedTemplateIds ?? []) {
    const tpl = sysContent?.templates?.[tplId];
    if (!tpl) continue;
    for (const [hdKey, grants] of Object.entries(tpl.slaUnlocksByHd ?? {})) {
      const minHd = Number(hdKey);
      if (Number.isNaN(minHd) || characterLevel < minHd) continue;
      for (const grant of grants) {
        maxSlaCl = Math.max(maxSlaCl, evalSlaCl(grant.casterLevelFormula, grant.casterLevel));
      }
    }
  }

  return maxSlaCl;
}

/**
 * Computes effective Spell Resistance for builder/level-up prerequisite checks (`min_spell_resistance`)
 * by combining racial/tier/template SR formulas with active/preview SR modifiers.
 */
export function computeEffectiveSpellResistanceForPrereqs(params: {
  readonly baseSpellResistance?: number | undefined;
  readonly statModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly selfTags: ReadonlyArray<string>;
  readonly raceDef?: Readonly<DnD35RaceDefinition> | undefined;
  readonly dragonTierSpellResistance?: number | undefined;
  readonly templateIds?: ReadonlyArray<string> | undefined;
  readonly featIds?: ReadonlyArray<string> | undefined;
  readonly suppressedBundleIds?: ReadonlyArray<string> | undefined;
  readonly characterLevel: number;
  readonly sysContent?: Readonly<DnD35SystemContent> | undefined;
}): number {
  let effectiveBaseSr = params.baseSpellResistance ?? 0;
  const raceSr = params.dragonTierSpellResistance ?? params.raceDef?.spellResistance;
  if (raceSr !== undefined) {
    effectiveBaseSr = Math.max(effectiveBaseSr, raceSr);
  }
  if (params.raceDef?.spellResistanceFormula) {
    const formulaSr =
      params.raceDef.spellResistanceFormula.base +
      params.raceDef.spellResistanceFormula.perHitDie * params.characterLevel;
    effectiveBaseSr = Math.max(effectiveBaseSr, formulaSr);
  }
  for (const tplId of params.templateIds ?? []) {
    const tpl = params.sysContent?.templates?.[tplId];
    if (!tpl) continue;
    if (tpl.spellResistanceFormula) {
      const raw = tpl.spellResistanceFormula.base + tpl.spellResistanceFormula.perHitDie * params.characterLevel;
      const capped = tpl.spellResistanceFormula.max !== undefined ? Math.min(tpl.spellResistanceFormula.max, raw) : raw;
      effectiveBaseSr = Math.max(effectiveBaseSr, capped);
    } else if (tpl.spellResistanceBonus !== undefined) {
      effectiveBaseSr = Math.max(effectiveBaseSr, tpl.spellResistanceBonus);
    }
  }

  const collectedMods: StatModifier[] = [...(params.statModifiers ?? [])];
  if (params.statModifiers === undefined) {
    if (params.raceDef) {
      collectedMods.push(...evaluateRacialModifiers(params.raceDef, params.suppressedBundleIds).statModifiers);
    }
    for (const rawFeatId of params.featIds ?? []) {
      const baseFeatId = rawFeatId.split(':')[0]!;
      const featDef = params.sysContent?.feats?.[rawFeatId] ?? params.sysContent?.feats?.[baseFeatId];
      if (!featDef) continue;
      for (const m of [...(featDef.modifiers ?? []), ...(featDef.effectBundle?.modifiers ?? [])]) {
        collectedMods.push({
          targetStat: m.target as StatModifier['targetStat'],
          value: m.value,
          bonusType: m.type,
          sourceId: `${featDef.id}:${m.id}`,
          sourcePath: `feat:${featDef.id}/${m.id}`,
          origin: 'ex',
          ...(m.condition !== undefined ? { condition: m.condition } : {}),
          ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {})
        });
      }
    }
  }

  return resolveActorSpellAndPowerResistance({
    targetDndData: {
      ...(effectiveBaseSr > 0 ? { spellResistance: effectiveBaseSr } : {})
    },
    targetModifiers: collectedMods,
    targetSelfTags: params.selfTags,
    domain: 'magic'
  }).rawSr;
}
