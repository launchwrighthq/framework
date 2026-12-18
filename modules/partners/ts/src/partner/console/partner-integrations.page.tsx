/** @jsxImportSource react */
// The Integrations page of the partner console: each integration with its tags, type, postbacks,
// goals, links, last delivery and status; the filters links and tags; the row menu (Edit, Send
// test event, Rotate secret, Recent deliveries, Remove); the wizard and the setup guide download.
import { ActionButton, consolePage, DataGrid, type GridColumn, type RowAction, StatePill, TimeCell, useConsole, useNavigate, useWrite } from '@launchwrighthq/console/react';
import { Dialog, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { EmptyPanel } from './empty-panel.tsx';
import { IdCell, useLinks } from './grid-filters.tsx';
import { IntegrationWizard } from './integration-wizard.tsx';
import { INTEGRATION_REFUSALS, type IntegrationRow, inTestMode, OutcomeBadge, TYPE_LABELS, useIntegrations, vendorLine } from './integrations-data.tsx';
import { PanelHead, saveText } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { SecretDialog } from './secret-dialog.tsx';
import { setupGuide } from './setup-guide.mts';
import { ManageTagsDialog, TagCell, TagFilter, useTags } from './tags.tsx';
import { TestSend } from './test-send.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/integrations',
  permission: 'integrations.read',
  kinds: ['partner'],
  title: 'Integrations',
  nav: partnerNav('integrations', { label: 'Integrations', index: 0 }),
});

/** The page of the Deliveries tab in the partner console. */
export const DELIVERIES_PATH = '/integrations/deliveries';

function TypeCell({ i }: { i: IntegrationRow }): ReactNode {
  const line = vendorLine(i);
  return (
    <span className="lw-partners-stack">
      <span>{TYPE_LABELS[i.type]}</span>
      {line !== null ? <small>{line}</small> : null}
    </span>
  );
}

function PostbacksCell({ i }: { i: IntegrationRow }): ReactNode {
  if (i.type !== 'postbacks') return '-';
  const methods = [...new Set(i.postbacks.map((p) => p.method))].join(', ');
  return (
    <span className="lw-partners-stack">
      <span>{`${i.postbacks.length} ${i.postbacks.length === 1 ? 'postback' : 'postbacks'}`}</span>
      {methods !== '' ? <small>{methods}</small> : null}
    </span>
  );
}

function columns(codes: ReadonlyMap<string, number>, tagCell: (i: IntegrationRow) => ReactNode): GridColumn<IntegrationRow>[] {
  return [
    { key: 'id', label: 'ID', render: (i) => <IdCell id={i.id} /> },
    {
      key: 'name',
      label: 'Name',
      grow: true,
      sortable: true,
      render: (i) => (
        <span>
          {i.name} {inTestMode(i) ? <StatePill tone="error">TEST</StatePill> : null}
        </span>
      ),
    },
    { key: 'tags', label: 'Tags', render: tagCell },
    { key: 'type', label: 'Type', render: (i) => <TypeCell i={i} /> },
    { key: 'postbacks', label: 'Postbacks', render: (i) => <PostbacksCell i={i} /> },
    { key: 'goals', label: 'Goals', render: (i) => (i.goals.length === 0 ? '-' : i.goals.join(', ')) },
    { key: 'links', label: 'Links', render: (i) => (i.allLinks ? 'All links' : i.linkIds.map((id) => `c${codes.get(id) ?? '?'}`).join(', ')) },
    {
      key: 'lastDelivery',
      label: 'Last delivery',
      render: (i) =>
        i.lastDelivery === null ? (
          'None'
        ) : (
          <span className="lw-partners-stack">
            <OutcomeBadge outcome={i.lastDelivery.outcome} />
            <small>
              <TimeCell at={i.lastDelivery.at} />
            </small>
          </span>
        ),
    },
    { key: 'active', label: 'Status', render: (i) => <StatePill tone={i.active ? 'success' : 'neutral'}>{i.active ? 'Active' : 'Off'}</StatePill> },
  ];
}

export interface IntegrationsPanelProps {
  level?: 1 | 2;
  /** Opens the deliveries of one integration. Default: the Deliveries tab of the partner console. */
  onDeliveries?: (integrationId: string) => void;
}

/** The host of a postback address, for the heading of its test send. */
const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).host : url);

/** The test send of one integration: one per postback of a postbacks integration, else one. */
function TestDialog({ integration, kinds, onClose }: { integration: IntegrationRow; kinds: ReadonlyMap<string, string>; onClose: () => void }): ReactNode {
  const options = integration.sends.map((name) => ({ name, label: kinds.get(name) ?? name }));
  return (
    <Dialog open onClose={onClose} title={`Test ${integration.name}`} description="One test event now, kept in the delivery log.">
      {integration.type === 'postbacks' ? (
        integration.postbacks.map((p) => (
          <section key={p.id} aria-label={hostOf(p.url)}>
            <h3>{hostOf(p.url)}</h3>
            <TestSend integrationId={integration.id} postbackId={p.id} kinds={options} />
          </section>
        ))
      ) : (
        <TestSend integrationId={integration.id} kinds={options} />
      )}
    </Dialog>
  );
}

/** The Integrations panel, for the partner console and the Integrations tab of the operator. */
export function IntegrationsPanel({ level = 1, onDeliveries }: IntegrationsPanelProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const navigate = useNavigate();
  const list = useIntegrations();
  const tags = useTags();
  const links = useLinks();
  const [wizard, setWizard] = useState<IntegrationRow | 'new' | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [testing, setTesting] = useState<IntegrationRow | null>(null);
  const [manage, setManage] = useState(false);
  const [link, setLink] = useState('');
  const [tag, setTag] = useState('');
  const write = scope.canWrite('integrations.write');
  const rotate = useWrite((i: IntegrationRow) => client.post<{ secret: string }>(scope.path(`/integrations/${i.id}/rotate`)), { done: false, refusals: INTEGRATION_REFUSALS, onDone: (r) => setSecret(r.secret) });
  const remove = useWrite((i: IntegrationRow) => client.request('DELETE', scope.path(`/integrations/${i.id}`)), { done: 'The integration is removed.', refusals: INTEGRATION_REFUSALS, onDone: list.refresh });
  const data = list.data;
  const kinds = new Map((data?.kinds ?? []).map((k) => [k.name, k.label]));
  const live = data?.rows.filter((i) => i.active).length;
  const codes = new Map(links.map((l) => [l.id, l.code]));
  const shown = data?.rows.filter((i) => (link === '' || i.allLinks || i.linkIds.includes(link)) && (tag === '' || i.tags.some((t) => t.name === tag)));
  const openDeliveries = onDeliveries ?? ((id: string) => void navigate(`${DELIVERIES_PATH}?integration=${id}`));
  const actions = (i: IntegrationRow): RowAction[] => [
    ...(write ? [{ id: 'edit', label: 'Edit', run: () => setWizard(i) }] : []),
    ...(write && i.sends.length > 0 ? [{ id: 'test', label: 'Send test event', run: () => setTesting(i) }] : []),
    ...(write && i.type === 'postbacks'
      ? [{ id: 'rotate', label: 'Rotate secret', confirm: { title: `Rotate the secret of ${i.name}?`, body: 'The old secret stops at once. Put the new one in your tracker.', danger: true }, run: async () => void (await rotate.run(i)) }]
      : []),
    { id: 'deliveries', label: 'Recent deliveries', run: () => openDeliveries(i.id) },
    ...(write ? [{ id: 'remove', label: 'Remove', danger: true, confirm: { title: `Remove ${i.name}?`, body: 'Its open deliveries close. The delivery log stays.', danger: true }, run: async () => void (await remove.run(i)) }] : []),
  ];
  const guide = (): void => {
    const text = setupGuide({ links: links.map((l) => ({ name: l.name, code: l.code, url: l.faces[0]?.url ?? null })), events: [...kinds].map(([name, label]) => ({ name, label })), fields: data?.fields ?? [] });
    saveText('postback-setup-guide.md', text, 'text/markdown');
  };
  const refreshTags = (): void => {
    list.refresh();
    tags.refresh();
  };
  const tagCell = (i: IntegrationRow): ReactNode => (
    <TagCell kind="integrations" rowId={i.id} rowName={i.name} current={i.tags} tags={tags.data?.rows ?? []} canWrite={write} onChanged={refreshTags} onManage={() => setManage(true)} />
  );
  const create = write && data !== undefined && data.rows.length < data.max ? { label: 'Create integration', onClick: () => setWizard('new') } : undefined;
  return (
    <>
      <PanelHead
        level={level}
        title="Integrations"
        status={live !== undefined ? <StatePill tone="neutral">{`${live} active`}</StatePill> : null}
        actions={
          <ActionButton icon="download" variant="secondary" onClick={guide}>
            Setup guide
          </ActionButton>
        }
        {...(create === undefined ? {} : { primary: create })}
      />
      {data !== undefined && data.rows.length === 0 ? (
        <EmptyPanel icon="plug" title="No integrations yet" description="An integration sends your events to a tracker or an ad network." {...(create === undefined ? {} : { action: create })} />
      ) : (
        <DataGrid<IntegrationRow>
          id="partner-integrations"
          label="Integrations"
          rows={shown}
          error={list.error}
          onRetry={list.refresh}
          rowKey={(i) => i.id}
          emptyText="No integrations yet."
          columns={columns(codes, tagCell)}
          rowActions={actions}
          toolbar={
            <>
              <Select label="Link" options={[{ value: '', label: 'All links' }, ...links.map((l) => ({ value: l.id, label: l.name }))]} value={link} onChange={(e) => setLink(e.currentTarget.value)} />
              <TagFilter tags={tags.data?.rows ?? []} value={tag} onChange={setTag} />
            </>
          }
        />
      )}
      {wizard !== null && data !== undefined ? (
        <IntegrationWizard
          {...(wizard === 'new' ? {} : { integration: wizard })}
          options={data}
          onClose={() => setWizard(null)}
          onDone={(made) => {
            setWizard(null);
            setSecret(made);
            list.refresh();
          }}
        />
      ) : null}
      {secret !== null ? <SecretDialog title="Signing secret" value={secret} onClose={() => setSecret(null)} /> : null}
      {testing !== null ? <TestDialog integration={testing} kinds={kinds} onClose={() => setTesting(null)} /> : null}
      {manage ? <ManageTagsDialog tags={tags} onChanged={list.refresh} onClose={() => setManage(false)} /> : null}
    </>
  );
}

export default function PartnerIntegrations(): ReactNode {
  return <IntegrationsPanel />;
}
