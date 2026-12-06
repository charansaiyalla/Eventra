import { useId, useState } from 'react';

import { cn } from '@/lib/utils';

export interface DailyPoint {
  /** YYYY-MM-DD */
  date: string;
  value: number;
}

const W = 640;
const H = 180;
const PAD = { top: 12, right: 8, bottom: 22, left: 8 };

function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y!, m! - 1, d)));
}

/**
 * Single-series daily bar chart in plain SVG (no chart library). One hue, thin
 * bars with a 2px gap and rounded data ends, recessive baseline, hover/focus
 * tooltip per bar, and a table view for screen readers and exact values.
 */
export function DailyBarChart({
  title,
  data,
  format,
  className,
}: {
  title: string;
  data: DailyPoint[];
  format: (value: number) => string;
  className?: string;
}) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const max = Math.max(1, ...data.map((d) => d.value));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = data.length > 0 ? innerW / data.length : innerW;
  const barW = Math.max(1, slot - 2);
  const total = data.reduce((s, d) => s + d.value, 0);
  const point = active === null ? null : data[active];

  return (
    <figure className={cn('grid gap-2', className)}>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span id={`${id}-title`} className="text-sm font-medium">
          {title}
        </span>
        <span className="text-xs text-muted">
          {point ? `${shortDate(point.date)}: ${format(point.value)}` : `Total ${format(total)}`}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-labelledby={`${id}-title`}
        onMouseLeave={() => setActive(null)}
      >
        <line
          x1={PAD.left}
          x2={W - PAD.right}
          y1={H - PAD.bottom}
          y2={H - PAD.bottom}
          className="stroke-border"
          strokeWidth={1}
        />
        {data.map((d, i) => {
          const h = (d.value / max) * innerH;
          const x = PAD.left + i * slot + 1;
          const y = H - PAD.bottom - h;
          const r = Math.min(4, barW / 2, h);
          return (
            <g key={d.date}>
              {h > 0 && (
                <path
                  d={`M${x},${H - PAD.bottom} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${H - PAD.bottom} Z`}
                  className={cn('fill-accent', active !== null && active !== i && 'opacity-40')}
                />
              )}
              {/* Hover target taller and wider than the mark. */}
              <rect
                x={PAD.left + i * slot}
                y={PAD.top}
                width={slot}
                height={innerH}
                fill="transparent"
                // Pointer-only detail: the chart is one image to assistive tech and
                // keyboard users get every value from "Show as table" below.
                onMouseEnter={() => setActive(i)}
              />
            </g>
          );
        })}
        {data.length > 0 &&
          [0, data.length - 1].map((i) => (
            <text
              key={i}
              x={i === 0 ? PAD.left : W - PAD.right}
              y={H - 6}
              textAnchor={i === 0 ? 'start' : 'end'}
              className="fill-muted text-[11px]"
            >
              {shortDate(data[i]!.date)}
            </text>
          ))}
      </svg>
      <button
        type="button"
        className="justify-self-start text-xs text-accent hover:underline"
        onClick={() => setShowTable((v) => !v)}
        aria-expanded={showTable}
      >
        {showTable ? 'Hide table' : 'Show as table'}
      </button>
      {showTable && (
        <div
          tabIndex={0}
          className="max-h-56 overflow-auto rounded-card border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="px-3 py-1.5 font-medium">Date</th>
                <th className="px-3 py-1.5 text-right font-medium">{title}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.date} className="border-t border-border">
                  <td className="px-3 py-1">{shortDate(d.date)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{format(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </figure>
  );
}
