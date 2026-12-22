// StatStrip: a row of figures. `cards` draws one stat card per cell; `cells` draws hairline cells
// whose columns follow the cell count and the width of the strip. With a title it is a card.
import { BlockSkeleton, Card, InfoTooltip, StatCard, Tooltip } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { Compare, type CompareProps } from './chart-compare.tsx';

export interface StatStripCell {
  key: string;
  label: string;
  value: ReactNode;
  /** A text is an (i) tooltip after the label in `cells`; a node is a line under the value. */
  hint?: ReactNode;
  /** Level with the label on the right, for example a `Compare` or a small control. */
  corner?: ReactNode;
  /** The change against the prior period, drawn as a `Compare` in the corner when there is no `corner`. */
  delta?: Omit<CompareProps, 'sentence' | 'bare'> & { sentence?: (change: string) => string };
  /** This cell alone is still out. */
  loading?: boolean;
  /** A share after the value, such as `33%`. With `shareHint` it has a wavy underline and a tooltip. */
  share?: string;
  /** The share as a sentence, such as `33% of Registered`: its tooltip and its accessible name. */
  shareHint?: string;
  /** The value reads as secondary, for example a figure that does not apply yet. */
  muted?: boolean;
  /** Lines under the value, in `cells`. */
  secondary?: ReactNode | readonly string[];
  /** A green dot before the label, for a figure that updates live, in `cells`. */
  live?: boolean;
  /** A line under the value that keeps one line of height in every cell of the strip, in `cells`. */
  below?: ReactNode;
}

export interface StatStripProps {
  cells: readonly StatStripCell[];
  /** Every cell is still out: the labels stay and each value is a skeleton. */
  loading?: boolean;
  /** The name of the strip for assistive technology. */
  label?: string;
  /** `cards` (default): one stat card per cell. `cells`: hairline cells in one bordered box. */
  appearance?: 'cards' | 'cells';
  /** A heading: the strip is a card with the cells in its body. */
  title?: ReactNode;
  /** The text of an (i) tooltip after the title. */
  hint?: string;
  /** Controls on the right of the title, such as a range select. */
  action?: ReactNode;
  /** `cells` inside the caller's own card or box: the cells draw no box of their own. */
  bare?: boolean;
}

/** A share after a value: plain, or with its sentence as a tooltip on hover, focus and tap. */
export function ShareFigure({ share, hint }: { share: string; hint?: string | undefined }): ReactNode {
  if (hint === undefined) return <span className="lw-console-share">{share}</span>;
  return (
    <Tooltip content={hint}>
      {(trigger) => (
        <button type="button" className="lw-console-share" data-hint="true" {...trigger} aria-label={hint} onClick={trigger.onFocus}>
          {share}
        </button>
      )}
    </Tooltip>
  );
}

function cornerOf(cell: StatStripCell): ReactNode {
  return cell.corner ?? (cell.delta === undefined ? undefined : <Compare {...cell.delta} />);
}

function figureOf(cell: StatStripCell): ReactNode {
  return (
    <>
      {cell.value}
      {cell.share === undefined ? null : <ShareFigure share={cell.share} hint={cell.shareHint} />}
    </>
  );
}

const linesOf = (secondary: StatStripCell['secondary']): readonly ReactNode[] =>
  secondary === undefined || secondary === null ? [] : Array.isArray(secondary) ? secondary : [secondary as ReactNode];

/** One hairline cell: the label row with the corner, the value, the lines under it. */
function Cell({ cell, loading, thirdLine }: { cell: StatStripCell; loading: boolean; thirdLine: boolean }): ReactNode {
  const out = loading || (cell.loading ?? false);
  const corner = cornerOf(cell);
  return (
    <div className="lw-console-stat-cell" data-key={cell.key} aria-busy={out ? 'true' : undefined}>
      <span className="lw-console-stat-cell-head">
        {cell.live ? <span className="lw-console-live-dot" aria-hidden="true" /> : null}
        <span className="lw-console-stat-cell-label">{cell.label}</span>
        {typeof cell.hint === 'string' ? <InfoTooltip text={cell.hint} /> : null}
        {corner ? <span className="lw-console-stat-cell-corner">{corner}</span> : null}
      </span>
      {out ? (
        <BlockSkeleton className="lw-console-stat-cell-skeleton" height={20} />
      ) : (
        <>
          <span className="lw-console-stat-cell-value" data-muted={cell.muted ? 'true' : undefined}>
            {figureOf(cell)}
          </span>
          {typeof cell.hint === 'string' || cell.hint === undefined ? null : <span className="lw-console-stat-cell-line">{cell.hint}</span>}
          {linesOf(cell.secondary).map((line, i) => (
            <span key={i} className="lw-console-stat-cell-line">
              {line}
            </span>
          ))}
          {thirdLine ? <span className="lw-console-stat-cell-below">{cell.below}</span> : null}
        </>
      )}
    </div>
  );
}

function CardCell({ cell, loading }: { cell: StatStripCell; loading: boolean }): ReactNode {
  return <StatCard label={cell.label} value={figureOf(cell)} hint={cell.hint} corner={cornerOf(cell)} loading={loading || (cell.loading ?? false)} />;
}

/** A row of figures that wraps on a narrow screen: stat cards, or hairline cells with columns by cell count (1 to 7). */
export function StatStrip({ cells, loading, label, appearance, title, hint, action, bare }: StatStripProps): ReactNode {
  const look = appearance ?? 'cards';
  const thirdLine = cells.some((cell) => cell.below !== undefined);
  const strip = (
    <div className="lw-console-stat-strip" role="group" aria-label={label} data-cells={cells.length} data-look={look}>
      {cells.map((cell) =>
        look === 'cells' ? <Cell key={cell.key} cell={cell} loading={loading ?? false} thirdLine={thirdLine} /> : <CardCell key={cell.key} cell={cell} loading={loading ?? false} />,
      )}
    </div>
  );
  const boxed = !bare && (title === undefined || title === null);
  const body = look === 'cells' ? <div className={boxed ? 'lw-console-stat-box' : 'lw-console-stat-frame'}>{strip}</div> : strip;
  if (title === undefined || title === null) return body;
  return (
    <Card title={title} {...(hint === undefined ? {} : { hint })} actions={action} className="lw-console-stat-card-form">
      {body}
    </Card>
  );
}
