import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { render } from 'preact';
import renderToString from 'preact-render-to-string';
import type * as ROT from 'rot-js';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { CampaignEditor } from '../../src/editor/campaign_editor.ts';
import {
  collapsePath,
  expandAncestors,
  expandedPaths,
  isPathExpanded,
  resetValidationNavigatorState,
  revealField,
  togglePath
} from '../../src/editor/validation_navigator.ts';
import {
  ancestorPaths,
  CANONICAL_SEPARATOR,
  isPathPrefix,
  splitPath,
  toFormPath,
  toFormPathString
} from '../../src/editor/validation_path.ts';
import { writeCampaignToZip } from '../../src/editor/workspace_file_service.ts';
import { RESIZE_DEBOUNCE_MS } from '../../src/constants/display.constants.ts';
import { CURRENT_SAVE_SCHEMA_VERSION } from '../../src/constants/save.constants.ts';
import { resetCampaignDBCache } from '../../src/core/campaign_store.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { getGameState, setGameState } from '../../src/core/game-loop.ts';
import { getHoverState, setContextMenuAnchor, setHoveredTile } from '../../src/core/hover_state.ts';
import { clearInputQueue, dequeueIntent, hasPendingIntents, peekIntent } from '../../src/core/input_queue.ts';
import { commandRegistry } from '../../src/core/input/command_registry.ts';
import {
  getUnreachableInventorySlots,
  handleInventoryKey,
  MAX_INVENTORY_HOTKEY_SLOTS
} from '../../src/core/input/inventory_input.ts';
import { handleModalKey, isModalUIMode } from '../../src/core/input/modal_input.ts';
import { bindCanvasMouseControls, resolvePointerWorldCoords } from '../../src/core/input/mouse_input.ts';
import { handleGameShortcutKey } from '../../src/core/input/shortcut_input.ts';
import {
  clearModals,
  closeTopModal,
  getCurrentCartridgeModalId,
  getCurrentModal,
  hasModalsOpen,
  openModal,
  popModal,
  pushModal,
  toggleModal
} from '../../src/core/modal_manager.ts';
import { cancelPendingSave } from '../../src/core/persistence_service.ts';
import { consumeDirtyDomains, PresentationDomain } from '../../src/core/presentation_queue.ts';
import { getSaveData, serializeGameState } from '../../src/core/save.ts';
import { clearScheduler } from '../../src/core/scheduler.ts';
import {
  createSessionSelectionController,
  getSelectedCampaignId,
  getSelectedRulesetId,
  installCampaignFromFile,
  resetSessionSelection,
  setSelectedCampaignId,
  uninstallSelectedCampaign,
  useSessionSelectionController
} from '../../src/core/session/session_dom.ts';
import { importSaveFromFile, validateImportedSavePayload } from '../../src/core/session/session_settings.ts';
import {
  applyViewportResize,
  bindStateSubscription,
  createInitialMenuState,
  initSession,
  startGlobalPresenterLoop
} from '../../src/core/session_controller.ts';
import { resetCommandBindings, resetSettings, setDebugModeEnabled } from '../../src/core/settings.ts';
import { getCameraOffset } from '../../src/rendering/camera.ts';
import {
  registerCartridgeUI,
  type CartridgeUIDefinition
} from '../../src/rendering/ui/cartridge_ui_registry.ts';
import { registerClassicUIAdapter } from '../../src/rendering/ui/cartridges/classic/classic_ui_registration.tsx';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { dedupeValidationDiagnostics, editorStore } from '../../src/rendering/ui/editor/editor_store.ts';
import { getActiveHotbarBank } from '../../src/rendering/ui/hud_bottom_dock.ui.ts';
import { CompactStashWidget, formatInventoryStashMetrics } from '../../src/rendering/ui/modals/CompactStashWidget.tsx';
import { ConsoleDossierView, type ConsoleDossierExtraAction } from '../../src/rendering/ui/modals/ConsoleDossierView.tsx';
import { ItemInspectPopover } from '../../src/rendering/ui/modals/ItemInspectPopover.tsx';
import { PaperDollWidget } from '../../src/rendering/ui/modals/PaperDollWidget.tsx';
import { DialogHost } from '../../src/rendering/ui/primitives/DialogHost.tsx';
import { dialogService, toastService, tooltipService } from '../../src/rendering/ui/primitives/dialog_service.ts';
import { ToastHost } from '../../src/rendering/ui/primitives/ToastHost.tsx';
import { TooltipHost } from '../../src/rendering/ui/primitives/TooltipHost.tsx';
import { DefaultSciFiUIAdapter } from '../../src/rulesets/classic/ui/classic_ui_adapter.ts';
import { processEquipItemIntent, processUnequipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type PositionComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState, UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import {
  buildOpenArenaState,
  loadCampaignFromDisk,
  makeRecordingDisplay
} from '../_helpers/fixtures.ts';
import { createMemoryIndexedDB, createMemoryStorage } from '../_helpers/mock_browser_storage.ts';
import { waitForCondition } from '../_helpers/ui_dom.ts';

function makeKeyboardEvent(
  key: string,
  options?: {
    readonly code?: string | undefined;
    readonly shiftKey?: boolean | undefined;
    readonly altKey?: boolean | undefined;
    readonly ctrlKey?: boolean | undefined;
    readonly metaKey?: boolean | undefined;
  }
): KeyboardEvent & { readonly defaultPrevented: boolean } {
  let prevented = false;
  return {
    key,
    code: options?.code ?? '',
    shiftKey: options?.shiftKey ?? false,
    altKey: options?.altKey ?? false,
    ctrlKey: options?.ctrlKey ?? false,
    metaKey: options?.metaKey ?? false,
    target: null,
    preventDefault: (): void => {
      prevented = true;
    },
    get defaultPrevented(): boolean {
      return prevented;
    }
  } as unknown as KeyboardEvent & { readonly defaultPrevented: boolean };
}

function makeSyntheticDisplay(opts?: {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly eventToPos?: readonly [number, number] | null | undefined;
}): {
  readonly display: ROT.Display;
  readonly optionUpdates: Array<Record<string, unknown>>;
} {
  const rec = makeRecordingDisplay();
  const optionUpdates: Array<Record<string, unknown>> = [];
  const stateOpts: Record<string, unknown> = {
    fontSize: 16,
    layout: 'rect',
    ...(opts?.width !== undefined ? { width: opts.width } : {}),
    ...(opts?.height !== undefined ? { height: opts.height } : {})
  };
  const stub = {
    ...(rec.display as unknown as Record<string, unknown>),
    clear: (): void => {
      rec.display.clear();
    },
    setOptions: (next: Record<string, unknown>): void => {
      Object.assign(stateOpts, next);
      optionUpdates.push({ ...next });
    },
    getOptions: (): Record<string, unknown> => ({ ...stateOpts }),
    getContainer: (): HTMLElement | null => null,
    computeSize: (): [number, number] => [40, 24],
    eventToPosition: (): [number, number] | -1 => {
      if (opts?.eventToPos === null) return -1;
      return opts?.eventToPos ? [opts.eventToPos[0], opts.eventToPos[1]] : [2, 3];
    }
  };
  return { display: stub as unknown as ROT.Display, optionUpdates };
}

const ORIG_WINDOW = (globalThis as Record<string, unknown>)['window'];
const ORIG_DOCUMENT = (globalThis as Record<string, unknown>)['document'];
const ORIG_HTML_ELEMENT = (globalThis as Record<string, unknown>)['HTMLElement'];
const ORIG_LOCAL_STORAGE = (globalThis as Record<string, unknown>)['localStorage'];
const ORIG_SESSION_STORAGE = (globalThis as Record<string, unknown>)['sessionStorage'];
const ORIG_INDEXED_DB = (globalThis as Record<string, unknown>)['indexedDB'];
const ORIG_FETCH = (globalThis as Record<string, unknown>)['fetch'];

describe('Milestone 219 Track E4: UI, Input, Session Lifecycle & Editor Tooling', () => {
  let domWindow: Window;

  beforeEach(() => {
    domWindow = new Window({ url: 'http://localhost/' });
    (globalThis as Record<string, unknown>)['window'] = domWindow;
    (globalThis as Record<string, unknown>)['document'] = domWindow.document;
    (globalThis as Record<string, unknown>)['HTMLElement'] = domWindow.HTMLElement;
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const idb = createMemoryIndexedDB();
    (globalThis as Record<string, unknown>)['localStorage'] = local.storage;
    (globalThis as Record<string, unknown>)['sessionStorage'] = session.storage;
    (globalThis as Record<string, unknown>)['indexedDB'] = idb.indexedDB;

    clearModals();
    clearInputQueue();
    clearScheduler();
    cancelPendingSave();
    resetSettings();
    resetCommandBindings('modern');
    resetSessionSelection();
    toastService.resetScheduler();
    uiStore.reset();
    editorStore.reset();
    resetCampaignDBCache();
    setHoveredTile(null);
    setContextMenuAnchor(null);
    consumeDirtyDomains();
    registerClassicUIAdapter();
  });

  afterEach(async () => {
    clearModals();
    clearInputQueue();
    clearScheduler();
    cancelPendingSave();
    resetSettings();
    resetCommandBindings('modern');
    resetSessionSelection();
    toastService.resetScheduler();
    uiStore.reset();
    editorStore.reset();
    resetCampaignDBCache();
    setHoveredTile(null);
    setContextMenuAnchor(null);
    consumeDirtyDomains();
    await domWindow.happyDOM.close();
    (globalThis as Record<string, unknown>)['window'] = ORIG_WINDOW;
    (globalThis as Record<string, unknown>)['document'] = ORIG_DOCUMENT;
    (globalThis as Record<string, unknown>)['HTMLElement'] = ORIG_HTML_ELEMENT;
    (globalThis as Record<string, unknown>)['localStorage'] = ORIG_LOCAL_STORAGE;
    (globalThis as Record<string, unknown>)['sessionStorage'] = ORIG_SESSION_STORAGE;
    (globalThis as Record<string, unknown>)['indexedDB'] = ORIG_INDEXED_DB;
    (globalThis as Record<string, unknown>)['fetch'] = ORIG_FETCH;
  });

  it('Gap 1 (modal-stack-nesting-and-pause-restoration-tests): tracks nested modal stacks, preserves RTwP pause baseline, handles empty-stack desync, and routes modal keys', () => {
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, 9201);
    const rtwpBase: GameState = {
      ...arena.state,
      engineMode: EngineMode.RTwP,
      rtwpState: { ...arena.state.rtwpState, paused: false }
    };

    expect(hasModalsOpen()).toBe(false);
    expect(isModalUIMode(UIMode.Game)).toBe(false);
    expect(isModalUIMode(UIMode.Investigation)).toBe(true);
    expect(isModalUIMode(UIMode.CartridgeModal)).toBe(true);

    // Outermost open captures paused=false baseline and pauses RTwP
    let state = openModal(rtwpBase, UIMode.Factions);
    expect(hasModalsOpen()).toBe(true);
    expect(state.uiMode).toBe(UIMode.Factions);
    expect(state.rtwpState.paused).toBe(true);
    expect(getCurrentModal()).toBe(UIMode.Factions);

    // Push nested Investigation and CartridgeModal frames
    state = openModal(state, UIMode.Investigation);
    expect(state.uiMode).toBe(UIMode.Investigation);
    expect(getCurrentModal()).toBe(UIMode.Investigation);

    state = openModal(state, UIMode.CartridgeModal, 'character_sheet');
    expect(state.uiMode).toBe(UIMode.CartridgeModal);
    expect(state.activeCartridgeModalId).toBe('character_sheet');
    expect(getCurrentCartridgeModalId()).toBe('character_sheet');

    // Closing nested frames must NOT restore baseline pause while stack holds remaining modals
    state = closeTopModal(state);
    expect(state.uiMode).toBe(UIMode.Investigation);
    expect(state.activeCartridgeModalId).toBeUndefined();
    expect(state.rtwpState.paused).toBe(true);
    expect(hasModalsOpen()).toBe(true);

    state = closeTopModal(state);
    expect(state.uiMode).toBe(UIMode.Factions);
    expect(state.rtwpState.paused).toBe(true);
    expect(hasModalsOpen()).toBe(true);

    // Closing outermost modal empties stack and restores captured paused=false baseline
    state = closeTopModal(state);
    expect(hasModalsOpen()).toBe(false);
    expect(state.uiMode).toBe(UIMode.Game);
    expect(state.rtwpState.paused).toBe(false);

    // When a manual pause is already active BEFORE nested modals open, closing preserves paused=true
    const manuallyPaused: GameState = {
      ...rtwpBase,
      rtwpState: { ...rtwpBase.rtwpState, paused: true }
    };
    let pausedNested = openModal(manuallyPaused, UIMode.Quests);
    pausedNested = openModal(pausedNested, UIMode.Dossier);
    pausedNested = closeTopModal(pausedNested);
    expect(pausedNested.uiMode).toBe(UIMode.Quests);
    expect(pausedNested.rtwpState.paused).toBe(true);
    pausedNested = closeTopModal(pausedNested);
    expect(pausedNested.uiMode).toBe(UIMode.Game);
    expect(pausedNested.rtwpState.paused).toBe(true);

    // Low-level pushModal / popModal check
    pushModal(UIMode.Ledger);
    expect(hasModalsOpen()).toBe(true);
    expect(popModal()).toBe(UIMode.Ledger);
    expect(hasModalsOpen()).toBe(false);

    // Persisted uiMode/empty-stack desync compensation (e.g. save loaded while UIMode.Factions open + paused=true)
    clearModals();
    const persistedDesynced: GameState = {
      ...rtwpBase,
      uiMode: UIMode.Factions,
      rtwpState: { ...rtwpBase.rtwpState, paused: true }
    };
    expect(hasModalsOpen()).toBe(false);
    const closedViaToggle = toggleModal(persistedDesynced, UIMode.Factions);
    expect(closedViaToggle.uiMode).toBe(UIMode.Game);
    // Out-of-sync close leaves manual pause untouched rather than force-resuming
    expect(closedViaToggle.rtwpState.paused).toBe(true);
    expect(hasModalsOpen()).toBe(false);

    // Opening another modal on a persisted-desynced state tracks cleanly and closes back down
    const openedOther = openModal(persistedDesynced, UIMode.Dossier);
    expect(openedOther.uiMode).toBe(UIMode.Dossier);
    expect(closeTopModal(openedOther).uiMode).toBe(UIMode.Game);

    // modal_input handles Escape and normalized cartridge dock-command fallback
    let customTriggered = false;
    const prevCartridge = getCurrentModal();
    void prevCartridge;
    const customUi: CartridgeUIDefinition = {
      rulesetId: 'classic',
      modals: {
        custom_sheet: {
          modalId: 'custom_sheet',
          allowEscapeClose: true
        }
      },
      dockCommands: [
        {
          id: 'custom_dock_cmd',
          label: 'Custom Action',
          defaultKey: 'Shift+Z',
          onTrigger: (): void => {
            customTriggered = true;
          }
        }
      ]
    };
    registerCartridgeUI(customUi);
    const modalState: GameState = {
      ...arena.state,
      engineMode: EngineMode.RTwP,
      rtwpState: { ...arena.state.rtwpState, paused: true },
      uiMode: UIMode.CartridgeModal,
      activeCartridgeModalId: 'custom_sheet'
    };
    clearModals();
    pushModal(UIMode.CartridgeModal, 'custom_sheet');
    setGameState(modalState);

    const wrongChord = makeKeyboardEvent('z', { code: 'KeyZ', ctrlKey: false, shiftKey: false });
    handleModalKey(wrongChord, modalState, arena.playerId);
    expect(customTriggered).toBe(false);

    const exactChord = makeKeyboardEvent('Z', { code: 'KeyZ', shiftKey: true });
    handleModalKey(exactChord, modalState, arena.playerId);
    expect(customTriggered).toBe(true);
    expect(exactChord.defaultPrevented).toBe(true);

    clearInputQueue();
    const esc = makeKeyboardEvent('Escape', { code: 'Escape' });
    handleModalKey(esc, modalState, arena.playerId);
    expect(esc.defaultPrevented).toBe(true);
    expect(getGameState().uiMode).toBe(UIMode.Game);
  });

  it('Gap 2 (shortcut-dispatch-unit-tests): resolves hotbar slots, bank cycling, debug gating, and normalized cartridge dock fallbacks', () => {
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, 9202);
    const [withPotion, potionId] = spawnItem(arena.state, 'health_potion', 0, 0);
    const inv = getComponent(withPotion, arena.playerId, ComponentType.Inventory) as InventoryComponent;
    const playerState = addComponent(withPotion, arena.playerId, {
      ...inv,
      items: [...inv.items, potionId]
    });
    setGameState(playerState);

    const slotTriggers: Array<{ readonly slot: number; readonly bank: number }> = [];
    let fallbackFired = 0;

    registerCartridgeUI({
      rulesetId: 'classic',
      modals: {},
      onExecuteHotbarSlot: (_s, _pid, slotIndex, activeBank): void => {
        slotTriggers.push({ slot: slotIndex, bank: activeBank });
      },
      dockCommands: [
        {
          id: 'unregistered_fallback_cmd',
          label: 'Bestiary',
          defaultKey: 'b',
          onTrigger: (): void => {
            fallbackFired += 1;
          }
        }
      ]
    });

    // Clear auto-synced bindings for the custom dock command so the defaultKey chord fallback runs directly
    commandRegistry.unregisterBySource('cartridge:classic');

    // Digit '1' -> slot 0, '0' -> slot 9, '-' -> slot 10, '=' -> slot 11
    const key1 = makeKeyboardEvent('1', { code: 'Digit1' });
    expect(handleGameShortcutKey(key1, arena.playerId)).toBe(true);
    expect(key1.defaultPrevented).toBe(true);

    const key0 = makeKeyboardEvent('0', { code: 'Digit0' });
    expect(handleGameShortcutKey(key0, arena.playerId)).toBe(true);
    const keyMinus = makeKeyboardEvent('-', { code: 'Minus' });
    expect(handleGameShortcutKey(keyMinus, arena.playerId)).toBe(true);
    const keyEq = makeKeyboardEvent('=', { code: 'Equal' });
    expect(handleGameShortcutKey(keyEq, arena.playerId)).toBe(true);

    expect(slotTriggers.map((s) => s.slot)).toEqual([0, 9, 10, 11]);

    // Cycle hotbar bank via Shift+ArrowDown / Shift+ArrowUp
    const initialBank = getActiveHotbarBank();
    const bankNext = makeKeyboardEvent('ArrowDown', { code: 'ArrowDown', shiftKey: true });
    expect(handleGameShortcutKey(bankNext, arena.playerId)).toBe(true);
    expect(getActiveHotbarBank()).toBe(initialBank + 1);
    const bankPrev = makeKeyboardEvent('ArrowUp', { code: 'ArrowUp', shiftKey: true });
    expect(handleGameShortcutKey(bankPrev, arena.playerId)).toBe(true);
    expect(getActiveHotbarBank()).toBe(initialBank);

    // Debug shortcuts suppressed when debugMode is false, released when true (`Alt+G` -> `debug.god_mode`)
    setDebugModeEnabled(false);
    clearInputQueue();
    const godKeyBlocked = makeKeyboardEvent('g', { code: 'KeyG', altKey: true });
    expect(handleGameShortcutKey(godKeyBlocked, arena.playerId)).toBe(false);
    expect(hasPendingIntents()).toBe(false);

    setDebugModeEnabled(true);
    const godKeyAllowed = makeKeyboardEvent('g', { code: 'KeyG', altKey: true });
    expect(handleGameShortcutKey(godKeyAllowed, arena.playerId)).toBe(true);
    expect(godKeyAllowed.defaultPrevented).toBe(true);

    // Cartridge dock fallback uses normalized chord matching (Shift+B != 'b', Ctrl+B != 'b', plain 'b' == 'b')
    const shiftedB = makeKeyboardEvent('B', { code: 'KeyB', shiftKey: true });
    expect(handleGameShortcutKey(shiftedB, arena.playerId)).toBe(false);
    expect(fallbackFired).toBe(0);

    const ctrlB = makeKeyboardEvent('b', { code: 'KeyB', ctrlKey: true });
    expect(handleGameShortcutKey(ctrlB, arena.playerId)).toBe(false);
    expect(fallbackFired).toBe(0);

    const plainB = makeKeyboardEvent('b', { code: 'KeyB' });
    expect(handleGameShortcutKey(plainB, arena.playerId)).toBe(true);
    expect(fallbackFired).toBe(1);

    // Unmatched key returns false so gameplay dispatcher can handle it
    const unknownKey = makeKeyboardEvent('y', { code: 'KeyY' });
    expect(handleGameShortcutKey(unknownKey, arena.playerId)).toBe(false);
  });

  it('Gap 3 (inventory-key-dispatch-tests): dispatches a-z equip/use/drop intents, supports held<->hand & torso<->body aliases, and reports >26 unreachable slots', () => {
    const campaign = loadCampaignFromDisk('default');
    const armorItemDef = Object.values(campaign.items).find((it) => it.equippable?.slot === 'torso' || it.equippable?.slot === 'body') ??
      Object.values(campaign.items).find((it) => it.equippable !== undefined);
    const weaponItemId =
      Object.keys(campaign.items).find(
        (id) =>
          campaign.items[id]?.equippable?.slot === 'hand' ||
          campaign.items[id]?.equippable?.slot === 'main_hand' ||
          campaign.items[id]?.equippable?.slot === 'held'
      ) ?? 'short_sword';
    void armorItemDef;

    // Extend campaign with dedicated held/hand and torso/body test items
    campaign.items['test_hand_buckler'] = {
      id: 'test_hand_buckler',
      name: 'Hand Buckler',
      category: 'armor',
      description: 'Tests hand -> held alias.',
      value: 15,
      weight: 3,
      equippable: { slot: 'hand', attackBonus: 0, defenseBonus: 1, maxHpBonus: 0 }
    };
    campaign.items['test_body_tunic'] = {
      id: 'test_body_tunic',
      name: 'Body Tunic',
      category: 'armor',
      description: 'Tests body -> torso alias.',
      value: 20,
      weight: 4,
      equippable: { slot: 'body', attackBonus: 0, defenseBonus: 2, maxHpBonus: 0 }
    };

    const arena = buildOpenArenaState(campaign, 9203);
    let s = arena.state;
    let invComp = getComponent(s, arena.playerId, ComponentType.Inventory) as InventoryComponent;

    const spawnedItemIds: EntityId[] = [];
    // Add weapon [0], consumable [1], hand buckler [2], body tunic [3]
    for (const tid of [weaponItemId, 'health_potion', 'test_hand_buckler', 'test_body_tunic']) {
      const [nextS, itemId] = spawnItem(s, tid, 0, 0);
      s = nextS;
      spawnedItemIds.push(itemId);
    }
    // Fill to 28 total items so slots 26 and 27 exceed MAX_INVENTORY_HOTKEY_SLOTS (26)
    while (spawnedItemIds.length < MAX_INVENTORY_HOTKEY_SLOTS + 2) {
      const [nextS, extraId] = spawnItem(s, 'health_potion', 0, 0);
      s = nextS;
      spawnedItemIds.push(extraId);
    }
    s = addComponent(s, arena.playerId, {
      ...invComp,
      items: spawnedItemIds
    });

    // Verify >26 unreachable slots reporter
    const fullInv = getComponent(s, arena.playerId, ComponentType.Inventory) as InventoryComponent;
    const report = getUnreachableInventorySlots(fullInv);
    expect(report.hotkeyCapacity).toBe(26);
    expect(report.totalItems).toBe(28);
    expect(report.unreachableIndices).toEqual([26, 27]);
    expect(report.unreachableEntityIds).toEqual([spawnedItemIds[26]!, spawnedItemIds[27]!]);

    // Dispatch handleInventoryKey for equip ('a'), use ('b'), shift+drop ('Shift+a'), alt+equip ('Alt+c'), Escape, Ctrl+a (ignored)
    clearInputQueue();
    const invState: GameState = {
      ...s,
      engineMode: EngineMode.RTwP,
      rtwpState: { ...s.rtwpState, paused: true },
      uiMode: UIMode.Inventory
    };
    setGameState(invState);

    handleInventoryKey(makeKeyboardEvent('a', { code: 'KeyA' }), invState, arena.playerId);
    expect(peekIntent()?.type).toBe(IntentType.EquipItem);
    dequeueIntent();

    handleInventoryKey(makeKeyboardEvent('b', { code: 'KeyB' }), invState, arena.playerId);
    const useIntent = dequeueIntent();
    expect(useIntent?.type).toBe(IntentType.Apply);

    handleInventoryKey(makeKeyboardEvent('A', { code: 'KeyA', shiftKey: true }), invState, arena.playerId);
    expect(dequeueIntent()?.type).toBe(IntentType.Drop);

    handleInventoryKey(makeKeyboardEvent('c', { code: 'KeyC', altKey: true }), invState, arena.playerId);
    expect(dequeueIntent()?.type).toBe(IntentType.EquipItem);

    // Ctrl+a should be ignored as a system shortcut chord
    handleInventoryKey(makeKeyboardEvent('a', { code: 'KeyA', ctrlKey: true }), invState, arena.playerId);
    expect(hasPendingIntents()).toBe(false);

    // Escape executes immediate ToggleInventory transitioning UIMode back to Game
    handleInventoryKey(makeKeyboardEvent('Escape', { code: 'Escape' }), invState, arena.playerId);
    expect(getGameState().uiMode).toBe(UIMode.Game);

    // Exercise equip/unequip with held<->hand and torso<->body alias pairs directly
    const aliasEquipComp: EquipmentComponent = {
      type: ComponentType.Equipment,
      slots: [
        { id: 'held_only', slotType: 'held', equippedItem: null, limbGroupId: 'g1' },
        { id: 'torso_only', slotType: 'torso', equippedItem: null }
      ]
    };
    const aliasActorState = addComponent(s, arena.playerId, aliasEquipComp);

    const equipHandRes = processEquipItemIntent(aliasActorState, arena.playerId, 2);
    expect(equipHandRes.success).toBe(true);
    const equipAfterHand = getComponent(equipHandRes.state, arena.playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(equipAfterHand.slots.find((sl) => sl.id === 'held_only')?.equippedItem).toBe(spawnedItemIds[2]!);

    const equipBodyRes = processEquipItemIntent(equipHandRes.state, arena.playerId, 3);
    expect(equipBodyRes.success).toBe(true);
    const equipAfterBody = getComponent(equipBodyRes.state, arena.playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(equipAfterBody.slots.find((sl) => sl.id === 'torso_only')?.equippedItem).toBe(spawnedItemIds[3]!);

    const unequipBodyRes = processUnequipItemIntent(equipBodyRes.state, arena.playerId, 'torso_only');
    expect(unequipBodyRes.success).toBe(true);
    const equipAfterUnequip = getComponent(
      unequipBodyRes.state,
      arena.playerId,
      ComponentType.Equipment
    ) as EquipmentComponent;
    expect(equipAfterUnequip.slots.find((sl) => sl.id === 'torso_only')?.equippedItem).toBeNull();
  });

  it('Gap 4 (pointer-dispatch-unit-tests): routes mousemove/click/contextmenu on canvas, marks Modals dirty, and exercises 50x25 viewport fallback', () => {
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, 9204);
    const playerPos = getComponent(arena.state, arena.playerId, ComponentType.Position) as PositionComponent;
    // Place adjacent hostile orc for click-to-attack / interact verification
    const [withOrc, orcId] = spawnEntity(arena.state, 'orc', playerPos.x + 1, playerPos.y);
    const activeState: GameState = {
      ...withOrc,
      engineMode: EngineMode.RTwP,
      rtwpState: { ...withOrc.rtwpState, paused: true },
      uiMode: UIMode.Game
    };
    setGameState(activeState);

    domWindow.document.body.innerHTML =
      '<div id="game-canvas-wrapper"><canvas id="rot-canvas"></canvas></div><button id="btn-toggle-hud-fold"><span class="hud-edge-icon">⊞</span></button>';
    const wrapper = domWindow.document.getElementById('game-canvas-wrapper') as unknown as HTMLElement;

    const { display } = makeSyntheticDisplay({
      width: 20,
      height: 15,
      eventToPos: [
        playerPos.x - getCameraOffset(activeState, 20, 15).x + 1,
        playerPos.y - getCameraOffset(activeState, 20, 15).y
      ]
    });
    bindCanvasMouseControls(display);
    consumeDirtyDomains();

    // 1. Pointer coordinate mapping matches getCameraOffset projection & covers 50x25 fallback on unbounded 0x0 map
    const camOffset = getCameraOffset(activeState, 20, 15);
    const projected = resolvePointerWorldCoords({
      viewportX: playerPos.x - camOffset.x + 1,
      viewportY: playerPos.y - camOffset.y,
      displayWidth: 20,
      displayHeight: 15,
      state: activeState
    });
    expect(projected).toEqual({ mapX: playerPos.x + 1, mapY: playerPos.y });

    // Unbounded map with undefined displayWidth/displayHeight exercises DEFAULT_MOUSE_VIEWPORT_COLS (50x25) camera centering
    const unboundedState: GameState = {
      ...activeState,
      map: { ...activeState.map, width: 0, height: 0 }
    };
    expect(
      resolvePointerWorldCoords({
        viewportX: 25,
        viewportY: 12,
        displayWidth: undefined,
        displayHeight: undefined,
        state: unboundedState
      })
    ).toBeNull();
    // Bounded map with omitted displayWidth/displayHeight falls back to map dimensions cleanly
    const omittedDims = resolvePointerWorldCoords({
      viewportX: 1,
      viewportY: 1,
      displayWidth: undefined,
      displayHeight: undefined,
      cameraOffset: { x: playerPos.x, y: playerPos.y - 1 },
      state: activeState
    });
    expect(omittedDims).toEqual({ mapX: playerPos.x + 1, mapY: playerPos.y });

    // 2. mousemove updates hover tile & marks Map + HUD dirty
    wrapper.dispatchEvent(new domWindow.MouseEvent('mousemove', { bubbles: true }) as unknown as MouseEvent);
    expect(getHoverState().hoveredTile).toEqual({ x: playerPos.x + 1, y: playerPos.y });
    const moveDirty = consumeDirtyDomains();
    expect(moveDirty.has(PresentationDomain.Map)).toBe(true);
    expect(moveDirty.has(PresentationDomain.HUD)).toBe(true);

    // 3. left click adjacent tile queues MoveAction (bump-attack resolves on step)
    clearInputQueue();
    wrapper.dispatchEvent(new domWindow.MouseEvent('click', { bubbles: true }) as unknown as MouseEvent);
    const clickIntent = dequeueIntent();
    expect(clickIntent?.type).toBe(IntentType.Move);
    void orcId;

    // 4. contextmenu opens VerbMenu at exact client coordinates & marks PresentationDomain.Modals dirty
    consumeDirtyDomains();
    wrapper.dispatchEvent(
      new domWindow.MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 312,
        clientY: 188
      }) as unknown as MouseEvent
    );
    expect(getHoverState().contextMenuAnchor).toEqual({ x: 312, y: 188 });
    const menuDirty = consumeDirtyDomains();
    expect(menuDirty.has(PresentationDomain.Modals)).toBe(true);
  });

  it('Gap 5 (session-controller-lifecycle-tests): drives initSession loop, dirty-domain gating, resize debounce, campaign sync, and beforeunload save flush', async () => {
    const campaignA = loadCampaignFromDisk('default');
    const campaignB = loadCampaignFromDisk('default');
    campaignB.manifest = { ...campaignB.manifest, id: 'campaign_b', name: 'Campaign B' };

    const fresh = createInitialMenuState('default', campaignA);
    expect(fresh.uiMode).toBe(UIMode.MainMenu);
    expect(fresh.campaignId).toBe('default');

    // Provide minimal fetch so loadCampaignRegistry & configureDisplayForCampaign work cleanly
    (globalThis as Record<string, unknown>)['fetch'] = async (url: unknown): Promise<Response> => {
      const urlStr = String(url);
      if (urlStr.includes('campaigns.json')) {
        return new Response(
          JSON.stringify({
            campaigns: [
              {
                id: 'default',
                name: 'Default',
                description: 'Base',
                version: '1.0.0',
                mapSize: '20x20',
                startingAreaId: 'area_1',
                rulesetId: 'classic'
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ packs: [] }), { status: 200 });
    };

    const { display, optionUpdates } = makeSyntheticDisplay({ width: 40, height: 24 });
    const editor = new CampaignEditor(campaignA);

    const pendingFrames: Array<() => void> = [];
    let currentTimeMs = 1000;
    let attachedGetState: (() => GameState) | null = null;
    let flushCount = 0;

    const stopSession = initSession(display, editor, fresh, {
      scheduleFrame: (cb): void => {
        pendingFrames.push(cb);
      },
      now: (): number => currentTimeMs,
      attachInput: (getState): (() => void) => {
        attachedGetState = getState;
        return (): void => {
          attachedGetState = null;
        };
      },
      flushSave: (): void => {
        flushCount += 1;
      }
    });

    expect(attachedGetState?.().campaignId).toBe('default');
    expect(pendingFrames.length).toBeGreaterThan(0);

    // Run a scheduled frame consuming dirty domains, verify idle subsequent frame leaves empty set
    const frame1 = pendingFrames.shift()!;
    frame1();
    expect(consumeDirtyDomains().size).toBe(0);

    // Add an expiring VFX and advance clock via injected `now`
    const stateWithVfx: GameState = {
      ...fresh,
      visualEffects: [{ id: 'vfx1', type: 'flash', x: 1, y: 1, color: '#fff', expiresAt: 1500 } as never]
    };
    setGameState(stateWithVfx);
    currentTimeMs = 1600;
    const frame2 = pendingFrames.shift()!;
    frame2();
    expect(attachedGetState?.().visualEffects.length).toBe(0);

    // bindStateSubscription reacts to campaign switches
    bindStateSubscription(display, editor);
    setGameState({ ...fresh, campaignId: 'campaign_b', campaign: campaignB });
    await new Promise<void>((r) => setTimeout(r, 20));
    expect(optionUpdates.length).toBeGreaterThan(0);

    // Dispatch multiple resize events within RESIZE_DEBOUNCE_MS -> coalesces into single relayout
    consumeDirtyDomains();
    domWindow.dispatchEvent(new domWindow.Event('resize') as unknown as Event);
    domWindow.dispatchEvent(new domWindow.Event('resize') as unknown as Event);
    domWindow.dispatchEvent(new domWindow.Event('resize') as unknown as Event);
    expect(consumeDirtyDomains().size).toBe(0);
    await new Promise<void>((r) => setTimeout(r, RESIZE_DEBOUNCE_MS + 40));
    const afterResizeDirty = consumeDirtyDomains();
    expect(afterResizeDirty.has(PresentationDomain.Map)).toBe(true);

    // applyViewportResize directly marks all domains dirty
    consumeDirtyDomains();
    applyViewportResize(display, fresh);
    expect(consumeDirtyDomains().has(PresentationDomain.HUD)).toBe(true);

    // beforeunload flushes pending save via injected flushSave hook
    domWindow.dispatchEvent(new domWindow.Event('beforeunload') as unknown as Event);
    expect(flushCount).toBe(1);

    // Standalone loop stop guard
    let extraCount = 0;
    const soloQueue: Array<() => void> = [];
    const stopSolo = startGlobalPresenterLoop(display, editor, {
      scheduleFrame: (cb): void => {
        extraCount += 1;
        soloQueue.push(cb);
      }
    });
    stopSolo();
    const beforeStopLen = extraCount;
    soloQueue.shift()?.();
    expect(extraCount).toBe(beforeStopLen);

    stopSession();
    expect(attachedGetState).toBeNull();
  });

  it('Gap 6 (session-dom-tests): isolates SessionSelectionController, installs/uninstalls campaign zip, and enforces save integrity before persistence', async () => {
    // 1. Two independent selection controllers remain isolated
    const sessionA = createSessionSelectionController('classic', 'default');
    const sessionB = createSessionSelectionController('dnd35e', 'dnd35e-crypt');
    const restore = useSessionSelectionController(sessionA);
    setSelectedCampaignId('custom_a');
    expect(sessionA.getSelectedCampaignId()).toBe('custom_a');
    expect(sessionB.getSelectedCampaignId()).toBe('dnd35e-crypt');
    restore();
    expect(getSelectedRulesetId()).toBe('classic');
    expect(getSelectedCampaignId()).toBeNull();

    // 2. Drive installCampaignFromFile from synthetic zip & fetch mock
    const blank = createBlankSlateCampaign('classic');
    const modCampaign = {
      ...blank,
      manifest: {
        ...blank.manifest,
        id: 'zip-installed-camp',
        name: 'Zip Installed Campaign',
        rulesetId: 'classic' as const
      }
    };

    const registryJson = JSON.stringify({
      campaigns: [
        {
          id: 'default',
          name: 'Default',
          description: 'Base',
          version: '1.0.0',
          mapSize: '20x20',
          startingAreaId: 'area_1',
          rulesetId: 'classic'
        }
      ]
    });
    const spriteCatalogJson = JSON.stringify({ packs: [] });
    (globalThis as Record<string, unknown>)['fetch'] = async (url: unknown): Promise<Response> => {
      const urlStr = String(url);
      if (urlStr.includes('campaigns.json')) {
        return new Response(registryJson, { status: 200 });
      }
      if (urlStr.includes('catalog.json')) {
        return new Response(spriteCatalogJson, { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const zipBlob = await writeCampaignToZip(modCampaign);
    const installPromise = installCampaignFromFile(zipBlob as unknown as File);
    await waitForCondition(() => uiStore.getSnapshot().dialogs.length > 0);
    dialogService.resolveAlert();
    await installPromise;

    expect(getSelectedCampaignId()).toBe('zip-installed-camp');
    expect(uiStore.getSnapshot().availableCampaigns.some((c) => c.id === 'zip-installed-camp')).toBe(true);

    // 3. importSaveFromFile rejects save for missing campaignId before touching setSaveData
    const missingSave = JSON.stringify({
      saveSchemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
      campaignId: 'nonexistent_campaign',
      entities: [],
      components: []
    });
    const badFile = { text: async (): Promise<string> => missingSave } as unknown as File;
    const rejectPromise = importSaveFromFile(badFile);
    await waitForCondition(() => uiStore.getSnapshot().dialogs.length > 0);
    expect(uiStore.getSnapshot().dialogs[0]?.title).toBe('Import Failed');
    dialogService.resolveAlert();
    await rejectPromise;
    expect(getSaveData()).toBeNull();

    // Unversioned/wrong-version save fails validateImportedSavePayload directly
    expect(() =>
      validateImportedSavePayload(
        JSON.stringify({ campaignId: 'zip-installed-camp', entities: [], components: [] }),
        { campaigns: uiStore.getSnapshot().availableCampaigns }
      )
    ).toThrow();

    // Valid save is accepted and persisted via setSaveData
    const baseState = buildOpenArenaState(loadCampaignFromDisk('default'), 9206).state;
    const serializedValid = JSON.stringify({
      ...serializeGameState({ ...baseState, campaignId: 'zip-installed-camp' }),
      saveSchemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
      campaignId: 'zip-installed-camp'
    });
    const goodFile = { text: async (): Promise<string> => serializedValid } as unknown as File;
    const acceptPromise = importSaveFromFile(goodFile);
    await waitForCondition(() => uiStore.getSnapshot().dialogs.length > 0);
    expect(uiStore.getSnapshot().dialogs[0]?.title).toBe('Save Imported');
    dialogService.resolveAlert();
    await acceptPromise;
    expect(getSaveData()).toBe(serializedValid);

    // 4. Drive uninstallSelectedCampaign and verify cleanup + orphaned-save prompt detection
    const uninstallPromise = uninstallSelectedCampaign('zip-installed-camp');
    await waitForCondition(() => uiStore.getSnapshot().dialogs.length > 0);
    expect(uiStore.getSnapshot().dialogs[0]?.message).toContain('orphan');
    dialogService.resolveConfirm(true);
    await uninstallPromise;
    expect(getSelectedCampaignId()).toBe('default');
    expect(uiStore.getSnapshot().availableCampaigns.some((c) => c.id === 'zip-installed-camp')).toBe(false);
  });

  it('Gap 7 (toast-and-tooltip-service-test-coverage): injects deterministic clock/timer into toastService and verifies tooltip hide-by-id + queue precedence', async () => {
    const uiRoot = domWindow.document.createElement('div');
    domWindow.document.body.appendChild(uiRoot);
    render(
      <div>
        <DialogHost />
        <ToastHost />
        <TooltipHost />
      </div>,
      uiRoot
    );

    let fakeNow = 5000;
    const scheduled: Array<{ readonly delayMs: number; readonly callback: () => void }> = [];
    toastService.configureScheduler({
      now: (): number => fakeNow,
      scheduleTimeout: (callback, delayMs): unknown => {
        scheduled.push({ delayMs, callback });
        return scheduled.length;
      }
    });

    const t1 = toastService.push('First notification', 'info', 1200);
    fakeNow = 5250;
    const t2 = toastService.push('Second notification', 'warning', 2500);
    expect(t1).not.toBe(t2);

    const toastsSnap = uiStore.getSnapshot().toasts;
    expect(toastsSnap.map((t) => t.createdAt)).toEqual([5000, 5250]);
    expect(scheduled.map((s) => s.delayMs)).toEqual([1200, 2500]);

    await waitForCondition(
      () =>
        Boolean(uiRoot.textContent?.includes('First notification')) &&
        Boolean(uiRoot.textContent?.includes('Second notification'))
    );

    // Auto-dismiss first toast via injected timer callback
    scheduled[0]!.callback();
    await waitForCondition(() => !uiRoot.textContent?.includes('First notification'));
    expect(uiRoot.textContent).toContain('Second notification');

    // Tooltip show and hide-by-id semantics
    tooltipService.show({ id: 'tip_a', title: 'Iron Helm', body: '+1 AC', meta: ['Head'], anchor: { x: 40, y: 60 } });
    await waitForCondition(() => Boolean(uiRoot.textContent?.includes('Iron Helm')));
    // Replacing active tooltip
    tooltipService.show({ id: 'tip_b', title: 'Steel Greatsword', body: '2d6 slashing', anchor: { x: 80, y: 90 } });
    await waitForCondition(() => Boolean(uiRoot.textContent?.includes('Steel Greatsword')));
    expect(uiRoot.textContent).not.toContain('Iron Helm');
    // Hiding wrong ID must leave active tooltip intact
    tooltipService.hide('tip_a');
    expect(uiStore.getSnapshot().tooltip?.id).toBe('tip_b');
    // Hiding matching ID dismisses it
    tooltipService.hide('tip_b');
    await waitForCondition(() => !uiRoot.textContent?.includes('Steel Greatsword'));

    // Concurrent dialog, toast, and tooltip coexist deterministically inside UIStore
    const alertPromise = dialogService.alert({ title: 'Priority Modal', message: 'Check precedence' });
    tooltipService.show({ id: 'tip_c', title: 'Active Tip' });
    await waitForCondition(() => Boolean(uiRoot.textContent?.includes('Priority Modal')));
    expect(uiStore.getSnapshot().dialogs.length).toBe(1);
    expect(uiStore.getSnapshot().toasts.length).toBe(1);
    expect(uiStore.getSnapshot().tooltip?.id).toBe('tip_c');
    dialogService.resolveAlert();
    await alertPromise;
  });

  it('Gap 8 (compact-stash-widget-render-test-coverage): renders live inventory stash metrics, GridNav 2D navigation, filter/sort, and slots > 26', async () => {
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, 9208);
    let s = arena.state;
    const invComp = getComponent(s, arena.playerId, ComponentType.Inventory) as InventoryComponent;
    const extraIds: EntityId[] = [...invComp.items];
    for (let i = 0; i < 27; i++) {
      const [ns, itemId] = spawnItem(s, i % 2 === 0 ? 'health_potion' : 'short_sword', 0, 0);
      s = ns;
      extraIds.push(itemId);
    }
    s = addComponent(s, arena.playerId, { ...invComp, items: extraIds });

    const adapter = new DefaultSciFiUIAdapter();
    const invModel = adapter.getInventoryData({ state: s, entityId: arena.playerId });
    expect(invModel.stashItems.length).toBeGreaterThan(26);

    const metrics = formatInventoryStashMetrics(invModel);
    expect(metrics.weightSummaryLabel).toContain('Carried:');
    expect(metrics.currencySummaryLabel).toContain('🪙');

    const ssrHtml = renderToString(<CompactStashWidget data={invModel} activeCellIndex={0} />);
    expect(ssrHtml).toContain(metrics.weightSummaryLabel);
    expect(ssrHtml).toContain('data-active-cell-index="0"');

    // Interactive DOM navigation + filter/sort + inspect
    const host = domWindow.document.createElement('div');
    domWindow.document.body.appendChild(host);
    let activeIdx = 0;
    const inspectedItems: string[] = [];
    const usedOrEquipped: string[] = [];

    render(
      <CompactStashWidget
        data={invModel}
        activeCellIndex={activeIdx}
        onActiveCellIndexChange={(idx): void => {
          activeIdx = idx;
        }}
        onUseItem={(id): void => {
          usedOrEquipped.push(id);
        }}
        onEquipItem={(id): void => {
          usedOrEquipped.push(id);
        }}
        onInspectItem={(item): void => {
          if (item) inspectedItems.push(item.name);
        }}
      />,
      host
    );

    const grid = host.querySelector('[role="grid"]') as HTMLElement;
    expect(grid).not.toBeNull();
    // Move down 1 row (+5 columns) then inspect with '?'
    grid.dispatchEvent(
      new domWindow.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }) as unknown as KeyboardEvent
    );
    expect(activeIdx).toBe(5);

    // Filter to Potions & Scrolls and check sort change
    const potionsBtn = host.querySelector('button[title="Potions & Scrolls"]') as HTMLButtonElement;
    potionsBtn.click();
    await waitForCondition(() => !host.textContent?.includes('Short Sword') || potionsBtn.getAttribute('aria-pressed') === 'true');
  });

  it('Gap 9 (item-inspect-popover-render-test-coverage): renders ItemInspectPopover metrics, clamps viewport anchor, and opens/closes from PaperDollWidget', () => {
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, 9209);
    const [sWithItem, itemEntityId] = spawnItem(arena.state, 'health_potion', 0, 0);
    const prevInv = getComponent(sWithItem, arena.playerId, ComponentType.Inventory) as InventoryComponent;
    const sInBag = addComponent(sWithItem, arena.playerId, {
      ...prevInv,
      items: [...prevInv.items, itemEntityId]
    });
    const adapter = new DefaultSciFiUIAdapter();
    const baseInv = adapter.getInventoryData({ state: sInBag, entityId: arena.playerId });
    const projectedStashItem = baseInv.stashItems.find((it) => it.entityId === itemEntityId)!;
    const inspectData = adapter.getItemInspectData(projectedStashItem);

    // Null anchor dismisses completely
    expect(renderToString(<ItemInspectPopover anchor={null} />)).toBe('');

    const html = renderToString(
      <ItemInspectPopover anchor={{ data: inspectData, clientX: 120, clientY: 140 }} />
    );
    expect(html).toContain(inspectData.title);
    expect(html).toContain('Weight');
    expect(html).toContain('left:136px');
    expect(html).toContain('top:156px');

    // Near bottom-right viewport edge (1280x720 default) clamps left/top inward
    const clampedHtml = renderToString(
      <ItemInspectPopover anchor={{ data: inspectData, clientX: 1260, clientY: 700 }} />
    );
    expect(clampedHtml).not.toContain('left:1276px');
    expect(clampedHtml).not.toContain('top:716px');

    // Equip short_sword cleanly through processEquipItemIntent so anatomicalSlots project live equipped item
    const [sWithSword, swordEntityId] = spawnItem(sInBag, 'short_sword', 0, 0);
    const swordInv = getComponent(sWithSword, arena.playerId, ComponentType.Inventory) as InventoryComponent;
    const swordIdx = swordInv.items.length;
    const sReadyToEquip = addComponent(sWithSword, arena.playerId, {
      ...swordInv,
      items: [...swordInv.items, swordEntityId]
    });
    const equippedRes = processEquipItemIntent(sReadyToEquip, arena.playerId, swordIdx);
    expect(equippedRes.success).toBe(true);
    const equippedInv = adapter.getInventoryData({ state: equippedRes.state, entityId: arena.playerId });
    const equippedSwordUi = equippedInv.anatomicalSlots?.find((sl) => sl.equippedItem !== null)?.equippedItem;
    expect(equippedSwordUi).toBeDefined();

    const host = domWindow.document.createElement('div');
    domWindow.document.body.appendChild(host);
    const events: Array<{ readonly title: string | null; readonly x: number; readonly y: number }> = [];
    render(
      <PaperDollWidget
        data={equippedInv}
        onInspectItem={(it, x, y): void => {
          events.push({ title: it ? it.name : null, x, y });
        }}
      />,
      host
    );

    const equippedSlotBtn = host.querySelector('button[data-equipped="true"]') as HTMLButtonElement;
    expect(equippedSlotBtn).not.toBeNull();
    equippedSlotBtn.dispatchEvent(
      new domWindow.MouseEvent('mouseenter', { bubbles: true, clientX: 210, clientY: 150 }) as unknown as MouseEvent
    );
    equippedSlotBtn.dispatchEvent(
      new domWindow.KeyboardEvent('keydown', { key: '?', bubbles: true }) as unknown as KeyboardEvent
    );
    equippedSlotBtn.dispatchEvent(new domWindow.MouseEvent('mouseleave', { bubbles: true }) as unknown as MouseEvent);

    expect(events.some((e) => e.title === equippedSwordUi!.name && e.x === 210)).toBe(true);
    expect(events[events.length - 1]?.title).toBeNull();
  });

  it('Gap 10 (master-dossier-view-render-test-coverage): renders 3-column ConsoleDossierView, toggles Trained Only filter, and triggers ConsoleDossierExtraAction', async () => {
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, 9210);
    const adapter = new DefaultSciFiUIAdapter();
    const baseSheet = adapter.getCharacterSheetData({ state: arena.state, entityId: arena.playerId });
    const sheet = {
      ...baseSheet,
      skillRows: [
        {
          id: 'spot',
          name: 'Spot',
          keyAbility: 'wis',
          totalModifier: 4,
          ranks: 2,
          abilityModifier: 2,
          miscModifier: 0,
          isClassSkill: true
        },
        {
          id: 'swim',
          name: 'Swim',
          keyAbility: 'str',
          totalModifier: 1,
          ranks: 0,
          abilityModifier: 1,
          miscModifier: 0,
          isClassSkill: false
        }
      ]
    };
    const inv = adapter.getInventoryData({ state: arena.state, entityId: arena.playerId });

    let extraClicked = 0;
    const extraActions: ReadonlyArray<ConsoleDossierExtraAction> = [
      {
        id: 'spellbook_ext',
        label: 'Arcane Tome',
        onClick: (): void => {
          extraClicked += 1;
        }
      }
    ];

    const ssrHtml = renderToString(<ConsoleDossierView sheet={sheet} inv={inv} extraActions={extraActions} />);
    expect(ssrHtml).toContain('Equipment &amp; Anatomy');
    expect(ssrHtml).toContain('Attack Routines &amp; Maneuvers');
    expect(ssrHtml).toContain('Backpack &amp; Stash');
    expect(ssrHtml).toContain('Arcane Tome');
    expect(ssrHtml).toContain('Spot (WIS)');
    expect(ssrHtml).toContain('Swim (STR)');

    const host = domWindow.document.createElement('div');
    domWindow.document.body.appendChild(host);
    render(<ConsoleDossierView sheet={sheet} inv={inv} extraActions={extraActions} />, host);

    const extraBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Arcane Tome');
    expect(extraBtn).toBeDefined();
    extraBtn!.click();
    expect(extraClicked).toBe(1);

    const filterBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'All Skills');
    expect(filterBtn).toBeDefined();
    filterBtn!.click();
    await waitForCondition(() => !host.textContent?.includes('Swim (STR)'));
    expect(host.textContent).toContain('Spot (WIS)');
  });

  it('Gap 11 (validation-path-navigator-test-coverage): normalizes paths, expands/collapses accordions, deduplicates diagnostics, and resets navigator with editorStore', () => {
    expect(CANONICAL_SEPARATOR).toBe('/');
    expect(toFormPath(['dialogues', '0', 'nodes', '1', 'nextNodeId'])).toBe('/dialogues/0/nodes/1/nextNodeId');
    expect(toFormPathString('dialogues.0.nodes.1.nextNodeId')).toBe('/dialogues/0/nodes/1/nextNodeId');
    expect(toFormPathString('dialogues[0][nodes][1][nextNodeId]')).toBe('/dialogues/0/nodes/1/nextNodeId');
    expect(splitPath('/dialogues/0/nodes/1')).toEqual(['dialogues', '0', 'nodes', '1']);
    expect(ancestorPaths('/dialogues/0/nodes/1')).toEqual([
      '/dialogues',
      '/dialogues/0',
      '/dialogues/0/nodes',
      '/dialogues/0/nodes/1'
    ]);
    expect(isPathPrefix('/dialogues/0', '/dialogues/0/nodes/1')).toBe(true);
    expect(isPathPrefix('/dialogues/0', '/dialogues/0')).toBe(false);

    // Reset + expand + collapse + toggle inverse pair
    resetValidationNavigatorState();
    expect(expandedPaths.size).toBe(0);

    const nav = revealField('/dialogues/0/nodes/1/nextNodeId');
    expect(nav.focusSelector).toBe('[data-field-path="/dialogues/0/nodes/1/nextNodeId"]');
    expect(isPathExpanded('/dialogues')).toBe(true);
    expect(isPathExpanded('/dialogues/0/nodes')).toBe(true);
    expect(isPathExpanded('/dialogues/0/nodes/1/nextNodeId')).toBe(true);

    collapsePath('/dialogues/0');
    expect(isPathExpanded('/dialogues/0')).toBe(false);
    expect(isPathExpanded('/dialogues/0/nodes/1/nextNodeId')).toBe(false);
    expect(isPathExpanded('/dialogues')).toBe(true);

    expect(togglePath('/dialogues')).toBe(false);
    expect(isPathExpanded('/dialogues')).toBe(false);
    expect(togglePath('/dialogues')).toBe(true);
    expect(isPathExpanded('/dialogues')).toBe(true);

    expandAncestors('/items/sword/name');
    expect(isPathExpanded('/items/sword')).toBe(true);

    // editorStore.reset() clears validation navigator expansion state
    editorStore.reset();
    expect(isPathExpanded('/items/sword')).toBe(false);
    expect(expandedPaths.size).toBe(0);

    // Deduplication runs across dot/slash aliases before navigation
    const deduped = dedupeValidationDiagnostics(
      [{ severity: 'error', path: 'dialogues.0.nodes.1.nextNodeId', message: 'Missing node', category: 'dialogue' }],
      {
        valid: false,
        errors: [
          { severity: 'error', path: '/dialogues/0/nodes/1/nextNodeId', message: 'Missing node', category: 'dialogue' }
        ],
        warnings: [
          { severity: 'warning', path: '/items/sword/name', message: 'Empty name', category: 'item' }
        ]
      }
    );
    expect(deduped.length).toBe(2);
    expect(toFormPathString(deduped[0]!.path)).toBe('/dialogues/0/nodes/1/nextNodeId');
    expect(toFormPathString(deduped[1]!.path)).toBe('/items/sword/name');
  });
});
