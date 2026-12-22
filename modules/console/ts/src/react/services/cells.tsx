// The cell kinds of the DataGrid: a column names a `kind`, and the cell renders the value of
// `row[key]` that way. A column with `render` keeps full control.
import { CopyButton, type StatusTone, StatusBadge, TagChip, Tooltip } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { type CellFormat, type CellKind, formatCell, isBlank } from './cell-format.mts';
import { DateCell, TimeCell } from './grid-cells.tsx';
import type { Translate } from './i18n.mts';
import { Link } from './router.tsx';
import './css/cell.css';

export interface CellOptions<R> extends Omit<CellFormat, 'currency' | 'yes' | 'no'> {
  /** The currency of a `money` cell: a code, or the code of the row. */
  currency?: string | ((row: R) => string);
  /** The target of a `link` cell. A path that starts with `/` opens in the console router. */
  href?: (row: R) => string;
  /** Opens the record of a `copy` cell: the value becomes a button beside the copy button. */
  onOpen?: (row: R) => void;
  /** What makes up the amount of a `money` cell, for example the fee and the tax. It shows in a tooltip. */
  detail?: (row: R) => string | null | undefined;
  /** The tone of a `status` cell. Default `neutral`. */
  tone?: (value: unknown) => StatusTone;
  /** The clock of a `relative` cell. Default `Date.now`. */
  now?: () => number;
}

/** The value of a `copy` cell: plain text, or a button that opens the record. */
function CopyValue({ text, onOpen }: { text: string; onOpen: (() => void) | undefined }): ReactNode {
  if (onOpen === undefined) return <span>{text}</span>;
  return (
    <button
      type="button"
      className="lw-console-cell-open"
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {text}
    </button>
  );
}

/** An amount whose parts show in a tooltip on hover and focus. */
function MoneyDetail({ text, detail }: { text: string; detail: string }): ReactNode {
  return (
    <Tooltip content={detail} className="lw-console-cell-detail">
      {(trigger) => (
        <span {...trigger} tabIndex={0}>
          {text}
        </span>
      )}
    </Tooltip>
  );
}

/** The cell of one value. */
export function renderCell<R>(kind: CellKind, value: unknown, row: R, opts: CellOptions<R>, t: Translate): ReactNode {
  const currency = typeof opts.currency === 'function' ? opts.currency(row) : opts.currency;
  const format: CellFormat = {
    ...(opts.locale === undefined ? {} : { locale: opts.locale }),
    ...(opts.timeZone === undefined ? {} : { timeZone: opts.timeZone }),
    ...(opts.digits === undefined ? {} : { digits: opts.digits }),
    ...(currency === undefined ? {} : { currency }),
    yes: t('console.cell.yes'),
    no: t('console.cell.no'),
  };
  if (isBlank(value) && kind !== 'boolean') return <span className="lw-console-cell-blank">-</span>;
  switch (kind) {
    case 'relative':
      return <TimeCell at={value as string | number} {...(opts.now ? { now: opts.now } : {})} {...(opts.locale ? { locale: opts.locale } : {})} {...(opts.timeZone ? { timeZone: opts.timeZone } : {})} />;
    case 'date':
    case 'datetime':
      return <DateCell at={value as string | number | Date} text={formatCell(kind, value, format)} {...(opts.locale ? { locale: opts.locale } : {})} timeZone={opts.timeZone ?? 'UTC'} />;
    case 'money': {
      const detail = opts.detail?.(row);
      const text = formatCell(kind, value, format);
      return isBlank(detail) ? text : <MoneyDetail text={text} detail={String(detail)} />;
    }
    case 'tag':
      return (
        <span className="lw-console-cell-tags">
          {(Array.isArray(value) ? value : [value]).map((tag, i) => (
            <TagChip key={`${i}:${String(tag)}`} value={String(tag)} />
          ))}
        </span>
      );
    case 'id':
      return (
        <span className="lw-console-cell-id" title={String(value)}>
          {formatCell('id', value)}
        </span>
      );
    case 'copy':
      return (
        <span className="lw-console-cell-copy">
          <CopyValue text={String(value)} onOpen={opts.onOpen === undefined ? undefined : () => opts.onOpen?.(row)} />
          <CopyButton text={String(value)} label={t('console.cell.copy')} copiedLabel={t('console.cell.copied')} />
        </span>
      );
    case 'link': {
      const href = opts.href?.(row) ?? String(value);
      const text = String(value);
      return href.startsWith('/') ? (
        <Link to={href} onClick={(event) => event.stopPropagation()}>
          {text}
        </Link>
      ) : (
        <a href={href} target="_blank" rel="noreferrer noopener" onClick={(event) => event.stopPropagation()}>
          {text}
        </a>
      );
    }
    case 'status':
      return <StatusBadge tone={opts.tone?.(value) ?? 'neutral'}>{String(value)}</StatusBadge>;
    case 'json':
      return <code className="lw-console-cell-json">{formatCell('json', value)}</code>;
    default:
      return formatCell(kind, value, format);
  }
}
