/** @jsxImportSource react */
// The drawer of one delivery: who and what it carries, the request as sent, each attempt with its
// status, time, answer headers and the first 4 KB of the answer body, the next try or the close
// reason, and Send again.
import { useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Badge, Button, CodePanel, CopyButton, Sheet } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { count, dayTime } from './figures.tsx';
import { type AttemptRow, type DeliveryRow, INTEGRATION_REFUSALS, OutcomeBadge, useIntegrationKinds } from './integrations-data.tsx';
import { usePartnerScope } from './scope.tsx';
import { factLabel } from './user-drawer.tsx';

/** The request of an attempt as the server keeps it: a postback has its method, address and body; a pixel its vendor payload. */
function RequestView({ request }: { request: Record<string, unknown> | null }): ReactNode {
  if (request === null) return <p className="lw-partners-muted">No request was sent.</p>;
  const { method, url, body } = request;
  if (typeof url === 'string') {
    return (
      <>
        <span className="lw-partners-address">
          {typeof method === 'string' ? <Badge tone="primary">{method}</Badge> : null}
          <code className="lw-partners-mono">{url}</code>
          <CopyButton text={url} label="Copy" />
        </span>
        {typeof body === 'string' && body !== '' ? <CodePanel label="body" code={pretty(body)} /> : null}
      </>
    );
  }
  return <CodePanel label="json" code={JSON.stringify(request, null, 2)} />;
}

function pretty(text: string): string {
  if (!text.startsWith('{') && !text.startsWith('[')) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch (err) {
    // A body that is not JSON shows as it was sent.
    if (err instanceof SyntaxError) return text;
    throw err;
  }
}

const statusText = (a: AttemptRow): string => (a.status !== null ? String(a.status) : 'no answer');

function Attempt({ a, open }: { a: AttemptRow; open: boolean }): ReactNode {
  const headers = Object.entries(a.responseHeaders ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n');
  return (
    <details className="lw-partners-attempt" open={open}>
      <summary>
        <span>{`#${a.n}`}</span> <Badge tone={a.status !== null && a.status < 300 ? 'success' : 'error'}>{statusText(a)}</Badge> <span>{dayTime(a.at)}</span>
        {a.tookMs !== null ? <span>{`, ${count(a.tookMs)} ms`}</span> : null}
        {a.error !== null ? <span>{`, ${a.error}`}</span> : null}
      </summary>
      {headers !== '' ? <CodePanel label="Response headers" code={headers} /> : null}
      {a.responseBody !== null && a.responseBody !== '' ? <CodePanel label="Body" code={a.responseBody} /> : null}
      <p className="lw-partners-muted">The body is the first 4 KB of the answer.</p>
    </details>
  );
}

function nextTry(d: DeliveryRow): string {
  if (d.outcome === 'delivered') return 'Delivered';
  if (d.closedReason !== null) return `Closed: ${d.closedReason}`;
  if (d.nextAttemptAt === null) return d.outcome === 'failed' ? `Failed after ${d.attempts} attempts` : 'Now';
  return dayTime(d.nextAttemptAt);
}

export interface DeliveryDrawerProps {
  deliveryId: string;
  linkName: (linkId: string | null) => string;
  onClose: () => void;
  onResent?: () => void;
}

export function DeliveryDrawer({ deliveryId, linkName, onClose, onResent }: DeliveryDrawerProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const kinds = useIntegrationKinds();
  const read = usePoll((signal) => client.get<{ delivery: DeliveryRow; attempts: AttemptRow[] }>(scope.path(`/deliveries/${deliveryId}`), undefined, signal), null, { key: deliveryId });
  const resend = useWrite(() => client.post(scope.path(`/deliveries/${deliveryId}/resend`)), {
    done: 'The delivery is queued.',
    refusals: INTEGRATION_REFUSALS,
    onDone: () => {
      read.refresh();
      onResent?.();
    },
  });
  const d = read.data?.delivery;
  const attempts = [...(read.data?.attempts ?? [])].sort((x, y) => y.n - x.n);
  const facts: Array<[string, ReactNode]> =
    d === undefined
      ? []
      : [
          ['User', d.userId ?? 'Visitor'],
          ['Click ID', d.clickId ?? '-'],
          ['Link', linkName(d.linkId)],
          ['Next try', nextTry(d)],
        ];
  return (
    <Sheet open onClose={onClose} title={`Delivery ${deliveryId.slice(0, 8)}`} description={d === undefined ? undefined : `${factLabel(d.event, kinds)}, ${d.integrationName}, ${dayTime(d.createdAt)}`}>
      {read.error !== null ? <Alert tone="error">{read.error.message}</Alert> : null}
      {d !== undefined ? (
        <>
          <OutcomeBadge outcome={d.outcome} />
          <dl className="lw-partners-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <h3>Request</h3>
          <RequestView request={attempts[0]?.request ?? null} />
          <h3>{`Attempts, ${d.attempts} of 8`}</h3>
          {attempts.length === 0 ? <p className="lw-partners-muted">No attempt yet.</p> : attempts.map((a, i) => <Attempt key={a.n} a={a} open={i === 0} />)}
          <div className="lw-console-actions">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {scope.canWrite('integrations.write') && d.outcome !== 'delivered' && d.closedReason === null && !d.test ? (
              <Button onClick={() => void resend.run()} disabled={resend.busy}>
                Send again
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </Sheet>
  );
}
