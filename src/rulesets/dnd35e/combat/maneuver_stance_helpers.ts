/**
 * @file Acyclic leaf SPOC for resolving active D&D 3.5e Martial Stances (`martial_stance` group),
 * enforcing `[Su]` Antimagic suppression, and supporting concurrent multi-stance modes
 * (Warblade *Stance Mastery*, Master of Nine *Dual Stance*).
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveActiveStancesInGroup, toggleConsoleStanceGroup } from '../../../systems/stance.system.ts';
import {
  ComponentType,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35ManeuverDefinition, DnD35RuleOverrideEntry } from '../types/dnd35e_system.types.ts';

/** Minimal maneuver registry slice required for active stance resolution (avoids unnecessary imports). */
export interface MartialStanceRegistryContainer {
  readonly maneuvers?: Readonly<Record<string, DnD35ManeuverDefinition>> | undefined;
}

/** Resolved Martial Stance slot capacity and distinct-discipline constraint. */
export interface MartialStanceCapacitySummary {
  readonly totalMaxStances: number;
  readonly permanentMaxStances: number;
  readonly requireDistinctDisciplines: boolean;
}

/**
 * Pure leaf SPOC computing how many concurrent Martial Stances an actor may hold (`totalMaxStances`),
 * permanent capacity excluding temporary `dual_stance_active` buffs (`permanentMaxStances`), and whether
 * temporary dual-stance distinct-discipline constraints apply (Trap 3).
 *
 * @param statModifiers Actor's active `StatModifier` list.
 * @param ruleOverrides Actor's active `DnD35RuleOverrideEntry` list.
 * @param selfTags Actor's active semantic self-tags.
 * @returns Capacity and distinct-discipline rules.
 */
export function resolveMartialStanceCapacity(
  statModifiers: ReadonlyArray<StatModifier> = [],
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry> = [],
  selfTags: ReadonlyArray<string> = []
): MartialStanceCapacitySummary {
  const maxStanceMods = statModifiers.filter(
    (m) => m.targetStat === DND35E_MANEUVER_KEY.MaxConcurrentMartialStancesStat
  );
  const totalBonus =
    maxStanceMods.length > 0 ? resolveTypedModifiersWithBreakdown(maxStanceMods, { selfTags }).total : 0;
  const permanentMods = maxStanceMods.filter(
    (m) => !(m.sourcePath ?? '').includes(DND35E_MANEUVER_KEY.StatusDualStanceActive)
  );
  const permanentBonus =
    permanentMods.length > 0 ? resolveTypedModifiersWithBreakdown(permanentMods, { selfTags }).total : 0;
  const requireDistinctDisciplines = ruleOverrides.some(
    (r) => r.ruleKey === DND35E_MANEUVER_KEY.RuleDualStanceRequireDistinctDisciplines && r.value === true
  );
  return {
    totalMaxStances: 1 + Math.max(0, Math.floor(totalBonus)),
    permanentMaxStances: 1 + Math.max(0, Math.floor(permanentBonus)),
    requireDistinctDisciplines
  };
}

/**
 * Validates whether adding/switching to `targetStance` respects `Dual Stance` distinct-discipline rules
 * when operating inside a temporary second stance slot (without blocking permanent *Stance Mastery*).
 *
 * @param doctrine Actor's current `TacticalDoctrineComponent`.
 * @param targetStance Candidate Martial Stance definition.
 * @param capacity Resolved stance capacity summary.
 * @param sysContent Maneuver registry slice.
 * @returns Validation result (`{ allowed: true }` or `{ allowed: false, reason }`).
 */
export function validateMartialStanceDistinctDiscipline(
  doctrine: TacticalDoctrineComponent | undefined,
  targetStance: DnD35ManeuverDefinition,
  capacity: MartialStanceCapacitySummary,
  sysContent: MartialStanceRegistryContainer | null | undefined
): { readonly allowed: true } | { readonly allowed: false; readonly reason: string } {
  const activeIds = resolveActiveStancesInGroup(doctrine, DND35E_MANEUVER_KEY.StanceGroupMartial);
  if (
    activeIds.includes(targetStance.id) ||
    capacity.totalMaxStances <= 1 ||
    !capacity.requireDistinctDisciplines ||
    activeIds.length < capacity.permanentMaxStances
  ) {
    return { allowed: true };
  }
  const keepCount = Math.max(0, capacity.totalMaxStances - 1);
  const keptPriorIds = keepCount > 0 ? activeIds.slice(Math.max(0, activeIds.length - keepCount)) : [];
  for (const priorId of keptPriorIds) {
    const priorDef = sysContent?.maneuvers?.[priorId];
    if (priorDef && priorDef.discipline === targetStance.discipline) {
      return {
        allowed: false,
        reason: `Dual Stance cannot maintain two stances from the same discipline (${priorDef.name} and ${targetStance.name} are both ${targetStance.discipline.replace(/_/g, ' ')}).`
      };
    }
  }
  return { allowed: true };
}

/**
 * Pure doctrine-level resolver returning all active `stance` definitions in `martial_stance`,
 * suppressing `[Su]` stances when `inAntimagicField` is true.
 *
 * @param doctrine Actor's `TacticalDoctrineComponent` (or undefined).
 * @param sysContent Registry container holding `maneuvers`.
 * @param inAntimagicField Whether the actor is inside an Antimagic Field / cone.
 * @returns Array of currently active, non-suppressed Martial Stance definitions.
 */
export function resolveActiveMartialStancesFromDoctrine(
  doctrine: TacticalDoctrineComponent | undefined,
  sysContent: MartialStanceRegistryContainer | null | undefined,
  inAntimagicField = false
): ReadonlyArray<DnD35ManeuverDefinition> {
  const maneuvers = sysContent?.maneuvers;
  if (!maneuvers) return [];
  const activeIds = resolveActiveStancesInGroup(doctrine, DND35E_MANEUVER_KEY.StanceGroupMartial);
  if (activeIds.length === 0) return [];
  const results: DnD35ManeuverDefinition[] = [];
  for (const stanceId of activeIds) {
    const def = maneuvers[stanceId];
    if (!def || def.maneuverType !== 'stance') continue;
    if (inAntimagicField && isOriginSuppressedByAntimagic(def.classification)) continue;
    results.push(def);
  }
  return results;
}

/**
 * Resolves all currently active Martial Stance definitions (`activeStanceGroups['martial_stance']`)
 * for `actorId`, enforcing `[Su]` Antimagic Field suppression.
 *
 * @param state Current read-only GameState.
 * @param actorId Subject actor entity ID.
 * @param sysContent Registry container holding `maneuvers`.
 * @param inAntimagicOverride Optional precomputed antimagic flag to avoid redundant field checks.
 * @returns Array of active, non-suppressed Martial Stance definitions.
 */
export function resolveActiveMartialStanceDefinitions(
  state: Readonly<GameState>,
  actorId: EntityId,
  sysContent: MartialStanceRegistryContainer | null | undefined,
  inAntimagicOverride?: boolean
): ReadonlyArray<DnD35ManeuverDefinition> {
  if (!sysContent?.maneuvers) return [];
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const activeIds = resolveActiveStancesInGroup(doctrine, DND35E_MANEUVER_KEY.StanceGroupMartial);
  if (activeIds.length === 0) return [];
  const inAntimagic = inAntimagicOverride ?? isEntityInAntimagicZone(state, actorId);
  return resolveActiveMartialStancesFromDoctrine(doctrine, sysContent, inAntimagic);
}

/**
 * Exits an active Martial Stance (`martial_stance` group) by ID and clears any
 * stance-scoped lethal-save attempt counter stored on `DnD35EntityData`.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor whose stance is ending.
 * @param stanceId Maneuver ID of the stance to deactivate.
 * @returns Updated GameState with the stance removed if it was active.
 */
export function deactivateMartialStanceById(state: GameState, actorId: EntityId, stanceId: string): GameState {
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const activeIds = resolveActiveStancesInGroup(doctrine, DND35E_MANEUVER_KEY.StanceGroupMartial);
  if (!activeIds.includes(stanceId)) {
    return state;
  }
  return addComponent(
    state,
    actorId,
    toggleConsoleStanceGroup(doctrine, DND35E_MANEUVER_KEY.StanceGroupMartial, stanceId, true)
  );
}

/** Filter criteria for expending a readied/granted maneuver from an actor's Tactical Deck as feature fuel. */
export interface TacticalDeckExpendFilter {
  readonly disciplines?: ReadonlyArray<string> | undefined;
  readonly maneuverTypes?: ReadonlyArray<DnD35ManeuverDefinition['maneuverType']> | undefined;
  readonly preferredManeuverId?: string | undefined;
}

/**
 * Validates and expends a single available (granted for random-draw decks, otherwise readied) maneuver
 * matching `filter` from the actor's `TacticalDeckComponent` without mutating caller arrays.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor expending a maneuver.
 * @param filter Optional discipline/type/ID filter.
 * @param sysContent Maneuver registry slice.
 * @returns Success payload with updated state and expended maneuver, or failure reason.
 */
export function expendTacticalDeckManeuverByFilter(
  state: GameState,
  actorId: EntityId,
  filter: TacticalDeckExpendFilter,
  sysContent: MartialStanceRegistryContainer | null | undefined
):
  | { readonly success: true; readonly state: GameState; readonly maneuver: DnD35ManeuverDefinition }
  | { readonly success: false; readonly reason: string } {
  const deckComp = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  if (!deckComp) {
    return { success: false, reason: 'No active martial maneuver deck available to expend.' };
  }
  const maneuvers = sysContent?.maneuvers;
  if (!maneuvers) {
    return { success: false, reason: 'Maneuver registry unavailable.' };
  }

  for (const [deckId, deck] of Object.entries(deckComp.decks)) {
    const expendedSet = new Set(deck.expendedIds);
    const pool = deck.refreshPolicy === 'random_draw_auto_refresh' ? deck.grantedIds : deck.readiedIds;
    const candidates = pool.filter((mId) => !expendedSet.has(mId));

    const matchCandidate = (mId: string): DnD35ManeuverDefinition | undefined => {
      const mDef = maneuvers[mId];
      if (!mDef || mDef.maneuverType === 'stance') return undefined;
      if (filter.disciplines && filter.disciplines.length > 0 && !filter.disciplines.includes(mDef.discipline)) {
        return undefined;
      }
      if (
        filter.maneuverTypes &&
        filter.maneuverTypes.length > 0 &&
        !filter.maneuverTypes.includes(mDef.maneuverType)
      ) {
        return undefined;
      }
      return mDef;
    };

    let chosen: DnD35ManeuverDefinition | undefined;
    if (filter.preferredManeuverId && candidates.includes(filter.preferredManeuverId)) {
      chosen = matchCandidate(filter.preferredManeuverId);
    }
    if (!chosen) {
      for (const mId of candidates) {
        const candidateDef = matchCandidate(mId);
        if (candidateDef) {
          chosen = candidateDef;
          break;
        }
      }
    }
    if (!chosen) continue;

    const nextDeck = {
      ...deck,
      grantedIds:
        deck.refreshPolicy === 'random_draw_auto_refresh'
          ? deck.grantedIds.filter((id) => id !== chosen.id)
          : deck.grantedIds,
      expendedIds: [...deck.expendedIds, chosen.id]
    };
    const nextState = addComponent(state, actorId, {
      ...deckComp,
      decks: {
        ...deckComp.decks,
        [deckId]: nextDeck
      }
    });
    return { success: true, state: nextState, maneuver: chosen };
  }

  return { success: false, reason: 'No qualifying readied or granted maneuver available to expend.' };
}
