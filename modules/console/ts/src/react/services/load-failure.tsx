// The alert of a read that failed: the message of the error and a button that reads again.
import { Alert, Button } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { Translate } from './i18n.mts';

export interface LoadFailureProps {
  error: Error;
  onRetry: () => void;
  t: Translate;
  className?: string;
}

export function LoadFailure({ error, onRetry, t, className }: LoadFailureProps): ReactNode {
  return (
    <Alert
      tone="error"
      {...(className !== undefined ? { className } : {})}
      action={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t('console.grid.retry')}
        </Button>
      }
    >
      {t('console.grid.failed', { message: error.message })}
    </Alert>
  );
}
