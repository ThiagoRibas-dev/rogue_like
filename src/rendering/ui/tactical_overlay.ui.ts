/**
 * @file Dedicated 2D canvas overlay view for RimWorld/Dwarf Fortress tactical telemetry:
 * warm torchlight FOV radial lighting, unit micro health bars, faction hostility pips,
 * status indicators, path preview dots, and corner-bracket cursor.
 */

import type { Display } from 'rot-js';
import {
  FF_WARNING_COLOR_AMBER,
  FF_WARNING_COLOR_CRIMSON,
  FF_WARNING_MARKER_GLYPH
} from '../../constants/friendly_fire.constants.ts';
import { TACTICAL_COLORS } from '../../constants/ui.constants.ts';
import type { TacticalAttitude, TacticalViewportDTO } from '../viewport_snapshot.types.ts';
import { getTilePixelMetrics } from './vfx_overlay.ui.ts';

/** Ratio of health bar height to cell height. */
const BAR_HEIGHT_RATIO = 0.14;
/** Minimum pixel height for a unit micro health bar. */
const MIN_BAR_HEIGHT_PX = 3;
/** Ratio of corner bracket arm length to cell size. */
const BRACKET_ARM_RATIO = 0.28;
/** Minimum HP ratio threshold for green health bar color. */
const HP_HIGH_THRESHOLD = 0.65;
/** Minimum HP ratio threshold for amber health bar color. */
const HP_MID_THRESHOLD = 0.35;

/**
 * Resolves the hex color for a given tactical attitude.
 */
function getAttitudeColor(attitude: TacticalAttitude | 'terrain'): string {
  switch (attitude) {
    case 'hostile':
      return TACTICAL_COLORS.hostile;
    case 'friendly':
      return TACTICAL_COLORS.friendly;
    case 'neutral':
      return TACTICAL_COLORS.neutral;
    case 'player':
      return TACTICAL_COLORS.player;
    case 'terrain':
      return TACTICAL_COLORS.terrain;
  }
}

/**
 * Ensures the `#tactical-overlay` canvas exists inside `#effects-overlay` and matches the display canvas dimensions.
 */
function ensureTacticalCanvas(displayCanvas: HTMLCanvasElement): HTMLCanvasElement | null {
  const effectsOverlay = document.getElementById('effects-overlay');
  if (!effectsOverlay) return null;

  let tacCanvas = document.getElementById('tactical-overlay') as HTMLCanvasElement | null;
  if (!tacCanvas) {
    tacCanvas = document.createElement('canvas');
    tacCanvas.id = 'tactical-overlay';
    tacCanvas.className = 'tactical-overlay-canvas';
    tacCanvas.style.position = 'absolute';
    tacCanvas.style.top = '0';
    tacCanvas.style.left = '0';
    tacCanvas.style.width = '100%';
    tacCanvas.style.height = '100%';
    tacCanvas.style.pointerEvents = 'none';
    effectsOverlay.insertBefore(tacCanvas, effectsOverlay.firstChild);
  }

  const targetW = Math.max(1, displayCanvas.clientWidth);
  const targetH = Math.max(1, displayCanvas.clientHeight);
  if (tacCanvas.width !== targetW || tacCanvas.height !== targetH) {
    tacCanvas.width = targetW;
    tacCanvas.height = targetH;
  }
  tacCanvas.style.left = `${displayCanvas.offsetLeft}px`;
  tacCanvas.style.top = `${displayCanvas.offsetTop}px`;
  tacCanvas.style.width = `${targetW}px`;
  tacCanvas.style.height = `${targetH}px`;

  return tacCanvas;
}

/**
 * Renders the tactical telemetry overlay onto `#tactical-overlay` using the pure TacticalViewportDTO.
 *
 * @param tactical Presentational tactical viewport DTO.
 * @param display The ROT.js Display instance.
 * @param viewportW Viewport width in grid cells.
 * @param viewportH Viewport height in grid cells.
 */
export function renderTacticalOverlay(
  tactical: TacticalViewportDTO,
  display: Display,
  viewportW: number,
  viewportH: number
): void {
  const displayCanvas = display.getContainer() as HTMLCanvasElement | null;
  if (!displayCanvas) return;

  const tacCanvas = ensureTacticalCanvas(displayCanvas);
  if (!tacCanvas) return;

  const ctx = tacCanvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, tacCanvas.width, tacCanvas.height);

  const { tileWidthPx, tileHeightPx } = getTilePixelMetrics(displayCanvas, viewportW, viewportH);
  if (tileWidthPx <= 0 || tileHeightPx <= 0) return;

  // 1. Warm Torchlight FOV (strictly clipped to currently visible FOV tiles so unexplored void stays pure black)
  if (tactical.playerVx !== null && tactical.playerVy !== null && tactical.visibleCells.length > 0) {
    ctx.save();
    ctx.beginPath();
    for (const cell of tactical.visibleCells) {
      ctx.rect(
        Math.floor(cell.vx * tileWidthPx),
        Math.floor(cell.vy * tileHeightPx),
        Math.ceil(tileWidthPx),
        Math.ceil(tileHeightPx)
      );
    }
    ctx.clip();

    const cx = (tactical.playerVx + 0.5) * tileWidthPx;
    const cy = (tactical.playerVy + 0.5) * tileHeightPx;
    const innerRadius = Math.max(tileWidthPx * 1.2, tactical.fovRadius * tileWidthPx * 0.3);
    const outerRadius = Math.max(innerRadius + 10, tactical.fovRadius * tileWidthPx * 1.15);

    const grad = ctx.createRadialGradient(cx, cy, innerRadius * 0.15, cx, cy, outerRadius);
    grad.addColorStop(0, TACTICAL_COLORS.torchInner);
    grad.addColorStop(0.6, TACTICAL_COLORS.torchMid);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, tacCanvas.width, tacCanvas.height);
    ctx.restore();
  }

  const options = display.getOptions();
  const isTileLayout = options.layout === 'tile';
  const tileSet = options.tileSet ?? null;
  const tileMap = options.tileMap;
  const srcTileW = options.tileWidth ?? tileWidthPx;
  const srcTileH = options.tileHeight ?? tileHeightPx;

  // 2. Multi-Tile Footprints, Sub-Tile Scaling, Unit Micro Health Bars, Attitude Pips & Status Dots
  for (const badge of tactical.unitBadges) {
    const fw = Math.max(1, badge.footprintW ?? 1);
    const fh = Math.max(1, badge.footprintH ?? 1);
    const subScale = badge.subTileScale ?? 1;
    const cellX = badge.vx * tileWidthPx;
    const cellY = badge.vy * tileHeightPx;
    const boxW = fw * tileWidthPx;
    const boxH = fh * tileHeightPx;
    const isMultiTile = fw > 1 || fh > 1;
    const isSubTile = !isMultiTile && subScale < 1;

    if (isMultiTile) {
      ctx.save();
      ctx.fillStyle = TACTICAL_COLORS.footprintFill;
      ctx.fillRect(Math.floor(cellX + 1), Math.floor(cellY + 1), Math.floor(boxW - 2), Math.floor(boxH - 2));
      ctx.strokeStyle = badge.isSqueezing === true ? TACTICAL_COLORS.squeezingBorder : getAttitudeColor(badge.attitude);
      ctx.lineWidth = 2;
      if (badge.isSqueezing === true) {
        ctx.setLineDash([4, 3]);
      }
      ctx.strokeRect(Math.floor(cellX + 1), Math.floor(cellY + 1), Math.floor(boxW - 2), Math.floor(boxH - 2));
      ctx.restore();

      const coords = badge.spriteId ? tileMap?.[badge.spriteId] : undefined;
      if (isTileLayout && tileSet && coords) {
        ctx.drawImage(
          tileSet,
          coords[0],
          coords[1],
          srcTileW,
          srcTileH,
          Math.floor(cellX + 2),
          Math.floor(cellY + 2),
          Math.max(4, Math.floor(boxW - 4)),
          Math.max(4, Math.floor(boxH - 4))
        );
      } else if (badge.glyph) {
        ctx.save();
        const fontPx = Math.max(10, Math.floor(Math.min(boxW, boxH) * 0.62));
        ctx.font = `bold ${fontPx}px monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = badge.fg ?? getAttitudeColor(badge.attitude);
        ctx.fillText(badge.glyph, cellX + boxW / 2, cellY + boxH / 2);
        ctx.restore();
      }
    } else if (isSubTile) {
      const subW = Math.max(4, tileWidthPx * subScale);
      const subH = Math.max(4, tileHeightPx * subScale);
      const subX = badge.isSharedTile === true ? cellX + tileWidthPx - subW - 2 : cellX + (tileWidthPx - subW) / 2;
      const subY = badge.isSharedTile === true ? cellY + tileHeightPx - subH - 2 : cellY + (tileHeightPx - subH) / 2;
      const coords = badge.spriteId ? tileMap?.[badge.spriteId] : undefined;
      if (isTileLayout && tileSet && coords) {
        ctx.drawImage(tileSet, coords[0], coords[1], srcTileW, srcTileH, subX, subY, subW, subH);
      } else if (badge.glyph) {
        ctx.save();
        const fontPx = Math.max(8, Math.floor(subH * 0.85));
        ctx.font = `bold ${fontPx}px monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = badge.fg ?? getAttitudeColor(badge.attitude);
        ctx.fillText(badge.glyph, subX + subW / 2, subY + subH / 2);
        ctx.restore();
      }
    }

    // Draw hostility / attitude pip in top-left of non-player units
    if (badge.attitude !== 'player') {
      const pipSize = Math.max(3, Math.floor(Math.min(tileWidthPx, tileHeightPx) * 0.18));
      ctx.fillStyle = getAttitudeColor(badge.attitude);
      ctx.fillRect(Math.floor(cellX + 2), Math.floor(cellY + 2), pipSize, pipSize);
    }

    // Draw status effect pips in top-right
    for (let i = 0; i < badge.statusColors.length; i++) {
      const color = badge.statusColors[i];
      if (!color) continue;
      const pipSize = Math.max(3, Math.floor(Math.min(tileWidthPx, tileHeightPx) * 0.16));
      const px = cellX + boxW - 2 - (i + 1) * (pipSize + 2);
      const py = cellY + 2;
      ctx.fillStyle = color;
      ctx.fillRect(Math.floor(px), Math.floor(py), pipSize, pipSize);
    }

    // Draw micro health bar along bottom edge (always shown for injured units or hostiles)
    if (badge.hpRatio < 1 || badge.attitude === 'hostile') {
      const barH = Math.max(MIN_BAR_HEIGHT_PX, Math.floor(tileHeightPx * BAR_HEIGHT_RATIO));
      const padX = Math.max(1, Math.floor(tileWidthPx * 0.08));
      const barW = Math.max(4, boxW - padX * 2);
      const barX = cellX + padX;
      const barY = cellY + boxH - barH - 1;

      ctx.fillStyle = TACTICAL_COLORS.hpBg;
      ctx.fillRect(Math.floor(barX), Math.floor(barY), Math.floor(barW), barH);

      const fillW = Math.max(1, Math.floor(barW * badge.hpRatio));
      ctx.fillStyle =
        badge.hpRatio >= HP_HIGH_THRESHOLD
          ? TACTICAL_COLORS.hpHigh
          : badge.hpRatio >= HP_MID_THRESHOLD
            ? TACTICAL_COLORS.hpMid
            : TACTICAL_COLORS.hpLow;
      ctx.fillRect(Math.floor(barX), Math.floor(barY), fillW, barH);
    }
  }

  // 3. Path Preview Breadcrumbs & Corner-Bracket Cursor
  if (tactical.cursor !== null) {
    const cursor = tactical.cursor;
    const dotRadius = Math.max(2, Math.floor(Math.min(tileWidthPx, tileHeightPx) * 0.12));

    for (let i = 0; i < cursor.pathSteps.length; i++) {
      const step = cursor.pathSteps[i];
      if (!step) continue;
      // Don't draw a breadcrumb dot over the final cursor cell itself
      if (step.vx === cursor.vx && step.vy === cursor.vy) continue;

      const sx = (step.vx + 0.5) * tileWidthPx;
      const sy = (step.vy + 0.5) * tileHeightPx;
      ctx.fillStyle = step.blocked ? TACTICAL_COLORS.pathBlocked : TACTICAL_COLORS.pathDot;
      ctx.beginPath();
      ctx.arc(sx, sy, dotRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    const cx = cursor.vx * tileWidthPx;
    const cy = cursor.vy * tileHeightPx;
    const armX = Math.max(4, Math.floor(tileWidthPx * BRACKET_ARM_RATIO));
    const armY = Math.max(4, Math.floor(tileHeightPx * BRACKET_ARM_RATIO));

    const ffWarning = cursor.friendlyFireWarning;
    const warningColor =
      ffWarning !== undefined
        ? ffWarning.severity === 'critical'
          ? FF_WARNING_COLOR_CRIMSON
          : FF_WARNING_COLOR_AMBER
        : undefined;

    ctx.strokeStyle = warningColor ?? getAttitudeColor(cursor.attitude);
    ctx.lineWidth = warningColor !== undefined ? 3 : 2;

    ctx.beginPath();
    // Top-left bracket
    ctx.moveTo(cx + 1, cy + armY);
    ctx.lineTo(cx + 1, cy + 1);
    ctx.lineTo(cx + armX, cy + 1);
    // Top-right bracket
    ctx.moveTo(cx + tileWidthPx - armX, cy + 1);
    ctx.lineTo(cx + tileWidthPx - 1, cy + 1);
    ctx.lineTo(cx + tileWidthPx - 1, cy + armY);
    // Bottom-right bracket
    ctx.moveTo(cx + tileWidthPx - 1, cy + tileHeightPx - armY);
    ctx.lineTo(cx + tileWidthPx - 1, cy + tileHeightPx - 1);
    ctx.lineTo(cx + tileWidthPx - armX, cy + tileHeightPx - 1);
    // Bottom-left bracket
    ctx.moveTo(cx + armX, cy + tileHeightPx - 1);
    ctx.lineTo(cx + 1, cy + tileHeightPx - 1);
    ctx.lineTo(cx + 1, cy + tileHeightPx - armY);
    ctx.stroke();

    // 4. Diegetic Friendly-Fire Exposure Markers & Cursor Warning Label
    if (ffWarning !== undefined && warningColor !== undefined) {
      const markerFontPx = Math.max(10, Math.floor(tileHeightPx * 0.55));
      ctx.font = `bold ${markerFontPx}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const coord of ffWarning.affectedCoords) {
        const ax = coord.vx * tileWidthPx;
        const ay = coord.vy * tileHeightPx;
        ctx.strokeStyle = warningColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(ax + 1, ay + 1, tileWidthPx - 2, tileHeightPx - 2);
        ctx.fillStyle = warningColor;
        ctx.fillText(FF_WARNING_MARKER_GLYPH, ax + tileWidthPx * 0.5, ay + tileHeightPx * 0.25);
      }

      const labelFontPx = 11;
      ctx.font = `bold ${labelFontPx}px monospace`;
      const textWidth = ctx.measureText(ffWarning.label).width;
      const padX = 5;
      const boxW = Math.ceil(textWidth + padX * 2);
      const boxH = labelFontPx + 6;
      const labelX = Math.max(
        2,
        Math.min(ctx.canvas.width - boxW - 2, Math.floor(cx + tileWidthPx * 0.5 - boxW * 0.5))
      );
      const labelY = cy - boxH - 4 >= 2 ? cy - boxH - 4 : cy + tileHeightPx + 4;
      ctx.fillStyle = 'rgba(15, 10, 10, 0.88)';
      ctx.fillRect(labelX, labelY, boxW, boxH);
      ctx.strokeStyle = warningColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(labelX, labelY, boxW, boxH);
      ctx.fillStyle = warningColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(ffWarning.label, labelX + padX, labelY + boxH * 0.5);
    }
  }
}
