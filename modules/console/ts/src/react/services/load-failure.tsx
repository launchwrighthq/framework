// What shows when a read failed: `LoadFailure` for a table or a card, with the answer of the server
// and a button that reads again, and `ReadFailure` for one field.
import { Alert, Button, useLocale, useTimeZone } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext } from 'react';
import { ConsoleApiError } from './client.mts';
import { ConsoleContext } from './context.tsx';
import { english, type Translate } from './i18n.mts';

export interface LoadFailureProps {
  error: Error;
  onRetry: () => void;
  t: Translate;
  className?: string;
  /**
   * The time of the rows that stay on screen under the banner, in milliseconds since the epoch. Null:
   * rows show and their time is not known. Absent: no rows show.
   */
  staleAt?: number | null;
}

/** The status, the path and, when the title does not hold it, the message of a refused call. Null for another error. */
function serverDetail(error: Error, t: Translate, withMessage: boolean): string | null {
  if (!(error instanceof ConsoleApiError) || error.path === undefined) return withMessage ? error.message : null;
  const facts = { status: error.status, path: error.path };
  return withMessage ? t('console.grid.failedServerMessage', { ...facts, message: error.message }) : t('console.grid.failedServer', facts);
}

/** The alert of a read that failed. Over rows of an earlier read it names their time. */
export function LoadFailure({ error, onRetry, t, className, staleAt }: LoadFailureProps): ReactNode {
  const locale = useLocale();
  const timeZone = useTimeZone();
  const stale = staleAt !== undefined;
  const title = !stale
    ? t('console.grid.failed', { message: error.message })
    : staleAt === null
      ? t('console.grid.failedStaleUndated')
      : t('console.grid.failedStale', { time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(staleAt) });
  const detail = serverDetail(error, t, stale);
  return (
    <Alert
      tone="error"
      title={title}
      {...(className !== undefined ? { className } : {})}
      action={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t('console.grid.retry')}
        </Button>
      }
    >
      {detail === null ? null : <span className="lw-console-failure-detail">{detail}</span>}
    </Alert>
  );
}

export interface ReadFailureProps {
  /** What could not load, for example "The brands could not load." */
  message: string;
  onRetry: () => void;
}

/** A failed read beside its field, in the place of the field error: the sentence and a retry link. */
export function ReadFailure({ message, onRetry }: ReadFailureProps): ReactNode {
  const t = useContext(ConsoleContext)?.t ?? english;
  return (
    <p className="lw-console-read-failure" aria-live="polite">
      <span>{message}</span>
      <button type="button" onClick={onRetry}>
        {t('console.grid.retry')}
      </button>
    </p>
  );
}
