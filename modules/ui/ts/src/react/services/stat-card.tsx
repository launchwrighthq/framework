/** @jsxImportSource react */
import { type ReactNode, useId } from 'react';
import { cx, useKitClass } from './context.tsx';
import { LiveDot } from './live-dot.tsx';
import { Skeleton } from './skeleton.tsx';
import { InfoTooltip } from './tooltip.tsx';
import '../../services/kit-css/stat-card.css';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  /** A line under the value. */
  hint?: ReactNode;
  /** The text of an (i) tooltip after the label. */
  tip?: string | undefined;
  /** The figure updates live: a green dot before the label and a green edge. */
  live?: boolean | undefined;
  /** Level with the label on the right: a comparison or a small control. */
  corner?: ReactNode;
  /** A small control after `corner`, such as a link to the detail. */
  action?: ReactNode;
  /** A glyph in a tinted tile on the right of the card. */
  icon?: ReactNode;
  /** `icon` is a progress ring: it has no tile and fills the 40 px. */
  ring?: boolean | undefined;
  /** One line or several lines under the value and the hint. */
  secondary?: ReactNode | readonly ReactNode[];
  /** A chart at the foot of the card, from edge to edge. */
  chart?: ReactNode;
  /** The value is still out: a skeleton takes its place and the card is `aria-busy`. */
  loading?: boolean;
  className?: string;
}

/** One figure with its label: a dashboard tile. */
export function StatCard(props: StatCardProps): ReactNode {
  const { label, value, hint, tip, live, corner, action, icon, ring, secondary, chart, loading, className } = props;
  const k = useKitClass('stat-card');
  const id = useId();
  const lines: readonly ReactNode[] = Array.isArray(secondary) ? secondary : [secondary as ReactNode];
  return (
    <section className={cx(k('root', live && 'live', chart ? 'chart' : undefined), className)} aria-labelledby={`${id}-label`} aria-busy={loading ? 'true' : undefined}>
      <span className={k('head')}>
        {live ? <LiveDot on /> : null}
        <span id={`${id}-label`} className={k('label')}>
          {label}
        </span>
        {tip ? <InfoTooltip text={tip} /> : null}
      </span>
      {corner || action ? (
        <span className={k('corner')}>
          {corner}
          {action}
        </span>
      ) : null}
      {icon ? (
        <span className={k('icon', ring && 'ring')} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {loading ? <Skeleton /> : <span className={k('value')}>{value}</span>}
      {hint ? <span className={k('hint')}>{hint}</span> : null}
      {lines.map((line, i) =>
        line ? (
          <span key={i} className={k('secondary')}>
            {line}
          </span>
        ) : null,
      )}
      {chart ? <div className={k('chart')}>{chart}</div> : null}
    </section>
  );
}
