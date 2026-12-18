/** @jsxImportSource react */
// The Domains page of the partner console: "n of max", the state segments, one row per own
// hostname with its state and the links that use it, Add domain, and the DNS dialog with the CNAME
// record, the alert of the state, Check now and Delete. Delete waits until no live link uses it.
import { ConsoleApiError, consolePage, DataGrid, FilterChips, PrimaryAction, type RowAction, StatePill, TimeCell, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import type { z } from '@launchwrighthq/kernel';
import { Alert, Button, CopyButton, Dialog, InfoTooltip, Input, type StatusTone, Tooltip } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useState } from 'react';
import type { domainSchema } from '../../http/domains.mts';
import { EmptyPanel } from './empty-panel.tsx';
import { count } from './figures.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/domains',
  permission: 'domains.read',
  kinds: ['partner'],
  title: 'Domains',
  nav: partnerNav('domains'),
});

export type DomainView = z.infer<typeof domainSchema>;
/** The answer of `GET /domains`. */
export interface DomainList {
  rows: DomainView[];
  used: number;
  max: number;
  enabled: boolean;
  cnameTarget: string | null;
  reason: string | null;
}

/** The label and the tone of each state, and the alert of the DNS dialog. */
export const DOMAIN_STATE: Record<DomainView['state'], { label: string; tone: StatusTone; alert: string; line: string }> = {
  pending_zone: { label: 'Setting up', tone: 'info', alert: 'Setting up the zone', line: 'The zone is on its way. The domain is checked again on its own while this window is open.' },
  pending_cname: { label: 'Waiting for DNS', tone: 'warning', alert: 'Waiting for DNS', line: 'DNS changes can take up to 24 hours to reach every network. Check again later.' },
  pending_cert: { label: 'Issuing certificate', tone: 'info', alert: 'DNS found. Issuing the certificate', line: 'This usually takes a few minutes. The domain is checked again on its own while this window is open.' },
  live: { label: 'Live', tone: 'success', alert: 'Live', line: 'The DNS is set and the certificate is active.' },
  failed: { label: 'Failed', tone: 'error', alert: 'The domain could not be set up', line: '' },
};

export const DOMAIN_REFUSALS: Record<string, string> = {
  'partners.domain.hostname': 'That is not a hostname. Write one such as go.yourdomain.com.',
  'partners.domain.reserved': 'That hostname belongs to the brand.',
  'partners.domain.taken': 'Another partner uses that hostname.',
  'partners.domain.cap': 'You hold the most domains a partner may.',
  'partners.domain.off': 'Own domains are off for this program.',
  'partners.domain.in_use': 'Live links or a live landing placement still use this domain. Move them to another domain first.',
};

const SEGMENTS = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'failed', label: 'Failed' },
];

/** The seconds between two checks while the DNS dialog of a waiting domain is open. */
const RECHECK_MS = 15_000;

const waiting = (d: DomainView): boolean => d.state.startsWith('pending_');
const inSegment = (d: DomainView, segment: string): boolean => segment === 'all' || (segment === 'waiting' ? waiting(d) : d.state === segment);
const refusal = (err: Error | null): string | undefined => (err === null ? undefined : err instanceof ConsoleApiError ? (DOMAIN_REFUSALS[err.code] ?? err.message) : err.message);
const inUseText = (d: DomainView): string => `${count(d.liveLinks)} live links use this domain. Move them to another domain first.`;

/** The state of a domain, with its last error behind an icon. */
export function DomainState({ domain }: { domain: DomainView }): ReactNode {
  const s = DOMAIN_STATE[domain.state];
  return (
    <span className="lw-partners-chips">
      <StatePill tone={s.tone}>{s.label}</StatePill>
      {domain.lastError !== null ? <InfoTooltip label={`Last error of ${domain.hostname}`} text={domain.lastError} /> : null}
    </span>
  );
}

function RecordRow({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="lw-partners-address">
        <code className="lw-partners-mono">{value}</code>
        <CopyButton text={value} label={`Copy ${label.toLowerCase()}`} />
      </dd>
    </div>
  );
}

/** The DNS dialog of one domain. A waiting domain is checked again every 15 seconds while it is open. */
function DnsDialog({ domain, target, onClose, onChanged }: { domain: DomainView; target: string | null; onClose: () => void; onChanged: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [d, setD] = useState(domain);
  const check = useWrite(() => client.post<DomainView>(scope.path(`/domains/${d.id}/check`)), { done: false, refusals: DOMAIN_REFUSALS, onDone: (next) => {
      setD(next);
      onChanged();
    },
  });
  const remove = useWrite(() => client.request('DELETE', scope.path(`/domains/${d.id}`)), { done: 'The domain is removed.', refusals: DOMAIN_REFUSALS, onDone: () => {
      onChanged();
      onClose();
    },
  });
  const write = scope.canWrite('domains.write');
  const run = check.run;
  useEffect(() => {
    if (!waiting(d) || !write) return undefined;
    const timer = setInterval(() => void run(), RECHECK_MS);
    return () => clearInterval(timer);
  }, [d, write, run]);
  const s = DOMAIN_STATE[d.state];
  const cname = d.cnameTarget ?? target;
  return (
    <Dialog open onClose={onClose} title={d.hostname} description="Add this CNAME record at your DNS provider. A subdomain always works; a root domain only where your DNS can flatten a CNAME.">
      {cname !== null ? (
        <dl className="lw-partners-facts" aria-label="CNAME record">
          <div>
            <dt>Type</dt>
            <dd>CNAME</dd>
          </div>
          <RecordRow label="Name" value={d.hostname} />
          <RecordRow label="Target" value={cname} />
        </dl>
      ) : null}
      <Alert tone={s.tone} title={s.alert}>
        {d.state === 'failed' ? (d.lastError ?? 'Check the record and try again.') : s.line}
      </Alert>
      {write ? (
        <div className="lw-console-actions lw-partners-dialog-actions">
          {d.removable ? (
            <Button variant="danger" onClick={() => void remove.run()} disabled={remove.busy}>
              Delete
            </Button>
          ) : (
            <Tooltip content={inUseText(d)}>
              {(trigger) => (
                <Button {...trigger} variant="danger" aria-disabled="true" disabled>
                  Delete
                </Button>
              )}
            </Tooltip>
          )}
          <Button variant="ghost" onClick={() => void check.run()} disabled={check.busy || d.state === 'live'}>
            Check now
          </Button>
        </div>
      ) : null}
    </Dialog>
  );
}

function AddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (d: DomainView) => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [hostname, setHostname] = useState('');
  const add = useWrite(() => client.post<DomainView>(scope.path('/domains'), { hostname: hostname.trim().toLowerCase() }), { done: 'The domain is added.', refusals: DOMAIN_REFUSALS, onDone: onAdded });
  return (
    <Dialog open onClose={onClose} title="Add domain">
      <Input
        label="Hostname"
        placeholder="go.yourdomain.com"
        value={hostname}
        error={refusal(add.error)}
        hint="A subdomain such as go.yourdomain.com always works. A bare domain works only where your DNS provider can flatten a CNAME at the root."
        onChange={(e) => setHostname(e.currentTarget.value)}
      />
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void add.run()} disabled={add.busy || hostname.trim() === ''}>
          Add
        </Button>
      </div>
    </Dialog>
  );
}

function AddButton({ list, onAdd }: { list: DomainList; onAdd: () => void }): ReactNode {
  if (list.used < list.max) return <PrimaryAction label="Add domain" onClick={onAdd} />;
  return (
    <Tooltip content={`You hold ${list.max} domains, the most a partner may.`}>
      {(trigger) => (
        <span {...trigger} tabIndex={0}>
          <PrimaryAction label="Add domain" disabled />
        </span>
      )}
    </Tooltip>
  );
}

/** The Domains panel, for the partner console and the Domains tab of the operator. */
export function DomainsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const read = usePoll((signal) => client.get<DomainList>(scope.path('/domains'), undefined, signal), 60_000, { key: scope.path('') });
  const [segment, setSegment] = useState('all');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<DomainView | null>(null);
  const check = useWrite((d: DomainView) => client.post<DomainView>(scope.path(`/domains/${d.id}/check`)), { done: 'The domain is checked.', refusals: DOMAIN_REFUSALS, onDone: read.refresh, key: (d) => d.id });
  const remove = useWrite((d: DomainView) => client.request('DELETE', scope.path(`/domains/${d.id}`)), { done: 'The domain is removed.', refusals: DOMAIN_REFUSALS, onDone: read.refresh, key: (d) => d.id });
  const list = read.data;
  const write = scope.canWrite('domains.write') && list?.enabled === true;
  const actions = (d: DomainView): RowAction[] => [
    { id: 'dns', label: 'DNS record', run: () => setOpen(d) },
    ...(write
      ? [
          { id: 'check', label: 'Check now', disabled: d.state === 'live', run: () => void check.run(d) },
          { id: 'delete', label: d.removable ? 'Delete' : `Delete (used by ${count(d.liveLinks)})`, danger: true, disabled: !d.removable, confirm: { title: `Delete ${d.hostname}?`, body: 'It cannot be undone.', danger: true }, run: () => void remove.run(d) },
        ]
      : []),
  ];
  return (
    <>
      <PanelHead level={level} title="Domains" status={list !== undefined ? <StatePill tone="neutral">{`${list.used} of ${list.max}`}</StatePill> : null} actions={write && list !== undefined ? <AddButton list={list} onAdd={() => setAdding(true)} /> : null} />
      {list !== undefined && !list.enabled ? <Alert tone="info">{list.reason ?? 'Own domains are off for this program.'}</Alert> : null}
      {list !== undefined && list.rows.length === 0 ? (
        <EmptyPanel
          icon="globe"
          title="No domains yet"
          description="Your links use the domains of the brand. Add a domain of your own to show it in your links."
          {...(write && list.used < list.max ? { action: { label: 'Add domain', onClick: () => setAdding(true) } } : {})}
        />
      ) : (
        <DataGrid<DomainView>
          id="partner-domains"
          label="Domains"
          rows={list?.rows.filter((d) => inSegment(d, segment))}
          error={read.error}
          onRetry={read.refresh}
          rowKey={(d) => d.id}
          search="hostname"
          emptyText="No domains in this state."
          onRowClick={setOpen}
          rowActions={actions}
          toolbar={<FilterChips label="State" options={SEGMENTS.map((s) => ({ ...s, count: list?.rows.filter((d) => inSegment(d, s.value)).length ?? 0 }))} value={segment} onChange={setSegment} />}
          columns={[
            { key: 'hostname', label: 'Hostname', grow: true, sortable: true },
            { key: 'state', label: 'State', render: (d) => <DomainState domain={d} /> },
            { key: 'liveLinks', label: 'Used by', sortable: true, render: (d) => count(d.liveLinks) },
            { key: 'addedAt', label: 'Added', sortable: true, render: (d) => <TimeCell at={d.addedAt} /> },
          ]}
        />
      )}
      {adding ? (
        <AddDialog
          onClose={() => setAdding(false)}
          onAdded={(d) => {
            setAdding(false);
            read.refresh();
            setOpen(d);
          }}
        />
      ) : null}
      {open !== null ? <DnsDialog domain={open} target={list?.cnameTarget ?? null} onClose={() => setOpen(null)} onChanged={read.refresh} /> : null}
    </>
  );
}

export default function PartnerDomains(): ReactNode {
  return <DomainsPanel />;
}
