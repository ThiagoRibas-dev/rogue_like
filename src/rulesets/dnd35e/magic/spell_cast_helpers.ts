/**
 * @file Pre-cast preparation helpers for D&D 3.5e spell resolution:
 * metamagic summarization, range calculation, action budget consumption, slot expenditure,
 * equipped Arcane Spell Failure lookup, and target/AoE enumeration.
 */

import { getComponent, addComponent } from '../../../core/ecs/ecs_core.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { removeStatusEffect } from '../../../systems/status/status_mutation_helpers.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState, SubTargetRef } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { resolveEffectiveArmorStats } from '../equipment/special_materials.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { DND35E_RELATION_TAG, DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { buildAlignmentRelationalTags } from '../semantic_tags_context.ts';
import { computeScalingRangeTiles } from './magic_range.ts';
import { getSpontaneousMetamagicActionType, type MetamagicSpellModifiers } from './metamagic_dispel.ts';
import { computeClassLevelSlotSummaries, reconcilePreparedSlots } from './spellbook_slots.ts';

export {
  enumerateSpellTargets,
  matchesTargetCategoryFilter,
  predictSpellAoEVictims
} from './target_category_filter.ts';
import {
  getDnD35EntityData,
  getDnD35ItemDefinition,
  getDnD35ItemsRegistry,
  setDnD35EntityData
} from '../srd_registry.ts';
import type { AbilityId, DnD35ActionBudget, DnD35ClassSpellbookState } from '../types/dnd35e.types.ts';
import {
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides
} from '../progression/ledger_modifiers.ts';
import {
  type DnD35MetamagicDescriptor,
  type DnD35RuleOverrideEntry,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import type { DnD35SpellDefinition, DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';
import type { WishEffectRequest } from './wish_effect_resolver.ts';

/** Context payload describing a player or AI spell cast request. */
export interface DnD35SpellCastContext {
  readonly classId: string;
  readonly spellId: string;
  readonly slotId?: string | undefined;
  readonly spellLevel?: number | undefined;
  readonly convertedSpellId?: string | undefined;
  readonly metamagicFeatIds?: ReadonlyArray<string> | undefined;
  readonly divineMetamagicSubstitutions?:
    | ReadonlyArray<{
        readonly featId: string;
        readonly targetMetamagicFeatId: string;
        readonly poolId?: string | undefined;
      }>
    | undefined;
  readonly metamagicRodEntityId?: EntityId | undefined;
  readonly targetItemEntityId?: EntityId | undefined;
  readonly subTarget?: SubTargetRef | undefined;
  readonly isSpellLikeAbility?: boolean | undefined;
  readonly bypassSlotSpend?: boolean | undefined;
  readonly bypassActionCost?: boolean | undefined;
  readonly casterLevelOverride?: number | undefined;
  readonly actionTimeOverride?: DnD35SpellDefinition['castingTime'] | undefined;
  readonly slaSaveAbilityId?: AbilityId | undefined;
  readonly fixedSaveDcOverride?: number | undefined;
  readonly metaDamageMultiplier?: number | undefined;
  readonly metaAlignmentDamageProfile?: DnD35MetamagicDescriptor['alignmentDamageProfile'] | undefined;
  readonly wishRequest?: WishEffectRequest | undefined;
  readonly allowSelfTarget?: boolean | undefined;
}

/** Aggregated metamagic state computed from active feat IDs. */
export interface MetamagicSummary {
  readonly flags: MetamagicSpellModifiers;
  readonly slotBump: number;
  readonly isQuickened: boolean;
  readonly hasNonQuickenMetamagic: boolean;
  readonly hasTimeIncreasingNonQuickenMetamagic?: boolean | undefined;
  readonly rangeMultiplier: number;
  readonly areaMultiplier: number;
  readonly castingTimeReduction?: DnD35MetamagicDescriptor['castingTimeReduction'] | undefined;
  readonly delayedEcho?: DnD35MetamagicDescriptor['delayedEcho'] | undefined;
  readonly damageConversion?: DnD35MetamagicDescriptor['damageConversion'] | undefined;
  readonly locationCondition?: DnD35MetamagicDescriptor['locationCondition'] | undefined;
  readonly aoeShapeRemapOptions?: DnD35MetamagicDescriptor['aoeShapeRemapOptions'] | undefined;
  readonly imbueTouchIntoWeapon?: DnD35MetamagicDescriptor['imbueTouchIntoWeapon'] | undefined;
  readonly alignmentDamageProfile?: DnD35MetamagicDescriptor['alignmentDamageProfile'] | undefined;
}

/** Computes spell range in 5-ft grid squares for UI targeting and runtime validation. */
export function computeSpellRangeTiles(
  range: DnD35SpellDefinition['range'],
  casterLevel: number,
  rangeMultiplier = 1,
  projectTouch = false
): number {
  if (range === 'personal') return 0;
  if (range === 'touch' && !projectTouch) return 1;
  if (range === 'unlimited') return 999;
  const effectiveRange = range === 'touch' && projectTouch ? 'close' : range;
  return computeScalingRangeTiles(effectiveRange, Math.max(1, casterLevel), undefined, rangeMultiplier);
}

/** Summarizes metamagic flags and slot/range/area adjustments from active feat and rod IDs. */
export function summarizeMetamagic(
  featIds: ReadonlyArray<string> | undefined,
  sysContent: DnD35SystemContent | undefined,
  slotFreeFeatIds?: ReadonlySet<string>,
  noCastingTimeIncreaseFeatIds?: ReadonlySet<string>
): MetamagicSummary {
  const flags = {
    empower: false,
    maximize: false,
    extend: false,
    persistent: false,
    widen: false,
    silent: false,
    still: false,
    judicious: false,
    projectTouch: false
  };
  let isQuickened = false;
  let hasNonQuicken = false;
  let hasTimeIncreasingNonQuicken = false;
  let slotBump = 0;
  let rangeMultiplier = 1;
  let areaMultiplier = 1;
  let castingTimeReduction: DnD35MetamagicDescriptor['castingTimeReduction'] | undefined;
  let delayedEcho: DnD35MetamagicDescriptor['delayedEcho'] | undefined;
  let damageConversion: DnD35MetamagicDescriptor['damageConversion'] | undefined;
  let locationCondition: DnD35MetamagicDescriptor['locationCondition'] | undefined;
  let aoeShapeRemapOptions: DnD35MetamagicDescriptor['aoeShapeRemapOptions'] | undefined;
  let imbueTouchIntoWeapon: DnD35MetamagicDescriptor['imbueTouchIntoWeapon'] | undefined;
  let alignmentDamageProfile: DnD35MetamagicDescriptor['alignmentDamageProfile'] | undefined;

  for (const fid of featIds ?? []) {
    const isRod = fid.startsWith('rod:');
    const normalizedId = isRod ? `${fid.slice(4)}_spell` : fid;
    const desc = sysContent?.feats?.[normalizedId]?.metamagicDescriptor;
    if (!desc) continue;
    const isSlotFree = isRod || (slotFreeFeatIds?.has(normalizedId) ?? false) || (slotFreeFeatIds?.has(fid) ?? false);
    const exemptFromTimeIncrease =
      (noCastingTimeIncreaseFeatIds?.has(normalizedId) ?? false) || (noCastingTimeIncreaseFeatIds?.has(fid) ?? false);
    const markNonQuicken = (): void => {
      hasNonQuicken = true;
      if (!exemptFromTimeIncrease) hasTimeIncreasingNonQuicken = true;
    };
    if (!isSlotFree) slotBump += desc.slotLevelAdjustment;
    if ((desc.empowerDamageMultiplier ?? 0) > 1) {
      flags.empower = true;
      markNonQuicken();
    }
    if (desc.maximizeVariableDice) {
      flags.maximize = true;
      markNonQuicken();
    }
    if ((desc.durationMultiplier ?? 0) > 1) {
      flags.extend = true;
      markNonQuicken();
    }
    if (desc.fixedDurationOverride === '24_hours') {
      flags.persistent = true;
      markNonQuicken();
    }
    if ((desc.areaMultiplier ?? 0) > 1) {
      flags.widen = true;
      areaMultiplier = Math.max(areaMultiplier, desc.areaMultiplier ?? 1);
      markNonQuicken();
    }
    if ((desc.rangeMultiplier ?? 0) > 1) {
      rangeMultiplier = Math.max(rangeMultiplier, desc.rangeMultiplier ?? 1);
      markNonQuicken();
    }
    if (desc.suppressVerbalComponent) {
      flags.silent = true;
      markNonQuicken();
    }
    if (desc.suppressSomaticComponent) {
      flags.still = true;
      markNonQuicken();
    }
    if (desc.skipAlliesInAoE) {
      flags.judicious = true;
      markNonQuicken();
    }
    if (desc.projectTouchToCloseRange) {
      flags.projectTouch = true;
      markNonQuicken();
    }
    if (desc.castingTimeReduction) {
      castingTimeReduction = {
        ...(desc.castingTimeReduction.eligibleMinCastingTime !== undefined
          ? { eligibleMinCastingTime: desc.castingTimeReduction.eligibleMinCastingTime }
          : castingTimeReduction?.eligibleMinCastingTime !== undefined
            ? { eligibleMinCastingTime: castingTimeReduction.eligibleMinCastingTime }
            : {}),
        stepDownMap: {
          ...(castingTimeReduction?.stepDownMap ?? {}),
          ...desc.castingTimeReduction.stepDownMap
        }
      };
      markNonQuicken();
    }
    if (desc.delayedEcho) {
      delayedEcho = {
        delayRounds: Math.max(delayedEcho?.delayRounds ?? 0, desc.delayedEcho.delayRounds),
        allowRetarget: (delayedEcho?.allowRetarget ?? false) || desc.delayedEcho.allowRetarget,
        echoCasterLevelDelta: (delayedEcho?.echoCasterLevelDelta ?? 0) + desc.delayedEcho.echoCasterLevelDelta
      };
      markNonQuicken();
    }
    if (desc.damageConversion) {
      const nextRatio = desc.damageConversion.splitUntypedRatio ?? damageConversion?.splitUntypedRatio;
      const nextSplitType = desc.damageConversion.splitDamageType ?? damageConversion?.splitDamageType;
      const nextBypass =
        desc.damageConversion.bypassEnergyResistance !== undefined ||
        damageConversion?.bypassEnergyResistance !== undefined
          ? (desc.damageConversion.bypassEnergyResistance ?? false) ||
            (damageConversion?.bypassEnergyResistance ?? false)
          : undefined;
      const nextHalfImmunity =
        desc.damageConversion.halfDamageAgainstImmunity !== undefined ||
        damageConversion?.halfDamageAgainstImmunity !== undefined
          ? (desc.damageConversion.halfDamageAgainstImmunity ?? false) ||
            (damageConversion?.halfDamageAgainstImmunity ?? false)
          : undefined;
      const mergedSrcTypes = Array.from(
        new Set([
          ...(damageConversion?.requiredSourceDamageTypes ?? []),
          ...(desc.damageConversion.requiredSourceDamageTypes ?? [])
        ])
      );
      damageConversion = {
        ...(nextRatio !== undefined ? { splitUntypedRatio: nextRatio } : {}),
        ...(nextSplitType !== undefined ? { splitDamageType: nextSplitType } : {}),
        ...(nextBypass !== undefined ? { bypassEnergyResistance: nextBypass } : {}),
        ...(nextHalfImmunity !== undefined ? { halfDamageAgainstImmunity: nextHalfImmunity } : {}),
        ...(mergedSrcTypes.length > 0 ? { requiredSourceDamageTypes: mergedSrcTypes } : {})
      };
      markNonQuicken();
    }
    if (desc.locationCondition) {
      locationCondition = desc.locationCondition;
      markNonQuicken();
    }
    if (desc.aoeShapeRemapOptions && desc.aoeShapeRemapOptions.length > 0) {
      aoeShapeRemapOptions = [...(aoeShapeRemapOptions ?? []), ...desc.aoeShapeRemapOptions];
      markNonQuicken();
    }
    if (desc.imbueTouchIntoWeapon) {
      imbueTouchIntoWeapon = {
        maxHoldRounds: Math.max(imbueTouchIntoWeapon?.maxHoldRounds ?? 0, desc.imbueTouchIntoWeapon.maxHoldRounds)
      };
      markNonQuicken();
    }
    if (desc.alignmentDamageProfile) {
      const nextGood = desc.alignmentDamageProfile.good ?? alignmentDamageProfile?.good;
      const nextNeutral = desc.alignmentDamageProfile.neutral ?? alignmentDamageProfile?.neutral;
      const nextEvil = desc.alignmentDamageProfile.evil ?? alignmentDamageProfile?.evil;
      alignmentDamageProfile = {
        ...(nextGood !== undefined ? { good: nextGood } : {}),
        ...(nextNeutral !== undefined ? { neutral: nextNeutral } : {}),
        ...(nextEvil !== undefined ? { evil: nextEvil } : {})
      };
      markNonQuicken();
    }
    if (desc.actionTimeOverride === 'swift') isQuickened = true;
    else if (desc.actionTimeOverride === 'full_round') markNonQuicken();
  }

  return {
    flags,
    slotBump,
    isQuickened,
    hasNonQuickenMetamagic: hasNonQuicken,
    hasTimeIncreasingNonQuickenMetamagic: hasTimeIncreasingNonQuicken,
    rangeMultiplier,
    areaMultiplier,
    ...(castingTimeReduction !== undefined ? { castingTimeReduction } : {}),
    ...(delayedEcho !== undefined ? { delayedEcho } : {}),
    ...(damageConversion !== undefined ? { damageConversion } : {}),
    ...(locationCondition !== undefined ? { locationCondition } : {}),
    ...(aoeShapeRemapOptions !== undefined ? { aoeShapeRemapOptions } : {}),
    ...(imbueTouchIntoWeapon !== undefined ? { imbueTouchIntoWeapon } : {}),
    ...(alignmentDamageProfile !== undefined ? { alignmentDamageProfile } : {})
  };
}

/**
 * Resolves the effective casting time of a spell after applying metamagic descriptors
 * (`Quicken Spell` -> `swift`; `Rapid Spell` `stepDownMap` -> stepped-down time).
 */
export function resolveMetamagicEffectiveCastingTime(
  baseCastingTime: DnD35SpellDefinition['castingTime'],
  meta: MetamagicSummary
): DnD35SpellDefinition['castingTime'] {
  if (meta.isQuickened && baseCastingTime !== 'immediate') {
    return 'swift';
  }
  const stepped = meta.castingTimeReduction?.stepDownMap?.[baseCastingTime];
  if (stepped) {
    return stepped as DnD35SpellDefinition['castingTime'];
  }
  return baseCastingTime;
}

/**
 * Designates or clears an actor's personal Sanctum area ID for *Sanctum Spell* caster-level adjustments (`B3.6`).
 */
export function setActorSanctumArea(state: GameState, actorId: EntityId, areaId: string | undefined): GameState {
  const dndData = getDnD35EntityData(state, actorId);
  if (areaId === undefined) {
    const { sanctumAreaId: _cleared, ...rest } = dndData;
    return setDnD35EntityData(state, actorId, rest);
  }
  return setDnD35EntityData(state, actorId, { ...dndData, sanctumAreaId: areaId });
}

/** Checks whether a metamagic feat's declarative restrictions allow modifying `spell`. */
export function validateMetamagicForSpell(
  spell: DnD35SpellDefinition,
  featIds: ReadonlyArray<string> | undefined,
  sysContent: DnD35SystemContent | undefined
): { readonly valid: boolean; readonly reason?: string } {
  const lowerDur = spell.duration.trim().toLowerCase();
  const isFixedAreaFromCaster = spell.range === 'personal' && spell.aoeShape !== 'single' && spell.aoeRadiusFt > 0;

  for (const fid of featIds ?? []) {
    const normalizedId = fid.startsWith('rod:') ? `${fid.slice(4)}_spell` : fid;
    const featDef = sysContent?.feats?.[normalizedId];
    const desc = featDef?.metamagicDescriptor;
    if (!desc) continue;

    if (desc.allowedRanges && desc.allowedRanges.length > 0) {
      const rangeMatches =
        desc.allowedRanges.includes(spell.range as (typeof desc.allowedRanges)[number]) ||
        (isFixedAreaFromCaster && desc.allowedRanges.includes('fixed'));
      if (!rangeMatches) {
        return {
          valid: false,
          reason: `${featDef?.name ?? normalizedId} cannot modify ${spell.name} (range "${spell.range}" is ineligible).`
        };
      }
    }
    if (desc.forbidInstantaneous && lowerDur === 'instantaneous') {
      return {
        valid: false,
        reason: `${featDef?.name ?? normalizedId} cannot modify instantaneous spell ${spell.name}.`
      };
    }
    if (desc.forbidDischargeable && lowerDur.includes('discharged')) {
      return {
        valid: false,
        reason: `${featDef?.name ?? normalizedId} cannot modify dischargeable spell ${spell.name}.`
      };
    }
  }
  return { valid: true };
}

function actorOwnsItemEntity(state: GameState, actorId: EntityId, itemEntityId: EntityId): boolean {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv?.items.includes(itemEntityId)) return true;
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  return equip?.slots.some((s) => s.equippedItem === itemEntityId) ?? false;
}

export function collectPoolIdsMatchingTag(
  dndData: ReturnType<typeof getDnD35EntityData>,
  requiredPoolTag: string,
  sysContent: DnD35SystemContent | undefined
): ReadonlySet<string> {
  const matching = new Set<string>();
  const activeFeats = new Set(dndData.activeClassFeatures ?? []);
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent?.classes?.[track.trackId];
    if (!cls) continue;
    for (const detail of Object.values(cls.featureDetails ?? {})) {
      if (!detail.resourcePool) continue;
      if (activeFeats.size > 0 && !activeFeats.has(detail.id)) continue;
      if (detail.grantedTags.includes(requiredPoolTag) || detail.resourcePool.poolTags.includes(requiredPoolTag)) {
        matching.add(detail.resourcePool.poolId);
      }
    }
  }
  const tradedPowers = dndData.tradedDomainPowers ?? [];
  for (const domId of dndData.domains ?? []) {
    if (tradedPowers.includes(domId)) continue;
    const dom = sysContent?.domains?.[domId];
    const rp = dom?.resourcePool ?? dom?.grantedPowerBundle?.resourcePool;
    if (
      rp &&
      (dom?.grantedPowerBundle?.grantedTags.includes(requiredPoolTag) || rp.poolTags.includes(requiredPoolTag))
    ) {
      matching.add(rp.poolId);
    }
  }
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent?.feats?.[rawFeatId] ?? sysContent?.feats?.[baseFeatId];
    const rp = featDef?.effectBundle?.resourcePool;
    if (rp && (rp.poolTags.includes(requiredPoolTag) || featDef?.effectBundle?.grantedTags.includes(requiredPoolTag))) {
      matching.add(rp.poolId);
    }
  }
  return matching;
}

export interface MetamagicSubstitutionPlan {
  readonly ok: boolean;
  readonly shortLabel?: string | undefined;
  readonly reason?: string;
  readonly effectiveMetamagicFeatIds: ReadonlyArray<string>;
  readonly slotFreeFeatIds: ReadonlySet<string>;
  readonly noCastingTimeIncreaseFeatIds?: ReadonlySet<string> | undefined;
  readonly poolSpends: ReadonlyArray<{ readonly poolId: string; readonly amount: number; readonly label: string }>;
  readonly consumedStatusEffectIds?: ReadonlyArray<string> | undefined;
  readonly overrideCastingTime?: 'swift' | 'immediate' | undefined;
  readonly rodConsumeEntityId?: EntityId | undefined;
  readonly rodNextCharges?: number | undefined;
  readonly rodName?: string | undefined;
}

/** Validates resource-substituted metamagic (Divine Metamagic, Metamagic Song, Sudden Metamagic) and Metamagic Rod eligibility without mutating state. */
export function planMetamagicSubstitutions(
  state: GameState,
  casterId: EntityId,
  castContext: DnD35SpellCastContext,
  baseSpellLevel: number,
  book: DnD35ClassSpellbookState,
  sysContent: DnD35SystemContent | undefined
): MetamagicSubstitutionPlan {
  const rawFeatIds = [...(castContext.metamagicFeatIds ?? [])];
  const featIds: string[] = [];
  const slotFree = new Set<string>();
  const noCastingTimeIncreaseFeatIds = new Set<string>();
  const explicitSubs = [...(castContext.divineMetamagicSubstitutions ?? [])];
  for (const fid of rawFeatIds) {
    const subRule = sysContent?.feats?.[fid]?.resourceSubstitutedMetamagic;
    if (
      subRule &&
      subRule.allowedMetamagicFeatIds !== undefined &&
      subRule.allowedMetamagicFeatIds.length === 1 &&
      !explicitSubs.some((s) => s.featId === fid)
    ) {
      explicitSubs.push({
        featId: fid,
        targetMetamagicFeatId: subRule.allowedMetamagicFeatIds[0]!,
        ...(subRule.requiredPoolId !== undefined ? { poolId: subRule.requiredPoolId } : {})
      });
    } else {
      featIds.push(fid);
    }
  }
  const poolSpends: Array<{ readonly poolId: string; readonly amount: number; readonly label: string }> = [];
  const dndData = getDnD35EntityData(state, casterId);
  const poolComp = getComponent(state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;

  let rodNextCharges: number | undefined;
  let rodName: string | undefined;
  if (castContext.metamagicRodEntityId !== undefined) {
    if (!actorOwnsItemEntity(state, casterId, castContext.metamagicRodEntityId)) {
      return {
        ok: false,
        shortLabel: 'Not Carried',
        reason: 'Caster does not possess the specified metamagic rod.',
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        poolSpends
      };
    }
    const rodComp = getComponent(state, castContext.metamagicRodEntityId, ComponentType.Item) as
      ItemComponent | undefined;
    const rawRodDef = rodComp ? getDnD35ItemDefinition(state.campaign, rodComp.itemId) : undefined;
    const rodDef = rawRodDef
      ? resolveEffectiveItemDefinition(rawRodDef, getDnD35ItemsRegistry(state.campaign), rodComp)
      : undefined;
    const rodDesc = rodDef?.metamagicRodDescriptor;
    if (!rodComp || !rodDef || !rodDesc) {
      return {
        ok: false,
        shortLabel: 'Invalid Rod',
        reason: 'Specified item is not a valid metamagic rod.',
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        poolSpends
      };
    }
    if (baseSpellLevel > rodDesc.maxSpellLevel) {
      return {
        ok: false,
        shortLabel: 'Spell Level Too High',
        reason: `${rodDef.name} only affects spells of level ${rodDesc.maxSpellLevel} or lower.`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        poolSpends
      };
    }
    const currentCharges = rodComp.charges ?? rodDesc.usesPerDay;
    if (currentCharges < 1) {
      return {
        ok: false,
        shortLabel: '0 Charges',
        reason: `${rodDef.name} has no daily uses remaining.`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        poolSpends
      };
    }
    rodNextCharges = currentCharges - 1;
    rodName = rodDef.name;
    if (!featIds.includes(rodDesc.metamagicFeatId)) {
      featIds.push(rodDesc.metamagicFeatId);
    }
    slotFree.add(rodDesc.metamagicFeatId);
  }

  const remainingByPool: Record<string, number> = {};
  for (const [k, v] of Object.entries(poolComp?.pools ?? {})) remainingByPool[k] = v.current;

  for (const sub of explicitSubs) {
    const subFeatDef = sysContent?.feats?.[sub.featId];
    const subRule = subFeatDef?.resourceSubstitutedMetamagic;
    if (!subFeatDef || !subRule) {
      return {
        ok: false,
        shortLabel: 'Invalid Metamagic',
        reason: `${sub.featId} does not support resource-substituted metamagic.`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        noCastingTimeIncreaseFeatIds,
        poolSpends
      };
    }
    const actorFeats = dndData.feats ?? [];
    const parameterizedId = `${sub.featId}:${sub.targetMetamagicFeatId}`;
    const hasSubFeat =
      actorFeats.includes(parameterizedId) ||
      actorFeats.includes(sub.featId) ||
      actorFeats.some(
        (f) =>
          parseParameterizedFeatId(f).baseFeatId === sub.featId &&
          parseParameterizedFeatId(f).targetId === sub.targetMetamagicFeatId
      );
    if (!hasSubFeat) {
      return {
        ok: false,
        shortLabel: 'Missing Feat',
        reason: `Caster lacks ${subFeatDef.name} (${sub.targetMetamagicFeatId}).`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        noCastingTimeIncreaseFeatIds,
        poolSpends
      };
    }
    if (subRule.allowedCastingTraditions && !subRule.allowedCastingTraditions.includes(book.castingTradition)) {
      return {
        ok: false,
        shortLabel: 'Invalid Tradition',
        reason: `${subFeatDef.name} only fuels ${subRule.allowedCastingTraditions.join('/')} spells.`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        noCastingTimeIncreaseFeatIds,
        poolSpends
      };
    }
    if (subRule.excludedMetamagicFeatIds?.includes(sub.targetMetamagicFeatId)) {
      return {
        ok: false,
        shortLabel: 'Excluded Metamagic',
        reason: `${subFeatDef.name} cannot be used with ${sub.targetMetamagicFeatId}.`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        noCastingTimeIncreaseFeatIds,
        poolSpends
      };
    }
    if (subRule.allowedMetamagicFeatIds && !subRule.allowedMetamagicFeatIds.includes(sub.targetMetamagicFeatId)) {
      return {
        ok: false,
        shortLabel: 'Invalid Metamagic',
        reason: `${subFeatDef.name} can only apply ${subRule.allowedMetamagicFeatIds.join(', ')}.`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        noCastingTimeIncreaseFeatIds,
        poolSpends
      };
    }
    if (subRule.requiresOwnedTargetFeat && !actorFeats.includes(sub.targetMetamagicFeatId)) {
      return {
        ok: false,
        shortLabel: 'Missing Feat',
        reason: `${subFeatDef.name} requires knowing ${sub.targetMetamagicFeatId}.`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        noCastingTimeIncreaseFeatIds,
        poolSpends
      };
    }
    const targetDesc = sysContent?.feats?.[sub.targetMetamagicFeatId]?.metamagicDescriptor;
    if (!targetDesc) {
      return {
        ok: false,
        shortLabel: 'Invalid Metamagic',
        reason: `${sub.targetMetamagicFeatId} is not a metamagic feat.`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        noCastingTimeIncreaseFeatIds,
        poolSpends
      };
    }
    const cost = subRule.baseCost + targetDesc.slotLevelAdjustment * subRule.costPerSlotBump;
    const qualifyingPools = new Set<string>(
      subRule.requiredPoolTag !== undefined
        ? collectPoolIdsMatchingTag(dndData, subRule.requiredPoolTag, sysContent)
        : []
    );
    if (subRule.requiredPoolId !== undefined && remainingByPool[subRule.requiredPoolId] !== undefined) {
      qualifyingPools.add(subRule.requiredPoolId);
    }
    const splitSpends: Array<{ readonly poolId: string; readonly amount: number }> = [];
    if (sub.poolId !== undefined) {
      if (qualifyingPools.has(sub.poolId) && (remainingByPool[sub.poolId] ?? 0) >= cost) {
        splitSpends.push({ poolId: sub.poolId, amount: cost });
      }
    } else {
      let needed = cost;
      for (const pid of qualifyingPools) {
        if (needed <= 0) break;
        const avail = remainingByPool[pid] ?? 0;
        if (avail <= 0) continue;
        const take = Math.min(needed, avail);
        splitSpends.push({ poolId: pid, amount: take });
        needed -= take;
      }
      if (needed > 0) splitSpends.length = 0;
    }

    if (splitSpends.length === 0) {
      const poolLabel = subRule.requiredPoolId ?? subRule.requiredPoolTag ?? subFeatDef.name;
      return {
        ok: false,
        shortLabel: 'No Uses',
        reason: `Insufficient ${poolLabel} uses remaining (need ${cost}).`,
        effectiveMetamagicFeatIds: featIds,
        slotFreeFeatIds: slotFree,
        noCastingTimeIncreaseFeatIds,
        poolSpends
      };
    }
    for (const sp of splitSpends) {
      remainingByPool[sp.poolId] = (remainingByPool[sp.poolId] ?? 0) - sp.amount;
      poolSpends.push({ poolId: sp.poolId, amount: sp.amount, label: subFeatDef.name });
    }
    if (!featIds.includes(sub.targetMetamagicFeatId)) {
      featIds.push(sub.targetMetamagicFeatId);
    }
    slotFree.add(sub.targetMetamagicFeatId);
    if (subRule.noCastingTimeIncrease === true) {
      noCastingTimeIncreaseFeatIds.add(sub.targetMetamagicFeatId);
    }
  }

  const consumedStatusEffectIds: string[] = [];
  let overrideCastingTime: 'swift' | 'immediate' | undefined;
  const casterStatuses = getComponent(state, casterId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  for (const eff of casterStatuses?.activeEffects ?? []) {
    if (eff.duration <= 0 && eff.isPermanent !== true) continue;
    const freeGrant = eff.freeMetamagicNextSpell;
    if (!freeGrant) continue;
    if (
      freeGrant.tradition !== undefined &&
      freeGrant.tradition !== 'any' &&
      freeGrant.tradition !== book.castingTradition
    ) {
      continue;
    }
    if (freeGrant.maxSpellLevel !== undefined && baseSpellLevel > freeGrant.maxSpellLevel) {
      continue;
    }
    let appliedAny = false;
    if (freeGrant.metamagicFeatId !== undefined) {
      if (!featIds.includes(freeGrant.metamagicFeatId)) {
        featIds.push(freeGrant.metamagicFeatId);
      }
      slotFree.add(freeGrant.metamagicFeatId);
      noCastingTimeIncreaseFeatIds.add(freeGrant.metamagicFeatId);
      appliedAny = true;
    }
    if (freeGrant.metamagicFeatIds !== undefined) {
      for (const fid of freeGrant.metamagicFeatIds) {
        if (!featIds.includes(fid)) {
          featIds.push(fid);
        }
        slotFree.add(fid);
        noCastingTimeIncreaseFeatIds.add(fid);
        appliedAny = true;
      }
    }
    if (freeGrant.anyOwnedMetamagic === true) {
      const ownedFeats = dndData.feats ?? [];
      const requestedOwned = rawFeatIds.find((fid) => {
        if (!ownedFeats.includes(fid)) return false;
        return sysContent?.feats?.[fid]?.metamagicDescriptor !== undefined;
      });
      if (requestedOwned !== undefined) {
        if (!featIds.includes(requestedOwned)) {
          featIds.push(requestedOwned);
        }
        slotFree.add(requestedOwned);
        noCastingTimeIncreaseFeatIds.add(requestedOwned);
        appliedAny = true;
      }
    }
    if (freeGrant.overrideCastingTime !== undefined) {
      overrideCastingTime = freeGrant.overrideCastingTime;
      appliedAny = true;
    }
    if (appliedAny) {
      consumedStatusEffectIds.push(eff.effectId);
    }
  }

  return {
    ok: true,
    effectiveMetamagicFeatIds: featIds,
    slotFreeFeatIds: slotFree,
    noCastingTimeIncreaseFeatIds,
    poolSpends,
    ...(consumedStatusEffectIds.length > 0 ? { consumedStatusEffectIds } : {}),
    ...(overrideCastingTime !== undefined ? { overrideCastingTime } : {}),
    ...(castContext.metamagicRodEntityId !== undefined ? { rodConsumeEntityId: castContext.metamagicRodEntityId } : {}),
    ...(rodNextCharges !== undefined ? { rodNextCharges } : {}),
    ...(rodName !== undefined ? { rodName } : {})
  };
}

/** Commits planned DMM pool spends, Metamagic Rod charge consumption, and consumed free-metamagic statuses onto `GameState`. */
export function commitMetamagicSubstitutions(
  state: GameState,
  casterId: EntityId,
  plan: MetamagicSubstitutionPlan
): GameState {
  let nextState = state;
  for (const spend of plan.poolSpends) {
    nextState = consumeResourcePool(nextState, casterId, spend.poolId, spend.amount).state;
  }
  for (const effId of plan.consumedStatusEffectIds ?? []) {
    nextState = removeStatusEffect(nextState, casterId, effId);
  }
  if (plan.rodConsumeEntityId !== undefined && plan.rodNextCharges !== undefined) {
    const rodComp = getComponent(nextState, plan.rodConsumeEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (rodComp) {
      nextState = addComponent(nextState, plan.rodConsumeEntityId, { ...rodComp, charges: plan.rodNextCharges });
    }
  }
  return nextState;
}

/** Validates and consumes the appropriate 5-tier action economy pip for a cast spell. */
export function consumeSpellActionBudget(
  budget: DnD35ActionBudget | undefined,
  castingTime: DnD35SpellDefinition['castingTime'],
  isSpontaneous: boolean,
  meta: MetamagicSummary,
  bypassSpontaneousMetamagicTimeIncrease = false
): {
  readonly allowed: boolean;
  readonly budget?: DnD35ActionBudget | undefined;
  readonly shortLabel?: string | undefined;
  readonly reason?: string | undefined;
} {
  if (!budget) return { allowed: true };

  const effectiveCastingTime = resolveMetamagicEffectiveCastingTime(castingTime, meta);
  if (meta.isQuickened || effectiveCastingTime === 'swift' || effectiveCastingTime === 'immediate') {
    return consumeActionCostFromBudget(budget, effectiveCastingTime === 'immediate' ? 'immediate' : 'swift');
  }

  const hasTimeIncrease = meta.hasTimeIncreasingNonQuickenMetamagic ?? meta.hasNonQuickenMetamagic;
  const spMetaAction = bypassSpontaneousMetamagicTimeIncrease
    ? 'standard'
    : getSpontaneousMetamagicActionType(isSpontaneous, hasTimeIncrease);
  if (effectiveCastingTime === 'full_round' || effectiveCastingTime === '1_round' || spMetaAction === 'full_round') {
    return consumeActionCostFromBudget(budget, 'full_round', { allowFiveFootStepBeforeFullRound: true });
  }

  return consumeActionCostFromBudget(budget, 'standard');
}

/** Expends the appropriate prepared or spontaneous daily spell slot on the caster's class spellbook. */
export function expendCasterSpellSlot(
  book: DnD35ClassSpellbookState,
  spell: DnD35SpellDefinition,
  castContext: DnD35SpellCastContext,
  slotBump: number,
  state: GameState,
  casterId: EntityId,
  sysContent: DnD35SystemContent | undefined
): { readonly ok: boolean; readonly updatedBook: DnD35ClassSpellbookState; readonly reason?: string } {
  if (book.castingMode === 'prepared') {
    const dndData = getDnD35EntityData(state, casterId);
    const hydratedSlots =
      book.preparedSlots && book.preparedSlots.length > 0
        ? [...book.preparedSlots]
        : [
            ...reconcilePreparedSlots(
              book,
              computeClassLevelSlotSummaries(book, dndData, dndData.abilityScores, sysContent),
              sysContent?.spells
            )
          ];

    let targetIdx =
      castContext.slotId !== undefined
        ? hydratedSlots.findIndex(
            (s) => s.slotId === castContext.slotId && !s.expended && s.preparedSpellId !== undefined
          )
        : hydratedSlots.findIndex((s) => s.preparedSpellId === castContext.spellId && !s.expended);

    if (targetIdx === -1 && castContext.convertedSpellId !== undefined) {
      const targetLevel =
        castContext.spellLevel ??
        (dndData.spontaneousDomainId ? spell.levelByDomain?.[dndData.spontaneousDomainId] : undefined) ??
        spell.levelByClass[book.classId] ??
        book.expandedSpellLevels?.[spell.id] ??
        spell.level;
      targetIdx = hydratedSlots.findIndex(
        (s) => !s.expended && s.preparedSpellId !== undefined && s.slotKind !== 'domain' && s.spellLevel >= targetLevel
      );
    }

    if (targetIdx === -1) {
      return { ok: false, updatedBook: book, reason: `No unexpended prepared slot available for ${spell.name}.` };
    }
    const prevSlot = hydratedSlots[targetIdx]!;
    const currentCasts = prevSlot.remainingCasts ?? 1;
    if (currentCasts > 1) {
      hydratedSlots[targetIdx] = {
        ...prevSlot,
        remainingCasts: currentCasts - 1,
        castTimestampTurn: state.globalTurn
      };
    } else {
      const { remainingCasts: _cleared, ...restSlot } = prevSlot;
      hydratedSlots[targetIdx] = {
        ...restSlot,
        expended: true,
        castTimestampTurn: state.globalTurn
      };
    }
    const preparedSpellIds = hydratedSlots
      .filter((s) => s.preparedSpellId !== undefined && !s.expended)
      .map((s) => s.preparedSpellId!);
    return { ok: true, updatedBook: { ...book, preparedSlots: hydratedSlots, preparedSpellIds } };
  }

  const baseLevel =
    castContext.spellLevel ?? spell.levelByClass[book.classId] ?? book.expandedSpellLevels?.[spell.id] ?? spell.level;
  const effectiveLevel = baseLevel + slotBump;
  if (effectiveLevel > 9 || effectiveLevel > book.maxCastableSpellLevel) {
    return {
      ok: false,
      updatedBook: book,
      reason: `Adjusted spell level ${effectiveLevel} exceeds max castable level.`
    };
  }

  const lvlKey = String(effectiveLevel);
  const used = book.spontaneousSlotsUsedByLevel?.[lvlKey] ?? 0;
  const maxDaily = book.spellsPerDay[lvlKey] ?? 0;
  if (maxDaily <= 0 || used >= maxDaily) {
    return { ok: false, updatedBook: book, reason: `No Level ${effectiveLevel} spell slots remaining.` };
  }
  const prevStamps = book.spontaneousCastTimestampsByLevel?.[lvlKey] ?? [];
  return {
    ok: true,
    updatedBook: {
      ...book,
      spontaneousSlotsUsedByLevel: { ...(book.spontaneousSlotsUsedByLevel ?? {}), [lvlKey]: used + 1 },
      spontaneousCastTimestampsByLevel: {
        ...(book.spontaneousCastTimestampsByLevel ?? {}),
        [lvlKey]: [...prevStamps, state.globalTurn]
      }
    }
  };
}

/** Sums equipped armor + shield Arcane Spell Failure % (capped at 100%), honoring Armored Mage ruleOverrides. */
export function collectEquippedArcaneSpellFailure(
  state: GameState,
  casterId: EntityId,
  ruleOverrides?: ReadonlyArray<DnD35RuleOverrideEntry>
): number {
  const equip = getComponent(state, casterId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equip) return 0;
  const resolveFallbackRuleOverrides = (): ReadonlyArray<DnD35RuleOverrideEntry> => {
    const sys = getDnD35SystemContent(state.campaign);
    if (!sys) return [];
    const dnd = getDnD35EntityData(state, casterId);
    return [
      ...collectActiveClassAndDomainRuleOverrides(
        dnd.tracks,
        dnd.selectedAcfs ?? [],
        dnd.domains ?? [],
        sys.classes,
        sys.domains,
        dnd.suppressedBundleIds ?? [],
        undefined,
        dnd.tradedDomainPowers ?? [],
        dnd.classFeatureSelections ?? dnd.rogueSpecialAbilities ?? []
      ),
      ...collectActiveFeatRuleOverrides(dnd.feats, sys.feats, dnd.suppressedBundleIds ?? [])
    ];
  };
  const effectiveRules: ReadonlyArray<DnD35RuleOverrideEntry> = ruleOverrides ?? resolveFallbackRuleOverrides();
  const hasRule = (key: string): boolean => effectiveRules.some((r) => r.ruleKey === key && r.value === true);
  const ignoreLightArmor = hasRule(DND35E_RULE_KEY.IgnoreAsfLightArmor);
  const ignoreMediumArmor = hasRule(DND35E_RULE_KEY.IgnoreAsfMediumArmor);
  const ignoreHeavyArmor = hasRule(DND35E_RULE_KEY.IgnoreAsfHeavyArmor);
  const ignoreLightShield = hasRule(DND35E_RULE_KEY.IgnoreAsfLightShield);
  const ignoreHeavyShield = hasRule(DND35E_RULE_KEY.IgnoreAsfHeavyShield);

  let totalAsf = 0;
  for (const slot of equip.slots) {
    if (slot.equippedItem === null || slot.suppressed === true) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const rawDef = getDnD35ItemDefinition(state.campaign, itemComp.itemId);
    const def = rawDef
      ? resolveEffectiveItemDefinition(rawDef, getDnD35ItemsRegistry(state.campaign), itemComp)
      : undefined;
    const armorStats = def ? resolveEffectiveArmorStats(def, { state }) : undefined;
    const asf = armorStats?.arcaneSpellFailure ?? 0;
    if (asf <= 0 || !armorStats) continue;

    if (armorStats.effectiveCategory === 'light' && (ignoreLightArmor || ignoreMediumArmor || ignoreHeavyArmor))
      continue;
    if (armorStats.effectiveCategory === 'medium' && (ignoreMediumArmor || ignoreHeavyArmor)) continue;
    if (armorStats.effectiveCategory === 'heavy' && ignoreHeavyArmor) continue;
    if (armorStats.armorCategory === 'shield' || armorStats.armorCategory === 'tower_shield') {
      const lowerId = (def?.id ?? itemComp.itemId).toLowerCase();
      const lowerName = (def?.name ?? '').toLowerCase();
      const tags = (def?.tags ?? []).map((t) => t.toLowerCase());
      const isTowerShield =
        armorStats.armorCategory === 'tower_shield' ||
        tags.includes('tower_shield') ||
        lowerId.includes('tower_shield') ||
        lowerName.includes('tower shield');
      if (isTowerShield) {
        totalAsf += asf;
        continue;
      }
      const isHeavyShield =
        armorStats.armorBonus >= 2 ||
        lowerId.includes('heavy') ||
        lowerName.includes('heavy') ||
        tags.includes('heavy_shield');
      if (isHeavyShield ? ignoreHeavyShield : ignoreLightShield || ignoreHeavyShield) continue;
    }
    totalAsf += asf;
  }
  return Math.min(100, totalAsf);
}

/** Returns true if any living hostile creature threatens the caster within adjacent 5-ft melee reach. */
export function isCasterThreatenedInMelee(state: GameState, casterId: EntityId, casterPos: PositionComponent): boolean {
  for (const id of state.entities) {
    if (id === casterId || !isHostile(state, casterId, id)) continue;
    const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
    const p = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    if (f && f.hp > 0 && p && Math.max(Math.abs(p.x - casterPos.x), Math.abs(p.y - casterPos.y)) <= 1) return true;
  }
  return false;
}

/**
 * Projects dynamic caster-vs-target relational semantic tags (`relation:same_deity`,
 * `relation:different_deity`, `relation:wears_caster_holy_symbol`) for spells whose modifiers or
 * immunity gates branch on patron deity or holy symbol (e.g. *Recitation*, *Hand of the Faithful*).
 *
 * @param state Current immutable GameState.
 * @param casterId Spellcaster entity ID.
 * @param targetId Target or aura-occupant entity ID.
 * @returns Deduplicated relational semantic tags for `effectTags` evaluation.
 */
export function buildCasterTargetRelationalTags(
  state: Readonly<GameState>,
  casterId: EntityId,
  targetId: EntityId
): ReadonlyArray<string> {
  const casterDnd = getDnD35EntityData(state, casterId);
  const targetDnd = getDnD35EntityData(state, targetId);
  const casterDeity = casterDnd.deityId?.trim().toLowerCase();
  const targetDeity = targetDnd.deityId?.trim().toLowerCase();
  const tags: string[] = [...buildAlignmentRelationalTags(casterDnd, targetDnd)];

  if (casterDeity && targetDeity && casterDeity === targetDeity) {
    tags.push(DND35E_RELATION_TAG.SameDeity);
  } else {
    tags.push(DND35E_RELATION_TAG.DifferentDeity);
  }

  if (casterDeity) {
    const itemsRegistry = getDnD35ItemsRegistry(state.campaign);
    const equip = getComponent(state, targetId, ComponentType.Equipment) as EquipmentComponent | undefined;
    const inv = getComponent(state, targetId, ComponentType.Inventory) as InventoryComponent | undefined;
    const itemEntityIds = new Set<EntityId>();
    for (const slot of equip?.slots ?? []) {
      if (slot.equippedItem !== null && slot.suppressed !== true) {
        itemEntityIds.add(slot.equippedItem);
      }
    }
    for (const invItemId of inv?.items ?? []) {
      itemEntityIds.add(invItemId);
    }

    for (const itemEntityId of itemEntityIds) {
      const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) continue;
      const rawDef = itemsRegistry[itemComp.itemId];
      const effDef = rawDef ? resolveEffectiveItemDefinition(rawDef, itemsRegistry, itemComp) : undefined;
      const overlayTags = (itemComp.itemOverlays ?? []).flatMap((ov) => ov.grantedTags ?? []);
      const itemTags = [...(effDef?.tags ?? []), ...overlayTags].map((t) => t.toLowerCase());
      const isHolySymbol = itemTags.includes('holy_symbol') || itemTags.includes('item:holy_symbol');
      if (!isHolySymbol) continue;

      const explicitDeityMatch =
        effDef?.relicGate?.deityId?.toLowerCase() === casterDeity ||
        itemTags.includes(`deity:${casterDeity}`) ||
        itemTags.includes(`holy_symbol:${casterDeity}`);
      const hasConflictingDeity =
        (effDef?.relicGate?.deityId !== undefined && effDef.relicGate.deityId.toLowerCase() !== casterDeity) ||
        itemTags.some(
          (t) =>
            (t.startsWith('deity:') && t !== `deity:${casterDeity}`) ||
            (t.startsWith('holy_symbol:') && t !== `holy_symbol:${casterDeity}`)
        );
      if (explicitDeityMatch || (!hasConflictingDeity && (targetDeity === casterDeity || !targetDeity))) {
        tags.push(DND35E_RELATION_TAG.WearsCasterHolySymbol);
        break;
      }
    }
  }

  return tags;
}

/**
 * Returns `true` when an effect unit targets a tile/placement/field/corpse rather than a living occupant,
 * allowing empty-tile targeting and pre-occupant placement dispatch across spells and psionic powers.
 *
 * @param u Declarative spell/power effect unit to inspect.
 * @returns `true` if the unit is a placement, field, summon, terrain, fluid, corpse, or caster-transit unit.
 */
export function isPlacementOrFieldUnit(u: DnD35SpellEffectUnit): boolean {
  return (
    u.type === 'spatial_field' ||
    u.type === 'summon' ||
    u.type === 'terrain_sculpt' ||
    u.type === 'fluid_spawn' ||
    u.type === 'resurrection' ||
    u.type === 'corpse_commune' ||
    (u.type === 'planar_transit' && u.targetRole === 'caster')
  );
}
