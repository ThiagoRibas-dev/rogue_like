/**
 * @file Spellthief & Psithief Steal Arcana state, capacity, and lookup helpers (`Gap 13`).
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { ComponentType, type RulesetDataComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import type { DnD35EntityData, DnD35StolenArcanaEntry } from '../types/dnd35e.types.ts';
import type { DnD35StealArcanaDomain, DnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Reads raw `DnD35EntityData` from `RulesetDataComponent` on `entityId`. */
export function readStealArcanaEntityData(state: Readonly<GameState>, entityId: EntityId): DnD35EntityData | undefined {
  const comp = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  return comp && comp.rulesetId === 'dnd35e' ? (comp.payload as unknown as DnD35EntityData) : undefined;
}

/** Persists `DnD35EntityData` onto `entityId`. */
export function writeStealArcanaEntityData(state: GameState, entityId: EntityId, data: DnD35EntityData): GameState {
  return addComponent(state, entityId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: data as unknown as Readonly<Record<string, unknown>>
  });
}

/** Resolved actor capabilities for Steal Spell / Steal Power / Steal Effect / Steal Energy Resistance. */
export interface ActorStealArcanaCapabilities {
  readonly domains: ReadonlySet<DnD35StealArcanaDomain>;
  readonly classLevel: number;
  readonly maxStealableLevel: number;
  readonly storageCapacity: number;
  readonly storageDurationTurns: number;
  readonly stolenEffectMaxRounds: number;
}

/** Evaluates an actor's declarative Steal Arcana domains, level cap, and storage limit. */
export function resolveActorStealArcanaCapabilities(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined
): ActorStealArcanaCapabilities {
  const domains = new Set<DnD35StealArcanaDomain>();
  let classLevel = 0;
  let storageDurationTurns = 600;
  let effectRoundsPerLevel = 10;
  const suppressed = dndData.suppressedBundleIds ?? [];

  for (const track of dndData.tracks ?? []) {
    if (track.levels <= 0) continue;
    const prof = sysContent?.classes?.[track.trackId]?.stealArcanaProfile;
    if (!prof || track.levels < prof.minClassLevel) continue;
    for (const d of prof.domains) domains.add(d);
    const poolVal = prof.scalingPoolId ? (dndData.scalingPools?.[prof.scalingPoolId] ?? track.levels) : track.levels;
    classLevel = Math.max(classLevel, track.levels, poolVal);
    storageDurationTurns = prof.storageDurationTurns;
    effectRoundsPerLevel = prof.stolenEffectMaxRoundsPerLevel;
  }

  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressed.includes(rawFeat) || suppressed.includes(baseFeatId)) continue;
    const fDef = sysContent?.feats?.[rawFeat] ?? sysContent?.feats?.[baseFeatId];
    for (const d of fDef?.stealArcanaDomains ?? fDef?.effectBundle?.stealArcanaDomains ?? []) domains.add(d);
  }

  const maxStealableLevel = classLevel >= 4 ? Math.floor(classLevel / 2) : classLevel >= 1 ? 1 : 0;
  return {
    domains,
    classLevel,
    maxStealableLevel,
    storageCapacity: Math.max(1, classLevel),
    storageDurationTurns,
    stolenEffectMaxRounds: Math.max(1, classLevel) * effectRoundsPerLevel
  };
}

/** Appends a stolen spell/power entry while evicting oldest entries above `capacity`. */
export function appendStolenArcanaWithCap(
  existing: ReadonlyArray<DnD35StolenArcanaEntry>,
  added: DnD35StolenArcanaEntry,
  capacity: number,
  currentTurn: number
): ReadonlyArray<DnD35StolenArcanaEntry> {
  const active = existing.filter((e) => e.expiresAtTurn > currentTurn);
  const next = [...active, added];
  let totalLvls = next.reduce((s, e) => s + Math.max(1, e.level), 0);
  while (next.length > 1 && totalLvls > capacity) {
    const evicted = next.shift()!;
    totalLvls -= Math.max(1, evicted.level);
  }
  return next;
}

/** Removes expired entries from `dndData.stolenArcana`. */
export function pruneExpiredStolenArcana(state: GameState, entityId: EntityId): GameState {
  const dndData = readStealArcanaEntityData(state, entityId);
  if (!dndData?.stolenArcana || dndData.stolenArcana.length === 0) return state;
  const active = dndData.stolenArcana.filter((e) => e.expiresAtTurn > state.globalTurn);
  if (active.length === dndData.stolenArcana.length) return state;
  if (active.length === 0) {
    const { stolenArcana: _cleared, ...rest } = dndData;
    return writeStealArcanaEntityData(state, entityId, rest);
  }
  return writeStealArcanaEntityData(state, entityId, { ...dndData, stolenArcana: active });
}

/** Finds an active stolen spell or power matching `spellOrPowerId`. */
export function findStolenArcanaEntryForSpellOrPower(
  dndData: DnD35EntityData,
  spellOrPowerId: string,
  currentTurn: number,
  requiredKind: 'spell' | 'power'
): DnD35StolenArcanaEntry | undefined {
  return (dndData.stolenArcana ?? []).find(
    (e) => e.kind === requiredKind && e.spellOrPowerId === spellOrPowerId && e.expiresAtTurn > currentTurn
  );
}

/** Consumes a stored stolen arcana entry after casting or manifesting it. */
export function consumeStolenArcanaEntry(state: GameState, entityId: EntityId, entryId: string): GameState {
  const dndData = readStealArcanaEntityData(state, entityId);
  if (!dndData?.stolenArcana) return state;
  const next = dndData.stolenArcana.filter((e) => e.id !== entryId);
  if (next.length === 0) {
    const { stolenArcana: _cleared, ...rest } = dndData;
    return writeStealArcanaEntityData(state, entityId, rest);
  }
  return writeStealArcanaEntityData(state, entityId, { ...dndData, stolenArcana: next });
}
