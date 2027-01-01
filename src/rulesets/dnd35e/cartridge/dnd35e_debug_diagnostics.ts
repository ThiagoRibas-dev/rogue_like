import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { computeCalendarDayFromState, refreshResourcePools } from '../../../core/ecs/ecs_lifecycle.ts';
import { resetPointAllocationRestLocks } from '../../../systems/point_allocation.system.ts';
import { recoverActorTacticalDecks } from '../../../systems/tactical_deck.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type {
  DebugActorDiagnosticsDTO,
  DebugDiagnosticsMetric,
  DebugDiagnosticsProvenanceEntry,
  DebugDiagnosticsProvenanceGroup,
  DebugDiagnosticsSpellbookSummary
} from '../../../types/ruleset.types.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { syncActorIncarnumState } from '../magic/incarnum.ts';
import { buildEffectProvenanceIndex } from '../modifiers/provenance.ts';
import {
  buildActorResourcePoolsComponent,
  collectActorItemPoolModifiers
} from '../progression/ledger_resource_pools.ts';
import {
  getDnD35EntityData,
  getDnD35ItemDefinition,
  getDnD35ItemsRegistry,
  resolveDnD35eRulesetOptions,
  setDnD35EntityData
} from '../srd_registry.ts';
import {
  ALL_ABILITY_IDS,
  type AbilityId,
  type DnD35ClassSpellbookState,
  type DnD35EntityData,
  type DnD35PreparedSlotEntry
} from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { hydrateEntityRoundActionBudget } from './action_budget_hydration.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';

function summarizeSpellbook(classId: string, book: DnD35ClassSpellbookState): DebugDiagnosticsSpellbookSummary {
  const slotsSummary: string[] = [];
  if (book.castingMode === 'prepared' && book.preparedSlots && book.preparedSlots.length > 0) {
    const byLevel = new Map<number, { avail: number; total: number }>();
    let readyPrepared = 0;
    for (const slot of book.preparedSlots) {
      const entry = byLevel.get(slot.spellLevel) ?? { avail: 0, total: 0 };
      entry.total += 1;
      if (!slot.expended) {
        entry.avail += 1;
        if (slot.preparedSpellId !== undefined) readyPrepared += 1;
      }
      byLevel.set(slot.spellLevel, entry);
    }
    const sortedLevels = Array.from(byLevel.keys()).sort((a, b) => a - b);
    for (const lvl of sortedLevels) {
      const stats = byLevel.get(lvl)!;
      slotsSummary.push(`L${lvl}:${stats.avail}/${stats.total}`);
    }
    return {
      classId,
      casterLevel: book.effectiveCasterLevel,
      slotsSummary,
      preparedCount: readyPrepared,
      knownCount: book.knownSpellIds.length
    };
  }

  const sortedEntries = Object.entries(book.spellsPerDay).sort(([a], [b]) => Number(a) - Number(b));
  for (const [lvl, total] of sortedEntries) {
    const used = book.spontaneousSlotsUsedByLevel?.[lvl] ?? 0;
    slotsSummary.push(`L${lvl}:${Math.max(0, total - used)}/${total}`);
  }
  return {
    classId,
    casterLevel: book.effectiveCasterLevel,
    slotsSummary,
    preparedCount: book.preparedSpellIds.length,
    knownCount: book.knownSpellIds.length
  };
}

function restoreSpellbookForDebug(book: DnD35ClassSpellbookState): DnD35ClassSpellbookState {
  const restoredPrepared: ReadonlyArray<DnD35PreparedSlotEntry> | undefined = book.preparedSlots?.map((slot) => {
    const { castTimestampTurn: _clearedTs, ...restSlot } = slot;
    return { ...restSlot, expended: false };
  });
  return {
    ...book,
    ...(restoredPrepared !== undefined ? { preparedSlots: restoredPrepared } : {}),
    ...(book.spontaneousSlotsUsedByLevel !== undefined ? { spontaneousSlotsUsedByLevel: {} } : {}),
    ...(book.spontaneousCastTimestampsByLevel !== undefined ? { spontaneousCastTimestampsByLevel: {} } : {}),
    ...(book.sacrificedSlotsByLevel !== undefined ? { sacrificedSlotsByLevel: {} } : {})
  };
}

/**
 * Projects a pure JSON-serializable D&D 3.5e diagnostics and provenance DTO
 * for the in-game Dev Console Actor & ECS Inspector (`M228`).
 */
export function getDnD35eDebugActorDiagnostics(
  state: Readonly<GameState>,
  entityId: EntityId
): DebugActorDiagnosticsDTO | null {
  const evalRes = evaluateDnD35eEntityDAG(state as GameState, entityId);
  if (!evalRes) return null;

  const { dndData, dagResult, selfTags, statModifiers, ruleOverrides } = evalRes;
  const classSummary = dndData.tracks.map((track) => `${track.trackId} ${track.levels}`).join(' / ');
  const headerSummary = `${dndData.raceId ?? dndData.archetypeId} | ${classSummary || 'No tracks'} | Size: ${dagResult.effectiveSize}`;

  const bab = dagResult.effectiveBab ?? dagResult.attackBonus;
  const initVal = dagResult.initiative ?? dagResult.initiativeBonus ?? 0;
  const fort = dagResult.saves.fort;
  const ref = dagResult.saves.ref;
  const will = dagResult.saves.will;
  const derivedStats: DebugDiagnosticsMetric[] = [
    { label: 'AC', value: `${dagResult.acResolution.total}` },
    { label: 'Touch', value: `${dagResult.touchAcResolution.total}` },
    { label: 'Flat-Footed', value: `${dagResult.flatFootedAcResolution.total}` },
    { label: 'BAB', value: `${bab >= 0 ? '+' : ''}${bab}` },
    { label: 'Fort', value: `${fort >= 0 ? '+' : ''}${fort}` },
    { label: 'Ref', value: `${ref >= 0 ? '+' : ''}${ref}` },
    { label: 'Will', value: `${will >= 0 ? '+' : ''}${will}` },
    { label: 'Init', value: `${initVal >= 0 ? '+' : ''}${initVal}` },
    { label: 'SR', value: `${dndData.spellResistance ?? 0}` },
    { label: 'Speed', value: `${dagResult.speed} ft` }
  ];

  const spellbooks: DebugDiagnosticsSpellbookSummary[] = Object.entries(dndData.spellbooksByClass ?? {}).map(
    ([classId, book]) => summarizeSpellbook(classId, book)
  );

  const provIndex = buildEffectProvenanceIndex(statModifiers ?? []);
  const rootGroups = new Map<string, DebugDiagnosticsProvenanceEntry[]>();
  for (const [prefix, entries] of Object.entries(provIndex.byPathPrefix)) {
    if (prefix.includes('/')) continue;
    const list = rootGroups.get(prefix) ?? [];
    for (const mod of entries) {
      list.push({
        targetStat: mod.targetStat,
        bonusType: mod.bonusType,
        value: mod.value,
        sourcePath: mod.sourcePath ?? prefix
      });
    }
    rootGroups.set(prefix, list);
  }

  const provenanceGroups: DebugDiagnosticsProvenanceGroup[] = Array.from(rootGroups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([groupKey, entries]) => ({ groupKey, entries }));

  return {
    rulesetLabel: 'D&D 3.5e',
    headerSummary,
    derivedStats,
    ...(spellbooks.length > 0 ? { spellbooks } : {}),
    provenanceGroups,
    activeRules: (ruleOverrides ?? []).map((entry) => entry.ruleKey),
    selfTags
  };
}

/**
 * Performs a full penalty-free D&D 3.5e debug resource restore: clears all ability damage/drain/penalties,
 * clears nonlethal damage and fatigue/exhaustion (without armor-sleep penalties), restores all prepared &
 * spontaneous spell slots (ignoring 8h recent-cast holdbacks), refreshes resource pools, tactical decks,
 * daily item charges, and round action budget without stripping Psionic Focus.
 */
export function restoreDnD35eActorResourcesForDebug(state: GameState, entityId: EntityId): GameState {
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return state;

  let nextState = state;
  const dndData = getDnD35EntityData(nextState, entityId);
  const restoredAbilities = { ...dndData.abilityScores } as Record<
    AbilityId,
    (typeof dndData.abilityScores)[AbilityId]
  >;
  for (const ab of ALL_ABILITY_IDS) {
    const entry = dndData.abilityScores[ab];
    restoredAbilities[ab] = { ...entry, damage: 0, drain: 0, tempPenalty: 0 };
  }

  const refreshedBooks: Record<string, DnD35ClassSpellbookState> = {};
  const classBooks = dndData.spellbooksByClass ?? {};
  for (const [cid, book] of Object.entries(classBooks)) {
    refreshedBooks[cid] = restoreSpellbookForDebug(book);
  }

  const nextConditions = (dndData.conditions ?? []).filter((c) => c !== 'fatigued' && c !== 'exhausted');
  const {
    rapidShapedSoulmeldIds: _clearedRapid,
    eruditeManifestedUniquePowerIdsToday: _clearedErudite,
    ...dndWithoutDailyTrackers
  } = dndData;
  const updatedDndData: DnD35EntityData = {
    ...dndWithoutDailyTrackers,
    abilityScores: restoredAbilities,
    nonlethalDamage: 0,
    isStable: true,
    conditions: nextConditions,
    ...(dndData.lawOfResistanceCountByUtteranceId !== undefined ? { lawOfResistanceCountByUtteranceId: {} } : {}),
    ...(Object.keys(refreshedBooks).length > 0 ? { spellbooksByClass: refreshedBooks } : {})
  };
  nextState = setDnD35EntityData(nextState, entityId, updatedDndData);

  const sysContent = getDnD35SystemContent(nextState.campaign);
  const currentDay = computeCalendarDayFromState(nextState);
  const statusComp = getComponent(nextState, entityId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (sysContent) {
    const existingPools = getComponent(nextState, entityId, ComponentType.ResourcePool) as
      ResourcePoolComponent | undefined;
    const rebuiltPools = buildActorResourcePoolsComponent(
      updatedDndData,
      sysContent,
      existingPools,
      resolveDnD35eRulesetOptions(nextState.campaign),
      collectActorItemPoolModifiers(nextState, entityId, updatedDndData, sysContent),
      statusComp,
      currentDay
    );
    if (existingPools || rebuiltPools) {
      nextState = addComponent(nextState, entityId, {
        type: ComponentType.ResourcePool,
        pools: { ...(existingPools?.pools ?? {}), ...(rebuiltPools?.pools ?? {}) }
      });
    }
    nextState = resetPointAllocationRestLocks(nextState, entityId);
    nextState = syncActorIncarnumState(nextState, entityId, updatedDndData, sysContent);
  }
  nextState = refreshResourcePools(nextState, entityId, 'rest_8h', currentDay);
  nextState = refreshResourcePools(nextState, entityId, 'daily', currentDay);
  nextState = recoverActorTacticalDecks(nextState, entityId);

  const actorInv = getComponent(nextState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const actorEquip = getComponent(nextState, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const ownedItemIds = new Set<EntityId>([
    ...(actorInv?.items ?? []),
    ...(actorEquip?.slots.map((s) => s.equippedItem).filter((id): id is EntityId => id !== null) ?? [])
  ]);
  for (const itemEntityId of ownedItemIds) {
    nextState = refreshResourcePools(nextState, itemEntityId, 'rest_8h', currentDay);
    nextState = refreshResourcePools(nextState, itemEntityId, 'daily', currentDay);
    const itemComp = getComponent(nextState, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    const rawDef = itemComp ? getDnD35ItemDefinition(nextState.campaign, itemComp.itemId) : undefined;
    const effDef = rawDef
      ? resolveEffectiveItemDefinition(rawDef, getDnD35ItemsRegistry(nextState.campaign), itemComp)
      : undefined;
    const rodDesc = effDef?.metamagicRodDescriptor;
    if (itemComp && rodDesc && itemComp.charges !== rodDesc.usesPerDay) {
      nextState = addComponent(nextState, itemEntityId, { ...itemComp, charges: rodDesc.usesPerDay });
    }
  }

  const dag = evaluateDnD35eEntityDAG(nextState, entityId);
  const latestFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (latestFighter) {
    const effectiveMaxHp = Math.max(latestFighter.maxHp, dag?.dagResult.maxHp ?? latestFighter.maxHp);
    nextState = addComponent(nextState, entityId, { ...latestFighter, maxHp: effectiveMaxHp, hp: effectiveMaxHp });
  }

  const finalDndData: DnD35EntityData = {
    ...getDnD35EntityData(nextState, entityId),
    actionBudget: hydrateEntityRoundActionBudget(nextState, entityId)
  };
  return setDnD35EntityData(nextState, entityId, finalDndData);
}
