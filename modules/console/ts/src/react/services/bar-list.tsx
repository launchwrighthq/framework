// BarList: ranked rows, each with a label, `value · share%` and a bar of its share. The rows past
// the top fold into one "Others N" row, which opens them in place.
import { BlockSkeleton, ListSkeleton } from '@launchwrighthq/ui/react';
import { type CSSProperties, type ReactNode, useId, useState } from 'react';
import { defaultValue, type ValueFormat } from './chart-format.mts';
import './css/bar-list.css';

export interface BarRow {
  key: string;
  label: ReactNode;
  value: number;
  /** The share of the total, 0 to 1. Null: the row shows its value only, and its bar is its part of the largest value. */
  share: number | null;
  /** Content after the figures, for example a "See who" link. */
  trailing?: ReactNode;
  /** Content right after the label, such as a badge. */
  detail?: ReactNode;
  /** A small control after the figures, such as a menu of the row. */
  action?: ReactNode;
}

/** The colours of the track and the bar, as CSS values, for a list drawn beside a chart in that colour. */
export interface BarTone {
  track: string;
  bar: string;
}

export interface BarListProps {
  /** The name of the list for assistive technology. */
  label: string;
  /** Largest first. */
  rows: readonly BarRow[];
  /** The rows shown before the Others row. Default 8. */
  top?: number;
  /** The label of the folded rows. Default "Others". */
  othersLabel?: string;
  /** Every row shows and no Others row folds them. */
  expanded?: boolean;
  formatValue?: ValueFormat;
  /** The text of an empty list. Default "No data in this range." */
  emptyText?: string;
  /** The rows are still out: the list draws the kit list placeholder and no empty text. */
  loading?: boolean;
  /** The rows of the placeholder: the rows the loaded list shows. Default `top`. */
  loadingRows?: number;
  tone?: BarTone;
}

/** The rows shown before the Others row when the list names no `top`. */
const TOP = 8;

/** `12.3%`: one decimal. */
export function shareLabel(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

function toneStyle(tone: BarTone | undefined): CSSProperties | undefined {
  return tone === undefined ? undefined : ({ '--lw-console-bar-track': tone.track, '--lw-console-bar-fill': tone.bar } as CSSProperties);
}

/** One row. While `loading`, the label stays and the figures and the bar are skeletons. */
function BarItem({ row, max, fv, loading }: { row: BarRow; max: number; fv: ValueFormat; loading?: boolean }): ReactNode {
  const part = row.share ?? (max > 0 ? row.value / max : 0);
  const extra = row.trailing ?? row.action;
  return (
    <li className="lw-console-bar-row" data-key={row.key} aria-busy={loading ? 'true' : undefined}>
      <span className="lw-console-bar-label">
        <span className="lw-console-bar-name">{row.label}</span>
        {row.detail === undefined ? null : <span className="lw-console-bar-detail">{row.detail}</span>}
      </span>
      {loading ? (
        <BlockSkeleton className="lw-console-bar-value lw-console-bar-skeleton" height={16} />
      ) : (
        <span className="lw-console-bar-value">{row.share === null ? fv(row.value) : `${fv(row.value)} · ${shareLabel(row.share)}`}</span>
      )}
      {extra === undefined ? null : (
        <span className="lw-console-bar-trailing">
          {row.trailing}
          {row.action}
        </span>
      )}
      <span className="lw-console-bar-track" aria-hidden="true">
        {loading ? null : <span className="lw-console-bar-fill" style={{ width: `${Math.min(100, Math.max(0, part * 100))}%` }} />}
      </span>
    </li>
  );
}

/** The Others row: a button with the count of folded rows, their sum and their share. It opens them below it. */
function OthersRow({ rest, label, open, onToggle, fv, controls }: { rest: readonly BarRow[]; label: string; open: boolean; onToggle: () => void; fv: ValueFormat; controls: string }): ReactNode {
  const value = rest.reduce((n, r) => n + r.value, 0);
  const shared = rest.every((r) => r.share !== null);
  const share = shared ? rest.reduce((n, r) => n + (r.share ?? 0), 0) : null;
  return (
    <li className="lw-console-bar-row" data-key="others" data-tone="others">
      <button type="button" className="lw-console-bar-others" aria-expanded={open ? 'true' : 'false'} aria-controls={controls} onClick={onToggle}>
        <span aria-hidden="true">{open ? '−' : '+'}</span>
        <span>{label}</span>
        <span className="lw-console-bar-count">{rest.length}</span>
      </button>
      <span className="lw-console-bar-value">{share === null ? fv(value) : `${fv(value)} · ${shareLabel(share)}`}</span>
      <span className="lw-console-bar-track" aria-hidden="true">
        <span className="lw-console-bar-fill" style={{ width: `${Math.min(100, (share ?? 0) * 100)}%` }} />
      </span>
    </li>
  );
}

/**
 * Ranked rows with a share bar each. The rows past `top` fold into an Others row that opens in
 * place. While `loading` with no rows it draws the kit list placeholder; with rows the labels stay.
 */
export function BarList({ label, rows, top, othersLabel, expanded, formatValue, emptyText, loading, loadingRows, tone }: BarListProps): ReactNode {
  const fv = formatValue ?? defaultValue;
  const [open, setOpen] = useState(false);
  const restId = useId();
  if (loading && rows.length === 0) return <ListSkeleton rows={loadingRows ?? top ?? TOP} />;
  const limit = expanded ? rows.length : (top ?? TOP);
  // One folded row shows as itself: an Others row of 1 hides nothing.
  const fold = rows.length > limit + 1;
  const head = fold ? rows.slice(0, limit) : rows;
  const rest = fold ? rows.slice(limit) : [];
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (rows.length === 0) return <p className="lw-console-bar-empty">{emptyText ?? 'No data in this range.'}</p>;
  return (
    <ul className="lw-console-bar-list" aria-label={label} aria-busy={loading ? 'true' : undefined} style={toneStyle(tone)}>
      {head.map((row) => (
        <BarItem key={row.key} row={row} max={max} fv={fv} loading={loading ?? false} />
      ))}
      {fold ? <OthersRow rest={rest} label={othersLabel ?? 'Others'} open={open} onToggle={() => setOpen((v) => !v)} fv={fv} controls={restId} /> : null}
      {fold && open ? (
        <li className="lw-console-bar-rest">
          <ul id={restId} aria-label={othersLabel ?? 'Others'}>
            {rest.map((row) => (
              <BarItem key={row.key} row={row} max={max} fv={fv} />
            ))}
          </ul>
        </li>
      ) : null}
    </ul>
  );
}
