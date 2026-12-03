import { useEffect, useRef, useState } from 'react';
import { formatBucket, formatNumber } from '../shared/format.js';
import type { SeriesPoint } from './types.js';

const HEIGHT = 250;
const PAD = { top: 16, right: 16, bottom: 28, left: 44 };

function niceCeil(value: number): number {
  if (value <= 1) {
    return 1;
  }

  const exponent = 10 ** Math.floor(Math.log10(value));
  const fraction = value / exponent;
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const nice = steps.find((step) => fraction <= step) ?? 10;

  return nice * exponent;
}

interface ChartProps {
  points: SeriesPoint[];
  interval: string;
}

/**
 * The same SVG line chart the legacy console drew by hand. Width follows the
 * card, and hovering snaps to the nearest day, exactly as before.
 */
export function Chart({ points, interval }: ChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const element = wrapRef.current;

    if (element === null) {
      return;
    }

    const update = (): void => {
      setWidth(Math.max(element.clientWidth || 720, 320));
    };

    update();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (points.length === 0) {
    return (
      <div className="chart-wrap" ref={wrapRef}>
        <div className="table-empty">No usage data for this window.</div>
      </div>
    );
  }

  const values = points.map((point) => ({
    bucket: point.bucket,
    generated: point.counts['otp.generated'] ?? 0,
    verified: point.counts['otp.verified'] ?? 0,
  }));

  const innerW = width - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const max = Math.max(1, ...values.map((point) => Math.max(point.generated, point.verified)));
  const top = niceCeil(max);
  const stepX = values.length > 1 ? innerW / (values.length - 1) : 0;
  const px = (index: number): number => PAD.left + (values.length > 1 ? index * stepX : innerW / 2);
  const py = (value: number): number => PAD.top + innerH - (value / top) * innerH;

  const path = (key: 'generated' | 'verified'): string =>
    values
      .map(
        (point, index) =>
          `${index === 0 ? 'M' : 'L'}${px(index).toFixed(1)} ${py(point[key]).toFixed(1)}`,
      )
      .join(' ');

  const area = `${path('generated')} L${px(values.length - 1).toFixed(1)} ${(
    PAD.top + innerH
  ).toFixed(1)} L${px(0).toFixed(1)} ${(PAD.top + innerH).toFixed(1)} Z`;

  const grid = [0, 1, 2, 3, 4].map((index) => {
    const value = (top / 4) * index;
    const y = py(value);

    return (
      <g key={index}>
        <line
          className="grid-line"
          x1={PAD.left}
          x2={width - PAD.right}
          y1={Number(y.toFixed(1))}
          y2={Number(y.toFixed(1))}
        />
        <text
          className="axis-label"
          x={PAD.left - 8}
          y={Number((y + 3.5).toFixed(1))}
          textAnchor="end"
        >
          {formatNumber(Math.round(value))}
        </text>
      </g>
    );
  });

  const labelCount = Math.min(6, values.length);
  const indices = new Set<number>();

  for (let index = 0; index < labelCount; index += 1) {
    indices.add(Math.round((index / Math.max(1, labelCount - 1)) * (values.length - 1)));
  }

  const xLabels = [...indices].map((index) => {
    const anchor = index === 0 ? 'start' : index === values.length - 1 ? 'end' : 'middle';

    return (
      <text
        className="axis-label"
        key={index}
        x={Number(px(index).toFixed(1))}
        y={HEIGHT - 8}
        textAnchor={anchor}
      >
        {formatBucket(values[index]?.bucket ?? '', interval)}
      </text>
    );
  });

  const point = active === null ? undefined : values[active];
  const chartRect = wrapRef.current?.getBoundingClientRect();
  const tipLeft =
    active === null || chartRect === undefined
      ? 0
      : Math.max(64, Math.min(chartRect.width - 64, (px(active) / width) * chartRect.width));
  const tipTop =
    active === null || chartRect === undefined || point === undefined
      ? 0
      : (Math.min(py(point.generated), py(point.verified)) / HEIGHT) * chartRect.height - 12;

  const showAt = (clientX: number): void => {
    const element = wrapRef.current;

    if (element === null) {
      return;
    }

    const rect = element.getBoundingClientRect();

    if (rect.width === 0) {
      return;
    }

    const x = ((clientX - rect.left) / rect.width) * width;
    const index = Math.max(
      0,
      Math.min(values.length - 1, Math.round((x - PAD.left) / (stepX === 0 ? innerW || 1 : stepX))),
    );

    setActive(index);
  };

  return (
    <div
      className="chart-wrap"
      ref={wrapRef}
      role="img"
      aria-label={`Generated and verified OTPs per ${interval}`}
      onMouseMove={(event) => showAt(event.clientX)}
      onMouseLeave={() => setActive(null)}
    >
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true" focusable="false">
        {grid}
        <path className="chart-area" d={area} />
        <path className="series-generated" d={path('generated')} />
        <path className="series-verified" d={path('verified')} />
        <line
          className="chart-guide"
          x1={active === null ? 0 : px(active)}
          x2={active === null ? 0 : px(active)}
          y1={PAD.top}
          y2={PAD.top + innerH}
          opacity={active === null ? 0 : 1}
        />
        <circle
          className="chart-dot dot-generated"
          r={3.5}
          cx={active === null ? 0 : px(active)}
          cy={active === null ? 0 : py(values[active]?.generated ?? 0)}
          opacity={active === null ? 0 : 1}
        />
        <circle
          className="chart-dot dot-verified"
          r={3.5}
          cx={active === null ? 0 : px(active)}
          cy={active === null ? 0 : py(values[active]?.verified ?? 0)}
          opacity={active === null ? 0 : 1}
        />
        {xLabels}
      </svg>
      <div
        className={`chart-tip${active === null ? '' : ' is-visible'}`}
        role="status"
        style={{ left: `${tipLeft}px`, top: `${tipTop}px` }}
      >
        {point === undefined ? null : (
          <>
            <strong>{formatBucket(point.bucket, interval)}</strong>
            <span>
              Generated {formatNumber(point.generated)} · Verified {formatNumber(point.verified)}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
