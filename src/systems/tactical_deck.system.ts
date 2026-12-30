/**
 * @file Universal Tier 1 Console Tactical Deck System (`TacticalDeckComponent`).
 * Provides serializable `known / readied / granted / withheld / expended` card/maneuver hand tracking
 * with pluggable refresh policies (`random_draw_auto_refresh`, `full_recovery_swift_attack`,
 * `single_recovery_full_round`, `encounter_once`).
 */

import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { rng } from '../core/rng.ts';
import {
  ComponentType,
  type TacticalDeckComponent,
  type TacticalDeckRefreshPolicy,
  type TacticalDeckState
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';

function shuffleIds(ids: ReadonlyArray<string>): string[] {
  const arr = [...ids];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng.getUniform() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Deals an initial hand of `initialGrantedCount` cards (or all cards for action-recovery / `encounter_once` decks)
 * from a deck's `readiedIds` into `grantedIds` and `withheldIds`.
 *
 * @param deck Input `TacticalDeckState`.
 * @returns Newly dealt `TacticalDeckState` with cleared `expendedIds` and `initializedForEncounter: true`.
 */
export function initializeEncounterDeck(deck: TacticalDeckState): TacticalDeckState {
  const uniqueReadied = Array.from(new Set(deck.readiedIds));
  if (deck.refreshPolicy !== 'random_draw_auto_refresh') {
    return {
      ...deck,
      readiedIds: uniqueReadied,
      grantedIds: uniqueReadied,
      withheldIds: [],
      expendedIds: [],
      initializedForEncounter: true
    };
  }
  const shuffled = shuffleIds(uniqueReadied);
  const drawCount = Math.max(0, Math.min(shuffled.length, deck.initialGrantedCount));
  return {
    ...deck,
    readiedIds: uniqueReadied,
    grantedIds: shuffled.slice(0, drawCount),
    withheldIds: shuffled.slice(drawCount),
    expendedIds: [],
    initializedForEncounter: true
  };
}

/**
 * Initializes any uninitialized decks on `entityId` at encounter/turn start.
 *
 * @param state Current `GameState`.
 * @param entityId Target actor `EntityId`.
 * @returns Updated `GameState`.
 */
export function ensureActorDecksInitialized(state: GameState, entityId: EntityId): GameState {
  const comp = getComponent(state, entityId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  if (!comp) return state;

  let changed = false;
  const nextDecks: Record<string, TacticalDeckState> = {};
  for (const [deckId, deck] of Object.entries(comp.decks)) {
    if (!deck.initializedForEncounter) {
      nextDecks[deckId] = initializeEncounterDeck(deck);
      changed = true;
    } else {
      nextDecks[deckId] = deck;
    }
  }
  if (!changed) return state;
  return addComponent(state, entityId, { ...comp, decks: nextDecks });
}

/**
 * Expends `cardId` from `deckId`, moving it from `grantedIds` to `expendedIds`.
 *
 * @param state Current `GameState`.
 * @param entityId Target actor `EntityId`.
 * @param deckId Target deck key.
 * @param cardId Card identifier to expend.
 * @returns Updated `GameState` and `expended` boolean (`false` if card was not currently granted).
 */
export function expendTacticalDeckCard(
  state: GameState,
  entityId: EntityId,
  deckId: string,
  cardId: string
): { readonly state: GameState; readonly expended: boolean } {
  const comp = getComponent(state, entityId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const deck = comp?.decks[deckId];
  if (!comp || !deck || !deck.grantedIds.includes(cardId)) {
    return { state, expended: false };
  }

  const nextDeck: TacticalDeckState = {
    ...deck,
    grantedIds: deck.grantedIds.filter((id) => id !== cardId),
    expendedIds: deck.expendedIds.includes(cardId) ? deck.expendedIds : [...deck.expendedIds, cardId]
  };
  return {
    state: addComponent(state, entityId, {
      ...comp,
      decks: { ...comp.decks, [deckId]: nextDeck }
    }),
    expended: true
  };
}

/**
 * Advances all `random_draw_auto_refresh` decks on `entityId` at the end of its turn:
 * - If `withheldIds` is non-empty, moves 1 randomly selected withheld card into `grantedIds`.
 * - If `withheldIds` is empty, recovers all expended/remaining readied cards and deals a fresh `initialGrantedCount` hand.
 *
 * @param state Current `GameState`.
 * @param entityId Actor ending its turn.
 * @returns Updated `GameState`.
 */
export function advanceTacticalDecksAtTurnEnd(state: GameState, entityId: EntityId): GameState {
  const comp = getComponent(state, entityId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  if (!comp) return state;

  let changed = false;
  const nextDecks: Record<string, TacticalDeckState> = {};

  for (const [deckId, rawDeck] of Object.entries(comp.decks)) {
    if (rawDeck.refreshPolicy !== 'random_draw_auto_refresh' || rawDeck.readiedIds.length === 0) {
      nextDecks[deckId] = rawDeck;
      continue;
    }
    const deck = rawDeck.initializedForEncounter ? rawDeck : initializeEncounterDeck(rawDeck);
    if (deck.withheldIds.length > 0) {
      const pickIdx = Math.floor(rng.getUniform() * deck.withheldIds.length);
      const picked = deck.withheldIds[pickIdx]!;
      nextDecks[deckId] = {
        ...deck,
        grantedIds: [...deck.grantedIds, picked],
        withheldIds: deck.withheldIds.filter((_, idx) => idx !== pickIdx)
      };
      changed = true;
    } else {
      nextDecks[deckId] = initializeEncounterDeck(deck);
      changed = true;
    }
  }

  if (!changed) return state;
  return addComponent(state, entityId, { ...comp, decks: nextDecks });
}

/**
 * Resets/recovers all decks matching `policyFilter` (or all decks when omitted) on `entityId`
 * (e.g., at encounter end, rest, or explicit action-based recovery).
 *
 * @param state Current `GameState`.
 * @param entityId Target actor `EntityId`.
 * @param policyFilter Optional refresh policy filter.
 * @returns Updated `GameState`.
 */
export function recoverActorTacticalDecks(
  state: GameState,
  entityId: EntityId,
  policyFilter?: TacticalDeckRefreshPolicy
): GameState {
  const comp = getComponent(state, entityId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  if (!comp) return state;

  let changed = false;
  const nextDecks: Record<string, TacticalDeckState> = {};
  for (const [deckId, deck] of Object.entries(comp.decks)) {
    if (policyFilter !== undefined && deck.refreshPolicy !== policyFilter) {
      nextDecks[deckId] = deck;
      continue;
    }
    nextDecks[deckId] = initializeEncounterDeck(deck);
    changed = true;
  }

  if (!changed) return state;
  return addComponent(state, entityId, { ...comp, decks: nextDecks });
}

/**
 * Recovers a single previously expended card back into `grantedIds` for `deckId` on `entityId`.
 *
 * @param state Current `GameState`.
 * @param entityId Target actor `EntityId`.
 * @param deckId Target deck key.
 * @param cardId Expended card identifier to recover.
 * @returns Updated `GameState` and `recovered` boolean (`false` if card was not in `expendedIds`).
 */
export function recoverSingleTacticalDeckCard(
  state: GameState,
  entityId: EntityId,
  deckId: string,
  cardId: string
): { readonly state: GameState; readonly recovered: boolean } {
  const comp = getComponent(state, entityId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const deck = comp?.decks[deckId];
  if (!comp || !deck || !deck.expendedIds.includes(cardId)) {
    return { state, recovered: false };
  }

  const nextDeck: TacticalDeckState = {
    ...deck,
    expendedIds: deck.expendedIds.filter((id) => id !== cardId),
    grantedIds: deck.grantedIds.includes(cardId) ? deck.grantedIds : [...deck.grantedIds, cardId]
  };
  return {
    state: addComponent(state, entityId, {
      ...comp,
      decks: { ...comp.decks, [deckId]: nextDeck }
    }),
    recovered: true
  };
}
