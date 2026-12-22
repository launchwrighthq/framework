// The users of each minute of the last 30 minutes as one bar per minute, oldest first. The axis
// reads each minute as minutes ago, the last bar being the minute in progress, and the counts sit on
// the right. Under 360 px the axis keeps every tenth minute only.
import { BlockSkeleton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { axisTicks } from '../../react/services/chart-format.mts';
import '../../react/services/css/chart.css';
import '../../react/services/css/chart-axis.css';
import '../../react/services/css/realtime.css';

const HEIGHT = 96;
const BAR_GAP = 0.15;
/** The minutes that the axis names. The minor ones hide on a narrow card. */
const TICKS: ReadonlyArray<{ ago: number; minor?: true }> = [{ ago: 30 }, { ago: 25, minor: true }, { ago: 20 }, { ago: 15, minor: true }, { ago: 10 }, { ago: 5, minor: true }, { ago: 1 }];

export interface OnlineMinutesProps {
  /** Oldest first; the last entry is the minute in progress. */
  minutes: ReadonlyArray<{ at: string; users: number }>;
  loading: boolean;
  formatValue: (value: number) => string;
}

export function OnlineMinutes({ minutes, loading, formatValue }: OnlineMinutesProps): ReactNode {
  if (loading) return <BlockSkeleton height={HEIGHT + 20} />;
  const n = Math.max(1, minutes.length);
  const grid = axisTicks(Math.max(0, ...minutes.map((m) => m.users)), 2);
  const top = grid.at(-1) ?? 1;
  const ago = (i: number): number => n - i;
  return (
    <div className="lw-console-minutes" role="img" aria-label={`Users per minute in the last ${n} minutes`}>
      <div className="lw-console-minutes-plot">
        <svg viewBox={`0 0 ${n} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          {grid.map((v) => (
            <line key={v} className="lw-console-chart-grid" x1={0} x2={n} y1={HEIGHT - (v / top) * HEIGHT} y2={HEIGHT - (v / top) * HEIGHT} vectorEffect="non-scaling-stroke" />
          ))}
          {minutes.map((m, i) => (
            <rect key={m.at} className="lw-console-minutes-bar" x={i + BAR_GAP / 2} width={1 - BAR_GAP} y={HEIGHT - (m.users / top) * HEIGHT} height={(m.users / top) * HEIGHT} data-users={m.users}>
              <title>{`-${ago(i)} min: ${formatValue(m.users)} users`}</title>
            </rect>
          ))}
        </svg>
        {TICKS.filter((t) => t.ago <= n).map((t) => (
          <span key={t.ago} className="lw-console-chart-tick" data-axis="x" data-minor={t.minor ? 'true' : undefined} style={{ left: `${((n - t.ago + 0.5) / n) * 100}%` }}>
            {`-${t.ago} min`}
          </span>
        ))}
      </div>
      <div className="lw-console-minutes-values" aria-hidden="true">
        {grid.map((v) => (
          <span key={v} className="lw-console-chart-tick" data-axis="y" style={{ bottom: `calc(20px + ${(v / top) * HEIGHT}px)` }}>
            {formatValue(v)}
          </span>
        ))}
      </div>
    </div>
  );
}
