// A page of a module whose endpoint is not there yet (for example `auth` before it merges) shows a
// notice that names the module and the endpoint, not an error.
import { Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { ConsoleApiError } from './client.mts';
import { useConsole } from './context.tsx';

/** True for the answer of a route that does not exist: `http.not_found` (404) or 405 from the router. */
export function isMissingEndpoint(err: unknown): boolean {
  return err instanceof ConsoleApiError && ((err.status === 404 && err.code === 'http.not_found') || err.status === 405);
}

export function PendingModule({ module, path }: { module: string; path: string }): ReactNode {
  const { t } = useConsole();
  return (
    <Card title={t('console.pending.title')}>
      <p data-testid="console-pending" data-module={module}>
        {t('console.pending.body', { module, path })}
      </p>
    </Card>
  );
}
