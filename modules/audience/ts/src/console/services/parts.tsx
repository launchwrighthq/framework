/** @jsxImportSource react */
// The parts that the Audience cards share: the range select of a card, the failed state of a read,
// the bar rows of the figure rows of an answer, and the boxes that keep a card at its loaded height.
import { type BarRow, type ConsoleRange, RangeSelect } from '@launchwrighthq/console/react';
import { Alert, BlockSkeleton, Button } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext } from 'react';
import { AudienceScopeContext, type AudienceRead, type CardRange } from './scope.mts';
import type { FigureRowView } from './wire.mts';

/**
 * The range select of one card, in the ghost style of a card head. Its name carries the card title,
 * so two cards never share a name. It takes no input until the options of the page answer.
 */
export function CardRangeSelect({ card, value, onChange, ranges }: { card: string; value: CardRange; onChange: (r: CardRange) => void; ranges: readonly CardRange[] }): ReactNode {
  const { ready } = useContext(AudienceScopeContext);
  return (
    <div className="lw-audience-range" inert={!ready}>
      <RangeSelect
        variant="ghost"
        label={`${card} range`}
        value={value}
        ranges={ranges}
        custom={false}
        onChange={(r: ConsoleRange) => onChange((ranges as readonly string[]).includes(r) ? (r as CardRange) : value)}
      />
    </div>
  );
}

/** One bar list row: the 21 px label line, the 6 px gap and the 6 px track, as the kit list placeholder. */
const ROW_HEIGHT = 33;
/** The gap between two bar list rows. */
const ROW_GAP = 12;

/** The height in pixels of `rows` bar list rows. */
export function listHeight(rows: number): number {
  return rows <= 0 ? 0 : rows * ROW_HEIGHT + (rows - 1) * ROW_GAP;
}

/**
 * The box of a bar list. It keeps the height of `rows` rows, the row limit and the Others row, so
 * the placeholder and a short loaded list take the same height.
 */
export function ListBox({ rows, children }: { rows: number; children: ReactNode }): ReactNode {
  return (
    <div className="lw-audience-list" data-rows={rows} style={{ minHeight: `${listHeight(rows)}px` }}>
      {children}
    </div>
  );
}

/** The placeholder of one line of text, such as a subhead or a note, at the 21 px line height. */
export function LineSkeleton({ className }: { className?: string }): ReactNode {
  return <BlockSkeleton height={11} className={className === undefined ? 'lw-audience-line' : `lw-audience-line ${className}`} />;
}

/**
 * The body of a card: the error with Retry after a failed read, else `children` of the answer on
 * screen. Before the first answer `children` gets undefined, and passes `loading` to its parts, so
 * each part draws the kit placeholder of its shape.
 */
export function ReadState<T>({ read, children }: { read: AudienceRead<T>; children: (data: T | undefined) => ReactNode }): ReactNode {
  if (read.error !== null && !read.loading) {
    return (
      <Alert
        tone="error"
        action={
          <Button variant="secondary" size="sm" onClick={read.refresh}>
            Retry
          </Button>
        }
      >
        {`The figures did not load: ${read.error.message}`}
      </Alert>
    );
  }
  return children(read.data);
}

/** The bar rows of figure rows, with the label of each key. */
export function barRows(rows: readonly FigureRowView[], label: (key: string) => ReactNode): BarRow[] {
  return rows.map((r) => ({ key: r.key, label: label(r.key), value: r.value, share: r.share }));
}
