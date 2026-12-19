import { parseParameterizedFeatId } from '../effect_bundle.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35FeatDefinition,
  DnD35RaceDefinition,
  DnD35Template
} from '../types/dnd35e_system.types.ts';

/** The five canonical feat slot pool categories. */
export type FeatSlotPoolType = 'general' | 'racial_bonus' | 'fighter_bonus' | 'wizard_bonus' | 'monk_bonus';

/** Descriptor for an individual feat slot earned at character creation or level-up. */
export interface FeatSlotDescriptor {
  readonly slotIndex: number;
  readonly poolType: FeatSlotPoolType;
  readonly label: string;
  readonly allowedFeatIds?: ReadonlyArray<string> | undefined;
  readonly allowedFeatCategories?: ReadonlyArray<string> | undefined;
  readonly allowedFeatTags?: ReadonlyArray<string> | undefined;
  readonly ignorePrerequisites?: boolean | undefined;
}

/** Item creation and spell mastery feats eligible for Wizard bonus feat slots. */
export const WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS: ReadonlyArray<string> = [
  'scribe_scroll',
  'brew_potion',
  'craft_wondrous_item',
  'craft_magic_arms_and_armor',
  'craft_wand',
  'craft_rod',
  'craft_staff',
  'forge_ring',
  'spell_mastery'
];

/**
 * Checks whether a candidate feat definition is allowed in a given feat slot.
 *
 * @param featDef The candidate feat definition.
 * @param slot The feat slot descriptor.
 * @returns True if the feat is eligible for this slot.
 */
export function isFeatAllowedInSlot(featDef: DnD35FeatDefinition, slot: FeatSlotDescriptor): boolean {
  const { baseFeatId } = parseParameterizedFeatId(featDef.id);

  if (slot.allowedFeatIds && slot.allowedFeatIds.length > 0) {
    return slot.allowedFeatIds.includes(featDef.id) || slot.allowedFeatIds.includes(baseFeatId);
  }
  if (slot.poolType === 'fighter_bonus') {
    if (featDef.isFighterBonusFeat === true) return true;
    if (
      slot.allowedFeatCategories &&
      featDef.featCategory !== undefined &&
      slot.allowedFeatCategories.includes(featDef.featCategory)
    ) {
      return true;
    }
    return false;
  }
  if (
    (slot.allowedFeatCategories && slot.allowedFeatCategories.length > 0) ||
    (slot.allowedFeatTags && slot.allowedFeatTags.length > 0)
  ) {
    const matchesCategory =
      slot.allowedFeatCategories !== undefined &&
      featDef.featCategory !== undefined &&
      slot.allowedFeatCategories.includes(featDef.featCategory);
    const matchesTag =
      slot.allowedFeatTags !== undefined &&
      (featDef.effectBundle?.grantedTags ?? []).some((t) => slot.allowedFeatTags!.includes(t));
    return matchesCategory || matchesTag;
  }

  switch (slot.poolType) {
    case 'general':
    case 'racial_bonus':
      return true;
    case 'wizard_bonus': {
      const isMetamagic = featDef.metamagicDescriptor !== undefined;
      const isItemCreationOrMastery =
        WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS.includes(featDef.id) ||
        WIZARD_BONUS_ITEM_CREATION_AND_MASTERY_FEATS.includes(baseFeatId);
      return isMetamagic || isItemCreationOrMastery;
    }
    case 'monk_bonus':
      return (
        slot.allowedFeatIds !== undefined &&
        (slot.allowedFeatIds.includes(featDef.id) || slot.allowedFeatIds.includes(baseFeatId))
      );
  }
}

/**
 * Extracts a map from feat ID -> character level at which it was acquired, using `levelHistory`
 * (or level `1` fallback for innate/legacy feats). Used to prevent retroactive periodic bonus feats.
 */
export function buildOwnedFeatAcquisitionLevelMap(
  dndData: Pick<DnD35EntityData, 'feats' | 'levelHistory'>
): ReadonlyMap<string, number> {
  const acqMap = new Map<string, number>();
  for (const rec of dndData.levelHistory ?? []) {
    for (const rawFeat of rec.selectedFeats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeat);
      if (!acqMap.has(rawFeat)) acqMap.set(rawFeat, rec.characterLevel);
      if (!acqMap.has(baseFeatId)) acqMap.set(baseFeatId, rec.characterLevel);
    }
  }
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (!acqMap.has(rawFeat)) acqMap.set(rawFeat, 1);
    if (!acqMap.has(baseFeatId)) acqMap.set(baseFeatId, 1);
  }
  return acqMap;
}

/**
 * Computes the 1st-level feat slot budget breakdown, including any non-retroactive acquisition bonus
 * feat slots triggered by already-chosen feats (e.g. Vow of Poverty granting a bonus Exalted feat).
 */
export function computeFirstLevelFeatSlotBudget(
  raceDef: DnD35RaceDefinition | undefined,
  classDef: DnD35ClassDefinition | undefined,
  selectedAcfs: ReadonlyArray<string> = [],
  currentSelectedFeats: ReadonlyArray<string> = [],
  featRegistry?: Readonly<Record<string, DnD35FeatDefinition>>,
  suppressedIds: ReadonlyArray<string> = []
): {
  readonly generalSlots: number;
  readonly humanBonusSlots: number;
  readonly fighterBonusSlots: number;
  readonly totalSlots: number;
  readonly slots: ReadonlyArray<FeatSlotDescriptor>;
} {
  const slots: FeatSlotDescriptor[] = [];
  let slotIndex = 0;

  // 1. General slot at level 1
  slots.push({
    slotIndex: slotIndex++,
    poolType: 'general',
    label: 'General Feat (1st Level)'
  });
  const generalSlots = 1;

  // 2. Racial bonus slot (e.g. Human)
  let humanBonusSlots = 0;
  if (raceDef?.bonusFeatAtFirstLevel === true) {
    humanBonusSlots = 1;
    slots.push({
      slotIndex: slotIndex++,
      poolType: 'racial_bonus',
      label: 'Racial Bonus Feat'
    });
  }

  // 3. Class bonus feats at level 1 (e.g. Fighter 1, Monk 1)
  let fighterBonusSlots = 0;
  if (classDef) {
    const row1 = classDef.progression.find((r) => r.level === 1);
    const rawFeatures = row1?.features ?? [];
    const activeFeatures: string[] = [];
    for (const fId of rawFeatures) {
      const swap = classDef.acfSwaps.find((s) => s.replacesFeature === fId && selectedAcfs.includes(s.acfId));
      if (swap) {
        if (swap.grantedFeature) activeFeatures.push(swap.grantedFeature);
      } else {
        activeFeatures.push(fId);
      }
    }

    for (const fId of activeFeatures) {
      const detail = classDef.featureDetails[fId];
      if (detail?.bonusFeatSlotCategory) {
        if (detail.bonusFeatSlotCategory === 'fighter_bonus') fighterBonusSlots = 1;
        slots.push({
          slotIndex: slotIndex++,
          poolType: detail.bonusFeatSlotCategory,
          label: detail.name ?? `Bonus Feat (${fId})`
        });
      } else if (detail?.bonusFeatPool && detail.bonusFeatPool.length > 0) {
        slots.push({
          slotIndex: slotIndex++,
          poolType: 'monk_bonus',
          label: detail.name ?? `Bonus Feat (${fId})`,
          allowedFeatIds: detail.bonusFeatPool,
          ignorePrerequisites: detail.bonusFeatPoolIgnorePrerequisites ?? true
        });
      } else if (
        (detail?.bonusFeatAllowedCategories && detail.bonusFeatAllowedCategories.length > 0) ||
        (detail?.bonusFeatAllowedTags && detail.bonusFeatAllowedTags.length > 0)
      ) {
        slots.push({
          slotIndex: slotIndex++,
          poolType: 'general',
          label: detail.name ?? `Bonus Feat (${fId})`,
          ...(detail.bonusFeatAllowedCategories !== undefined && detail.bonusFeatAllowedCategories.length > 0
            ? { allowedFeatCategories: detail.bonusFeatAllowedCategories }
            : {}),
          ...(detail.bonusFeatAllowedTags !== undefined && detail.bonusFeatAllowedTags.length > 0
            ? { allowedFeatTags: detail.bonusFeatAllowedTags }
            : {}),
          ignorePrerequisites: detail.bonusFeatPoolIgnorePrerequisites ?? false
        });
      }
    }
  }

  if (featRegistry) {
    const seenPeriodic = new Set<string>();
    for (const rawFeatId of currentSelectedFeats) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      const featDef = featRegistry[rawFeatId] ?? featRegistry[baseFeatId];
      const pbf = featDef?.periodicBonusFeat;
      if (!featDef || !pbf || !pbf.grantOnAcquisition || seenPeriodic.has(featDef.id)) continue;
      if (
        suppressedIds.includes(featDef.id) ||
        (pbf.requireActiveInvariantTrackId !== undefined && suppressedIds.includes(pbf.requireActiveInvariantTrackId))
      ) {
        continue;
      }
      seenPeriodic.add(featDef.id);
      slots.push({
        slotIndex: slotIndex++,
        poolType: 'general',
        allowedFeatCategories: [pbf.featCategory],
        label: `${featDef.name} Bonus ${pbf.featCategory.charAt(0).toUpperCase() + pbf.featCategory.slice(1)} Feat`
      });
    }
  }

  return {
    generalSlots,
    humanBonusSlots,
    fighterBonusSlots,
    totalSlots: slots.length,
    slots
  };
}

export interface LevelUpFeatSlotOptions {
  readonly featRegistry?: Readonly<Record<string, DnD35FeatDefinition>> | undefined;
  readonly ownedFeatAcquisitionLevels?: ReadonlyMap<string, number> | undefined;
  readonly currentSelectedFeats?: ReadonlyArray<string> | undefined;
  readonly suppressedIds?: ReadonlyArray<string> | undefined;
  readonly appliedTemplateIds?: ReadonlyArray<string> | undefined;
  readonly templateRegistry?: Readonly<Record<string, DnD35Template>> | undefined;
  readonly shadowcasterPathBonusFeatDelta?: number | undefined;
}

/**
 * Computes the typed feat slots earned when advancing an actor by one level.
 */
export function computeLevelUpFeatSlots(
  classDef: DnD35ClassDefinition | undefined,
  nextClassLevel: number,
  nextTotalCharacterLevel: number,
  selectedAcfs: ReadonlyArray<string> = [],
  tradedDomainPowersCount = 0,
  options?: LevelUpFeatSlotOptions
): ReadonlyArray<FeatSlotDescriptor> {
  const slots: FeatSlotDescriptor[] = [];
  let slotIndex = 0;

  // General feat at 3, 6, 9, 12, 15, 18
  if (nextTotalCharacterLevel % 3 === 0) {
    slots.push({
      slotIndex: slotIndex++,
      poolType: 'general',
      label: `General Feat (Level ${nextTotalCharacterLevel})`
    });
  }

  const appendPeriodicBonusFeatSlots = (): void => {
    const featRegistry = options?.featRegistry;
    if (!featRegistry) return;
    const suppressed = options?.suppressedIds ?? [];
    const seen = new Set<string>();

    // Non-retroactive periodic bonus feat at qualifying levels strictly AFTER acquisition
    if (options?.ownedFeatAcquisitionLevels) {
      for (const [rawFeatId, acqLevel] of options.ownedFeatAcquisitionLevels.entries()) {
        const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
        const featDef = featRegistry[rawFeatId] ?? featRegistry[baseFeatId];
        const pbf = featDef?.periodicBonusFeat;
        if (!featDef || !pbf || seen.has(featDef.id)) continue;
        if (
          suppressed.includes(featDef.id) ||
          (pbf.requireActiveInvariantTrackId !== undefined && suppressed.includes(pbf.requireActiveInvariantTrackId))
        ) {
          continue;
        }
        if (
          acqLevel < nextTotalCharacterLevel &&
          nextTotalCharacterLevel >= pbf.startHd &&
          (nextTotalCharacterLevel - pbf.startHd) % pbf.intervalHd === 0
        ) {
          seen.add(featDef.id);
          slots.push({
            slotIndex: slotIndex++,
            poolType: 'general',
            allowedFeatCategories: [pbf.featCategory],
            label: `${featDef.name} Bonus ${pbf.featCategory.charAt(0).toUpperCase() + pbf.featCategory.slice(1)} Feat`
          });
        }
      }
    }

    // Immediate acquisition bonus feat (e.g. taking VoP at HD 3 grants its initial bonus feat at HD 3)
    for (const rawFeatId of options?.currentSelectedFeats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      const featDef = featRegistry[rawFeatId] ?? featRegistry[baseFeatId];
      const pbf = featDef?.periodicBonusFeat;
      if (!featDef || !pbf || !pbf.grantOnAcquisition || seen.has(featDef.id)) continue;
      if (
        suppressed.includes(featDef.id) ||
        (pbf.requireActiveInvariantTrackId !== undefined && suppressed.includes(pbf.requireActiveInvariantTrackId))
      ) {
        continue;
      }
      seen.add(featDef.id);
      slots.push({
        slotIndex: slotIndex++,
        poolType: 'general',
        allowedFeatCategories: [pbf.featCategory],
        label: `${featDef.name} Bonus ${pbf.featCategory.charAt(0).toUpperCase() + pbf.featCategory.slice(1)} Feat`
      });
    }
    // Template periodic bonus feats (e.g., Wyrm of War grants 1 Fighter/Draconic bonus feat per 4 HD)
    if (options?.templateRegistry) {
      for (const tplId of options?.appliedTemplateIds ?? []) {
        if (suppressed.includes(tplId)) continue;
        const tpl = options.templateRegistry[tplId];
        if (!tpl?.bonusFeatPerNHitDice || nextTotalCharacterLevel < tpl.bonusFeatPerNHitDice) continue;
        if (nextTotalCharacterLevel % tpl.bonusFeatPerNHitDice === 0) {
          slots.push({
            slotIndex: slotIndex++,
            poolType: tpl.bonusFeatSlotCategory ?? 'fighter_bonus',
            ...(tpl.bonusFeatAllowedCategories.length > 0
              ? { allowedFeatCategories: tpl.bonusFeatAllowedCategories }
              : {}),
            label: `${tpl.name} Bonus Feat (HD ${nextTotalCharacterLevel})`
          });
        }
      }
    }
  };

  if (!classDef) {
    appendPeriodicBonusFeatSlots();
    return slots;
  }

  const row = classDef.progression.find((r) => r.level === nextClassLevel);
  if (!row) {
    appendPeriodicBonusFeatSlots();
    return slots;
  }

  const rawFeatures = row.features ?? [];
  const activeFeatures: string[] = [];
  for (const fId of rawFeatures) {
    let matchedSwap: { readonly grantedFeature?: string | undefined } | undefined;
    for (const acf of classDef.acfSwaps) {
      if (!selectedAcfs.includes(acf.acfId)) continue;
      if (acf.replacesFeature === fId && acf.level === nextClassLevel) {
        matchedSwap = acf;
        break;
      }
      const staged = acf.stagedSwaps?.find((st) => st.level === nextClassLevel && st.replacesFeature === fId);
      if (staged) {
        matchedSwap = staged;
        break;
      }
    }
    if (matchedSwap) {
      if (matchedSwap.grantedFeature) activeFeatures.push(matchedSwap.grantedFeature);
    } else {
      activeFeatures.push(fId);
    }
  }

  for (const fId of activeFeatures) {
    const detail = classDef.featureDetails[fId];
    if (detail?.bonusFeatSlotCategory) {
      slots.push({
        slotIndex: slotIndex++,
        poolType: detail.bonusFeatSlotCategory,
        label: detail.name ?? `Bonus Feat (${classDef.name} ${nextClassLevel})`
      });
    } else if (detail?.bonusFeatPool && detail.bonusFeatPool.length > 0) {
      slots.push({
        slotIndex: slotIndex++,
        poolType: 'monk_bonus',
        label: detail.name ?? `Bonus Feat (${fId})`,
        allowedFeatIds: detail.bonusFeatPool,
        ignorePrerequisites: detail.bonusFeatPoolIgnorePrerequisites ?? true
      });
    } else if (
      (detail?.bonusFeatAllowedCategories && detail.bonusFeatAllowedCategories.length > 0) ||
      (detail?.bonusFeatAllowedTags && detail.bonusFeatAllowedTags.length > 0)
    ) {
      slots.push({
        slotIndex: slotIndex++,
        poolType: 'general',
        label: detail.name ?? `Bonus Feat (${fId})`,
        ...(detail.bonusFeatAllowedCategories !== undefined && detail.bonusFeatAllowedCategories.length > 0
          ? { allowedFeatCategories: detail.bonusFeatAllowedCategories }
          : {}),
        ...(detail.bonusFeatAllowedTags !== undefined && detail.bonusFeatAllowedTags.length > 0
          ? { allowedFeatTags: detail.bonusFeatAllowedTags }
          : {}),
        ignorePrerequisites: detail.bonusFeatPoolIgnorePrerequisites ?? false
      });
    }

    if (detail?.domainPowerTradeOption && tradedDomainPowersCount > 0) {
      const cappedTrades = Math.min(detail.domainPowerTradeOption.maxTrades, tradedDomainPowersCount);
      for (let t = 0; t < cappedTrades; t++) {
        slots.push({
          slotIndex: slotIndex++,
          poolType: detail.domainPowerTradeOption.grantedFeatSlotCategory,
          label: `${detail.name} Bonus Feat (${t + 1})`
        });
      }
    }
  }

  if ((options?.shadowcasterPathBonusFeatDelta ?? 0) > 0) {
    for (let i = 0; i < (options?.shadowcasterPathBonusFeatDelta ?? 0); i++) {
      slots.push({
        slotIndex: slotIndex++,
        poolType: 'general',
        label: `Shadowcaster Path Bonus Feat (${i + 1})`
      });
    }
  }

  appendPeriodicBonusFeatSlots();
  return slots;
}
