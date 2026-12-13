/** @jsxImportSource react */
// The parts that the Audience cards share: the range select of a card, the failed state of a read,
// and the bar rows of the figure rows of an answer.
import { type BarRow, type ConsoleRange, RangeSelect } from '@launchwrighthq/console/react';
import { Alert, Button } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { AudienceRead, CardRange } from './scope.mts';
import type { FigureRowView } from './wire.mts';

/** The range select of one card, in the ghost style of a card head. Its name carries the card title, so two cards never share a name. */
export function CardRangeSelect({ card, value, onChange, ranges }: { card: string; value: CardRange; onChange: (r: CardRange) => void; ranges: readonly CardRange[] }): ReactNode {
  return (
    <RangeSelect
      variant="ghost"
      label={`${card} range`}
      value={value}
      ranges={ranges}
      onChange={(r: ConsoleRange) => onChange((ranges as readonly string[]).includes(r) ? (r as CardRange) : value)}
    />
  );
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
