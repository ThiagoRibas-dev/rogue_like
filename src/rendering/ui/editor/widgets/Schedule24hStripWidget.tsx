import type { JSX } from 'preact';
import type { ScheduleBlockSpec } from '../../../../types/components/actor_components.types.ts';

/** Props for `<Schedule24hStripWidget />`. */
export interface Schedule24hStripWidgetProps {
  readonly blocks: ReadonlyArray<Partial<ScheduleBlockSpec>>;
  readonly basePath?: string | undefined;
  readonly title?: string | undefined;
  readonly onSelectBlock?: ((blockIndex: number) => void) | undefined;
}

interface StripSegment {
  readonly blockIndex: number;
  readonly startHour: number;
  readonly endHour: number;
  readonly label: string;
  readonly activityId: string;
  readonly wrapped: boolean;
  readonly toneIndex: number;
}

const HOURS_IN_DAY = 24;
const TONE_SLOT_COUNT = 5;
const HOUR_TICKS: ReadonlyArray<number> = [0, 6, 12, 18, 24];

function clampHour(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  const mod = Math.floor(raw) % HOURS_IN_DAY;
  return mod < 0 ? mod + HOURS_IN_DAY : mod;
}

function hashActivityTone(activityId: string): number {
  let acc = 0;
  for (let i = 0; i < activityId.length; i += 1) {
    acc = (acc * 31 + activityId.charCodeAt(i)) % TONE_SLOT_COUNT;
  }
  return acc;
}

function buildStripSegments(blocks: ReadonlyArray<Partial<ScheduleBlockSpec>>): {
  readonly segments: ReadonlyArray<StripSegment>;
  readonly coveredHours: number;
} {
  const segments: StripSegment[] = [];
  const covered = new Set<number>();

  blocks.forEach((block, blockIndex) => {
    const start = clampHour(block.startHour);
    const endRaw = typeof block.endHour === 'number' && Number.isFinite(block.endHour) ? Math.floor(block.endHour) : 0;
    const end = endRaw === HOURS_IN_DAY ? HOURS_IN_DAY : clampHour(endRaw);
    const activityId =
      typeof block.activityId === 'string' && block.activityId.trim().length > 0 ? block.activityId.trim() : 'activity';
    const label = typeof block.label === 'string' && block.label.trim().length > 0 ? block.label.trim() : activityId;
    const toneIndex = hashActivityTone(activityId);

    if (start === end) {
      segments.push({
        blockIndex,
        startHour: 0,
        endHour: HOURS_IN_DAY,
        label,
        activityId,
        wrapped: false,
        toneIndex
      });
      for (let h = 0; h < HOURS_IN_DAY; h += 1) covered.add(h);
      return;
    }

    if (start < end) {
      segments.push({
        blockIndex,
        startHour: start,
        endHour: end,
        label,
        activityId,
        wrapped: false,
        toneIndex
      });
      for (let h = start; h < end; h += 1) covered.add(h);
      return;
    }

    // Wrap-around across midnight (e.g., 22 -> 06 splits into [22..24] and [0..6])
    segments.push({
      blockIndex,
      startHour: start,
      endHour: HOURS_IN_DAY,
      label,
      activityId,
      wrapped: true,
      toneIndex
    });
    for (let h = start; h < HOURS_IN_DAY; h += 1) covered.add(h);

    if (end > 0) {
      segments.push({
        blockIndex,
        startHour: 0,
        endHour: end,
        label,
        activityId,
        wrapped: true,
        toneIndex
      });
      for (let h = 0; h < end; h += 1) covered.add(h);
    }
  });

  return { segments, coveredHours: covered.size };
}

function focusScheduleBlockByPath(basePath: string | undefined, index: number): void {
  if (!basePath || typeof document === 'undefined') return;
  const target = document.querySelector<HTMLElement>(`[data-field-path="${basePath}/${index}"]`);
  if (!target) return;
  target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  const focusable = target.querySelector<HTMLElement>('input, select, button, textarea');
  focusable?.focus?.();
}

/**
 * Interactive 0–24h horizontal timeline strip visualizing `ScheduleBlock[]` coverage,
 * splitting midnight wrap-around blocks and highlighting uncovered gaps.
 */
export function Schedule24hStripWidget({
  blocks,
  basePath,
  title = '24h Schedule Coverage',
  onSelectBlock
}: Schedule24hStripWidgetProps): JSX.Element {
  const { segments, coveredHours } = buildStripSegments(blocks);
  const uncoveredHours = HOURS_IN_DAY - coveredHours;

  return (
    <div className="ui-editor-schedule-strip" data-widget="schedule-24h-strip">
      <div className="ui-editor-schedule-strip__header">
        <span className="ui-editor-schedule-strip__title">{title}</span>
        <span className="ui-editor-schedule-strip__meta ui-tabular">
          {coveredHours}/{HOURS_IN_DAY}h covered
          {uncoveredHours > 0 ? ` · ${uncoveredHours}h gap` : ' · full day'}
        </span>
      </div>

      <div className="ui-editor-schedule-strip__track" role="group" aria-label={title}>
        {segments.length === 0 ? (
          <div className="ui-editor-schedule-strip__empty">No schedule blocks authored</div>
        ) : (
          segments.map((seg, segIdx) => {
            const leftPct = (seg.startHour / HOURS_IN_DAY) * 100;
            const widthPct = ((seg.endHour - seg.startHour) / HOURS_IN_DAY) * 100;
            const rangeText = `${String(seg.startHour).padStart(2, '0')}:00–${String(seg.endHour).padStart(2, '0')}:00`;
            return (
              <button
                key={`${seg.blockIndex}_${segIdx}_${seg.startHour}`}
                type="button"
                className={`ui-editor-schedule-strip__seg ui-editor-schedule-strip__seg--tone-${seg.toneIndex}`}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                title={`${seg.label} (${seg.activityId}) · ${rangeText}${seg.wrapped ? ' · wraps midnight' : ''}`}
                data-schedule-block-index={seg.blockIndex}
                data-schedule-wrapped={seg.wrapped ? 'true' : 'false'}
                onClick={() => {
                  if (onSelectBlock) {
                    onSelectBlock(seg.blockIndex);
                  } else {
                    focusScheduleBlockByPath(basePath, seg.blockIndex);
                  }
                }}
              >
                <span className="ui-editor-schedule-strip__seg-label">{seg.label}</span>
              </button>
            );
          })
        )}
      </div>

      <div className="ui-editor-schedule-strip__ticks ui-tabular" aria-hidden="true">
        {HOUR_TICKS.map((h) => (
          <span key={h}>{String(h).padStart(2, '0')}h</span>
        ))}
      </div>
    </div>
  );
}
