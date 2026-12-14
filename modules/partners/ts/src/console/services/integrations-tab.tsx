/** @jsxImportSource react */
// The Integrations tab of one partner in the operator console: the partner pages Integrations,
// Deliveries, API and apps, and API docs through the twin routes, on the inner tab of `?view=`.
// The operator flips the API switch and its limits here; the partner sees them.
import { useSearchParams } from '@launchwrighthq/console/react';
import { Tabs } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { ApiPanel } from '../../partner/console/partner-api.page.tsx';
import { DeliveriesPanel } from '../../partner/console/partner-deliveries.page.tsx';
import { DocsPanel } from '../../partner/console/partner-docs.page.tsx';
import { IntegrationsPanel } from '../../partner/console/partner-integrations.page.tsx';
import { OperatorPartnerScope } from '../../partner/console/scope.tsx';

const VIEWS = ['integrations', 'deliveries', 'api', 'docs'] as const;

export function IntegrationsTab({ slug }: { slug: string }): ReactNode {
  const [params, setParams] = useSearchParams();
  const view = (VIEWS as readonly string[]).includes(params.get('view') ?? '') ? (params.get('view') as string) : 'integrations';
  const go = (next: string, extra: Record<string, string> = {}): void => setParams(new URLSearchParams({ view: next, ...extra }));
  return (
    <OperatorPartnerScope slug={slug} write="partners.write">
      <Tabs
        label="Integrations"
        value={view}
        onChange={(id) => go(id)}
        items={[
          { id: 'integrations', label: 'Integrations', content: () => <IntegrationsPanel level={2} onDeliveries={(id) => go('deliveries', { integration: id })} /> },
          { id: 'deliveries', label: 'Deliveries', content: () => <DeliveriesPanel level={2} /> },
          { id: 'api', label: 'API and apps', content: () => <ApiPanel level={2} /> },
          { id: 'docs', label: 'API docs', content: () => <DocsPanel level={2} /> },
        ]}
      />
    </OperatorPartnerScope>
  );
}
