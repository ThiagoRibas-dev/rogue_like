import type { ViewportSnapshot } from '../../src/rendering/viewport_snapshot.types.ts';
import { test, expect, describe } from 'bun:test';
import { mountDisplayWithFogOverlay, drawCell, syncDisplayLayout } from '../../src/rendering/display.ts';
import { loadCampaignFromDisk, buildGameState, makeRecordingDisplay } from '../_helpers/fixtures.ts';
import { updateExploredTiles } from '../../src/systems/map.system.ts';
import { buildViewportSnapshot } from '../../src/rendering/viewport_snapshot.ts';
import { render } from '../../src/rendering/renderer.ts';
import { applyViewportResize } from '../../src/core/session_controller.ts';
import { consumeDirtyDomains, PresentationDomain } from '../../src/core/presentation_queue.ts';
import { DEFAULT_VIEWPORT_TILE_HEIGHT_PERCENT } from '../../src/constants/display.constants.ts';
import { getCameraOffset } from '../../src/rendering/camera.ts';
import { addComponent, queryEntities } from '../../src/core/ecs/ecs_core.ts';
import { ComponentType } from '../../src/types/components.types.ts';

describe('Canvas Mount & Fog Overlay Lifecycle', () => {
  interface FakeCanvas {
    id: string;
    parentElement: FakeContainer | null;
    remove(): void;
  }

  interface FakeContainer {
    id: string;
    style: Record<string, string>;
    children: FakeCanvas[];
    appendChild(el: FakeCanvas): void;
    insertBefore(el: FakeCanvas, ref: FakeCanvas): void;
    querySelectorAll(): FakeCanvas[];
  }

  function makeCanvas(id: string): FakeCanvas {
    return {
      id,
      parentElement: null,
      remove(): void {
        const parent = this.parentElement;
        if (!parent) return;
        const index = parent.children.indexOf(this);
        if (index >= 0) parent.children.splice(index, 1);
        this.parentElement = null;
      }
    };
  }

  function makeContainer(): FakeContainer {
    const container: FakeContainer = {
      id: 'game-canvas-wrapper',
      style: {},
      children: [],
      appendChild(el: FakeCanvas): void {
        el.parentElement = container;
        container.children.push(el);
      },
      insertBefore(el: FakeCanvas, ref: FakeCanvas): void {
        el.parentElement = container;
        const index = container.children.indexOf(ref);
        if (index >= 0) container.children.splice(index, 0, el);
        else container.children.push(el);
      },
      querySelectorAll(): FakeCanvas[] {
        return container.children.slice();
      }
    };
    return container;
  }

  test('re-mount removes the stale canvas when ROT reallocates it', () => {
    const campaign = loadCampaignFromDisk('megacampaign'); // ASCII → no fog overlay
    const container = makeContainer();
    const canvasA = makeCanvas('canvas-A');
    const canvasB = makeCanvas('canvas-B');
    let current = canvasA;

    const previousDocument = (globalThis as Record<string, unknown>)['document'];
    (globalThis as Record<string, unknown>)['document'] = {
      getElementById: (id: string) => (id === 'game-canvas-wrapper' ? container : null),
      querySelector: () => null,
      createElement: () => makeCanvas('fog-overlay')
    };

    try {
      const display = { getContainer: () => current };

      mountDisplayWithFogOverlay(display as never, campaign);
      expect(container.children.map((c) => c.id)).toEqual(['canvas-A']);

      // Simulate ROT allocating a fresh canvas on a layout change.
      current = canvasB;
      mountDisplayWithFogOverlay(display as never, campaign);

      expect(container.children.map((c) => c.id)).toEqual(['canvas-B']);
      expect(container.children.length).toBe(1);
    } finally {
      (globalThis as Record<string, unknown>)['document'] = previousDocument;
    }
  });

});

describe('Renderer Sprite & ASCII DrawCell', () => {
  function buildSnap(): { snap: ViewportSnapshot; width: number; height: number } {
    const campaign = loadCampaignFromDisk('default');
    const state = updateExploredTiles(buildGameState(campaign));
    const width = campaign.theme.ui.displayWidth;
    const height = campaign.theme.ui.displayHeight;
    const snap = buildViewportSnapshot(state, width, height);
    return { snap, width, height };
  }

  test('render emits draw calls for explored cells', () => {
    const { snap, width, height } = buildSnap();
    const { display, draws } = makeRecordingDisplay(width, height);

    const drawCalls = render(display as never, snap, undefined);
    expect(drawCalls).toBeGreaterThan(0);
    expect(draws.length).toBe(drawCalls);
  });

  test('sprite-mode render never passes a glyph character as a sprite key', () => {
    const { snap, width, height } = buildSnap();
    const { display, draws } = makeRecordingDisplay(width, height);

    render(display as never, snap, undefined);

    const glyphChars = new Set(['X', '.', '#', '<', '>', '~', '8', '@', '%', '?', '!', ' ', 'o', 'g', 'T', 's']);
    for (const draw of draws) {
      const chars = Array.isArray(draw.chars) ? (draw.chars as unknown[]) : [draw.chars];
      for (const ch of chars) {
        expect(glyphChars.has(String(ch))).toBe(false);
      }
    }
  });

  test('sprite-mode highlight does not fabricate a sprite key for the glyph', () => {
    const { snap, width, height } = buildSnap();
    const { display, draws } = makeRecordingDisplay(width, height);

    const idx = snap.cells.findIndex((c) => c.isExplored);
    const highlighted = {
      ...snap,
      cells: snap.cells.map((c, i) =>
        i === idx ? { ...c, highlight: { glyph: 'X', fg: '#000000', bg: '#ffff00' } } : c
      )
    };

    render(display as never, highlighted, snap);

    const chars = draws.flatMap((d) => (Array.isArray(d.chars) ? (d.chars as unknown[]) : [d.chars]));
    expect(chars.map(String)).not.toContain('X');
  });

  test('ASCII drawCell never clears with a transparent background', () => {
    const calls: Array<{ bg: unknown }> = [];
    const display = {
      draw: (_x: number, _y: number, _ch: unknown, _fg: unknown, bg: unknown) => {
        calls.push({ bg });
      }
    };

    drawCell(
      display as never,
      1,
      1,
      false,
      { glyph: '.', fg: '#ffffff', bg: '#000000' },
      [{ glyph: '@', fg: '#ffffff', bg: 'transparent' }]
    );

    expect(calls.length).toBe(1);
    expect(calls[0]?.bg).not.toBe('transparent');
    expect(calls[0]?.bg).toBe('#000000');
  });

  test('ASCII drawCell falls back to an opaque colour when both bgs are transparent', () => {
    const calls: Array<{ bg: unknown }> = [];
    const display = {
      draw: (_x: number, _y: number, _ch: unknown, _fg: unknown, bg: unknown) => {
        calls.push({ bg });
      }
    };

    drawCell(
      display as never,
      1,
      1,
      false,
      { glyph: '.', fg: '#ffffff', bg: 'transparent' },
      [{ glyph: '@', fg: '#ffffff', bg: 'transparent' }]
    );

    expect(calls[0]?.bg).toBe('#000000');
  });

});

describe('Viewport Resize, SyncDisplayLayout & Camera Overscroll', () => {
  test('applyViewportResize re-syncs layout and forces a full redraw', () => {
    const campaign = loadCampaignFromDisk('megacampaign'); // ASCII → no fog overlay canvas
    const state = buildGameState(campaign);

    consumeDirtyDomains(); // start from a clean dirty set

    const setOptionsCalls: unknown[] = [];
    const display = {
      getOptions: () => ({ width: 50, height: 25 }),
      setOptions: (options: unknown) => {
        setOptionsCalls.push(options);
      },
      _backend: { _spacingX: 8, _spacingY: 16 }
    };

    const previousDocument = (globalThis as Record<string, unknown>)['document'];
    (globalThis as Record<string, unknown>)['document'] = { getElementById: () => null };

    try {
      applyViewportResize(display as never, state);
    } finally {
      (globalThis as Record<string, unknown>)['document'] = previousDocument;
    }

    expect(setOptionsCalls.length).toBeGreaterThan(0);
    const dirty = consumeDirtyDomains();
    expect(dirty.has(PresentationDomain.Map)).toBe(true);
  });

  test('syncDisplayLayout scales 1.0x tile size to a fixed viewport percentage across resolutions in Sprite Mode', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const state = buildGameState(campaign);

    const runWithViewport = (
      viewportW: number,
      viewportH: number,
      zoomLevel: number
    ): {
      readonly width: number;
      readonly height: number;
      readonly cssW: number;
      readonly cssH: number;
    } => {
      const fakeCanvas = { style: { width: '', height: '' } };
      let recordedWidth = 0;
      let recordedHeight = 0;
      const display = {
        getOptions: () => ({ width: recordedWidth, height: recordedHeight }),
        getContainer: () => fakeCanvas,
        setOptions: (opts: { readonly width?: number; readonly height?: number }) => {
          if (opts.width !== undefined) recordedWidth = opts.width;
          if (opts.height !== undefined) recordedHeight = opts.height;
        },
        _backend: {}
      };

      const previousDocument = (globalThis as Record<string, unknown>)['document'];
      (globalThis as Record<string, unknown>)['document'] = {
        getElementById: (id: string) =>
          id === 'game-canvas-wrapper' ? { clientWidth: viewportW, clientHeight: viewportH } : null
      };

      try {
        syncDisplayLayout(display as never, { ...state, zoomLevel });
      } finally {
        (globalThis as Record<string, unknown>)['document'] = previousDocument;
      }

      return {
        width: recordedWidth,
        height: recordedHeight,
        cssW: parseInt(fakeCanvas.style.width, 10),
        cssH: parseInt(fakeCanvas.style.height, 10)
      };
    };

    // 1080p landscape at 1.0x: 1 tile = 4% of viewport height -> 25 rows, ~44 cols, scaled to fill 1080px height
    const hd = runWithViewport(1920, 1080, 1.0);
    const expectedRowsAt1x = Math.round(1 / DEFAULT_VIEWPORT_TILE_HEIGHT_PERCENT);
    expect(hd.height).toBe(expectedRowsAt1x);
    expect(hd.width).toBe(44);
    expect(hd.cssH).toBe(1080);

    // 720p landscape at 1.0x: exact same tile grid proportions (25 rows x 44 cols), scaled to 720px height
    const sd = runWithViewport(1280, 720, 1.0);
    expect(sd.height).toBe(expectedRowsAt1x);
    expect(sd.width).toBe(44);
    expect(sd.cssH).toBe(720);

    // 4:3 desktop window at 1.0x: 25 rows x 33 cols
    const classic43 = runWithViewport(1024, 768, 1.0);
    expect(classic43.height).toBe(expectedRowsAt1x);
    expect(classic43.width).toBe(33);
    expect(classic43.cssH).toBe(768);

    // Zooming in reduces visible row/col counts proportionally while keeping viewport filled
    const zoomedIn = runWithViewport(1920, 1080, 1.6);
    expect(zoomedIn.height).toBeLessThan(hd.height);
    expect(zoomedIn.width).toBeLessThan(hd.width);
    expect(zoomedIn.cssH).toBe(1080);
  });

  test('getCameraOffset keeps player centered with full overscroll near map boundaries and handles void in snapshot', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const base = buildGameState(campaign);
    const playerId = queryEntities(base, [ComponentType.Player, ComponentType.Position])[0]!;

    // Top-left corner (0, 0) on a 44x25 viewport -> negative camera offset keeps player centered at (22, 12)
    const topLeftState = addComponent(base, playerId, { type: ComponentType.Position, x: 0, y: 0 });
    const topLeftCam = getCameraOffset(topLeftState, 44, 25);
    expect(topLeftCam).toEqual({ x: -22, y: -12 });

    const snap = buildViewportSnapshot(topLeftState, 44, 25);
    expect(snap.tactical.playerVx).toBe(22);
    expect(snap.tactical.playerVy).toBe(12);
    // Top-left screen cell maps to (-22, -12), outside map bounds, cleanly rendered as void
    expect(snap.cells[0]?.isExplored).toBe(false);
    expect(snap.cells[0]?.glyph).toBe(' ');

    // Bottom-right corner on map -> camera overscrolls past map edge to keep player centered
    const maxX = topLeftState.map.width - 1;
    const maxY = topLeftState.map.height - 1;
    const bottomRightState = addComponent(topLeftState, playerId, {
      type: ComponentType.Position,
      x: maxX,
      y: maxY
    });
    const bottomRightCam = getCameraOffset(bottomRightState, 44, 25);
    expect(bottomRightCam).toEqual({ x: maxX - 22, y: maxY - 12 });
  });



});
