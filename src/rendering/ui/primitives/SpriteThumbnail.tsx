import type { JSX } from 'preact';
import { renderSpriteToDataUrl } from '../../sprite_atlas.ts';

const DEFAULT_THUMBNAIL_PX = 20;

/** Props for `<SpriteThumbnail />`. */
export interface SpriteThumbnailProps {
  /** Sprite identifier registered in the active campaign sprite atlas. */
  readonly spriteId: string;
  /** Square display size in CSS pixels. Defaults to `20`. */
  readonly sizePx?: number | undefined;
  /** Optional fallback monogram shown when the atlas image is unavailable. */
  readonly fallbackText?: string | undefined;
  /** Optional extra CSS class name. */
  readonly className?: string | undefined;
}

/**
 * Renders a pixelated sprite thumbnail backed by the canonical `renderSpriteToDataUrl` atlas helper,
 * gracefully displaying a compact monogram badge when the sprite atlas is not loaded.
 */
export function SpriteThumbnail({
  spriteId,
  sizePx = DEFAULT_THUMBNAIL_PX,
  fallbackText,
  className
}: SpriteThumbnailProps): JSX.Element {
  const dataUrl = spriteId ? renderSpriteToDataUrl(spriteId, sizePx) : null;
  const rootClass = className ? `ui-sprite-thumb ${className}` : 'ui-sprite-thumb';
  const fallback = (fallbackText ?? spriteId.slice(0, 2)).toUpperCase() || '?';

  return (
    <span
      className={rootClass}
      style={{ width: `${sizePx}px`, height: `${sizePx}px` }}
      aria-hidden="true"
      title={spriteId}
    >
      {dataUrl ? (
        <img src={dataUrl} alt="" width={sizePx} height={sizePx} className="ui-sprite-thumb__img" />
      ) : (
        <span className="ui-sprite-thumb__fallback">{fallback}</span>
      )}
    </span>
  );
}
