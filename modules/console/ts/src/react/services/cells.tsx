// The cell kinds of the DataGrid: a column names a `kind`, and the cell renders the value of
// `row[key]` that way. A column with `render` keeps full control.
import { CopyButton, RelativeTime, type StatusTone, StatusBadge } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { type CellFormat, type CellKind, formatCell, isBlank } from './cell-format.mts';
import type { Translate } from './i18n.mts';
import { Link } from './router.tsx';

export interface CellOptions<R> extends Omit<CellFormat, 'currency' | 'yes' | 'no'> {
  /** The currency of a `money` cell: a code, or the code of the row. */
  currency?: string | ((row: R) => string);
  /** The target of a `link` cell. A path that starts with `/` opens in the console router. */
  href?: (row: R) => string;
  /** The tone of a `status` cell. Default `neutral`. */
  tone?: (value: unknown) => StatusTone;
  /** The clock of a `relative` cell. Default `Date.now`. */
  now?: () => number;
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
      return <RelativeTime at={value as string | number} {...(opts.now ? { now: opts.now } : {})} {...(opts.locale ? { locale: opts.locale } : {})} />;
    case 'id':
      return (
        <span className="lw-console-cell-id" title={String(value)}>
          {formatCell('id', value)}
        </span>
      );
    case 'copy':
      return (
        <span className="lw-console-cell-copy">
          <span>{String(value)}</span>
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
