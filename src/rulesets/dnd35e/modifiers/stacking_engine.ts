import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import type { EntityId } from '../../../types/game-state.types.ts';
import { DND35E_STAT_TARGET, DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import type {
  BonusType,
  OriginLayer,
  ShadowedModifierEntry,
  StatModifier,
  StatQueryContext,
  StatResolutionBreakdown,
  SuppressedModifierEntry
} from '../types/dnd35e.types.ts';
import {
  classifyModifierOriginLayer,
  getModifierSourcePath,
  isArmorOrNaturalBonus,
  isSuppressedByAntimagic
} from './provenance.ts';

/**
 * Resolves a list of `StatModifier` entries with full winner/shadowed/suppressed provenance
 * and orthogonal `OriginLayer` breakdown:
 * - Records suppressed modifiers with reasons (`'antimagic'`, `'touch_attack'`, `'flat_footed'`, `'tag_condition'`, `'origin_suppressed'`).
 * - Preserves `[Force]` armor/shield modifiers against incorporeal touch attacks.
 * - Resolves same-type bonus competition, recording shadowed losers with the winner's `sourcePath`.
 * - Resolves compound enhancement folding for legacy single-pass callers.
 * - Computes total modifier sum and itemized sums by `OriginLayer`.
 *
 * @param modifiers Candidate `StatModifier` entries for the target stat.
 * @param context Optional query context (`inAntimagicField`, `ignoreArmorAndNatural`, `selfTags`, `targetTags`, etc.).
 * @returns Complete `StatResolutionBreakdown`.
 */
export function resolveTypedModifiersWithBreakdown(
  modifiers: ReadonlyArray<StatModifier>,
  context?: StatQueryContext
): StatResolutionBreakdown {
  const inAntimagic = context?.inAntimagicField === true;
  const ignoreArmor = context?.ignoreArmorAndNatural === true;
  const againstIncorporealTouch = context?.againstIncorporealTouch === true;
  const ignoreDodge = context?.ignorePositiveDexAndDodge === true;
  const suppressedLayers = context?.suppressedOriginLayers ?? [];

  const byOriginLayer: Record<OriginLayer, number> = {
    base: 0,
    racial: 0,
    progression: 0,
    form: 0,
    equipment: 0,
    temporary: 0,
    environment: 0
  };

  const activeModifiers: StatModifier[] = [];
  const shadowedModifiers: ShadowedModifierEntry[] = [];
  const suppressedModifiers: SuppressedModifierEntry[] = [];

  const candidates: StatModifier[] = [];

  for (const mod of modifiers) {
    const layer = classifyModifierOriginLayer(mod);
    if (suppressedLayers.includes(layer)) {
      suppressedModifiers.push({ modifier: mod, reason: 'origin_suppressed' });
      continue;
    }

    if (inAntimagic && isSuppressedByAntimagic(mod)) {
      suppressedModifiers.push({ modifier: mod, reason: 'antimagic' });
      continue;
    }

    if (ignoreArmor && isArmorOrNaturalBonus(mod.bonusType)) {
      const isParryingShieldAllowed =
        context?.includeShieldInTouchAc === true &&
        (mod.bonusType === 'shield' || mod.bonusType === 'shield_enhancement');
      const isForceGhostOrExalted =
        againstIncorporealTouch &&
        (mod.bonusType === 'exalted' ||
          ((mod.bonusType === 'armor' ||
            mod.bonusType === 'armor_enhancement' ||
            mod.bonusType === 'shield' ||
            mod.bonusType === 'shield_enhancement') &&
            (mod.effectTags?.includes('force') === true || mod.effectTags?.includes('ghost_touch') === true)));

      if (!isParryingShieldAllowed && !isForceGhostOrExalted) {
        suppressedModifiers.push({ modifier: mod, reason: 'touch_attack' });
        continue;
      }
    } else if (
      context?.effectTags?.includes(DR_BYPASS_KEY.BrilliantEnergy) === true &&
      (mod.bonusType === 'armor' ||
        mod.bonusType === 'armor_enhancement' ||
        mod.bonusType === 'shield' ||
        mod.bonusType === 'shield_enhancement')
    ) {
      suppressedModifiers.push({ modifier: mod, reason: 'touch_attack' });
      continue;
    }

    if (ignoreDodge && mod.bonusType === 'dodge' && mod.value > 0) {
      suppressedModifiers.push({ modifier: mod, reason: 'flat_footed' });
      continue;
    }

    const effectiveTargetTags =
      context?.isDesignatedOpponent === true && !context.targetTags?.includes('target:designated_opponent')
        ? [...(context.targetTags ?? []), 'target:designated_opponent']
        : context?.targetTags;

    if (
      mod.condition &&
      !matchesEntityTagCondition(mod.condition, effectiveTargetTags, context?.effectTags, context?.selfTags)
    ) {
      suppressedModifiers.push({ modifier: mod, reason: 'tag_condition' });
      continue;
    }

    candidates.push(mod);
  }

  const sameSourceGroups = new Map<string, StatModifier[]>();
  const dedupedCandidates: StatModifier[] = [];
  for (const mod of candidates) {
    if (mod.value > 0 && mod.sameSourceStackKey !== undefined) {
      const list = sameSourceGroups.get(mod.sameSourceStackKey) ?? [];
      list.push(mod);
      sameSourceGroups.set(mod.sameSourceStackKey, list);
    } else {
      dedupedCandidates.push(mod);
    }
  }
  for (const list of sameSourceGroups.values()) {
    list.sort((a, b) => b.value - a.value);
    const winner = list[0]!;
    dedupedCandidates.push(winner);
    const winnerPath = getModifierSourcePath(winner);
    for (let i = 1; i < list.length; i++) {
      shadowedModifiers.push({ modifier: list[i]!, shadowedBySourcePath: winnerPath });
    }
  }

  const circumstanceBySource: Record<string, StatModifier[]> = {};
  const nonStackingBuckets: Partial<Record<BonusType, StatModifier[]>> = {};

  for (const mod of dedupedCandidates) {
    if (mod.value < 0) {
      activeModifiers.push(mod);
      byOriginLayer[classifyModifierOriginLayer(mod)] += mod.value;
      continue;
    }

    if (mod.value === 0) {
      continue;
    }

    if (mod.bonusType === 'dodge' || mod.bonusType === 'untyped') {
      activeModifiers.push(mod);
      byOriginLayer[classifyModifierOriginLayer(mod)] += mod.value;
      continue;
    }

    if (mod.bonusType === 'circumstance') {
      const bucket = circumstanceBySource[mod.sourceId] ?? [];
      bucket.push(mod);
      circumstanceBySource[mod.sourceId] = bucket;
      continue;
    }

    const bucket = nonStackingBuckets[mod.bonusType] ?? [];
    bucket.push(mod);
    nonStackingBuckets[mod.bonusType] = bucket;
  }

  for (const bucket of Object.values(circumstanceBySource)) {
    if (bucket.length === 0) continue;
    const grouped = new Map<string, StatModifier[]>();
    const ungrouped: StatModifier[] = [];
    for (const m of bucket) {
      if (m.stackWithSameTypeGroup) {
        const arr = grouped.get(m.stackWithSameTypeGroup) ?? [];
        arr.push(m);
        grouped.set(m.stackWithSameTypeGroup, arr);
      } else {
        ungrouped.push(m);
      }
    }
    ungrouped.sort((a, b) => b.value - a.value);
    let winningMembers: StatModifier[] = ungrouped.length > 0 ? [ungrouped[0]!] : [];
    let bestVal = ungrouped.length > 0 ? ungrouped[0]!.value : -1;
    for (const grp of grouped.values()) {
      const grpSum = grp.reduce((s, m) => s + m.value, 0);
      if (grpSum > bestVal) {
        bestVal = grpSum;
        winningMembers = grp;
      }
    }
    const winSet = new Set(winningMembers);
    if (winningMembers.length > 0) {
      for (const w of winningMembers) {
        activeModifiers.push(w);
        byOriginLayer[classifyModifierOriginLayer(w)] += w.value;
      }
      const winnerPath = getModifierSourcePath(winningMembers[0]!);
      for (const loser of bucket) {
        if (!winSet.has(loser)) {
          shadowedModifiers.push({ modifier: loser, shadowedBySourcePath: winnerPath });
        }
      }
    }
  }

  const resolveCompoundGroup = (
    baseType: 'armor' | 'shield' | 'natural_armor',
    enhType: 'armor_enhancement' | 'shield_enhancement' | 'natural_armor_enhancement'
  ): void => {
    const baseMods = nonStackingBuckets[baseType] ?? [];
    const enhMods = nonStackingBuckets[enhType] ?? [];
    const allExaltedMods = baseType === 'armor' ? (nonStackingBuckets['exalted'] ?? []) : [];
    const exaltedAcMods = baseType === 'armor' ? allExaltedMods.filter((m) => m.targetStat === 'ac') : [];
    if (baseType === 'armor' && exaltedAcMods.length > 0) {
      const nonAcExalted = allExaltedMods.filter((m) => m.targetStat !== 'ac');
      if (nonAcExalted.length > 0) nonStackingBuckets['exalted'] = nonAcExalted;
      else delete nonStackingBuckets['exalted'];
    }

    if (baseMods.length === 0 && enhMods.length === 0 && exaltedAcMods.length === 0) {
      return;
    }

    const mundaneBaseMods = baseMods.filter((m) => m.origin === 'mundane' || m.sourceId === baseType);
    const standaloneMods = baseMods.filter((m) => m.origin !== 'mundane' && m.sourceId !== baseType);

    mundaneBaseMods.sort((a, b) => b.value - a.value || (b.effectTags?.length ?? 0) - (a.effectTags?.length ?? 0));
    enhMods.sort((a, b) => b.value - a.value || (b.effectTags?.length ?? 0) - (a.effectTags?.length ?? 0));
    standaloneMods.sort((a, b) => b.value - a.value || (b.effectTags?.length ?? 0) - (a.effectTags?.length ?? 0));
    exaltedAcMods.sort((a, b) => b.value - a.value || (b.effectTags?.length ?? 0) - (a.effectTags?.length ?? 0));

    const bestMundane = mundaneBaseMods[0];
    const bestEnh = enhMods[0];
    const bestStandalone = standaloneMods[0];

    // Group Exalted AC modifiers supporting explicit `stackWithSameTypeGroup` (e.g. VoP + VoPeace)
    const exaltedGrouped = new Map<string, StatModifier[]>();
    const exaltedUngrouped: StatModifier[] = [];
    for (const m of exaltedAcMods) {
      if (m.stackWithSameTypeGroup) {
        const arr = exaltedGrouped.get(m.stackWithSameTypeGroup) ?? [];
        arr.push(m);
        exaltedGrouped.set(m.stackWithSameTypeGroup, arr);
      } else {
        exaltedUngrouped.push(m);
      }
    }
    let bestExaltedMembers: StatModifier[] = exaltedUngrouped.length > 0 ? [exaltedUngrouped[0]!] : [];
    let bestExaltedValue = exaltedUngrouped.length > 0 ? exaltedUngrouped[0]!.value : -1;
    for (const grp of exaltedGrouped.values()) {
      const grpSum = grp.reduce((s, m) => s + m.value, 0);
      if (grpSum > bestExaltedValue) {
        bestExaltedValue = grpSum;
        bestExaltedMembers = grp;
      }
    }
    const exaltedWinningSet = new Set(bestExaltedMembers);

    const hasMundane = bestMundane !== undefined || bestEnh !== undefined;
    const mundaneCompoundValue = hasMundane ? (bestMundane?.value ?? 0) + (bestEnh?.value ?? 0) : -1;
    const standaloneValue = bestStandalone !== undefined ? bestStandalone.value : -1;
    const exaltedValue = bestExaltedValue;

    let winnerKind: 'mundane' | 'standalone' | 'exalted';
    if (hasMundane && mundaneCompoundValue >= standaloneValue && mundaneCompoundValue >= exaltedValue) {
      winnerKind = 'mundane';
    } else if (bestStandalone !== undefined && standaloneValue >= exaltedValue) {
      winnerKind = 'standalone';
    } else {
      winnerKind = 'exalted';
    }

    let winnerPath = '';
    if (winnerKind === 'mundane') {
      if (bestMundane !== undefined) {
        activeModifiers.push(bestMundane);
        byOriginLayer[classifyModifierOriginLayer(bestMundane)] += bestMundane.value;
      }
      if (bestEnh !== undefined) {
        activeModifiers.push(bestEnh);
        byOriginLayer[classifyModifierOriginLayer(bestEnh)] += bestEnh.value;
      }
      winnerPath = bestMundane ? getModifierSourcePath(bestMundane) : getModifierSourcePath(bestEnh!);
      for (let i = 1; i < mundaneBaseMods.length; i++) {
        const m = mundaneBaseMods[i];
        if (m) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      }
      for (let i = 1; i < enhMods.length; i++) {
        const m = enhMods[i];
        if (m) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: getModifierSourcePath(bestEnh!) });
      }
      for (const m of standaloneMods) {
        shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      }
      for (const m of exaltedAcMods) {
        shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      }
    } else if (winnerKind === 'standalone' && bestStandalone !== undefined) {
      activeModifiers.push(bestStandalone);
      byOriginLayer[classifyModifierOriginLayer(bestStandalone)] += bestStandalone.value;
      winnerPath = getModifierSourcePath(bestStandalone);
      for (const m of mundaneBaseMods) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      for (const m of enhMods) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      for (let i = 1; i < standaloneMods.length; i++) {
        const m = standaloneMods[i];
        if (m) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      }
      for (const m of exaltedAcMods) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
    } else if (bestExaltedMembers.length > 0) {
      for (const ex of bestExaltedMembers) {
        activeModifiers.push(ex);
        byOriginLayer[classifyModifierOriginLayer(ex)] += ex.value;
      }
      winnerPath = getModifierSourcePath(bestExaltedMembers[0]!);
      for (const m of mundaneBaseMods) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      for (const m of enhMods) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      for (const m of standaloneMods) shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
      for (const m of exaltedAcMods) {
        if (!exaltedWinningSet.has(m)) {
          shadowedModifiers.push({ modifier: m, shadowedBySourcePath: winnerPath });
        }
      }
    }
  };

  resolveCompoundGroup('armor', 'armor_enhancement');
  resolveCompoundGroup('shield', 'shield_enhancement');
  resolveCompoundGroup('natural_armor', 'natural_armor_enhancement');

  const formOverrideMods = nonStackingBuckets['form_override'] ?? [];
  const baseMods = nonStackingBuckets['base'] ?? [];

  if (formOverrideMods.length > 0) {
    formOverrideMods.sort((a, b) => b.value - a.value);
    const overrideWinner = formOverrideMods[0];
    if (overrideWinner !== undefined) {
      activeModifiers.push(overrideWinner);
      byOriginLayer[classifyModifierOriginLayer(overrideWinner)] += overrideWinner.value;
      const winnerPath = getModifierSourcePath(overrideWinner);
      for (let i = 1; i < formOverrideMods.length; i++) {
        const loser = formOverrideMods[i];
        if (loser) shadowedModifiers.push({ modifier: loser, shadowedBySourcePath: winnerPath });
      }
      for (const baseMod of baseMods) {
        shadowedModifiers.push({ modifier: baseMod, shadowedBySourcePath: winnerPath });
      }
    }
  } else if (baseMods.length > 0) {
    baseMods.sort((a, b) => b.value - a.value);
    const baseWinner = baseMods[0];
    if (baseWinner !== undefined) {
      activeModifiers.push(baseWinner);
      byOriginLayer[classifyModifierOriginLayer(baseWinner)] += baseWinner.value;
      const winnerPath = getModifierSourcePath(baseWinner);
      for (let i = 1; i < baseMods.length; i++) {
        const loser = baseMods[i];
        if (loser) shadowedModifiers.push({ modifier: loser, shadowedBySourcePath: winnerPath });
      }
    }
  }

  const handledTypes: ReadonlyArray<BonusType> = [
    'armor',
    'armor_enhancement',
    'shield',
    'shield_enhancement',
    'natural_armor',
    'natural_armor_enhancement',
    'form_override',
    'base'
  ];

  for (const [typeKey, bucket] of Object.entries(nonStackingBuckets)) {
    const bonusType = typeKey as BonusType;
    if (handledTypes.includes(bonusType) || !bucket || bucket.length === 0) {
      continue;
    }

    const grouped = new Map<string, StatModifier[]>();
    const ungrouped: StatModifier[] = [];
    for (const m of bucket) {
      if (m.stackWithSameTypeGroup) {
        const arr = grouped.get(m.stackWithSameTypeGroup) ?? [];
        arr.push(m);
        grouped.set(m.stackWithSameTypeGroup, arr);
      } else {
        ungrouped.push(m);
      }
    }
    ungrouped.sort((a, b) => b.value - a.value);
    let winningMembers: StatModifier[] = ungrouped.length > 0 ? [ungrouped[0]!] : [];
    let bestVal = ungrouped.length > 0 ? ungrouped[0]!.value : -1;
    for (const grp of grouped.values()) {
      const grpSum = grp.reduce((s, m) => s + m.value, 0);
      if (grpSum > bestVal) {
        bestVal = grpSum;
        winningMembers = grp;
      }
    }
    const winSet = new Set(winningMembers);
    if (winningMembers.length > 0) {
      for (const w of winningMembers) {
        activeModifiers.push(w);
        byOriginLayer[classifyModifierOriginLayer(w)] += w.value;
      }
      const winnerPath = getModifierSourcePath(winningMembers[0]!);
      for (const loser of bucket) {
        if (!winSet.has(loser)) {
          shadowedModifiers.push({ modifier: loser, shadowedBySourcePath: winnerPath });
        }
      }
    }
  }

  const total = activeModifiers.reduce((acc, m) => acc + m.value, 0);

  return {
    total,
    activeModifiers,
    shadowedModifiers,
    suppressedModifiers,
    byOriginLayer
  };
}

/**
 * Resolves a list of `StatModifier` entries according to the D&D 3.5e 18-type Bonus Stacking Matrix.
 * Delegates to `resolveTypedModifiersWithBreakdown` ensuring 100% mathematical and logic parity.
 *
 * @param modifiers Candidate `StatModifier` entries for the target stat.
 * @param context Optional query context (`inAntimagicField`, `ignoreArmorAndNatural`, `selfTags`, `targetTags`, etc.).
 * @returns Net resolved integer modifier sum.
 */
export function resolveTypedModifiers(modifiers: ReadonlyArray<StatModifier>, context?: StatQueryContext): number {
  return resolveTypedModifiersWithBreakdown(modifiers, context).total;
}

/** Alias for resolveTypedModifiers. */
export const resolveStatModifiers = resolveTypedModifiers;

/**
 * Resolves attack and damage bonuses granted to an attacker by active debuff/mark modifiers
 * on the defender (e.g. *Leading the Attack*, *Vanguard Strike*), respecting `excludeSourceEntityId`
 * and D&D 3.5e typed bonus stacking.
 *
 * @param params Defender modifiers, self/target tag contexts, and attacker entity ID.
 * @returns Resolved `{ attackBonus, damageBonus }` granted to the attacker against this defender.
 */
export function resolveTargetGrantedAttackAndDamageBonuses(params: {
  readonly defenderModifiers: ReadonlyArray<StatModifier> | undefined;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly attackerId: EntityId;
}): { readonly attackBonus: number; readonly damageBonus: number; readonly critConfirmBonus: number } {
  const mods = params.defenderModifiers ?? [];
  if (mods.length === 0) {
    return { attackBonus: 0, damageBonus: 0, critConfirmBonus: 0 };
  }
  const grantCtx: StatQueryContext = {
    selfTags: params.defenderSelfTags,
    targetTags: params.attackerSelfTags
  };
  const atkMods = mods.filter(
    (m) =>
      m.targetStat === DND35E_STAT_TARGET.TargetGrantsAttackerAttackBonus &&
      m.excludeSourceEntityId !== params.attackerId
  );
  const dmgMods = mods.filter(
    (m) =>
      m.targetStat === DND35E_STAT_TARGET.TargetGrantsAttackerDamageBonus &&
      m.excludeSourceEntityId !== params.attackerId
  );
  const critConfirmMods = mods.filter(
    (m) =>
      m.targetStat === DND35E_STAT_TARGET.TargetGrantsAttackerCritConfirmBonus &&
      m.excludeSourceEntityId !== params.attackerId
  );
  return {
    attackBonus: atkMods.length > 0 ? resolveTypedModifiers(atkMods, grantCtx) : 0,
    damageBonus: dmgMods.length > 0 ? resolveTypedModifiers(dmgMods, grantCtx) : 0,
    critConfirmBonus: critConfirmMods.length > 0 ? resolveTypedModifiers(critConfirmMods, grantCtx) : 0
  };
}
