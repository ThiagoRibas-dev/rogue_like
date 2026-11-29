/**
 * @file Dedicated DOM and canvas view for visual effects (floating combat text) and sprite-mode fog of war overlays.
 */

import type { Display } from 'rot-js';
import type { VisualEffectDTO, FogOverlayDTO, GlyphOverlayDTO } from '../viewport_snapshot.types.ts';

/**
 * Calculates the rendered pixel tile dimensions and offsets of the ROT.js canvas element.
 *
 * @param canvas The HTMLCanvasElement container of the display.
 * @param viewportW Viewport width in cells.
 * @param viewportH Viewport height in cells.
 * @returns Pixel metrics including tile width/height and offsets.
 */
export function getTilePixelMetrics(
  canvas: HTMLCanvasElement,
  viewportW: number,
  viewportH: number
): {
  readonly tileWidthPx: number;
  readonly tileHeightPx: number;
  readonly offsetX: number;
  readonly offsetY: number;
} {
  return {
    tileWidthPx: canvas.clientWidth / viewportW,
    tileHeightPx: canvas.clientHeight / viewportH,
    offsetX: canvas.offsetLeft,
    offsetY: canvas.offsetTop
  };
}

/**
 * Synchronizes floating visual effect DOM elements with the current presentational list.
 *
 * @param visualEffects List of active visual effect DTOs in this frame.
 * @param display The ROT.js Display instance.
 * @param viewportW Viewport width in cells.
 * @param viewportH Viewport height in cells.
 */
export function renderVisualEffectsOverlay(
  visualEffects: ReadonlyArray<VisualEffectDTO>,
  display: Display,
  viewportW: number,
  viewportH: number
): void {
  const overlay = document.getElementById('effects-overlay');
  if (!overlay) return;

  const canvas = display.getContainer() as HTMLCanvasElement | null;
  if (!canvas) return;

  const activeIds = new Set(visualEffects.map((e) => e.id));

  // Remove DOM elements for expired effects (preserving the #tactical-overlay canvas)
  Array.from(overlay.children).forEach((child) => {
    if (child.id !== 'tactical-overlay' && !activeIds.has(child.id)) {
      overlay.removeChild(child);
    }
  });

  const { tileWidthPx, tileHeightPx, offsetX, offsetY } = getTilePixelMetrics(canvas, viewportW, viewportH);

  for (const effect of visualEffects) {
    let el = document.getElementById(effect.id);
    if (!el) {
      el = document.createElement('div');
      el.id = effect.id;
      el.className = effect.anchor === 'above_actor' ? 'visual-effect visual-effect--above-actor' : 'visual-effect';
      el.textContent = effect.content;
      el.style.color = effect.color;
      overlay.appendChild(el);
    }

    if (effect.inViewport) {
      el.style.display = 'block';
      const pxX = offsetX + effect.vx * tileWidthPx + tileWidthPx / 2;
      const pxY =
        effect.anchor === 'above_actor'
          ? offsetY + effect.vy * tileHeightPx
          : offsetY + effect.vy * tileHeightPx + tileHeightPx / 2;
      el.style.left = `${pxX}px`;
      el.style.top = `${pxY}px`;
    } else {
      el.style.display = 'none';
    }
  }
}

/**
 * Synchronizes the secondary 2D fog-of-war canvas overlay in sprite mode.
 *
 * @param fogOverlay Presentational fog overlay DTO.
 * @param display The ROT.js Display instance.
 */
export function renderFogOverlayCanvas(
  fogOverlay: FogOverlayDTO,
  glyphOverlays: ReadonlyArray<GlyphOverlayDTO>,
  display: Display
): void {
  const overlayCanvas = document.getElementById('fog-overlay') as HTMLCanvasElement | null;
  if (!overlayCanvas) return;

  const ctx = overlayCanvas.getContext('2d');
  if (!ctx) return;

  if (!fogOverlay.active) {
    ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    return;
  }

  const canvas = display.getContainer() as HTMLCanvasElement | null;
  if (!canvas) return;

  const targetW = Math.max(1, canvas.clientWidth);
  const targetH = Math.max(1, canvas.clientHeight);
  if (overlayCanvas.width !== targetW || overlayCanvas.height !== targetH) {
    overlayCanvas.width = targetW;
    overlayCanvas.height = targetH;
  }
  overlayCanvas.style.left = `${canvas.offsetLeft}px`;
  overlayCanvas.style.top = `${canvas.offsetTop}px`;
  overlayCanvas.style.width = `${targetW}px`;
  overlayCanvas.style.height = `${targetH}px`;

  const { tileWidthPx, tileHeightPx } = getTilePixelMetrics(canvas, fogOverlay.viewportW, fogOverlay.viewportH);

  ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  for (const cell of fogOverlay.cells) {
    const pxX = cell.vx * tileWidthPx;
    const pxY = cell.vy * tileHeightPx;

    ctx.fillStyle = `rgba(0, 0, 0, ${cell.alpha})`;
    ctx.fillRect(Math.floor(pxX), Math.floor(pxY), Math.ceil(tileWidthPx), Math.ceil(tileHeightPx));
  }

  // ASCII-glyph fallbacks: ROT's tile backend cannot draw text, so anything without
  // a resolvable sprite is painted here as its glyph instead of a placeholder sprite.
  if (glyphOverlays.length > 0) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.max(8, Math.floor(tileHeightPx * 0.85))}px monospace`;

    for (const overlay of glyphOverlays) {
      const pxX = overlay.vx * tileWidthPx;
      const pxY = overlay.vy * tileHeightPx;

      if (overlay.bg !== 'transparent') {
        ctx.fillStyle = overlay.bg;
        ctx.fillRect(Math.floor(pxX), Math.floor(pxY), Math.ceil(tileWidthPx), Math.ceil(tileHeightPx));
      }
      ctx.fillStyle = overlay.fg;
      ctx.fillText(overlay.glyph, pxX + tileWidthPx / 2, pxY + tileHeightPx / 2);
    }
  }
}

/**
 * Dispatches both visual effects and fog overlay presentation updates.
 *
 * @param visualEffects List of active visual effect DTOs.
 * @param fogOverlay Presentational fog overlay DTO.
 * @param display The ROT.js Display instance.
 * @param viewportW Viewport width in cells.
 * @param viewportH Viewport height in cells.
 */
export function renderVFXAndFogOverlay(
  visualEffects: ReadonlyArray<VisualEffectDTO>,
  fogOverlay: FogOverlayDTO,
  glyphOverlays: ReadonlyArray<GlyphOverlayDTO>,
  display: Display,
  viewportW: number,
  viewportH: number
): void {
  renderVisualEffectsOverlay(visualEffects, display, viewportW, viewportH);
  renderFogOverlayCanvas(fogOverlay, glyphOverlays, display);
}
