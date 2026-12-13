/** @jsxImportSource react */
// The parts that the Audience cards share: the range select of a card, the loading and failed
// states of a read, and the bar rows of the figure rows of an answer.
import { type BarRow, type ConsoleRange, RangeSelect } from '@launchwrighthq/console/react';
import { Alert, Button, Skeleton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { type AudienceRead, CARD_RANGES, type CardRange } from './scope.mts';
import type { FigureRowView } from './wire.mts';

/** The range select of one card. Its name carries the card title, so two cards never share a name. */
export function CardRangeSelect({ card, value, onChange, ranges }: { card: string; value: CardRange; onChange: (r: CardRange) => void; ranges?: readonly CardRange[] }): ReactNode {
  return (
    <RangeSelect
      label={`${card} range`}
      value={value}
      ranges={ranges ?? CARD_RANGES}
      onChange={(r: ConsoleRange) => onChange((CARD_RANGES as readonly string[]).includes(r) ? (r as CardRange) : value)}
    />
  );
}

/**
 * The body of a card: the error with a retry, skeleton rows while the first answer is out, else
 * `children` of the answer. A refetch keeps the old answer only for the same query.
 */
export function ReadState<T>({ read, rows, children }: { read: AudienceRead<T>; rows?: number; children: (data: T) => ReactNode }): ReactNode {
  if (read.error !== null && read.data === undefined) {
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
  if (read.data === undefined) {
    return (
      <div className="lw-audience-loading" aria-busy="true">
        {Array.from({ length: rows ?? 4 }, (_, i) => (
          <Skeleton key={i} height="20px" />
        ))}
      </div>
    );
  }
  return children(read.data);
}

/** The bar rows of figure rows, with the label of each key. */
export function barRows(rows: readonly FigureRowView[], label: (key: string) => ReactNode): BarRow[] {
  return rows.map((r) => ({ key: r.key, label: label(r.key), value: r.value, share: r.share }));
}
