/**
 * @file Canvas mouse controller for RimWorld / Dwarf Fortress Steam style pointer UX:
 * non-mutating hover tile inspection, left-click move/attack/smart-interact,
 * right-click floating context verb menu, and foldable HUD card controls.
 */

import type * as ROT from 'rot-js';
import { createMoveAction, createWaitAction } from '../../actions/core.actions.ts';
import { createApplyAction } from '../../actions/interaction.actions.ts';
import { createPickUpAction } from '../../actions/inventory.actions.ts';
import {
  createFireAimedAction,
  createMoveTargetAction,
  createToggleTargetingAction
} from '../../actions/targeting.actions.ts';
import { getCameraOffset, resolveActiveViewZ, resolveRenderedCellZAt } from '../../rendering/camera.ts';
import { uiStore } from '../../rendering/ui/core/ui_store.ts';
import { setHudDockDisplayRef } from '../../rendering/ui/hud_dock.ui.ts';
import { getVerbOptionsForTarget } from '../../systems/apply.system.ts';
import { computeRectNearestDelta } from '../../systems/movement_footprint.ts';
import { ComponentType, type PositionComponent } from '../../types/components.types.ts';
import { type EntityId, type GameState, UIMode } from '../../types/game-state.types.ts';
import { IntentType } from '../../types/intents/intent.enum.ts';
import type { ApplyIntentTarget } from '../../types/intents/interaction.intents.ts';
import { isHostile } from '../../utils/faction.ts';
import { getBresenhamLine } from '../../utils/grid.ts';
import { getTileAt, isInMapBounds } from '../../map/map_accessor.ts';
import { getComponent, getPlayerEntityId } from '../ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../ecs/ecs_spatial.ts';
import { getGameState, queuePlayerIntent, setGameState } from '../game-loop.ts';
import { setContextMenuAnchor, setHoveredTile } from '../hover_state.ts';
import { recordHoverTileChange } from '../performance.ts';
import { markDomainDirty, PresentationDomain } from '../presentation_queue.ts';
import { getIsPlayingReplay } from '../replay.ts';

/** Fallback viewport dimensions used when ROT.Display options omit width/height on unbounded maps. */
const DEFAULT_MOUSE_VIEWPORT_COLS = 50;
const DEFAULT_MOUSE_VIEWPORT_ROWS = 25;

/** Parameters for headless-testable pointer-to-world tile coordinate resolution. */
export interface PointerTileMappingInput {
  readonly viewportX: number;
  readonly viewportY: number;
  readonly displayWidth?: number | undefined;
  readonly displayHeight?: number | undefined;
  readonly cameraOffset?: { readonly x: number; readonly y: number } | undefined;
  readonly state: GameState;
}

/**
 * Maps viewport cell coordinates `(viewportX, viewportY)` into bounded world map coordinates
 * using explicit display dimensions (falling back to 50x25 when unbounded) and camera offset.
 *
 * @param input Explicit viewport coordinates, optional display dimensions, optional camera override, and state.
 * @returns World `(mapX, mapY)` tile coordinates or `null` if out of bounds.
 */
export function resolvePointerWorldCoords(
  input: PointerTileMappingInput
): { readonly mapX: number; readonly mapY: number } | null {
  const { viewportX, viewportY, displayWidth, displayHeight, cameraOffset, state } = input;
  if (viewportX < 0 || viewportY < 0) return null;

  const viewportW = displayWidth ?? (state.map.width > 0 ? state.map.width : DEFAULT_MOUSE_VIEWPORT_COLS);
  const viewportH = displayHeight ?? (state.map.height > 0 ? state.map.height : DEFAULT_MOUSE_VIEWPORT_ROWS);
  const { x: cameraX, y: cameraY } = cameraOffset ?? getCameraOffset(state, viewportW, viewportH);

  const mapX = viewportX + cameraX;
  const mapY = viewportY + cameraY;
  const viewZ = resolveActiveViewZ(state);
  if (!isInMapBounds(state.map, mapX, mapY, viewZ)) return null;

  return { mapX, mapY };
}

/**
 * Converts a DOM MouseEvent over the display canvas into world map coordinates `(mapX, mapY)`.
 */
function resolveEventWorldCoords(
  event: MouseEvent,
  display: ROT.Display,
  state: GameState
): { readonly mapX: number; readonly mapY: number } | null {
  const pos = display.eventToPosition(event);
  if (!Array.isArray(pos) || pos.length < 2) return null;
  const vx = pos[0];
  const vy = pos[1];
  if (typeof vx !== 'number' || typeof vy !== 'number') return null;

  const opts = display.getOptions();
  return resolvePointerWorldCoords({
    viewportX: vx,
    viewportY: vy,
    displayWidth: opts.width,
    displayHeight: opts.height,
    state
  });
}

/**
 * Opens the RimWorld-style floating context verb menu for the given world tile.
 */
function openContextVerbMenuAtTile(
  state: GameState,
  playerEntityId: EntityId,
  mapX: number,
  mapY: number,
  clientX: number,
  clientY: number
): void {
  const playerPos = getComponent(state, playerEntityId, ComponentType.Position) as PositionComponent | undefined;
  const baseZ = resolveActiveViewZ(state);
  const viewZ = resolveRenderedCellZAt(state, mapX, mapY, baseZ).z;
  const entitiesOnTile = getEntitiesAtPosition(state, mapX, mapY, viewZ);
  const otherEntityId = entitiesOnTile.find((id) => id !== playerEntityId);
  const playerW = Math.max(1, playerPos?.footprintWidth ?? 1);
  const playerH = Math.max(1, playerPos?.footprintHeight ?? 1);
  const isPlayerFootprintTile =
    playerPos !== undefined &&
    (playerPos.z ?? 0) === viewZ &&
    mapX >= playerPos.x &&
    mapX < playerPos.x + playerW &&
    mapY >= playerPos.y &&
    mapY < playerPos.y + playerH;

  let target: ApplyIntentTarget;
  if (otherEntityId !== undefined) {
    const isItem = getComponent(state, otherEntityId, ComponentType.Item) !== undefined;
    target = isItem ? { type: 'item', itemEntityId: otherEntityId } : { type: 'entity', entityId: otherEntityId };
  } else if (isPlayerFootprintTile) {
    target = { type: 'self' };
  } else {
    target = { type: 'tile', x: mapX, y: mapY, ...(viewZ !== 0 ? { z: viewZ } : {}) };
  }

  const verbOptions = getVerbOptionsForTarget(state, playerEntityId, target);
  const orderedAvailableVerbs = verbOptions.filter((opt) => opt.valid).map((opt) => opt.verb);

  setContextMenuAnchor({ x: clientX, y: clientY });
  setGameState({
    ...state,
    uiMode: UIMode.VerbMenu,
    verbMenu: {
      target,
      availableVerbs: orderedAvailableVerbs,
      verbOptions
    }
  });
}

/**
 * Handles a left-click on the map canvas to move, bump-attack, aim-fire, or smart-interact.
 */
function handleCanvasLeftClick(state: GameState, playerEntityId: EntityId, mapX: number, mapY: number): void {
  if (state.uiMode === UIMode.VerbMenu) {
    setContextMenuAnchor(null);
    setGameState({ ...state, uiMode: UIMode.Game, verbMenu: undefined });
    return;
  }

  if (state.uiMode !== UIMode.Game) return;

  // If targeting mode is active, move target to clicked tile and fire/throw
  if (state.targetingMode?.active) {
    const context = state.targetingMode.context;
    const dx = mapX - state.targetingMode.x;
    const dy = mapY - state.targetingMode.y;
    if (dx !== 0 || dy !== 0) {
      queuePlayerIntent(createMoveTargetAction(playerEntityId, dx, dy));
    }
    if (context?.verb === 'throw' && context.toolEntityId !== undefined) {
      const targetZ = state.targetingMode.z ?? 0;
      queuePlayerIntent(
        createApplyAction(
          playerEntityId,
          'throw',
          { type: 'tile', x: mapX, y: mapY, ...(targetZ !== 0 ? { z: targetZ } : {}) },
          context.toolEntityId
        )
      );
      queuePlayerIntent(createToggleTargetingAction(playerEntityId));
    } else {
      queuePlayerIntent(createFireAimedAction(playerEntityId));
    }
    return;
  }

  const playerPos = getComponent(state, playerEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!playerPos) return;

  const playerW = Math.max(1, playerPos.footprintWidth ?? 1);
  const playerH = Math.max(1, playerPos.footprintHeight ?? 1);
  const nearDelta = computeRectNearestDelta(playerPos.x, playerPos.y, playerW, playerH, mapX, mapY, 1, 1);
  const dx = nearDelta.dx;
  const dy = nearDelta.dy;

  // Clicked on any square of the player's own footprint: attack shared-square hostile, pick up item, or wait
  if (dx === 0 && dy === 0) {
    const entitiesHere = getEntitiesAtPosition(state, mapX, mapY, playerPos.z ?? 0);
    const hostileHere = entitiesHere.find(
      (id) =>
        id !== playerEntityId &&
        getComponent(state, id, ComponentType.Fighter) !== undefined &&
        isHostile(state, playerEntityId, id)
    );
    if (hostileHere !== undefined) {
      queuePlayerIntent({
        type: IntentType.MeleeAttack,
        entityId: playerEntityId,
        defenderId: hostileHere
      });
      return;
    }

    const hasItemOnTile = entitiesHere.some(
      (id) => id !== playerEntityId && getComponent(state, id, ComponentType.Item) !== undefined
    );
    if (hasItemOnTile) {
      queuePlayerIntent(createPickUpAction(playerEntityId));
    } else {
      queuePlayerIntent(createWaitAction(playerEntityId));
    }
    return;
  }

  // Orthogonal step (adjacent 4-way from any footprint edge): direct MoveAction
  if (Math.abs(dx) + Math.abs(dy) === 1) {
    queuePlayerIntent(createMoveAction(playerEntityId, dx, dy));
    return;
  }

  // Non-adjacent or diagonal tile: step 1 orthogonal tile along Bresenham path toward clicked tile
  const tile = getTileAt(state.map, mapX, mapY);
  if (!tile || (!tile.explored && !state.map.isFullyExplored)) return;

  const line = getBresenhamLine(playerPos.x, playerPos.y, mapX, mapY);
  const nextPt = line[1];
  if (!nextPt) return;

  const stepDx = nextPt.x - playerPos.x;
  const stepDy = nextPt.y - playerPos.y;
  if (stepDx !== 0 && stepDy !== 0) {
    // Prefer horizontal or vertical cardinal step if diagonal
    queuePlayerIntent(createMoveAction(playerEntityId, stepDx, 0));
  } else {
    queuePlayerIntent(createMoveAction(playerEntityId, stepDx, stepDy));
  }
}

/**
 * Binds canvas mouse hover, left-click smart action, right-click context verb menu,
 * and foldable HUD card buttons.
 *
 * @param display The ROT.Display instance.
 */
export function bindCanvasMouseControls(display: ROT.Display): void {
  setHudDockDisplayRef(display);

  const wrapper = document.getElementById('game-canvas-wrapper');
  if (wrapper) {
    wrapper.addEventListener('mousemove', (event: MouseEvent) => {
      if (getIsPlayingReplay()) return;
      const state = getGameState();
      if (state.uiMode !== UIMode.Game && state.uiMode !== UIMode.VerbMenu) return;

      const coords = resolveEventWorldCoords(event, display, state);
      if (
        state.targetingMode?.active &&
        coords &&
        (state.targetingMode.x !== coords.mapX || state.targetingMode.y !== coords.mapY)
      ) {
        const playerId = getPlayerEntityId(state);
        if (playerId !== undefined) {
          queuePlayerIntent(
            createMoveTargetAction(playerId, coords.mapX - state.targetingMode.x, coords.mapY - state.targetingMode.y)
          );
        }
      }
      if (setHoveredTile(coords ? { x: coords.mapX, y: coords.mapY } : null)) {
        recordHoverTileChange();
        markDomainDirty(PresentationDomain.Map);
        markDomainDirty(PresentationDomain.HUD);
      }
    });

    wrapper.addEventListener('mouseleave', () => {
      if (setHoveredTile(null)) {
        recordHoverTileChange();
        markDomainDirty(PresentationDomain.Map);
        markDomainDirty(PresentationDomain.HUD);
      }
    });

    wrapper.addEventListener('click', (event: MouseEvent) => {
      if (getIsPlayingReplay()) return;
      const state = getGameState();
      const playerEntityId = getPlayerEntityId(state);
      if (playerEntityId === undefined) return;

      const coords = resolveEventWorldCoords(event, display, state);
      if (!coords) return;

      handleCanvasLeftClick(state, playerEntityId, coords.mapX, coords.mapY);
    });

    wrapper.addEventListener('contextmenu', (event: MouseEvent) => {
      event.preventDefault();
      if (getIsPlayingReplay()) return;
      const state = getGameState();
      if (state.uiMode !== UIMode.Game && state.uiMode !== UIMode.VerbMenu) return;

      const playerEntityId = getPlayerEntityId(state);
      if (playerEntityId === undefined) return;

      const coords = resolveEventWorldCoords(event, display, state);
      if (!coords) return;

      openContextVerbMenuAtTile(state, playerEntityId, coords.mapX, coords.mapY, event.clientX, event.clientY);
    });
  }

  // Bind edge icon tabs (click icon -> expand card from screen edge)
  document.querySelectorAll<HTMLButtonElement>('.hud-edge-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const card = tabBtn.closest('.hud-card');
      if (!card) return;
      card.classList.remove('folded');
      const foldBtn = card.querySelector<HTMLButtonElement>('.hud-fold-btn');
      foldBtn?.setAttribute('aria-expanded', 'true');
      syncMasterEdgeToggleIcon();
    });
  });

  // Bind card header collapse buttons (click « / » -> collapse card to edge icon)
  document.querySelectorAll<HTMLButtonElement>('.hud-fold-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const card = btn.closest('.hud-card');
      if (!card) return;
      card.classList.add('folded');
      btn.setAttribute('aria-expanded', 'false');
      syncMasterEdgeToggleIcon();
    });
  });

  // Bind collapse/expand-all HUD toggle button [Tab]
  const btnFoldAll = document.getElementById('btn-toggle-hud-fold');
  btnFoldAll?.addEventListener('click', () => {
    toggleAllHudPanelsFolded();
  });
}

/**
 * Synchronizes the master edge toggle button icon (`⊞` vs `⊟`) based on whether any HUD card is open.
 */
function syncMasterEdgeToggleIcon(): void {
  const btnFoldAll = document.getElementById('btn-toggle-hud-fold');
  if (!btnFoldAll) return;
  const anyExpanded = document.querySelector('.hud-card:not(.folded)') !== null;
  const iconSpan = btnFoldAll.querySelector('.hud-edge-icon');
  if (iconSpan) {
    iconSpan.textContent = anyExpanded ? '⊟' : '⊞';
  }
}

/**
 * Toggles all floating side HUD cards between 44x44px edge icons and expanded panels (`[Tab]`).
 */
export function toggleAllHudPanelsFolded(): void {
  uiStore.toggleHudFolded();
  const cards = Array.from(document.querySelectorAll<HTMLElement>('.hud-card'));
  if (cards.length === 0) return;

  const anyExpanded = cards.some((card) => !card.classList.contains('folded'));
  for (const card of cards) {
    card.classList.toggle('folded', anyExpanded);
    const foldBtn = card.querySelector<HTMLButtonElement>('.hud-fold-btn');
    foldBtn?.setAttribute('aria-expanded', String(!anyExpanded));
  }
  syncMasterEdgeToggleIcon();
}
