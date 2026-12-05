/**
 * @file Pure D&D 3.5e Vancian Spellbook Preparation & Slot Reducers.
 * Manages structured slot preparation, open-slot 15-minute memorization, and slot clearing
 * atop Tier 1 Console rest safety & bulk time progression primitives.
 */

import { addComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { evaluateActorRestSafety } from '../../../systems/rest.system.ts';
import { advanceWorldTimeBulk } from '../../../systems/world_time_skip.ts';
import { ComponentType, type RulesetDataComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ClassSpellbookState, DnD35PreparedSlotEntry } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { OPEN_SLOT_PREPARATION_ROUNDS, prepareOpenDnD35Slot } from './aoe_rest.ts';
import { computeClassLevelSlotSummaries, reconcilePreparedSlots } from './spellbook_slots.ts';

function resolveSpellDisplayName(state: GameState, spellId: string): string {
  const sys = getDnD35SystemContent(state.campaign);
  return sys?.spells?.[spellId]?.name ?? spellId.replace(/_/g, ' ');
}

function ensureHydratedClassSlots(
  state: GameState,
  playerId: EntityId,
  book: DnD35ClassSpellbookState
): ReadonlyArray<DnD35PreparedSlotEntry> {
  if (book.preparedSlots && book.preparedSlots.length > 0) {
    return book.preparedSlots;
  }
  const dndData = getDnD35EntityData(state, playerId);
  const sys = getDnD35SystemContent(state.campaign);
  const summaries = computeClassLevelSlotSummaries(book, dndData, dndData.abilityScores, sys ?? undefined);
  return reconcilePreparedSlots(book, summaries, sys?.spells);
}

function persistUpdatedSpellbookSlots(
  state: GameState,
  playerId: EntityId,
  dndData: ReturnType<typeof getDnD35EntityData>,
  classId: string,
  book: DnD35ClassSpellbookState,
  currentSlots: ReadonlyArray<DnD35PreparedSlotEntry>
): GameState {
  const preparedSpellIds = currentSlots
    .filter((s) => s.preparedSpellId !== undefined && !s.expended)
    .map((s) => s.preparedSpellId!);
  const updatedBook = { ...book, preparedSlots: currentSlots, preparedSpellIds };
  const updatedBooks = { ...(dndData.spellbooksByClass ?? {}), [classId]: updatedBook };
  return addComponent(state, playerId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: { ...dndData, spellbooksByClass: updatedBooks }
  } as RulesetDataComponent);
}

/**
 * Programmatically seeds an available spell slot (seeder-only helper for NPC casters or live test setup)
 * without requiring out-of-combat rest checks or advancing the world clock, while keeping
 * `preparedSlots` and `preparedSpellIds` synchronized via {@link persistUpdatedSpellbookSlots}.
 *
 * WARNING: By default (`allowOverflowSlot !== false`), if no open legal slot exists at `spellLevel`,
 * an overflow hydrated slot beyond daily limits is appended for deterministic test/NPC seeding.
 * Live gameplay memorization MUST use {@link prepareSpellIntoSlot} or {@link prepareSpellIntoSpecificSlot},
 * or pass `{ allowOverflowSlot: false }` to skip preparation when legal slots are exhausted.
 */
export function hydratePreparedSpellSlot(
  state: GameState,
  actorId: EntityId,
  classId: string,
  spellId: string,
  spellLevel: number,
  options?: {
    readonly isDomainSlot?: boolean | undefined;
    readonly allowOverflowSlot?: boolean | undefined;
  }
): GameState {
  const dndData = getDnD35EntityData(state, actorId);
  const book = (dndData.spellbooksByClass ?? {})[classId];
  if (!book) {
    throw new Error(`Missing spellbook "${classId}" on actor #${actorId}`);
  }

  const hydrated = [...ensureHydratedClassSlots(state, actorId, book)];
  const wantsDomain = options?.isDomainSlot === true;
  const openIdx = hydrated.findIndex(
    (s) =>
      s.spellLevel === spellLevel &&
      !s.expended &&
      !s.preparedSpellId &&
      (wantsDomain ? s.slotKind === 'domain' : s.slotKind !== 'domain')
  );
  if (openIdx >= 0) {
    const target = hydrated[openIdx]!;
    const prep = prepareOpenDnD35Slot(target, spellId, spellLevel, false);
    if (prep.success) {
      hydrated[openIdx] = prep.entry;
      return persistUpdatedSpellbookSlots(state, actorId, dndData, classId, book, hydrated);
    }
  }

  if (options?.allowOverflowSlot === false) {
    return state;
  }

  const fallbackIdx = hydrated.length;
  const fallbackSlot: DnD35PreparedSlotEntry = {
    slotId: `${classId}_L${spellLevel}_${wantsDomain ? 'D' : 'G'}_hydrated_${fallbackIdx}`,
    spellLevel,
    slotKind: wantsDomain ? 'domain' : 'general',
    preparedSpellId: spellId,
    expended: false
  };
  return persistUpdatedSpellbookSlots(state, actorId, dndData, classId, book, [...hydrated, fallbackSlot]);
}

/**
 * Prepares a spell into a specific slot ID. Memorizing into an open slot requires safe surroundings
 * and advances world time by 15 minutes (`OPEN_SLOT_PREPARATION_ROUNDS = 150` rounds).
 */
export function prepareSpellIntoSpecificSlot(
  state: GameState,
  playerId: EntityId,
  classId: string,
  slotId: string,
  spellId: string
): GameState {
  const safety = evaluateActorRestSafety(state, playerId);
  if (!safety.safe) {
    return addMessage(state, safety.reason ?? 'Cannot prepare spells right now.', MessageLogCategory.System);
  }

  const dndData = getDnD35EntityData(state, playerId);
  const book = (dndData.spellbooksByClass ?? {})[classId];
  if (!book) return state;

  const initialSlots = [...ensureHydratedClassSlots(state, playerId, book)];
  const slotIdx = initialSlots.findIndex((s) => s.slotId === slotId);
  if (slotIdx === -1) return state;

  const oldSlot = initialSlots[slotIdx]!;
  if (oldSlot.expended) {
    return addMessage(
      state,
      'Cannot prepare into an expended spell slot before resting for 8 hours.',
      MessageLogCategory.System
    );
  }

  const spellDisplayName = resolveSpellDisplayName(state, spellId);
  const isOpenSlot = oldSlot.preparedSpellId === undefined;

  if (isOpenSlot) {
    const bulkRes = advanceWorldTimeBulk(state, OPEN_SLOT_PREPARATION_ROUNDS, playerId, (current) => {
      const check = evaluateActorRestSafety(current, playerId);
      return check.safe ? undefined : check.reason;
    });
    if (bulkRes.interruptedReason !== undefined) {
      return addMessage(
        bulkRes.state,
        `Spell preparation interrupted: ${bulkRes.interruptedReason}`,
        MessageLogCategory.System
      );
    }

    const postDnd = getDnD35EntityData(bulkRes.state, playerId);
    const postBook = (postDnd.spellbooksByClass ?? {})[classId];
    if (!postBook) return bulkRes.state;
    const postSlots = [...ensureHydratedClassSlots(bulkRes.state, playerId, postBook)];
    const postIdx = postSlots.findIndex((s) => s.slotId === slotId);
    if (postIdx === -1) return bulkRes.state;

    const prepRes = prepareOpenDnD35Slot(postSlots[postIdx]!, spellId, postSlots[postIdx]!.spellLevel, false);
    if (!prepRes.success) return bulkRes.state;

    postSlots[postIdx] = prepRes.entry;
    const nextState = persistUpdatedSpellbookSlots(bulkRes.state, playerId, postDnd, classId, postBook, postSlots);
    return addMessage(
      nextState,
      `Memorized ${spellDisplayName} into open slot [${slotId}] (15 min elapsed).`,
      MessageLogCategory.System
    );
  }

  const { remainingCasts: _cleared, ...cleanOldSlot } = oldSlot;
  initialSlots[slotIdx] = { ...cleanOldSlot, preparedSpellId: spellId, expended: false };
  const nextState = persistUpdatedSpellbookSlots(state, playerId, dndData, classId, book, initialSlots);

  return addMessage(nextState, `Memorized ${spellDisplayName} into slot [${slotId}]`, MessageLogCategory.System);
}

/**
 * Prepares a spell into the first available open slot of its level.
 */
export function prepareSpellIntoSlot(
  state: GameState,
  playerId: EntityId,
  classId: string,
  spellId: string,
  slotKind: 'general' | 'domain' | 'specialist' = 'general',
  spellLevel = 0
): GameState {
  const safety = evaluateActorRestSafety(state, playerId);
  if (!safety.safe) {
    return addMessage(state, safety.reason ?? 'Cannot prepare spells right now.', MessageLogCategory.System);
  }

  const dndData = getDnD35EntityData(state, playerId);
  const classBooks = dndData.spellbooksByClass ?? {};
  const book = classBooks[classId];
  if (!book) return state;

  const slots = ensureHydratedClassSlots(state, playerId, book);
  const openSlot = slots.find(
    (s) => s.spellLevel === spellLevel && s.slotKind === slotKind && !s.preparedSpellId && !s.expended
  );

  if (openSlot) {
    return prepareSpellIntoSpecificSlot(state, playerId, classId, openSlot.slotId, spellId);
  }

  if (slots.length > 0) {
    return addMessage(state, `No open Level ${spellLevel} ${slotKind} slots remaining.`, MessageLogCategory.System);
  }

  const updatedBook = { ...book, preparedSpellIds: [...book.preparedSpellIds, spellId] };
  const nextState = addComponent(state, playerId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: { ...dndData, spellbooksByClass: { ...classBooks, [classId]: updatedBook } }
  } as RulesetDataComponent);

  return addMessage(
    nextState,
    `Prepared spell: ${resolveSpellDisplayName(nextState, spellId)}`,
    MessageLogCategory.System
  );
}

/**
 * Clears the prepared spell from a specific slot when safe.
 */
export function unprepareSpecificSlot(
  state: GameState,
  playerId: EntityId,
  classId: string,
  slotId: string
): GameState {
  const safety = evaluateActorRestSafety(state, playerId);
  if (!safety.safe) {
    return addMessage(state, safety.reason ?? 'Cannot modify spell preparation right now.', MessageLogCategory.System);
  }

  const dndData = getDnD35EntityData(state, playerId);
  const book = (dndData.spellbooksByClass ?? {})[classId];
  if (!book) return state;

  const currentSlots = [...ensureHydratedClassSlots(state, playerId, book)];
  const slotIdx = currentSlots.findIndex((s) => s.slotId === slotId);
  if (slotIdx === -1) return state;

  const oldSlot = currentSlots[slotIdx]!;
  const removedId = oldSlot.preparedSpellId;
  const removedLabel = removedId !== undefined ? resolveSpellDisplayName(state, removedId) : 'empty';
  currentSlots[slotIdx] = {
    slotId: oldSlot.slotId,
    spellLevel: oldSlot.spellLevel,
    slotKind: oldSlot.slotKind,
    expended: false
  };

  const nextState = persistUpdatedSpellbookSlots(state, playerId, dndData, classId, book, currentSlots);
  return addMessage(nextState, `Unprepared slot [${slotId}] (${removedLabel})`, MessageLogCategory.System);
}

/**
 * Legacy index-based slot removal helper when safe.
 */
export function unprepareSpellSlot(
  state: GameState,
  playerId: EntityId,
  classId: string,
  slotIndex: number
): GameState {
  const safety = evaluateActorRestSafety(state, playerId);
  if (!safety.safe) {
    return addMessage(state, safety.reason ?? 'Cannot modify spell preparation right now.', MessageLogCategory.System);
  }

  const dndData = getDnD35EntityData(state, playerId);
  const classBooks = dndData.spellbooksByClass ?? {};
  const book = classBooks[classId];
  if (!book || slotIndex < 0 || slotIndex >= book.preparedSpellIds.length) return state;

  const prepared = [...book.preparedSpellIds];
  const removed = prepared.splice(slotIndex, 1);
  const updatedBook = { ...book, preparedSpellIds: prepared };
  const updatedBooks = { ...classBooks, [classId]: updatedBook };

  const updatedDndData = { ...dndData, spellbooksByClass: updatedBooks };
  const nextState = addComponent(state, playerId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: updatedDndData
  } as RulesetDataComponent);

  const removedLabel = removed[0] !== undefined ? resolveSpellDisplayName(nextState, removed[0]) : 'empty';
  return addMessage(nextState, `Unprepared spell: ${removedLabel}`, MessageLogCategory.System);
}
