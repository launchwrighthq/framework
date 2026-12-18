/** @jsxImportSource react */
// The API docs tab of the Integrations page: the contents by catalogue group, one route with its
// tool, leaf, cost class and write traits, its fields and examples, and the Markdown and OpenAPI
// downloads. A member sees the routes of its own leaves; an operator sees every route.
import { consolePage, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Badge, Button } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { MarkdownView } from './markdown-view.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/integrations/docs',
  permission: 'integrations.read',
  kinds: ['partner'],
  feature: 'api',
  title: 'Integrations',
  nav: partnerNav('integrations', { label: 'API docs', index: 3 }),
});

/** A route of `GET /api-docs`. */
interface DocRoute {
  tool: string;
  method: string;
  path: string;
  leaf: string | null;
  cost: string;
  write: boolean;
  confirm: boolean;
  twoStep: unknown;
  summary: string;
  markdown: string;
}

interface DocGroup {
  group: string;
  label: string;
  routes: DocRoute[];
}

interface Docs {
  baseUrl: string;
  header: string;
  groups: DocGroup[];
}

function Contents({ groups, current, onPick }: { groups: readonly DocGroup[]; current: string; onPick: (tool: string) => void }): ReactNode {
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const flip = (g: string): void => setShut((s) => (s.has(g) ? new Set([...s].filter((x) => x !== g)) : new Set([...s, g])));
  return (
    <nav className="lw-partners-doc-contents" aria-label="Contents">
      {groups.map((g) => (
        <section key={g.group}>
          <button type="button" className="lw-partners-link-button" aria-expanded={!shut.has(g.group)} onClick={() => flip(g.group)}>
            {g.label} <small>{g.routes.length}</small>
          </button>
          {shut.has(g.group) ? null : (
            <ul>
              {g.routes.map((r) => (
                <li key={r.tool}>
                  <button type="button" className="lw-partners-link-button" aria-current={r.tool === current ? 'true' : undefined} onClick={() => onPick(r.tool)}>
                    {r.summary}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </nav>
  );
}

function RouteHead({ route }: { route: DocRoute }): ReactNode {
  return (
    <header className="lw-partners-doc-head">
      <h3>{route.summary}</h3>
      <p className="lw-partners-chips">
        <Badge tone="primary">{route.method}</Badge>
        <code className="lw-partners-mono">{route.path}</code>
        <Badge>{`tool ${route.tool}`}</Badge>
        {route.leaf !== null ? <Badge>{`leaf ${route.leaf}`}</Badge> : null}
        <Badge>{`cost ${route.cost}`}</Badge>
        {route.write ? <Badge>Idempotency-Key</Badge> : null}
        {route.twoStep !== null ? <Badge>Two steps</Badge> : null}
      </p>
    </header>
  );
}

/** The API docs panel, for the partner console and the Integrations tab of the operator. */
export function DocsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [params, setParams] = useSearchParams();
  const read = usePoll((signal) => client.get<Docs>(scope.path('/api-docs'), undefined, signal), null, { key: scope.path('') });
  const groups = read.data?.groups ?? [];
  const routes = groups.flatMap((g) => g.routes);
  const route = routes.find((r) => r.tool === params.get('route')) ?? routes[0];
  const pick = (tool: string): void => {
    const next = new URLSearchParams(params);
    next.set('route', tool);
    setParams(next);
  };
  const downloads = (
    <>
      <a className="lw-partners-download" href={scope.href('/api-docs/markdown')} download>
        Download .md
      </a>
      <a className="lw-partners-download" href={scope.href('/api-docs/openapi')} download>
        OpenAPI
      </a>
    </>
  );
  return (
    <>
      <PanelHead level={level} title="API docs" status={<Badge>{`v1, ${routes.length} routes`}</Badge>} actions={downloads} />
      {read.error !== null ? (
        <p className="lw-console-form-error">
          {read.error.message} <Button variant="ghost" size="sm" onClick={read.refresh}>Retry</Button>
        </p>
      ) : null}
      {read.data !== undefined ? (
        <div className="lw-partners-docs">
          <Contents groups={groups} current={route?.tool ?? ''} onPick={pick} />
          <article className="lw-partners-doc-route" aria-label={route?.summary ?? 'Route'}>
            <p className="lw-partners-muted">
              Base address <code className="lw-partners-mono">{read.data.baseUrl}</code>, header <code className="lw-partners-mono">{read.data.header}</code>
            </p>
            {route !== undefined ? (
              <>
                <RouteHead route={route} />
                <MarkdownView text={route.markdown} />
              </>
            ) : (
              <p className="lw-partners-muted">No route of the API is open to your permissions.</p>
            )}
          </article>
        </div>
      ) : null}
    </>
  );
}

export default function PartnerDocs(): ReactNode {
  return <DocsPanel />;
}
