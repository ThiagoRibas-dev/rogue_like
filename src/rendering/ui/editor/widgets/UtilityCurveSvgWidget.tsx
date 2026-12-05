import type { JSX } from 'preact';
import { ResponseCurveKind } from '../../../../constants/schedule.constants.ts';
import { evaluateResponseCurve } from '../../../../systems/ai.system.ts';
import type { UtilityConsideration } from '../../../../types/campaign/entity.ts';

/** Props for `<UtilityCurveSvgWidget />`. */
export interface UtilityCurveSvgWidgetProps {
  readonly consideration: Readonly<
    Partial<
      Pick<
        UtilityConsideration,
        'curve' | 'slope' | 'exponent' | 'midpoint' | 'threshold' | 'invert' | 'weight' | 'kind'
      >
    >
  >;
}

const SVG_WIDTH = 240;
const SVG_HEIGHT = 96;
const PAD_LEFT = 24;
const PAD_RIGHT = 10;
const PAD_TOP = 10;
const PAD_BOTTOM = 18;
const PLOT_W = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;
const SAMPLE_STEPS = 40;

function toSvgX(xNorm: number): number {
  return Number((PAD_LEFT + xNorm * PLOT_W).toFixed(2));
}

function toSvgY(yNorm: number): number {
  return Number((PAD_TOP + (1 - yNorm) * PLOT_H).toFixed(2));
}

/**
 * Live SVG response-curve preview widget directly evaluating `evaluateResponseCurve` from
 * `src/systems/ai.system.ts` so editor visualizations have 0% mathematical drift from runtime AI.
 */
export function UtilityCurveSvgWidget({ consideration }: UtilityCurveSvgWidgetProps): JSX.Element {
  const curve = consideration.curve ?? ResponseCurveKind.Linear;
  const evalInput = {
    curve,
    ...(typeof consideration.slope === 'number' ? { slope: consideration.slope } : {}),
    ...(typeof consideration.exponent === 'number' ? { exponent: consideration.exponent } : {}),
    ...(typeof consideration.midpoint === 'number' ? { midpoint: consideration.midpoint } : {}),
    ...(typeof consideration.threshold === 'number' ? { threshold: consideration.threshold } : {}),
    ...(consideration.invert !== undefined ? { invert: consideration.invert } : {})
  };

  const points: string[] = [];
  for (let i = 0; i <= SAMPLE_STEPS; i += 1) {
    const x = i / SAMPLE_STEPS;
    const y = evaluateResponseCurve(x, evalInput);
    points.push(`${toSvgX(x)},${toSvgY(y)}`);
  }

  const linePoints = points.join(' ');
  const areaPoints = `${toSvgX(0)},${toSvgY(0)} ${linePoints} ${toSvgX(1)},${toSvgY(0)}`;
  const y0 = evaluateResponseCurve(0, evalInput);
  const yMid = evaluateResponseCurve(0.5, evalInput);
  const y1 = evaluateResponseCurve(1, evalInput);
  const weightText = typeof consideration.weight === 'number' ? `w=${consideration.weight.toFixed(2)}` : 'w=1.00';

  return (
    <div className="ui-editor-curve-widget" data-widget="utility-curve-svg" data-curve-kind={curve}>
      <div className="ui-editor-curve-widget__header">
        <span className="ui-editor-curve-widget__title">
          Response Curve · {curve}
          {consideration.invert ? ' (inverted)' : ''}
        </span>
        <span className="ui-editor-curve-widget__readout ui-tabular">
          {weightText} · f(0)={y0.toFixed(2)} · f(.5)={yMid.toFixed(2)} · f(1)={y1.toFixed(2)}
        </span>
      </div>

      <svg
        className="ui-editor-curve-widget__svg"
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        role="img"
        aria-label={`Utility response curve preview for ${curve}`}
      >
        <line
          className="ui-editor-curve-widget__grid"
          x1={toSvgX(0)}
          y1={toSvgY(0.5)}
          x2={toSvgX(1)}
          y2={toSvgY(0.5)}
        />
        <line
          className="ui-editor-curve-widget__grid"
          x1={toSvgX(0.5)}
          y1={toSvgY(0)}
          x2={toSvgX(0.5)}
          y2={toSvgY(1)}
        />
        <line className="ui-editor-curve-widget__axis" x1={toSvgX(0)} y1={toSvgY(0)} x2={toSvgX(1)} y2={toSvgY(0)} />
        <line className="ui-editor-curve-widget__axis" x1={toSvgX(0)} y1={toSvgY(0)} x2={toSvgX(0)} y2={toSvgY(1)} />

        <polygon className="ui-editor-curve-widget__area" points={areaPoints} />
        <polyline className="ui-editor-curve-widget__line" points={linePoints} />

        <text className="ui-editor-curve-widget__tick ui-tabular" x={PAD_LEFT - 4} y={toSvgY(1) + 3} textAnchor="end">
          1.0
        </text>
        <text className="ui-editor-curve-widget__tick ui-tabular" x={PAD_LEFT - 4} y={toSvgY(0) + 3} textAnchor="end">
          0.0
        </text>
        <text className="ui-editor-curve-widget__tick ui-tabular" x={toSvgX(0)} y={SVG_HEIGHT - 4} textAnchor="start">
          0.0
        </text>
        <text
          className="ui-editor-curve-widget__tick ui-tabular"
          x={toSvgX(0.5)}
          y={SVG_HEIGHT - 4}
          textAnchor="middle"
        >
          0.5
        </text>
        <text className="ui-editor-curve-widget__tick ui-tabular" x={toSvgX(1)} y={SVG_HEIGHT - 4} textAnchor="end">
          1.0
        </text>
      </svg>
    </div>
  );
}
