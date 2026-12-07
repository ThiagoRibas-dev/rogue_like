import * as ROT from 'rot-js';
import type { CampaignData } from '../types/campaign.types.ts';
import { type GameState, UIMode } from '../types/game-state.types.ts';
import { RESIZE_DEBOUNCE_MS } from '../constants/display.constants.ts';
import type { CampaignEditor } from '../editor/campaign_editor.ts';
import { setGameState, onStateChange, getGameState } from './game-loop.ts';
import { inputScopeManager } from './input/input_scope_manager.ts';
import { bindCanvasMouseControls } from './input/mouse_input.ts';
import { uiStore } from '../rendering/ui/core/ui_store.ts';
import { consumeDirtyDomains, markAllDomainsDirty, markDomainDirty, PresentationDomain } from './presentation_queue.ts';
import { renderPresenterFrame, invalidateViewportSnapshot } from '../rendering/presenter.ts';
import { recordEarlyReturn, recordPresenterFrame } from '../rendering/render_debug.ts';
import {
  flushPendingSave,
  installPersistenceLifecycleFlushListeners,
  uninstallPersistenceLifecycleFlushListeners
} from './persistence_service.ts';
import { syncDisplayLayout, configureDisplayForCampaign, syncFogOverlayCanvas } from '../rendering/display.ts';
import { createFreshGameState } from './bootstrap/world_entities_bootstrap.ts';
import { bindDOMControls, refreshRulesetList, refreshCampaignList } from './session/session_dom.ts';

// Re-export DOM and settings helpers
export * from './session/session_dom.ts';
export * from './session/session_settings.ts';

let lastKnownState: GameState | null = null;

/** Injectable scheduling/clock seam for `startGlobalPresenterLoop` (`M219`). */
export interface PresenterLoopOptions {
  readonly scheduleFrame?: ((callback: () => void) => void) | undefined;
  readonly now?: (() => number) | undefined;
}

/** Injectable lifecycle hooks for headless `initSession` verification (`M219`). */
export interface InitSessionOptions extends PresenterLoopOptions {
  readonly attachInput?: ((getState: () => GameState) => (() => void) | void) | undefined;
  readonly flushSave?: (() => void) | undefined;
}

/**
 * Creates the initial default GameState in MainMenu mode via `createFreshGameState`.
 */
export function createInitialMenuState(campaignId: string, campaign: CampaignData): GameState {
  return createFreshGameState({
    campaignId,
    campaign,
    uiMode: UIMode.MainMenu
  });
}

/**
 * Binds the reactive state subscriber for display and viewport zoom synchronization.
 */
export function bindStateSubscription(display: ROT.Display, _globalCampaignEditor: CampaignEditor): void {
  onStateChange((newState: GameState) => {
    if (lastKnownState && newState.campaignId !== lastKnownState.campaignId) {
      const basePrefix = import.meta.env?.BASE_URL ?? '/';
      const basePath = `${basePrefix}data/campaigns/${newState.campaignId}`;
      configureDisplayForCampaign(display, newState.campaign, basePath)
        .then(() => {
          syncFogOverlayCanvas(newState.campaign);
          syncDisplayLayout(display, newState);
          invalidateViewportSnapshot();
          markAllDomainsDirty();
        })
        .catch(console.error);
    }

    if (lastKnownState && newState.zoomLevel !== lastKnownState.zoomLevel) {
      syncDisplayLayout(display, newState);
      invalidateViewportSnapshot();
      markDomainDirty(PresentationDomain.Map);
    }
    lastKnownState = newState;
  });
}

/**
 * Starts the unified 60Hz presentation loop, rendering dirty domains and pruning expired VFX.
 * Returns a stop callback cancelling subsequent frame scheduling.
 */
export function startGlobalPresenterLoop(
  display: ROT.Display,
  globalCampaignEditor: CampaignEditor,
  options?: PresenterLoopOptions
): () => void {
  let stopped = false;
  const schedule = options?.scheduleFrame ?? ((cb: () => void): void => void requestAnimationFrame(cb));
  const nowFn = options?.now ?? ((): number => performance.now());

  function presenterLoop(): void {
    if (stopped) return;
    schedule(presenterLoop);
    const currentState = getGameState();
    if (!currentState) return;

    // Check transient visual effect expiration without triggering full persistence cascades
    const now = nowFn();
    if (currentState.visualEffects.some((e) => now > e.expiresAt)) {
      const nextEffects = currentState.visualEffects.filter((e) => now <= e.expiresAt);
      setGameState({ ...currentState, visualEffects: nextEffects });
      markDomainDirty(PresentationDomain.VFX);
    }

    const dirtyDomains = consumeDirtyDomains();
    recordPresenterFrame(dirtyDomains, currentState.uiMode);
    if (dirtyDomains.size === 0) {
      // Idle frames fire every animation frame; count them, never log them.
      recordEarlyReturn('loop-idle', true);
      return;
    }

    renderPresenterFrame(display, currentState, globalCampaignEditor, dirtyDomains);
  }

  schedule(presenterLoop);
  return (): void => {
    stopped = true;
  };
}

/**
 * Re-synchronises the display layout, fog overlay and canvas after the viewport
 * size changes, forcing a full redraw (dirty-cell diffing would otherwise skip
 * cells because the snapshot dimensions changed).
 *
 * Exported so regression tests can exercise it without a real window resize.
 *
 * @param display The ROT.Display instance.
 * @param state The current GameState (supplies theme + zoom + campaign).
 */
export function applyViewportResize(display: ROT.Display, state: GameState): void {
  syncDisplayLayout(display, state);
  syncFogOverlayCanvas(state.campaign);
  invalidateViewportSnapshot();
  markAllDomainsDirty();
}

/**
 * Initializes the full presentation and session lifecycle.
 * Returns a cleanup callback detaching window listeners and stopping the presenter loop.
 */
export function initSession(
  display: ROT.Display,
  globalCampaignEditor: CampaignEditor,
  initialState: GameState,
  options?: InitSessionOptions
): () => void {
  lastKnownState = initialState;
  refreshRulesetList();
  refreshCampaignList().catch(console.error);
  bindDOMControls(display);
  bindCanvasMouseControls(display);
  bindStateSubscription(display, globalCampaignEditor);

  const flushFn = options?.flushSave ?? flushPendingSave;
  const onBeforeUnload = (): void => {
    flushFn();
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  if (!options?.flushSave) {
    installPersistenceLifecycleFlushListeners();
  }

  // Re-layout and fully redraw after a viewport resize (debounced).
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  const onResize = (): void => {
    if (resizeTimer !== undefined) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      applyViewportResize(display, getGameState());
    }, RESIZE_DEBOUNCE_MS);
  };
  window.addEventListener('resize', onResize);

  // Initialize HUD and pass initial state to loop
  setGameState(initialState);
  uiStore.syncFromPresenter(initialState, false, new Set(Object.values(PresentationDomain)));
  markAllDomainsDirty();
  syncDisplayLayout(display, initialState);

  // Hook single global scoped keyboard dispatcher
  const inputCleanup = options?.attachInput
    ? options.attachInput(getGameState)
    : ((): void => {
        inputScopeManager.attachToWindow(getGameState);
      })();

  // Start unified 60Hz presenter loop
  const stopLoop = startGlobalPresenterLoop(display, globalCampaignEditor, options);

  return (): void => {
    stopLoop();
    if (resizeTimer !== undefined) {
      clearTimeout(resizeTimer);
      resizeTimer = undefined;
    }
    window.removeEventListener('beforeunload', onBeforeUnload);
    if (!options?.flushSave) {
      uninstallPersistenceLifecycleFlushListeners();
    }
    window.removeEventListener('resize', onResize);
    if (typeof inputCleanup === 'function') {
      inputCleanup();
    }
  };
}
