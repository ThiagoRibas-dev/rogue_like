import type { GameState } from '../types/game-state.types.ts';
import { UIMode } from '../types/game-state.types.ts';
import { saveGame } from './save.ts';
import { saveCurrentReplay } from './replay.ts';

/** Default debounce interval for non-critical game state writes in milliseconds. */
export const DEFAULT_PERSISTENCE_DEBOUNCE_MS = 500;

/** Optional flags controlling debounced persistence scheduling (`M219`). */
export interface ScheduleDebouncedSaveOptions {
  /** When `true` (default), allows persisting non-sandbox in-run modal modes (Inventory, Dialogue, Sheets, etc.). */
  readonly allowNonGameMode?: boolean | undefined;
}

const NON_PERSISTABLE_UI_MODES: ReadonlySet<UIMode> = new Set<UIMode>([
  UIMode.MainMenu,
  UIMode.RulesetSelect,
  UIMode.CampaignSelect,
  UIMode.Editor
]);

/**
 * Service managing debounced and transactional persistence for game states,
 * avoiding synchronous disk/storage bottlenecks in tight simulation loops.
 */
class PersistenceService {
  private pendingState: GameState | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly defaultDebounceMs = DEFAULT_PERSISTENCE_DEBOUNCE_MS;
  private lifecycleListenersInstalled = false;
  private visibilityHandler: (() => void) | null = null;
  private pageHideHandler: (() => void) | null = null;

  /**
   * Schedules a debounced save of the GameState. Cancels any previously pending timer.
   * Skips sandbox runs and pre-game/editor modes; persists active gameplay and in-run modal modes.
   * @param state The GameState to save.
   * @param delayMs Optional custom delay in milliseconds.
   * @param options Optional mode-gating configuration.
   */
  scheduleDebouncedSave(
    state: GameState,
    delayMs: number = this.defaultDebounceMs,
    options?: ScheduleDebouncedSaveOptions
  ): void {
    if (state.isSandbox) {
      return;
    }
    const allowNonGameMode = options?.allowNonGameMode ?? true;
    if (!allowNonGameMode && state.uiMode !== UIMode.Game) {
      return;
    }
    if (NON_PERSISTABLE_UI_MODES.has(state.uiMode)) {
      return;
    }
    this.pendingState = state;

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout((): void => {
      this.flushPendingSave();
    }, delayMs);
  }

  /**
   * Immediately saves the GameState as a transactional checkpoint (e.g. turn settle, pause, area change).
   * @param state The GameState to checkpoint.
   */
  saveCheckpoint(state: GameState): void {
    if (state.isSandbox) {
      return;
    }
    this.cancelPendingSave();
    saveGame(state);
  }

  /**
   * Flushes any pending debounced save immediately to localStorage.
   */
  flushPendingSave(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pendingState !== null) {
      const stateToSave = this.pendingState;
      this.pendingState = null;
      saveGame(stateToSave);
    }
  }

  /**
   * Cancels any pending scheduled save without writing.
   */
  cancelPendingSave(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingState = null;
  }

  /**
   * Checkpoints game over and flushes replay buffer.
   * @param state The terminal GameState.
   */
  checkpointGameOver(state: GameState): void {
    this.cancelPendingSave();
    saveCurrentReplay();
    saveGame(state);
  }

  /**
   * Whether a debounced save is currently pending in the timer queue.
   * @returns True if a save is scheduled.
   */
  hasPendingSave(): boolean {
    return this.pendingState !== null;
  }

  /**
   * Idempotently attaches browser `visibilitychange` (`hidden`) and `pagehide` handlers that
   * immediately flush any pending debounced save so closing/backgrounding a tab never drops state.
   */
  installLifecycleFlushListeners(): void {
    if (this.lifecycleListenersInstalled) return;
    this.visibilityHandler = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.flushPendingSave();
      }
    };
    this.pageHideHandler = (): void => {
      this.flushPendingSave();
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', this.pageHideHandler);
    }
    this.lifecycleListenersInstalled = true;
  }

  /**
   * Detaches browser lifecycle flush listeners attached by {@link installLifecycleFlushListeners}.
   */
  uninstallLifecycleFlushListeners(): void {
    if (!this.lifecycleListenersInstalled) return;
    if (
      this.visibilityHandler !== null &&
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
    if (
      this.pageHideHandler !== null &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('pagehide', this.pageHideHandler);
    }
    this.visibilityHandler = null;
    this.pageHideHandler = null;
    this.lifecycleListenersInstalled = false;
  }
}

/**
 * Singleton instance of PersistenceService.
 */
export const persistenceService = new PersistenceService();

/**
 * Schedules a debounced save of the game state.
 * @param state The current GameState.
 * @param delayMs Optional debounce delay in ms.
 * @param options Optional mode-gating configuration.
 */
export function scheduleDebouncedSave(
  state: GameState,
  delayMs?: number,
  options?: ScheduleDebouncedSaveOptions
): void {
  persistenceService.scheduleDebouncedSave(state, delayMs, options);
}

/**
 * Immediately saves the GameState as a transactional checkpoint.
 * @param state The GameState to checkpoint.
 */
export function saveCheckpoint(state: GameState): void {
  persistenceService.saveCheckpoint(state);
}

/**
 * Flushes any pending debounced save immediately to localStorage.
 */
export function flushPendingSave(): void {
  persistenceService.flushPendingSave();
}

/**
 * Cancels any pending scheduled save without writing.
 */
export function cancelPendingSave(): void {
  persistenceService.cancelPendingSave();
}

/**
 * Checkpoints game over and flushes replay buffer.
 * @param state The terminal GameState.
 */
export function checkpointGameOver(state: GameState): void {
  persistenceService.checkpointGameOver(state);
}

/**
 * Checks whether a save is currently pending in the queue.
 * @returns True if a save is queued.
 */
export function hasPendingSave(): boolean {
  return persistenceService.hasPendingSave();
}

/**
 * Idempotently installs browser `visibilitychange` and `pagehide` flush listeners.
 */
export function installPersistenceLifecycleFlushListeners(): void {
  persistenceService.installLifecycleFlushListeners();
}

/**
 * Detaches browser lifecycle flush listeners.
 */
export function uninstallPersistenceLifecycleFlushListeners(): void {
  persistenceService.uninstallLifecycleFlushListeners();
}
