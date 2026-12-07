import { type EntityId, type GameState, UIMode } from '../../types/game-state.types.ts';
import { isAction, getCommandBindings, getDebugModeEnabled, type ActionType } from '../settings.ts';
import { queuePlayerIntent, setGameState } from '../game-loop.ts';
import { commandRegistry, matchesChord, parseLegacyKeyString } from './command_registry.ts';
import { createApplyAction } from '../../actions/interaction.actions.ts';
import {
  createToggleAutomapAction,
  createToggleCartridgeModalAction,
  createToggleDebugAction,
  createToggleDossierAction,
  createToggleFactionsAction,
  createToggleHomesteadAction,
  createToggleInvestigationAction,
  createToggleLedgerAction,
  createToggleLegendsAction,
  createToggleQuestsAction,
  createToggleSettingsAction
} from '../../actions/core.actions.ts';
import { getActiveCartridgeUI } from '../../rendering/ui/cartridge_ui_registry.ts';
import { resolveDialogueTree } from '../../systems/dialogue.system.ts';
import { evaluateActorDialogueComprehension } from '../../systems/language.system.ts';
import { evaluateCondition } from '../../systems/trigger.system.ts';
import { GameEventType, type DialogueSelectedEvent } from '../../types/events.types.ts';
import { IntentType } from '../../types/intents/intent.enum.ts';
import type { Intent } from '../../types/intents/intent.union.ts';
import { handleInventoryKey } from './inventory_input.ts';

/**
 * Declarative binding for a modal overlay: the intent that toggles it open/closed
 * and the optional in-game shortcut key that also closes it.
 */
interface ModalBinding {
  readonly mode: UIMode;
  readonly buildToggleIntent: (playerEntityId: EntityId) => Intent;
  readonly shortcut?: ActionType;
  readonly commandId?: string;
}

/** Max digit shortcut key index supported in modal dialogue option selection (`1`-`9`). */
const MAX_NUMERIC_DIALOGUE_SHORTCUT = 9;

/**
 * All modal overlays that intercept input while open.
 *
 * `Inventory`, `VerbMenu`, `Dialogue`, `Trade`, and `Services` are handled by dedicated branches below.
 */
const MODAL_BINDINGS: ReadonlyArray<ModalBinding> = [
  { mode: UIMode.Debug, buildToggleIntent: createToggleDebugAction, commandId: 'panel.debug' },
  { mode: UIMode.Settings, buildToggleIntent: createToggleSettingsAction },
  { mode: UIMode.Factions, buildToggleIntent: createToggleFactionsAction, shortcut: 'factions' },
  { mode: UIMode.Quests, buildToggleIntent: createToggleQuestsAction, shortcut: 'quests' },
  { mode: UIMode.Investigation, buildToggleIntent: createToggleInvestigationAction, shortcut: 'investigation' },
  { mode: UIMode.Dossier, buildToggleIntent: createToggleDossierAction, shortcut: 'dossier' },
  { mode: UIMode.Ledger, buildToggleIntent: createToggleLedgerAction, shortcut: 'ledger' },
  { mode: UIMode.Legends, buildToggleIntent: createToggleLegendsAction, commandId: 'panel.legends' },
  {
    mode: UIMode.Automap,
    buildToggleIntent: createToggleAutomapAction,
    shortcut: 'automap',
    commandId: 'panel.automap'
  },
  {
    mode: UIMode.Homestead,
    buildToggleIntent: createToggleHomesteadAction,
    commandId: 'panel.homestead'
  }
];

function matchesModalBinding(event: KeyboardEvent, candidate: ModalBinding): boolean {
  if (candidate.commandId !== undefined) {
    const cmdDef = commandRegistry.getCommand(candidate.commandId);
    if (cmdDef?.requiresDebugMode === true && !getDebugModeEnabled()) {
      return false;
    }
  }
  if (candidate.shortcut !== undefined && isAction(event, candidate.shortcut)) return true;
  if (candidate.commandId !== undefined) {
    const chords = commandRegistry.getEffectiveBindings(candidate.commandId, getCommandBindings());
    return chords.some((chord) => matchesChord(event, chord));
  }
  return false;
}

/**
 * Reports whether a UI mode is a modal overlay that captures all keyboard input.
 *
 * @param mode The UIMode to test.
 * @returns True when the mode is a modal overlay.
 */
export function isModalUIMode(mode: UIMode): boolean {
  if (
    mode === UIMode.Inventory ||
    mode === UIMode.VerbMenu ||
    mode === UIMode.CartridgeModal ||
    mode === UIMode.Dialogue ||
    mode === UIMode.Trade ||
    mode === UIMode.Services
  ) {
    return true;
  }
  return MODAL_BINDINGS.some((binding) => binding.mode === mode);
}

/**
 * Handles a keypress while a modal overlay is open. Modal overlays consume all
 * input, so the caller must not process anything else for this event.
 *
 * @param event The originating KeyboardEvent.
 * @param state The current GameState.
 * @param playerEntityId The player's EntityId.
 */
export function handleModalKey(event: KeyboardEvent, state: GameState, playerEntityId: EntityId): void {
  if (state.uiMode === UIMode.VerbMenu) {
    handleVerbMenuKey(event, state, playerEntityId);
    return;
  }

  if (state.uiMode === UIMode.Inventory) {
    handleInventoryKey(event, state, playerEntityId);
    return;
  }

  if (state.uiMode === UIMode.Dialogue) {
    handleDialogueKey(event, state, playerEntityId);
    return;
  }

  if (state.uiMode === UIMode.Trade) {
    if (event.key === 'Escape') {
      event.preventDefault();
      queuePlayerIntent({
        type: IntentType.CloseTrade,
        entityId: playerEntityId,
        isImmediate: true
      });
    }
    return;
  }

  if (state.uiMode === UIMode.Services) {
    if (event.key === 'Escape') {
      event.preventDefault();
      setGameState({ ...state, uiMode: UIMode.Game, activeTrade: undefined, activeService: undefined });
    }
    return;
  }

  if (state.uiMode === UIMode.CartridgeModal) {
    const activeModalId = state.activeCartridgeModalId;
    const cartridgeUI = getActiveCartridgeUI(state);
    const descriptor = activeModalId ? cartridgeUI?.modals[activeModalId] : undefined;

    if (event.key === 'Escape') {
      if (descriptor?.allowEscapeClose !== false && activeModalId) {
        event.preventDefault();
        queuePlayerIntent(createToggleCartridgeModalAction(playerEntityId, activeModalId));
      }
      return;
    }

    const handlesInventoryHotkeys = descriptor?.handlesInventoryHotkeys === true;

    if (handlesInventoryHotkeys) {
      const isLetterKey = event.key.length === 1 && /^[a-z]$/i.test(event.key) && !event.ctrlKey && !event.metaKey;
      if (isLetterKey) {
        handleInventoryKey(event, state, playerEntityId);
        return;
      }
    }

    const hasSystemModifierKey = event.altKey || event.ctrlKey || event.metaKey;
    if (!hasSystemModifierKey && cartridgeUI?.dockCommands) {
      const overrides = getCommandBindings();
      const match = cartridgeUI.dockCommands.find((cmd) => {
        const cmdId = cmd.commandId ?? cmd.id;
        const registeredChords = commandRegistry.getEffectiveBindings(cmdId, overrides);
        if (registeredChords.length > 0) {
          return registeredChords.some((chord) => matchesChord(event, chord));
        }
        return matchesChord(event, parseLegacyKeyString(cmd.defaultKey));
      });
      if (match) {
        if (match.modalId !== activeModalId && match.isAvailable && !match.isAvailable(state, playerEntityId)) {
          return;
        }
        event.preventDefault();
        if (match.onTrigger) {
          match.onTrigger(state, playerEntityId);
        } else if (match.modalId !== undefined) {
          queuePlayerIntent(createToggleCartridgeModalAction(playerEntityId, match.modalId));
        }
        return;
      }
    }

    const nestedBinding = MODAL_BINDINGS.find((candidate) => matchesModalBinding(event, candidate));
    if (nestedBinding !== undefined) {
      event.preventDefault();
      queuePlayerIntent(nestedBinding.buildToggleIntent(playerEntityId));
      return;
    }

    if (handlesInventoryHotkeys) {
      handleInventoryKey(event, state, playerEntityId);
    }
    return;
  }

  const binding = MODAL_BINDINGS.find((candidate) => candidate.mode === state.uiMode);
  if (binding === undefined) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    queuePlayerIntent(binding.buildToggleIntent(playerEntityId));
    return;
  }

  // Another modal's shortcut opens it on top of the current one, enabling true
  // LIFO nesting (e.g. Dossier opened from the Investigation board).
  const nestedBinding = MODAL_BINDINGS.find((candidate) => matchesModalBinding(event, candidate));
  if (nestedBinding === undefined) return;

  event.preventDefault();
  queuePlayerIntent(nestedBinding.buildToggleIntent(playerEntityId));
}

/**
 * Handles keyboard input inside an active Dialogue overlay:
 * Escape closes dialogue cleanly, and digit keys `1`-`9` trigger visible dialogue options.
 */
function handleDialogueKey(event: KeyboardEvent, state: GameState, playerEntityId: EntityId): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    queuePlayerIntent({
      type: IntentType.CloseDialogue,
      entityId: playerEntityId,
      isImmediate: true
    });
    return;
  }

  if (!state.activeDialogue || event.key.length !== 1) return;

  const numericSelection = Number.parseInt(event.key, 10);
  if (!Number.isInteger(numericSelection) || numericSelection < 1 || numericSelection > MAX_NUMERIC_DIALOGUE_SHORTCUT) {
    return;
  }

  const { treeId, currentNodeId, npcEntityId } = state.activeDialogue;
  const tree = resolveDialogueTree(state, treeId, npcEntityId);
  const node = tree?.nodes[currentNodeId];
  if (!node) return;

  const comprehension = evaluateActorDialogueComprehension(
    state,
    playerEntityId,
    npcEntityId,
    node.languageId,
    tree?.languageId,
    treeId
  );

  const visibleOptions = node.options.filter((option) => {
    if (!option.conditions || option.conditions.length === 0) return true;
    const evalEvent: DialogueSelectedEvent = {
      type: GameEventType.DialogueSelected,
      dialogueId: treeId,
      optionId: option.id
    };
    return option.conditions.every((cond) =>
      evaluateCondition(state, evalEvent, { ...cond, _npcEntityId: npcEntityId, _playerEntityId: playerEntityId })
    );
  });

  const selectedOption = visibleOptions[numericSelection - 1];
  if (!selectedOption) return;
  if (selectedOption.nonVerbal !== true && (!comprehension.understood || !comprehension.canSpeakBack)) {
    return;
  }

  event.preventDefault();
  queuePlayerIntent({
    type: IntentType.SelectDialogueOption,
    entityId: playerEntityId,
    optionId: selectedOption.id,
    isImmediate: true
  });
}

/**
 * Handles the contextual verb menu: numeric selection, Enter for the first verb, Escape to cancel.
 *
 * @param event The originating KeyboardEvent.
 * @param state The current GameState.
 * @param playerEntityId The player's EntityId.
 */
function handleVerbMenuKey(event: KeyboardEvent, state: GameState, playerEntityId: EntityId): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    // Targeting mode intentionally survives cancellation.
    setGameState({ ...state, uiMode: UIMode.Game, verbMenu: undefined });
    return;
  }

  const menu = state.verbMenu;
  if (menu === undefined) return;

  const { availableVerbs, target, toolEntityId } = menu;

  const numericSelection = parseInt(event.key, 10);
  if (!isNaN(numericSelection) && numericSelection > 0 && numericSelection <= availableVerbs.length) {
    const verb = availableVerbs[numericSelection - 1];
    if (verb !== undefined) {
      event.preventDefault();
      setGameState({ ...state, uiMode: UIMode.Game, verbMenu: undefined });
      queuePlayerIntent(createApplyAction(playerEntityId, verb, target, toolEntityId));
      return;
    }
  }

  if (event.key !== 'Enter' || availableVerbs.length === 0) return;

  const firstVerb = availableVerbs[0];
  if (firstVerb === undefined) return;

  event.preventDefault();
  setGameState({ ...state, uiMode: UIMode.Game, verbMenu: undefined });
  queuePlayerIntent(createApplyAction(playerEntityId, firstVerb, target, toolEntityId));
}
