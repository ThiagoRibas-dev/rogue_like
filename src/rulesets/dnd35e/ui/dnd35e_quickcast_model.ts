/**
 * @file Pure NWN2-Style Quickcast Matrix View-Model (`buildDnD35eQuickcastModel`).
 * Computes metamagic toggles, metamagic rods, Cleric/Druid spontaneous conversions,
 * collapsible class sections, and level-0..9 compact spell tile rows.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getUnallocatedPoints } from '../../../systems/point_allocation.system.ts';
import {
  ComponentType,
  type PointAllocationComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier } from '../abilities.ts';
import { canAffordActionCost } from '../action_economy.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  collectActorMetaBreathFeats,
  computeBreathAbilityDamageCount,
  resolveBreathWeaponSaveDc
} from '../combat/breath_weapon_resolver.ts';
import { DND35E_INCARNUM_KEY, DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import {
  BREATH_WEAPON_POOL_PREFIX,
  resolveActorBreathWeaponModes,
  resolveDragonTierSnapshot,
  type ResolvedActorBreathMode
} from '../families/dragon_tier_effects.ts';
import { dndFloor } from '../math/multipliers.ts';
import {
  CHAKRA_SLOT_DEFINITIONS,
  computeActorMeldshapingSummary,
  resolveSoulmeldEssentiaCapacity,
  resolveSoulmeldTeleportProfile
} from '../magic/incarnum.ts';
import {
  collectActorPsiLikeAbilities,
  resolvePlaResourcePoolId,
  resolvePsionicPowerScale
} from '../magic/psionics_scaling.ts';
import {
  buildSlaEffectId,
  collectActorMetaSlaFeats,
  collectActorSpellLikeAbilities,
  getSlaCalendarDay,
  normalizeSpellCastingTimeToActionCost,
  resolveMetaSlaBudgetRemaining,
  resolveSlaCasterLevel,
  resolveSlaResourcePoolId,
  validateMetaSlaApplication
} from '../magic/sla_scaling.ts';
import {
  computeClassLevelSlotSummaries,
  getSpontaneousConversionTargets,
  reconcilePreparedSlots,
  resolveActiveSpontaneousConversionModes,
  resolveEligibleSpontaneousDomainIds,
  type SpellLevelSlotSummary,
  type SpontaneousConversionFilter
} from '../magic/spellbook_slots.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ClassSpellbookState, DnD35EntityData, DnD35PreparedSlotEntry } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35SpellDefinition } from '../types/system/spell_system.types.ts';
import { collectQuickcastModifierToggles, type QuickcastModifierToggle } from './dnd35e_quickcast_modifiers.ts';

export type { QuickcastModifierToggle };

const MAX_SPELL_LEVEL = 9;
const BASE_SPELL_DC = 10;

export interface QuickcastUIState {
  readonly activeModifierIds: ReadonlyArray<string>;
  readonly collapsedClassIds: ReadonlyArray<string>;
  readonly augmentPpByPowerId?: Readonly<Record<string, number>> | undefined;
  readonly activeMetaSlaFeatIds?: ReadonlyArray<string> | undefined;
}

export interface QuickcastSpellTile {
  readonly spellId: string;
  readonly spellName: string;
  readonly school: string;
  readonly classId: string;
  readonly baseLevel: number;
  readonly effectiveSlotLevel: number;
  readonly remainingCount: number;
  readonly slotId?: string | undefined;
  readonly convertedSpellId?: string | undefined;
  readonly metamagicFeatIds: ReadonlyArray<string>;
  readonly rangeLabel: string;
  readonly saveDc: number;
  readonly isDisabled: boolean;
}

export interface QuickcastLevelRow {
  readonly spellLevel: number;
  readonly tiles: ReadonlyArray<QuickcastSpellTile>;
}

export interface QuickcastClassSection {
  readonly classId: string;
  readonly className: string;
  readonly castingMode: 'prepared' | 'spontaneous' | 'innate';
  readonly isCollapsed: boolean;
  readonly rows: ReadonlyArray<QuickcastLevelRow>;
}

export interface QuickcastIncarnumTeleportAction {
  readonly effectId: string;
  readonly name: string;
  readonly actionCost: string;
  readonly rangeFt: number;
  readonly isDisabled: boolean;
}

export interface QuickcastIncarnumReceptacle {
  readonly meldId: string;
  readonly meldName: string;
  readonly allocatedPoints: number;
  readonly capacity: number;
  readonly boundChakraId?: string | undefined;
  readonly boundChakraLabel?: string | undefined;
  readonly teleportAction?: QuickcastIncarnumTeleportAction | undefined;
  readonly summaryLine: string;
}

export interface QuickcastIncarnumSection {
  readonly totalEssentia: number;
  readonly unallocatedEssentia: number;
  readonly canReallocateThisRound: boolean;
  readonly canAffordSwift: boolean;
  readonly isCollapsed: boolean;
  readonly receptacles: ReadonlyArray<QuickcastIncarnumReceptacle>;
}

export interface QuickcastPsionicTile {
  readonly effectId: string;
  readonly powerId: string;
  readonly powerName: string;
  readonly discipline: string;
  readonly level: number;
  readonly isPla: boolean;
  readonly basePpCost: number;
  readonly augmentPp: number;
  readonly maxAugmentPp: number;
  readonly manifesterLevel: number;
  readonly remainingUses: number;
  readonly maxUses: number;
  readonly actionCost: string;
  readonly saveDc: number;
  readonly xpCost: number;
  readonly augmentationSummary: string;
  readonly canAugment: boolean;
  readonly isDisabled: boolean;
}

export interface QuickcastPsionicsSection {
  readonly powerPointsCurrent: number;
  readonly powerPointsMax: number;
  readonly manifesterLevel: number;
  readonly psionicFocusCurrent: number;
  readonly psionicFocusMax: number;
  readonly isCollapsed: boolean;
  readonly plaTiles: ReadonlyArray<QuickcastPsionicTile>;
  readonly manifestedTiles: ReadonlyArray<QuickcastPsionicTile>;
}

export interface QuickcastMetaBreathToggle {
  readonly featId: string;
  readonly togglePoolId: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly canAffordFree: boolean;
  readonly extraCooldownRounds: number;
  readonly damageMultiplier: number;
  readonly ongoingDamageDice?: string | undefined;
}

export interface QuickcastBreathModeTile {
  readonly poolId: string;
  readonly modeId: string;
  readonly name: string;
  readonly shape: string;
  readonly rangeFt: number;
  readonly damageLabel: string;
  readonly damageTypes: ReadonlyArray<string>;
  readonly saveType: string;
  readonly saveDc: number;
  readonly rechargeDice: string;
  readonly remainingUses: number;
  readonly maxUses: number;
  readonly isUnlimited: boolean;
  readonly isDisabled: boolean;
}

export interface QuickcastBreathSection {
  readonly cooldownRemainingRounds: number;
  readonly isCollapsed: boolean;
  readonly metaToggles: ReadonlyArray<QuickcastMetaBreathToggle>;
  readonly modes: ReadonlyArray<QuickcastBreathModeTile>;
}

export interface QuickcastMetaSlaToggle {
  readonly featId: string;
  readonly name: string;
  readonly effectiveLevelBump: number;
  readonly usesPerDayPerAbility: number;
  readonly isActive: boolean;
}

export interface QuickcastSlaTile {
  readonly effectId: string;
  readonly spellId: string;
  readonly spellName: string;
  readonly school: string;
  readonly baseLevel: number;
  readonly casterLevel: number;
  readonly saveDc: number;
  readonly rangeLabel: string;
  readonly actionCost: string;
  readonly remainingUses: number;
  readonly maxUses: number;
  readonly isUnlimited?: boolean | undefined;
  readonly appliedMetaFeatIds: ReadonlyArray<string>;
  readonly blockedReason?: string | undefined;
  readonly isDisabled: boolean;
}

export interface QuickcastSlaSection {
  readonly isCollapsed: boolean;
  readonly metaToggles: ReadonlyArray<QuickcastMetaSlaToggle>;
  readonly tiles: ReadonlyArray<QuickcastSlaTile>;
}

export interface QuickcastPanelViewModel {
  readonly modifiers: ReadonlyArray<QuickcastModifierToggle>;
  readonly sections: ReadonlyArray<QuickcastClassSection>;
  readonly incarnum?: QuickcastIncarnumSection | undefined;
  readonly psionics?: QuickcastPsionicsSection | undefined;
  readonly breath?: QuickcastBreathSection | undefined;
  readonly sla?: QuickcastSlaSection | undefined;
}

function makeTile(
  spellId: string,
  spell: DnD35SpellDefinition | undefined,
  classId: string,
  baseLevel: number,
  effectiveSlotLevel: number,
  remainingCount: number,
  saveDc: number,
  metaIds: ReadonlyArray<string>,
  extra?: { readonly slotId?: string; readonly convertedSpellId?: string; readonly isDisabled?: boolean }
): QuickcastSpellTile {
  return {
    spellId,
    spellName: spell?.name ?? spellId.replace(/_/g, ' '),
    school: spell?.school ?? 'universal',
    classId,
    baseLevel,
    effectiveSlotLevel,
    remainingCount,
    ...(extra?.slotId !== undefined ? { slotId: extra.slotId } : {}),
    ...(extra?.convertedSpellId !== undefined ? { convertedSpellId: extra.convertedSpellId } : {}),
    metamagicFeatIds: metaIds,
    rangeLabel: spell?.range ?? 'close',
    saveDc,
    isDisabled: extra?.isDisabled ?? remainingCount === 0
  };
}

function resolveActiveClassConversionFilter(
  convModes: ReadonlyArray<string>,
  dndData: Partial<DnD35EntityData>,
  activeSet: ReadonlySet<string>
): SpontaneousConversionFilter | undefined {
  if (convModes.includes('cure_or_inflict')) {
    if (activeSet.has('spontaneous:cure')) {
      return { mode: 'cure_or_inflict', polarity: 'positive' };
    }
    if (activeSet.has('spontaneous:inflict')) {
      return { mode: 'cure_or_inflict', polarity: 'negative' };
    }
  }
  if (convModes.includes('domain')) {
    const eligibleDomains = resolveEligibleSpontaneousDomainIds(dndData);
    for (const domId of eligibleDomains) {
      if (activeSet.has(`spontaneous:domain:${domId}`)) {
        return { mode: 'domain', domainId: domId };
      }
    }
    if (activeSet.has('spontaneous:domain')) {
      return {
        mode: 'domain',
        ...(eligibleDomains[0] !== undefined ? { domainId: eligibleDomains[0] } : {})
      };
    }
  }
  if (convModes.includes('summon_nature_ally') && activeSet.has('spontaneous:sna')) {
    return { mode: 'summon_nature_ally' };
  }
  return undefined;
}

function appendGroupedPreparedSlotTiles(
  slotsToGroup: ReadonlyArray<DnD35PreparedSlotEntry>,
  classId: string,
  lvl: number,
  govAbMod: number,
  sys: DnD35SystemContent | undefined,
  activeRodIds: ReadonlyArray<string>,
  tiles: QuickcastSpellTile[]
): void {
  const grouped = new Map<string, DnD35PreparedSlotEntry[]>();
  for (const s of slotsToGroup) {
    const id = s.preparedSpellId!;
    const arr = grouped.get(id) ?? [];
    arr.push(s);
    grouped.set(id, arr);
  }
  for (const [spellId, group] of grouped.entries()) {
    const sp = sys?.spells?.[spellId];
    const firstSlot = group[0]!;
    const baseLvl = firstSlot.slotKind === 'domain' ? lvl : (sp?.levelByClass[classId] ?? sp?.level ?? lvl);
    tiles.push(
      makeTile(spellId, sp, classId, baseLvl, lvl, group.length, BASE_SPELL_DC + baseLvl + govAbMod, activeRodIds, {
        slotId: firstSlot.slotId
      })
    );
  }
}

function buildPreparedRows(
  classId: string,
  book: DnD35ClassSpellbookState,
  summaries: ReadonlyArray<SpellLevelSlotSummary>,
  dndData: Partial<DnD35EntityData>,
  govAbMod: number,
  sys: DnD35SystemContent | undefined,
  activeSet: ReadonlySet<string>,
  activeRodIds: ReadonlyArray<string>
): ReadonlyArray<QuickcastLevelRow> {
  const slots =
    book.preparedSlots && book.preparedSlots.length > 0
      ? book.preparedSlots
      : reconcilePreparedSlots(book, summaries, sys?.spells);
  const convModes = resolveActiveSpontaneousConversionModes(classId, dndData, sys);
  const activeConvFilter = resolveActiveClassConversionFilter(convModes, dndData, activeSet);
  const rows: QuickcastLevelRow[] = [];

  for (let lvl = 0; lvl <= MAX_SPELL_LEVEL; lvl++) {
    const levelSlots = slots.filter(
      (s: DnD35PreparedSlotEntry) => s.spellLevel === lvl && !s.expended && s.preparedSpellId
    );
    if (levelSlots.length === 0) continue;

    if (activeConvFilter !== undefined && lvl >= 1) {
      const generalSlots = levelSlots.filter((s) => s.slotKind === 'general');
      const nonGeneralSlots = levelSlots.filter((s) => s.slotKind !== 'general');
      const tiles: QuickcastSpellTile[] = [];
      if (generalSlots.length > 0) {
        const convTargets = getSpontaneousConversionTargets(classId, lvl, dndData, sys, activeConvFilter);
        for (const opt of convTargets) {
          const sp = sys?.spells?.[opt.spellId];
          const domLvl =
            activeConvFilter.domainId !== undefined ? sp?.levelByDomain?.[activeConvFilter.domainId] : undefined;
          const baseLvl = domLvl ?? sp?.levelByClass?.[classId] ?? sp?.level ?? lvl;
          tiles.push(
            makeTile(
              generalSlots[0]!.preparedSpellId!,
              sp,
              classId,
              baseLvl,
              lvl,
              generalSlots.length,
              BASE_SPELL_DC + baseLvl + govAbMod,
              activeRodIds,
              {
                slotId: generalSlots[0]!.slotId,
                convertedSpellId: opt.spellId
              }
            )
          );
        }
      }
      if (nonGeneralSlots.length > 0) {
        appendGroupedPreparedSlotTiles(nonGeneralSlots, classId, lvl, govAbMod, sys, activeRodIds, tiles);
      }
      if (tiles.length > 0) rows.push({ spellLevel: lvl, tiles });
      continue;
    }

    const tiles: QuickcastSpellTile[] = [];
    appendGroupedPreparedSlotTiles(levelSlots, classId, lvl, govAbMod, sys, activeRodIds, tiles);
    if (tiles.length > 0) rows.push({ spellLevel: lvl, tiles });
  }
  return rows;
}

function buildSpontaneousRows(
  classId: string,
  book: DnD35ClassSpellbookState,
  effectiveCastingMode: 'prepared' | 'spontaneous' | 'innate',
  summaries: ReadonlyArray<SpellLevelSlotSummary>,
  govAbMod: number,
  sys: DnD35SystemContent | undefined,
  activeMetaIds: ReadonlyArray<string>,
  totalMetaBump: number
): ReadonlyArray<QuickcastLevelRow> {
  const byLevel = new Map<number, QuickcastSpellTile[]>();
  const usedMap = book.spontaneousSlotsUsedByLevel ?? {};
  const summaryMap = new Map(summaries.map((s) => [s.spellLevel, s]));

  for (const spellId of book.knownSpellIds) {
    const sp = sys?.spells?.[spellId];
    const baseLvl = sp?.levelByClass[classId] ?? sp?.level ?? 0;
    const effectiveLvl = baseLvl + totalMetaBump;
    if (effectiveLvl > MAX_SPELL_LEVEL || effectiveLvl > book.maxCastableSpellLevel) continue;

    const sum = summaryMap.get(effectiveLvl);
    const totalDaily = sum?.totalSlots ?? book.spellsPerDay[String(effectiveLvl)] ?? 0;
    const isAtWill = (effectiveLvl === 0 && totalDaily === 0) || effectiveCastingMode === 'innate';
    const remaining = isAtWill ? -1 : Math.max(0, totalDaily - (usedMap[String(effectiveLvl)] ?? 0));
    if (!isAtWill && totalDaily <= 0) continue;

    const arr = byLevel.get(effectiveLvl) ?? [];
    arr.push(
      makeTile(
        spellId,
        sp,
        classId,
        baseLvl,
        effectiveLvl,
        remaining,
        BASE_SPELL_DC + baseLvl + govAbMod,
        activeMetaIds
      )
    );
    byLevel.set(effectiveLvl, arr);
  }

  return [...byLevel.entries()].sort((a, b) => a[0] - b[0]).map(([spellLevel, tiles]) => ({ spellLevel, tiles }));
}

/**
 * Builds the complete NWN2-style Quickcast HUD view-model for a character.
 */
export function buildDnD35eQuickcastModel(
  state: GameState,
  playerId: EntityId,
  uiState: QuickcastUIState
): QuickcastPanelViewModel {
  const dndData = getDnD35EntityData(state, playerId);
  const sys = getDnD35SystemContent(state.campaign) ?? undefined;
  const classBooks = dndData.spellbooksByClass ?? {};
  const activeSet = new Set(uiState.activeModifierIds);
  const collapsedSet = new Set(uiState.collapsedClassIds);
  const dag = evaluateDnD35eEntityDAG(state, playerId);

  const modifiers = collectQuickcastModifierToggles(state, playerId, dndData, classBooks, sys, activeSet);
  const activeMetaToggles = modifiers.filter((m) => m.kind === 'metamagic' && m.isActive);
  const activeMetaIds = activeMetaToggles.map((m) => m.id);
  const activeRodIds = activeMetaToggles.filter((m) => m.slotLevelBump === 0).map((m) => m.id);
  const totalMetaBump = activeMetaToggles.reduce((sum, m) => sum + m.slotLevelBump, 0);

  const sections: QuickcastClassSection[] = [];
  for (const [classId, book] of Object.entries(classBooks)) {
    const classDef = sys?.classes?.[classId];
    const effectiveAbilities = dag?.dagResult.effectiveAbilities ?? dndData.abilityScores;
    const saveDcAbilityId = book.saveDcAbility ?? book.governingAbility;
    const govAbScore = effectiveAbilities?.[saveDcAbilityId]?.base ?? 10;
    const govAbMod = dag?.dagResult.effectiveAbilityModifiers[saveDcAbilityId] ?? computeAbilityModifier(govAbScore);
    const summaries = computeClassLevelSlotSummaries(book, dndData, effectiveAbilities, sys);

    const effectiveCastingMode: 'prepared' | 'spontaneous' | 'innate' =
      classDef?.castingMode === 'innate' ? 'innate' : book.castingMode;
    const rows =
      effectiveCastingMode === 'prepared'
        ? buildPreparedRows(classId, book, summaries, dndData, govAbMod, sys, activeSet, activeRodIds)
        : buildSpontaneousRows(
            classId,
            book,
            effectiveCastingMode,
            summaries,
            govAbMod,
            sys,
            activeMetaIds,
            totalMetaBump
          );

    sections.push({
      classId,
      className: classDef?.name ?? classId.replace(/_/g, ' '),
      castingMode: effectiveCastingMode,
      isCollapsed: collapsedSet.has(classId),
      rows
    });
  }

  const incarnumSummary = computeActorMeldshapingSummary(dndData, sys);
  const shapedIds = dndData.shapedSoulmelds ?? [];
  let incarnum: QuickcastIncarnumSection | undefined;
  if (incarnumSummary.totalEssentia > 0 || shapedIds.length > 0) {
    const pointComp = getComponent(state, playerId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    const essentiaPool = pointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId];
    const totalEssentia = essentiaPool?.totalPoints ?? incarnumSummary.totalEssentia;
    const unallocatedEssentia = essentiaPool ? getUnallocatedPoints(essentiaPool) : totalEssentia;
    const boundByMeld = new Map<string, string>();
    for (const [chId, mId] of Object.entries(dndData.boundSoulmelds ?? {})) {
      boundByMeld.set(mId, chId);
    }

    const receptacles: QuickcastIncarnumReceptacle[] = shapedIds.map((meldId) => {
      const meldDef = sys?.soulmelds?.[meldId];
      const boundChakraId = boundByMeld.get(meldId);
      const boundChakraLabel = boundChakraId
        ? (CHAKRA_SLOT_DEFINITIONS[boundChakraId as keyof typeof CHAKRA_SLOT_DEFINITIONS]?.label ?? boundChakraId)
        : undefined;
      const allocatedPoints = essentiaPool?.allocations[meldId] ?? 0;
      const capacity =
        essentiaPool?.capacityByReceptacle[meldId] ??
        resolveSoulmeldEssentiaCapacity(
          meldId,
          incarnumSummary,
          dndData.boundSoulmelds,
          dndData.statModifiers,
          meldDef?.classLists
        );

      let teleportAction: QuickcastIncarnumTeleportAction | undefined;
      if (meldDef?.teleportAbility) {
        const tp = resolveSoulmeldTeleportProfile(dndData, pointComp, meldDef);
        if (tp) {
          teleportAction = {
            effectId: `${DND35E_INCARNUM_KEY.EffectPrefixSoulmeld}${meldId}`,
            name: meldDef.teleportAbility.name,
            actionCost: tp.actionCost,
            rangeFt: tp.maxRangeFt,
            isDisabled: !canAffordActionCost(dndData.actionBudget, tp.actionCost)
          };
        }
      }

      return {
        meldId,
        meldName: meldDef?.name ?? meldId.replace(/_/g, ' '),
        allocatedPoints,
        capacity,
        ...(boundChakraId !== undefined ? { boundChakraId } : {}),
        ...(boundChakraLabel !== undefined ? { boundChakraLabel } : {}),
        ...(teleportAction !== undefined ? { teleportAction } : {}),
        summaryLine: meldDef?.description ?? ''
      };
    });

    incarnum = {
      totalEssentia,
      unallocatedEssentia,
      canReallocateThisRound: essentiaPool?.reallocatedThisRound !== true,
      canAffordSwift: canAffordActionCost(dndData.actionBudget, 'swift'),
      isCollapsed: collapsedSet.has('__incarnum__'),
      receptacles
    };
  }

  const poolComp = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const ppPool = poolComp?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId];
  const plaEntries = collectActorPsiLikeAbilities(dndData, sys);
  const knownPsionicClassEntries = Object.entries(dndData.knownPsionicPowersByClass ?? {}).flatMap(([, ids]) => ids);
  const psionicsPowersReg = sys?.psionicPowers ?? {};
  let psionics: QuickcastPsionicsSection | undefined;

  if (plaEntries.length > 0 || knownPsionicClassEntries.length > 0 || (ppPool?.max ?? 0) > 0) {
    const augmentMap = uiState.augmentPpByPowerId ?? {};
    const plaTiles: QuickcastPsionicTile[] = [];
    let maxObservedMl = 1;

    for (const pla of plaEntries) {
      const powerDef = psionicsPowersReg[pla.powerId];
      if (!powerDef) continue;
      const scale = resolvePsionicPowerScale(dndData, powerDef, { isPsiLikeAbility: true, sysContent: sys });
      maxObservedMl = Math.max(maxObservedMl, scale.manifesterLevel);
      const explicitPlaAug = augmentMap[pla.powerId] ?? dndData.plaSelectedAugmentPpByPowerId?.[pla.powerId];
      const maxPlaAug = Math.max(0, scale.manifesterLevel - powerDef.basePpCost);
      const plaScale =
        explicitPlaAug !== undefined
          ? resolvePsionicPowerScale(dndData, powerDef, {
              isPsiLikeAbility: true,
              requestedAugmentPp: Math.min(maxPlaAug, explicitPlaAug),
              sysContent: sys
            })
          : scale;
      const poolEntry = poolComp?.pools[resolvePlaResourcePoolId(pla)];
      const rem = poolEntry?.current ?? pla.usesPerDay;
      const maxU = poolEntry?.max ?? pla.usesPerDay;
      const canAct = canAffordActionCost(dndData.actionBudget, powerDef.manifestingTime);
      plaTiles.push({
        effectId:
          explicitPlaAug !== undefined
            ? `${DND35E_PSIONICS_KEY.EffectPrefixPla}${powerDef.id}=${plaScale.augmentPpSpent}`
            : `${DND35E_PSIONICS_KEY.EffectPrefixPla}${powerDef.id}`,
        powerId: powerDef.id,
        powerName: powerDef.name,
        discipline: powerDef.discipline,
        level: powerDef.level,
        isPla: true,
        basePpCost: powerDef.basePpCost,
        augmentPp: plaScale.augmentPpSpent,
        maxAugmentPp: maxPlaAug,
        manifesterLevel: scale.manifesterLevel,
        remainingUses: rem,
        maxUses: maxU,
        actionCost: powerDef.manifestingTime,
        saveDc: plaScale.saveDc,
        xpCost: 0,
        augmentationSummary: powerDef.augmentation?.summaryText ?? '',
        canAugment: powerDef.augmentation !== undefined && maxPlaAug > 0,
        isDisabled: rem <= 0 || !canAct
      });
    }

    const manifestedTiles: QuickcastPsionicTile[] = [];
    const seenManifested = new Set<string>();
    const curPp = ppPool?.current ?? 0;
    const maxPp = ppPool?.max ?? 0;

    for (const powerId of knownPsionicClassEntries) {
      if (seenManifested.has(powerId)) continue;
      seenManifested.add(powerId);
      const powerDef = psionicsPowersReg[powerId];
      if (!powerDef) continue;
      const baseScale = resolvePsionicPowerScale(dndData, powerDef, { isPsiLikeAbility: false, requestedAugmentPp: 0 });
      maxObservedMl = Math.max(maxObservedMl, baseScale.manifesterLevel);
      const maxMlAug = Math.max(0, baseScale.manifesterLevel - powerDef.basePpCost);
      const maxPpAug = Math.max(0, curPp - powerDef.basePpCost);
      const maxAugmentPp = powerDef.augmentation ? Math.min(maxMlAug, maxPpAug) : 0;
      const requestedAug = Math.max(0, Math.min(maxAugmentPp, augmentMap[powerId] ?? 0));
      const scale = resolvePsionicPowerScale(dndData, powerDef, {
        isPsiLikeAbility: false,
        requestedAugmentPp: requestedAug
      });
      const canAct = canAffordActionCost(dndData.actionBudget, powerDef.manifestingTime);
      const effectId =
        requestedAug > 0
          ? `${DND35E_PSIONICS_KEY.EffectPrefixPsionic}${powerDef.id}=${requestedAug}`
          : `${DND35E_PSIONICS_KEY.EffectPrefixPsionic}${powerDef.id}`;
      manifestedTiles.push({
        effectId,
        powerId: powerDef.id,
        powerName: powerDef.name,
        discipline: powerDef.discipline,
        level: powerDef.level,
        isPla: false,
        basePpCost: powerDef.basePpCost,
        augmentPp: scale.augmentPpSpent,
        maxAugmentPp,
        manifesterLevel: scale.manifesterLevel,
        remainingUses: curPp,
        maxUses: maxPp,
        actionCost: powerDef.manifestingTime,
        saveDc: scale.saveDc,
        xpCost: powerDef.xpCost,
        augmentationSummary: powerDef.augmentation?.summaryText ?? '',
        canAugment: powerDef.augmentation !== undefined && maxMlAug > 0,
        isDisabled: curPp < scale.ppSpentFromPool || scale.exceedsManifesterCap || !canAct
      });
    }

    plaTiles.sort((a, b) => a.level - b.level || a.powerName.localeCompare(b.powerName));
    manifestedTiles.sort((a, b) => a.level - b.level || a.powerName.localeCompare(b.powerName));

    psionics = {
      powerPointsCurrent: curPp,
      powerPointsMax: maxPp,
      manifesterLevel: maxObservedMl,
      psionicFocusCurrent: poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.current ?? 0,
      psionicFocusMax: poolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId]?.max ?? 0,
      isCollapsed: collapsedSet.has('__psionics__'),
      plaTiles,
      manifestedTiles
    };
  }

  let breath: QuickcastBreathSection | undefined;
  const statusComp = getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const breathResolution = resolveActorBreathWeaponModes(dndData, sys ?? undefined, statusComp);
  if (breathResolution.modes.length > 0) {
    const bwCooldown = Math.max(0, dndData.breathCooldownRemainingRounds ?? 0);
    const totalHd = Math.max(
      1,
      dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
    );
    const raceDef = dndData.raceId ? sys?.races?.[dndData.raceId] : undefined;
    const tierSnap =
      dndData.ageCategoryId && raceDef ? resolveDragonTierSnapshot(raceDef, dndData.ageCategoryId) : undefined;
    const effSize = dag?.dagResult.effectiveSize ?? dndData.sizeCategory;
    const canActStandard = canAffordActionCost(dndData.actionBudget, 'standard');
    const canActFree = canAffordActionCost(dndData.actionBudget, 'free');
    const activeMetaIds = new Set(dndData.activeMetaBreathFeatIds ?? []);

    const metaFeats = collectActorMetaBreathFeats(dndData, sys ?? undefined);
    const metaToggles: QuickcastMetaBreathToggle[] = metaFeats
      .filter((f) => f.metaBreathProfile !== undefined)
      .map((f) => {
        const mp = f.metaBreathProfile!;
        const poolId = f.effectBundle?.resourcePool?.poolId ?? mp.toggleId;
        return {
          featId: f.id,
          togglePoolId: poolId,
          name: mp.name,
          isActive: activeMetaIds.has(f.id),
          canAffordFree: canActFree,
          extraCooldownRounds: mp.extraCooldownRounds,
          damageMultiplier: mp.damageMultiplier,
          ...(mp.ongoingDamageDice !== undefined ? { ongoingDamageDice: mp.ongoingDamageDice } : {})
        };
      });

    const activeMult = metaToggles.reduce((acc, t) => (t.isActive ? acc * t.damageMultiplier : acc), 1);

    const breathTiles: QuickcastBreathModeTile[] = breathResolution.modes.map((mode) => {
      const poolId = `${BREATH_WEAPON_POOL_PREFIX}${mode.modeId}`;
      const poolEntry = poolComp?.pools[poolId];
      const maxUses = poolEntry?.max ?? mode.usesPerDay ?? 1;
      const isUnlimited = mode.usesPerDay === undefined && poolEntry?.unlimitedUses !== false;
      const remainingUses = isUnlimited ? -1 : (poolEntry?.current ?? mode.usesPerDay ?? 0);
      const saveDc =
        (mode as ResolvedActorBreathMode).dcOverride ??
        resolveBreathWeaponSaveDc(dndData, mode, totalHd, dag, sys ?? undefined);
      const rangeFt = mode.rangeFtBySize?.[effSize] ?? mode.baseRangeFt ?? 30;
      const baseDice =
        mode.diceCountOverride ?? breathResolution.tierBreathDiceCount ?? tierSnap?.tier.breathDiceCount ?? 2;
      const effectiveDice =
        mode.effectKind === 'ephemeral_weapon'
          ? Math.max(1, dndFloor(baseDice / 2))
          : activeMult < 1
            ? Math.max(1, dndFloor(baseDice * activeMult))
            : baseDice;
      const abilityDmgCount = computeBreathAbilityDamageCount(mode, breathResolution.currentTierIndex);
      const condDurLabel = mode.conditionDurationDice
        ? `${mode.conditionDurationDice}${mode.durationAddTierIndex ? `+${breathResolution.currentTierIndex}` : ''}`
        : `${1 + (mode.durationAddTierIndex ? breathResolution.currentTierIndex : 0)}`;
      const damageLabel =
        mode.effectKind === 'ability_damage'
          ? `${abilityDmgCount} ${mode.abilityDamageStat?.toUpperCase() ?? 'STR'} dmg`
          : mode.effectKind === 'condition'
            ? `${mode.applyConditionId ?? 'condition'} (${condDurLabel} rds)`
            : mode.effectKind === 'ephemeral_weapon'
              ? `${effectiveDice}${mode.dieType} blade (touch)`
              : `${effectiveDice}${mode.dieType} ${mode.damageTypes.join('/')}${activeMult < 1 ? ' [½+Meta]' : ''}`;

      return {
        poolId,
        modeId: mode.modeId,
        name: mode.name,
        shape: mode.shape,
        rangeFt,
        damageLabel,
        damageTypes: mode.damageTypes,
        saveType: mode.saveType,
        saveDc,
        rechargeDice: mode.rechargeDice,
        remainingUses,
        maxUses,
        isUnlimited,
        isDisabled: bwCooldown > 0 || !canActStandard || (!isUnlimited && remainingUses <= 0)
      };
    });

    breath = {
      cooldownRemainingRounds: bwCooldown,
      isCollapsed: collapsedSet.has('__breath__'),
      metaToggles,
      modes: breathTiles
    };
  }

  let sla: QuickcastSlaSection | undefined;
  const slaEntries = collectActorSpellLikeAbilities(dndData, sys ?? undefined);
  if (slaEntries.length > 0) {
    const currentDay = getSlaCalendarDay(state);
    const activeMetaSlaIds = uiState.activeMetaSlaFeatIds ?? [];
    const activeMetaSlaSet = new Set(activeMetaSlaIds);
    const metaSlaFeats = collectActorMetaSlaFeats(dndData, sys ?? undefined);
    const metaToggles: QuickcastMetaSlaToggle[] = metaSlaFeats.map((entry) => ({
      featId: entry.featId,
      name: entry.featName,
      effectiveLevelBump: entry.descriptor.effectiveLevelBump,
      usesPerDayPerAbility: entry.descriptor.usesPerDayPerAbility,
      isActive: activeMetaSlaSet.has(entry.featId)
    }));

    const effectiveAbilities = dag?.dagResult.effectiveAbilities ?? dndData.abilityScores;
    const tiles: QuickcastSlaTile[] = [];
    for (const slaEntry of slaEntries) {
      const spellDef = sys?.spells?.[slaEntry.spellId];
      if (!spellDef) continue;
      const cl = resolveSlaCasterLevel(slaEntry, dndData, sys ?? undefined);
      const saveAb = slaEntry.scalingAbility ?? 'cha';
      const abMod =
        dag?.dagResult.effectiveAbilityModifiers[saveAb] ??
        computeAbilityModifier(effectiveAbilities?.[saveAb]?.base ?? 10);
      const saveDc = BASE_SPELL_DC + spellDef.level + abMod;

      const poolId = resolveSlaResourcePoolId(slaEntry);
      const poolEntry = poolComp?.pools[poolId];
      const isUnlimited = poolEntry?.unlimitedUses === true || slaEntry.usesPerDay <= 0;
      const maxUses = poolEntry?.max ?? slaEntry.usesPerDay;
      const remainingUses = isUnlimited ? -1 : (poolEntry?.current ?? slaEntry.usesPerDay);

      const selectedMetaIds = metaToggles.filter((t) => t.isActive).map((t) => t.featId);
      const metaValidation = validateMetaSlaApplication(
        dndData,
        spellDef,
        cl,
        selectedMetaIds,
        sys ?? undefined,
        currentDay
      );
      const actionCost = normalizeSpellCastingTimeToActionCost(
        metaValidation.valid ? (metaValidation.actionOverride ?? spellDef.castingTime) : spellDef.castingTime
      );
      const canAfford = canAffordActionCost(dndData.actionBudget, actionCost);

      let blockedReason = metaValidation.valid ? undefined : metaValidation.reason;
      if (blockedReason === undefined && !isUnlimited && remainingUses <= 0) {
        blockedReason = 'No daily uses remaining.';
      } else if (blockedReason === undefined && !canAfford) {
        blockedReason = `Insufficient action budget (${actionCost}).`;
      }

      // Compute per-feat daily remaining note if Meta-SLA feats exist
      const metaRemNotes = metaSlaFeats
        .filter((f) => activeMetaSlaSet.has(f.featId))
        .map(
          (f) =>
            `${f.featName} ${resolveMetaSlaBudgetRemaining(dndData, f.featId, spellDef.id, f.descriptor, currentDay)}/${f.descriptor.usesPerDayPerAbility}`
        );

      const effectId = buildSlaEffectId(
        spellDef.id,
        metaValidation.valid ? metaValidation.appliedFeatIds : selectedMetaIds
      );
      tiles.push({
        effectId,
        spellId: spellDef.id,
        spellName: metaRemNotes.length > 0 ? `${spellDef.name} [${metaRemNotes.join(', ')}]` : spellDef.name,
        school: spellDef.school,
        baseLevel: spellDef.level,
        casterLevel: cl,
        saveDc,
        rangeLabel: spellDef.range,
        actionCost,
        remainingUses,
        maxUses,
        ...(isUnlimited ? { isUnlimited: true } : {}),
        appliedMetaFeatIds: metaValidation.valid ? metaValidation.appliedFeatIds : [],
        ...(blockedReason !== undefined ? { blockedReason } : {}),
        isDisabled: !metaValidation.valid || (!isUnlimited && remainingUses <= 0) || !canAfford
      });
    }

    tiles.sort((a, b) => a.baseLevel - b.baseLevel || a.spellName.localeCompare(b.spellName));

    if (tiles.length > 0) {
      sla = {
        isCollapsed: collapsedSet.has('__sla__'),
        metaToggles,
        tiles
      };
    }
  }

  return {
    modifiers,
    sections,
    ...(incarnum !== undefined ? { incarnum } : {}),
    ...(psionics !== undefined ? { psionics } : {}),
    ...(breath !== undefined ? { breath } : {}),
    ...(sla !== undefined ? { sla } : {})
  };
}
