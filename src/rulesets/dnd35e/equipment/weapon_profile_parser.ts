import { getComponent } from '../../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type EquipmentSlotInstance,
  type ItemComponent,
  type WeaponGripMode
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import {
  buildBypassTag,
  BYPASS_TAG_PREFIX,
  DND35E_RULE_KEY,
  DND35E_TAG_PREFIX,
  DR_BYPASS_KEY,
  MATERIAL_TAG_PREFIX
} from '../constants/protocol_keys.constants.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import type {
  CreatureSizeCategory,
  DnD35EntityData,
  StatModifier,
  StatResolutionBreakdown
} from '../types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35DamageType,
  DnD35FeatDefinition,
  DnD35ItemDefinition,
  DnD35ItemEnhancement,
  DnD35RuleOverrideEntry,
  DnD35WeaponDamageRider
} from '../types/dnd35e_system.types.ts';
import { buildFeatEffectModifiers } from '../progression/ledger_modifiers.ts';
import {
  collectItemEnhancementIds,
  computeExpandedCritThreatMin,
  evaluateNonproficiencyPenalty,
  getCanonicalBaseWeapons,
  isEnhancementCompatibleWithDamageType,
  resolveEffectiveItemDefinition,
  resolveEffectiveItemEnhancementBonus
} from './item_inheritance.ts';
import { getDnD35ItemsRegistry } from '../srd_registry.ts';
import {
  applyMaterialPhysics,
  computeMaterialEquipmentStats,
  resolveItemSpecialMaterialIds
} from './special_materials.ts';
import { evaluateWeaponWieldingProfile, scaleWeaponDamageDice, stepDamageDiceLadder } from './weapon_scaling.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';

export {
  computeExpandedCritThreatMin,
  evaluateNonproficiencyPenalty,
  getCanonicalBaseWeapons,
  resolveEffectiveItemDefinition
};

/**
 * Resolved combat profile of an equipped weapon (or unarmed strike fallback) in a hand/held slot.
 */
export interface EquippedWeaponProfile {
  readonly isArmed: boolean;
  readonly wieldable: boolean;
  readonly itemEntityId?: EntityId | undefined;
  readonly weaponItemId?: string | undefined;
  readonly baseWeaponId?: string | undefined;
  readonly weaponName: string;
  readonly weaponSize: CreatureSizeCategory;
  readonly weaponDice: string;
  readonly weaponDamageType: DnD35DamageType;
  readonly rangeIncrementFt?: number | undefined;
  readonly isThrown?: boolean | undefined;
  readonly isReturning?: boolean | undefined;
  readonly ammunitionType?: string | undefined;
  readonly baseCritThreatMin?: number | undefined;
  readonly critThreatMin: number;
  readonly critMultiplier: number;
  readonly inherentEffort: 'light' | 'one_handed' | 'two_handed';
  readonly effectiveEffort: 'light' | 'one_handed' | 'two_handed';
  readonly handedness: 'light' | 'one_handed' | 'two_handed';
  readonly proficiencyCategory?: 'simple' | 'martial' | 'exotic' | undefined;
  readonly isDoubleWeapon?: boolean | undefined;
  readonly isFinesseEligible?: boolean | undefined;
  readonly cannotTwoHandStr?: boolean | undefined;
  readonly isExotic1HMartial2H?: boolean | undefined;
  readonly reachFt?: number | undefined;
  readonly isRanged?: boolean | undefined;
  readonly strikesAdjacent?: boolean | undefined;
  readonly mountedChargeDamageMultiplier?: number | undefined;
  readonly attackBonus: number;
  readonly sizeAttackPenalty: number;
  readonly nonproficiencyPenalty: number;
  readonly damageBonus: number;
  readonly bypassTags: ReadonlyArray<string>;
  readonly maneuverTags?: ReadonlyArray<string> | undefined;
  readonly damageRiders?: ReadonlyArray<DnD35WeaponDamageRider> | undefined;
  readonly slotId?: string | undefined;
  readonly limbGroupId?: string | undefined;
  readonly critThreatBreakdown?: StatResolutionBreakdown | undefined;
}

/**
 * Complete set of resolved actor weapons, occupied limbs, and active grip mode.
 */
export interface ResolvedActorWeapons {
  readonly primaryWeapon: EquippedWeaponProfile;
  readonly offHandWeapons: ReadonlyArray<EquippedWeaponProfile>;
  readonly occupiedLimbGroupIds: ReadonlyArray<string>;
  readonly gripMode: WeaponGripMode;
}

const DEFAULT_CRIT_THREAT_MIN = 20;
const DEFAULT_CRIT_MULTIPLIER = 2;
const MAX_CRIT_MULTIPLIER = 5;
const MIN_WEAPON_DAMAGE_BONUS = -10;
const UNARMED_BASE_MEDIUM_DICE = '1d3';
const DEFAULT_WEAPON_MEDIUM_DICE = '1d8';

/**
 * Builds an unarmed strike profile for an actor of size `wielderSize` using `scaleWeaponDamageDice`.
 */
export function buildUnarmedProfile(wielderSize: CreatureSizeCategory, isOffHand: boolean): EquippedWeaponProfile {
  const unarmedDice = scaleWeaponDamageDice(UNARMED_BASE_MEDIUM_DICE, 'medium', wielderSize);

  return {
    isArmed: false,
    wieldable: true,
    weaponItemId: 'unarmed_strike',
    baseWeaponId: 'unarmed_strike',
    weaponName: isOffHand ? 'Unarmed Strike (Off-Hand)' : 'Unarmed Strike',
    weaponSize: wielderSize,
    weaponDice: unarmedDice,
    weaponDamageType: 'bludgeoning',
    critThreatMin: DEFAULT_CRIT_THREAT_MIN,
    critMultiplier: DEFAULT_CRIT_MULTIPLIER,
    inherentEffort: 'light',
    effectiveEffort: 'light',
    handedness: 'light',
    proficiencyCategory: 'simple',
    isFinesseEligible: true,
    reachFt: 5,
    strikesAdjacent: true,
    attackBonus: 0,
    sizeAttackPenalty: 0,
    nonproficiencyPenalty: 0,
    damageBonus: 0,
    bypassTags: ['bludgeoning']
  };
}

/**
 * Collects the merged, deduplicated tag list for an item instance by combining its effective
 * definition tags, per-instance tags on `ItemComponent`, and any entity-level `Tags` component.
 */
export function collectEffectiveItemTags(
  state: GameState,
  itemEntityId: EntityId | null,
  itemComp: ItemComponent,
  baseItemDef: DnD35ItemDefinition
): ReadonlyArray<string> {
  const entityTagsComp =
    itemEntityId !== null
      ? (getComponent(state, itemEntityId, ComponentType.Tags) as { tags?: ReadonlyArray<string> } | undefined)
      : undefined;
  const dynamicItemTags = (itemComp as { tags?: ReadonlyArray<string> }).tags ?? entityTagsComp?.tags ?? [];
  return Array.from(new Set([...(baseItemDef.tags ?? []), ...dynamicItemTags]));
}

/**
 * Resolves a weapon's effective size category, base effort, and scaling wieldability profile
 * from its item definition, tags, and wielder size.
 */
export function resolveWeaponWieldabilityFromTags(
  baseItemDef: DnD35ItemDefinition,
  itemTags: ReadonlyArray<string>,
  wielderSize: CreatureSizeCategory
): {
  readonly weaponSize: CreatureSizeCategory;
  readonly inherentEffort: 'light' | 'one_handed' | 'two_handed';
  readonly wieldProfile: ReturnType<typeof evaluateWeaponWieldingProfile>;
} {
  let weaponSize: CreatureSizeCategory = wielderSize;
  const sizeTag = itemTags.find((t) => t.startsWith('weaponSize:') || t.startsWith('size:'));
  if (sizeTag) {
    const raw = sizeTag.replace(/^(?:weaponSize:|size:)/, '');
    if (Object.prototype.hasOwnProperty.call(SIZE_METRICS, raw)) {
      weaponSize = raw as CreatureSizeCategory;
    }
  }
  const inherentEffort: 'light' | 'one_handed' | 'two_handed' =
    baseItemDef.weaponStats?.effort ??
    (itemTags.includes('two_handed') ? 'two_handed' : itemTags.includes('light') ? 'light' : 'one_handed');
  const wieldProfile = evaluateWeaponWieldingProfile(weaponSize, inherentEffort, wielderSize);
  return { weaponSize, inherentEffort, wieldProfile };
}

/**
 * Parses an equipped weapon item into an `EquippedWeaponProfile` using declarative `weaponStats`,
 * `specialMaterial`, and `magicalProperties` from `DnD35ItemDefinition` (with tag fallbacks for custom items).
 */
export function parseEquippedItem(
  state: GameState,
  slot: EquipmentSlotInstance,
  wielderSize: CreatureSizeCategory,
  dndData?: Partial<DnD35EntityData>,
  options?: {
    readonly ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry> | undefined;
    readonly grantReturningActive?: boolean | undefined;
  }
): EquippedWeaponProfile | undefined {
  if (slot.equippedItem === null) return undefined;
  const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return undefined;

  const mergedItems = getDnD35ItemsRegistry(state.campaign);
  const rawItemDef = mergedItems[itemComp.itemId];
  if (!rawItemDef) return undefined;

  const baseItemDef = resolveEffectiveItemDefinition(rawItemDef, mergedItems, itemComp);
  if (baseItemDef.category !== 'weapon') return undefined;
  const baseWeaponId = baseItemDef.baseItemId ?? baseItemDef.id;

  const itemTags = collectEffectiveItemTags(state, slot.equippedItem, itemComp, baseItemDef);
  const weaponStats = baseItemDef.weaponStats;
  const magicalProps = baseItemDef.magicalProperties;

  let finalItemDef = baseItemDef;
  let weaponPenalty = 0;
  const bypassTags: string[] = [];

  for (const matId of resolveItemSpecialMaterialIds(baseItemDef, itemTags, state)) {
    finalItemDef = applyMaterialPhysics(finalItemDef, matId, state) as DnD35ItemDefinition;
    weaponPenalty += computeMaterialEquipmentStats(matId, undefined, state).weaponDamagePenalty;
  }

  for (const tag of finalItemDef.tags ?? []) {
    if (tag.startsWith(BYPASS_TAG_PREFIX) || tag.startsWith(MATERIAL_TAG_PREFIX)) bypassTags.push(tag);
  }
  for (const socketId of itemComp.attachedSockets ?? []) {
    const sComp = getComponent(state, socketId, ComponentType.Item) as ItemComponent | undefined;
    const sDef = sComp ? (mergedItems[sComp.itemId] as DnD35ItemDefinition | undefined) : undefined;
    for (const sTag of sDef?.effectBundle?.grantedTags ?? []) {
      bypassTags.push(sTag);
    }
  }
  for (const overlay of itemComp.itemOverlays ?? []) {
    for (const oTag of overlay.grantedTags ?? []) {
      bypassTags.push(oTag);
    }
  }
  const resolvedEnh = resolveEffectiveItemEnhancementBonus(baseItemDef, itemComp);
  const enhBonus = resolvedEnh.effectiveBonus;
  if (enhBonus >= 1) bypassTags.push(buildBypassTag(DR_BYPASS_KEY.Magic));

  let damageType: DnD35DamageType = weaponStats?.damageType ?? 'slashing';
  if (!weaponStats?.damageType) {
    if (itemTags.includes('bludgeoning')) damageType = 'bludgeoning';
    else if (itemTags.includes('piercing')) damageType = 'piercing';
    else if (itemTags.includes('slashing')) damageType = 'slashing';
  }
  bypassTags.push(damageType);

  const sysEnhancements =
    (state.campaign.systemContent?.['itemEnhancements'] as Record<string, DnD35ItemEnhancement> | undefined) ?? {};
  const damageRiders: DnD35WeaponDamageRider[] = [];
  const enhancementsList = collectItemEnhancementIds(baseItemDef, itemComp);
  let rangeIncrementMultiplier = 1;
  let grantedThrownRangeFt: number | undefined;
  for (const enhId of enhancementsList) {
    const enh = sysEnhancements[enhId];
    if (!isEnhancementCompatibleWithDamageType(enh, damageType)) continue;
    if (enh?.damageRiders) damageRiders.push(...enh.damageRiders);
    if (enh?.effectBundle?.grantedTags) bypassTags.push(...enh.effectBundle.grantedTags);
    if (enh?.rangeIncrementMultiplier !== undefined && enh.rangeIncrementMultiplier > 0) {
      rangeIncrementMultiplier *= enh.rangeIncrementMultiplier;
    }
    if (enh?.grantsThrownRangeIncrementFt !== undefined && enh.grantsThrownRangeIncrementFt > 0) {
      grantedThrownRangeFt = Math.max(grantedThrownRangeFt ?? 0, enh.grantsThrownRangeIncrementFt);
    }
  }

  const baneType = magicalProps?.baneCreatureType;
  if (baneType) {
    const baneDice = sysEnhancements['bane']?.conditionalExtraDamageDice ?? '2d6';
    damageRiders.push({
      id: `bane_${baneType}_hit`,
      trigger: 'on_hit',
      dice: baneDice,
      damageType: 'untyped',
      condition: {
        targetTagsAny: [`type:${baneType}`, `subtype:${baneType}`]
      }
    });
  }

  const { weaponSize, inherentEffort, wieldProfile } = resolveWeaponWieldabilityFromTags(
    baseItemDef,
    itemTags,
    wielderSize
  );

  const diceTag = itemTags.find((t) => t.startsWith('weaponDice:') || t.startsWith('dice:'));
  const baseDice =
    weaponStats?.damageDice ?? (diceTag ? diceTag.replace(/^(?:weaponDice:|dice:)/, '') : DEFAULT_WEAPON_MEDIUM_DICE);

  const sizeScaledDice = scaleWeaponDamageDice(baseDice, 'medium', weaponSize);
  const existingMods = dndData?.statModifiers ?? [];
  const overlayMods: StatModifier[] = [];
  for (const ov of itemComp.itemOverlays ?? []) {
    if (ov.isPermanent !== true && ov.remainingTurns <= 0) continue;
    for (const m of (ov.statModifiers ?? []) as ReadonlyArray<StatModifier>) {
      overlayMods.push(m);
    }
  }
  const weaponEffectTags = [
    `${DND35E_TAG_PREFIX.Weapon}${baseWeaponId}`,
    `${DND35E_TAG_PREFIX.Weapon}${baseItemDef.id}`,
    ...itemTags
  ];
  const candidateDiceStepMods: StatModifier[] = [
    ...existingMods.filter((m) => m.targetStat === 'weapon_damage_size_step'),
    ...overlayMods.filter((m) => m.targetStat === 'weapon_damage_size_step')
  ];
  const diceStepDelta =
    candidateDiceStepMods.length > 0
      ? resolveTypedModifiersWithBreakdown(candidateDiceStepMods, { effectTags: weaponEffectTags }).total
      : 0;
  const scaledDice = diceStepDelta !== 0 ? stepDamageDiceLadder(sizeScaledDice, diceStepDelta) : sizeScaledDice;

  let critThreatMin = weaponStats?.critThreatMin ?? DEFAULT_CRIT_THREAT_MIN;
  const threatTag = itemTags.find((t) => t.startsWith('critThreatMin:') || t.startsWith('threat:'));
  if (threatTag) {
    const parsed = Number(threatTag.replace(/^(?:critThreatMin:|threat:)/, ''));
    if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= DEFAULT_CRIT_THREAT_MIN) critThreatMin = parsed;
  }

  const hasFeatMods = existingMods.some((m) => (m.sourcePath ?? '').startsWith('feat:'));
  const sysFeats = state.campaign.systemContent?.['feats'] as Record<string, DnD35FeatDefinition> | undefined;
  const derivedFeatMods =
    !hasFeatMods && (dndData?.feats?.length ?? 0) > 0 && sysFeats
      ? buildFeatEffectModifiers(dndData?.feats ?? [], sysFeats, dndData?.suppressedBundleIds ?? [])
      : [];
  const candidateCritMods: StatModifier[] = [
    ...existingMods.filter((m) => m.targetStat === 'crit_threat_doubling'),
    ...overlayMods.filter((m) => m.targetStat === 'crit_threat_doubling'),
    ...derivedFeatMods.filter((m) => m.targetStat === 'crit_threat_doubling')
  ];
  if (
    (magicalProps?.keen === true || itemTags.includes('keen') || enhancementsList.includes('keen')) &&
    isEnhancementCompatibleWithDamageType(sysEnhancements['keen'], damageType)
  ) {
    candidateCritMods.push({
      targetStat: 'crit_threat_doubling',
      value: 1,
      bonusType: 'threat_expansion',
      sourceId: `item:${baseItemDef.id}:keen`,
      sourcePath: `item:${baseItemDef.id}/keen`,
      origin: 'magical',
      condition: {
        effectTagsAny: [`${DND35E_TAG_PREFIX.Weapon}${baseWeaponId}`, `${DND35E_TAG_PREFIX.Weapon}${baseItemDef.id}`]
      }
    });
  }

  const baseCritThreatMin = critThreatMin;
  const threatDoublingBreakdown = resolveTypedModifiersWithBreakdown(candidateCritMods, {
    effectTags: weaponEffectTags
  });
  critThreatMin = computeExpandedCritThreatMin(baseCritThreatMin, threatDoublingBreakdown.total);

  const critMultTag = itemTags.find((t) => t.startsWith('critMultiplier:') || t.startsWith('crit:x'));
  const parsedCritMult = critMultTag ? Number(critMultTag.replace(/^(?:critMultiplier:|crit:x)/, '')) : NaN;
  const critMultiplier =
    !Number.isNaN(parsedCritMult) && parsedCritMult >= DEFAULT_CRIT_MULTIPLIER && parsedCritMult <= MAX_CRIT_MULTIPLIER
      ? parsedCritMult
      : (weaponStats?.critMultiplier ?? DEFAULT_CRIT_MULTIPLIER);

  const effectiveEffort = wieldProfile.effectiveHandedness ?? inherentEffort;
  const isDoubleWeapon = weaponStats?.isDoubleWeapon === true || itemTags.includes('double_weapon');
  const cannotTwoHandStr = weaponStats?.cannotTwoHandStr === true || itemTags.includes('cannot_two_hand_str');
  const isExotic1HMartial2H = weaponStats?.isExotic1HMartial2H === true || itemTags.includes('exotic_1h_martial_2h');
  const isFinesseEligible =
    weaponStats?.isFinesseEligible === true || effectiveEffort === 'light' || itemTags.includes('finesse');

  const masterworkAtk = magicalProps?.isMasterwork === true && enhBonus === 0 ? 1 : 0;
  const attackBonus = Math.max(baseItemDef.equippable?.attackBonus ?? 0, enhBonus, masterworkAtk);
  const classesRegistry = state.campaign.systemContent?.['classes'] as Record<string, DnD35ClassDefinition> | undefined;
  const nonproficiencyPenalty = evaluateNonproficiencyPenalty(
    baseItemDef.id,
    baseWeaponId,
    isExotic1HMartial2H,
    effectiveEffort,
    dndData,
    weaponStats?.familiaritySubtypes ?? [],
    weaponStats?.proficiencyCategory,
    classesRegistry
  );
  const damageBonus = Math.max(MIN_WEAPON_DAMAGE_BONUS, enhBonus - weaponPenalty);
  const hasReachTag = itemTags.includes('reach_10ft') || itemTags.includes('reach');
  const hasThrowMeleeAsThrown =
    (options?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ThrowMeleeWeaponsAsThrown && r.value === true) ??
      false) ||
    (dndData?.feats ?? []).some(
      (fid) =>
        sysFeats?.[fid]?.effectBundle?.ruleOverrides?.some(
          (r) => r.ruleKey === DND35E_RULE_KEY.ThrowMeleeWeaponsAsThrown && r.value === true
        ) === true
    );
  const throwAnythingRangeFt =
    hasThrowMeleeAsThrown &&
    nonproficiencyPenalty === 0 &&
    weaponStats?.rangeIncrementFt === undefined &&
    grantedThrownRangeFt === undefined &&
    !itemTags.includes('ranged') &&
    !itemTags.includes('weapon_ranged')
      ? 10
      : undefined;
  const rawRangeIncrementFt = weaponStats?.rangeIncrementFt ?? grantedThrownRangeFt ?? throwAnythingRangeFt;
  const effectiveRangeIncrementFt =
    rawRangeIncrementFt !== undefined
      ? Math.max(5, Math.floor(rawRangeIncrementFt * rangeIncrementMultiplier))
      : undefined;
  const isThrown =
    weaponStats?.weaponCategory === 'thrown' ||
    itemTags.includes('thrown') ||
    grantedThrownRangeFt !== undefined ||
    throwAnythingRangeFt !== undefined;
  let isReturning =
    options?.grantReturningActive === true ||
    weaponStats?.returning === true ||
    enhancementsList.includes('returning') ||
    itemTags.includes('returning');
  if (!isReturning) {
    for (const socketId of itemComp.attachedSockets ?? []) {
      const sComp = getComponent(state, socketId, ComponentType.Item) as ItemComponent | undefined;
      const sDef = sComp ? (mergedItems[sComp.itemId] as DnD35ItemDefinition | undefined) : undefined;
      if (
        sDef?.socketDescriptor?.grantsReturning === true ||
        sDef?.effectBundle?.grantedTags?.includes('crystal:returning') === true
      ) {
        isReturning = true;
        break;
      }
    }
  }
  const ammunitionType = weaponStats?.ammunitionType;
  const isRanged =
    itemTags.includes('ranged') ||
    itemTags.includes('weapon_ranged') ||
    (effectiveRangeIncrementFt !== undefined && effectiveRangeIncrementFt > 0);

  return {
    isArmed: true,
    wieldable: wieldProfile.wieldable,
    itemEntityId: slot.equippedItem,
    weaponItemId: baseItemDef.id,
    baseWeaponId,
    weaponName: baseItemDef.name,
    weaponSize,
    weaponDice: scaledDice,
    weaponDamageType: damageType,
    ...(effectiveRangeIncrementFt !== undefined ? { rangeIncrementFt: effectiveRangeIncrementFt } : {}),
    ...(isThrown ? { isThrown: true } : {}),
    ...(isReturning ? { isReturning: true } : {}),
    ...(ammunitionType !== undefined ? { ammunitionType } : {}),
    baseCritThreatMin,
    critThreatMin,
    critMultiplier,
    inherentEffort,
    effectiveEffort,
    handedness: effectiveEffort,
    proficiencyCategory: weaponStats?.proficiencyCategory ?? (isExotic1HMartial2H ? 'exotic' : 'simple'),
    isDoubleWeapon,
    isFinesseEligible,
    cannotTwoHandStr,
    isExotic1HMartial2H,
    reachFt: weaponStats?.reachFt ?? (hasReachTag ? 10 : 5),
    isRanged,
    strikesAdjacent: weaponStats?.strikesAdjacent ?? !hasReachTag,
    ...(weaponStats?.mountedChargeDamageMultiplier !== undefined
      ? { mountedChargeDamageMultiplier: weaponStats.mountedChargeDamageMultiplier }
      : {}),
    attackBonus,
    sizeAttackPenalty: wieldProfile.attackPenalty,
    nonproficiencyPenalty,
    damageBonus,
    bypassTags: Array.from(new Set(bypassTags)),
    ...(weaponStats?.maneuverTags && weaponStats.maneuverTags.length > 0
      ? { maneuverTags: weaponStats.maneuverTags }
      : {}),
    damageRiders: damageRiders.length > 0 ? damageRiders : undefined,
    slotId: slot.id,
    limbGroupId: slot.limbGroupId,
    critThreatBreakdown: threatDoublingBreakdown
  };
}
