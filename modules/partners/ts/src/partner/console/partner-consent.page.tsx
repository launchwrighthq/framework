/** @jsxImportSource react */
// The OAuth consent screen of the partner console, at the authorization endpoint of the partner
// issuer: the app, the person the token acts as, what it reads and changes, read or read and
// write, then Allow or Deny. A request that the server refuses draws one screen with the reason.
import { ConsoleApiError, consolePage, Link, useConsole, useLocation, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Card, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';

export const meta = consolePage({
  path: '/oauth/authorize',
  permission: null,
  kinds: ['partner'],
  title: 'Authorize',
});

/** The answer of `GET /oauth/consent`. */
export interface ConsentView {
  request: string;
  app: { clientId: string; name: string; redirectHost: string; registeredAt: string };
  as: { personId: string; name: string | null; email: string | null; partner: { slug: string; name: string }; operatorId: string | null };
  reads: string[];
  changes: string[];
  access: Array<'read' | 'write'>;
}

/** Where the browser goes after a decision. A test replaces `go`. */
export const CONSENT_EXIT = { go: (url: string): void => window.location.assign(url) };

const REFUSED: Record<string, string> = {
  invalid_request: 'The request of the app is not complete.',
  invalid_client: 'The app is not registered here.',
  invalid_scope: 'The app asks for access that this console does not give.',
  invalid_target: 'The app asks for another server.',
  unsupported_response_type: 'The app asks for a flow that this console does not use.',
  unauthorized_client: 'The return address is not one that the app registered.',
};

function Refused({ reason }: { reason: string }): ReactNode {
  return (
    <div className="lw-partners-consent">
      <Card title="This request cannot be approved">
        <p>{reason}</p>
        <p>Start the connection again from the app.</p>
        <Link to="/">Partner console</Link>
      </Card>
    </div>
  );
}

function Areas({ title, items }: { title: string; items: readonly string[] }): ReactNode {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      <ul className="lw-partners-areas">
        {items.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </section>
  );
}

function Decision({ view }: { view: ConsentView }): ReactNode {
  const { client } = useConsole();
  const [access, setAccess] = useState<'read' | 'write'>(view.access.includes('write') ? 'write' : 'read');
  const operator = view.as.operatorId !== null;
  const person = view.as.name ?? view.as.email ?? 'you';
  const decide = useWrite((decision: 'allow' | 'deny') => client.post<{ redirect: string }>(`/oauth/consent/${view.request}`, { decision, access }), {
    done: false,
    onDone: (r) => CONSENT_EXIT.go(r.redirect),
  });
  return (
    <div className="lw-partners-consent">
      <Card title={`Authorize ${view.app.name}`} description={`Access as ${person} in ${view.as.partner.name}. Registered ${new Date(view.app.registeredAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}, ${view.app.redirectHost}.`}>
        {view.access.length > 1 ? (
          <ToggleGroup label="Access" value={access} onChange={(v) => setAccess(v === 'write' ? 'write' : 'read')} items={[{ value: 'read', label: 'Read only' }, { value: 'write', label: 'Read and write' }]} />
        ) : null}
        <Areas title="What it reads" items={view.reads} />
        {access === 'write' ? <Areas title="It can change" items={view.changes} /> : null}
        <p className="lw-partners-muted">It acts with your own permissions and cannot read what your account cannot. Revoke it at any time in Integrations, API and apps.</p>
        {operator ? <Alert tone="info">You are logged in as this person. Only the person can allow an app.</Alert> : null}
        <div className="lw-console-actions">
          <Button variant="secondary" disabled={decide.busy} onClick={() => void decide.run('deny')}>
            Deny
          </Button>
          <Button disabled={decide.busy || operator} onClick={() => void decide.run('allow')}>
            {`Allow as ${person}`}
          </Button>
        </div>
        <p className="lw-partners-muted">{`Allowing returns you to ${view.app.redirectHost}.`}</p>
      </Card>
    </div>
  );
}

export default function PartnerConsent(): ReactNode {
  const { client } = useConsole();
  const location = useLocation();
  const query = Object.fromEntries(new URLSearchParams(location.search));
  const read = usePoll((signal) => client.get<ConsentView>('/oauth/consent', query, signal), null, { key: location.search });
  if (read.error !== null) {
    const code = read.error instanceof ConsoleApiError ? read.error.code : '';
    return <Refused reason={REFUSED[code] ?? 'The request is not valid or has expired.'} />;
  }
  return read.data === undefined ? null : <Decision view={read.data} />;
}
