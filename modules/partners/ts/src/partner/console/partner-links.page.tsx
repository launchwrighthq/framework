/** @jsxImportSource react */
// The Links page of the partner console: "n of max", the warning of the users who came without a
// required parameter, the filters (range, tags, deleted), one row per link with its tags, its first
// address and its figures, the row menu (Open, Edit, All addresses, Delete, Restore, Delete for
// good) and the link dialog. Open and `?open=<id>` show the link page.
import { consolePage, DataGrid, type GridColumn, RangeSelect, type RowAction, StatePill, TimeCell, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Alert, Button, Checkbox, CopyButton, Dialog } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { LinkView } from '../../http/links.mts';
import { EmptyPanel } from './empty-panel.tsx';
import { count, money, partnerRange, PARTNER_RANGES } from './figures.tsx';
import { Addresses, LinkDialog, type LinkOptions } from './link-dialog.tsx';
import { LinkPage } from './link-page.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { ManageTagsDialog, TagCell, TagFilter, useTags } from './tags.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/links',
  permission: 'links.read',
  kinds: ['partner'],
  title: 'Links',
  nav: partnerNav('links', { label: 'Links', index: 0 }),
});

interface LinkList {
  rows: LinkView[];
  live: number;
  max: number;
  missingParams: number;
  currency: string;
}

function AddressCell({ link, onMore }: { link: LinkView; onMore: () => void }): ReactNode {
  const [first, ...rest] = link.faces;
  if (first === undefined) return '-';
  return (
    <span className="lw-partners-address">
      <code className="lw-partners-mono" title={first.url}>
        {first.url}
      </code>
      <CopyButton text={first.url} label="Copy" />
      {rest.length > 0 ? (
        <Button variant="ghost" size="sm" aria-label={`All addresses of ${link.name}`} onClick={onMore}>
          +{rest.length}
        </Button>
      ) : null}
    </span>
  );
}

function columns(list: LinkList, offers: LinkOptions['offers'], showAll: (l: LinkView) => void, tagCell: (l: LinkView) => ReactNode): GridColumn<LinkView>[] {
  const offerLabel = (l: LinkView): string => {
    if (l.offer === null) return 'No offer';
    const label = offers.find((o) => o.name === l.offer?.kind)?.label ?? l.offer.kind;
    return `${label}, ${l.offer.taken}${l.offer.limit === null ? '' : ` of ${l.offer.limit}`} taken`;
  };
  return [
    {
      key: 'name',
      label: 'Name',
      grow: true,
      sortable: true,
      render: (l) => (
        <span className="lw-partners-stack">
          <span>
            {l.name} {l.archivedAt !== null ? <StatePill tone="error">Deleted</StatePill> : null}
          </span>
          <small>c{l.code}</small>
        </span>
      ),
    },
    { key: 'kind', label: 'Link', render: (l) => (l.kind === 'landing' ? 'Landing' : l.kind === 'bot' ? 'Bot' : l.target === null ? 'Direct, main page' : `Direct, ${l.target.kind}`) },
    { key: 'tags', label: 'Tags', render: tagCell },
    { key: 'address', label: 'Address', width: 260, render: (l) => <AddressCell link={l} onMore={() => showAll(l)} /> },
    { key: 'offer', label: 'Offer', render: offerLabel },
    { key: 'newUsers', label: 'New users', render: (l) => count(l.counts.newUsers) },
    { key: 'goalMet', label: 'Goal met', render: (l) => count(l.counts.goalMet) },
    { key: 'revenue', label: 'Net revenue', render: (l) => money(l.counts.revenueMinor, list.currency) },
    { key: 'lastEventAt', label: 'Last event', render: (l) => <TimeCell at={l.counts.lastEventAt} /> },
    { key: 'createdAt', label: 'Created', sortable: true, render: (l) => <TimeCell at={l.createdAt} /> },
  ];
}

/** The row menu of a link. A write needs `links.write`. */
function useRowActions(refresh: () => void, open: (l: LinkView) => void, edit: (l: LinkView) => void, showAll: (l: LinkView) => void): (l: LinkView) => RowAction[] {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const write = scope.canWrite('links.write');
  const call = async (method: string, path: string): Promise<void> => {
    await client.request(method, scope.path(path));
    refresh();
  };
  return (l) => [
    { id: 'open', label: 'Open', run: () => open(l) },
    ...(write ? [{ id: 'edit', label: 'Edit', run: () => edit(l) }] : []),
    { id: 'addresses', label: 'All addresses', run: () => showAll(l) },
    ...(!write
      ? []
      : l.archivedAt === null
        ? [{ id: 'delete', label: 'Delete', danger: true, confirm: { title: `Delete ${l.name}?`, body: 'Its addresses keep working. You can restore it.', danger: true }, run: () => call('POST', `/links/${l.id}/archive`) }]
        : [
            { id: 'restore', label: 'Restore', run: () => call('POST', `/links/${l.id}/restore`) },
            { id: 'purge', label: 'Delete for good', danger: true, disabled: l.counts.opens > 0, confirm: { title: `Delete ${l.name} for good?`, body: 'Nobody opened it. It goes for good.', danger: true }, run: () => call('DELETE', `/links/${l.id}`) },
          ]),
  ];
}

/** The Links panel, for the partner console and the Links tab of the operator. */
export function LinksPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [params] = useSearchParams();
  const [range, setRange] = useState(partnerRange(params.get('range')));
  const [deleted, setDeleted] = useState(false);
  const [editing, setEditing] = useState<LinkView | 'new' | null>(null);
  const [faces, setFaces] = useState<LinkView | null>(null);
  const [opened, setOpened] = useState<string | null>(params.get('open'));
  const [manage, setManage] = useState(false);
  const [tag, setTag] = useState('');
  const tags = useTags();
  const query = { range, deleted, ...(tag !== '' ? { tag } : {}) };
  const list = usePoll((signal) => client.get<LinkList>(scope.path('/links'), query, signal), 60_000, { key: `${scope.path('')}:${JSON.stringify(query)}` });
  const options = usePoll((signal) => client.get<LinkOptions>(scope.path('/links/options'), undefined, signal), null, { key: scope.path('') });
  const rowActions = useRowActions(list.refresh, (l) => setOpened(l.id), setEditing, setFaces);
  const data = list.data;
  const refreshTags = (): void => {
    list.refresh();
    tags.refresh();
  };
  const tagCell = (l: LinkView): ReactNode => (
    <TagCell kind="links" rowId={l.id} rowName={l.name} current={l.tags} tags={tags.data?.rows ?? []} canWrite={scope.canWrite('links.write')} onChanged={refreshTags} onManage={() => setManage(true)} />
  );
  const newLink = scope.canWrite('links.write') && options.data !== undefined ? { label: 'New link', onClick: () => setEditing('new') } : undefined;
  if (opened !== null) return <LinkPage id={opened} level={level} onBack={() => setOpened(null)} />;
  return (
    <>
      <PanelHead level={level} title="Tracking links" status={data !== undefined ? <StatePill tone="neutral">{`${data.live} of ${data.max}`}</StatePill> : null} {...(newLink === undefined ? {} : { primary: newLink })} />
      {data !== undefined && data.missingParams > 0 ? (
        <Alert tone="warning">{`${count(data.missingParams)} users came without a required parameter.`}</Alert>
      ) : null}
      {data !== undefined && data.rows.length === 0 && !deleted && tag === '' ? (
        <EmptyPanel icon="link" title="No links yet" description="A link counts the people who open it, join and pay." {...(newLink === undefined ? {} : { action: newLink })} />
      ) : (
        <DataGrid<LinkView>
          id="partner-links"
          label="Links"
          rows={data?.rows}
          error={list.error}
          onRetry={list.refresh}
          rowKey={(l) => l.id}
          search="links"
          emptyText="No links yet."
          columns={data === undefined ? [] : columns(data, options.data?.offers ?? [], setFaces, tagCell)}
          rowActions={(l) => rowActions(l)}
          toolbar={
            <>
              <RangeSelect variant="ghost" label="Range of the figures" ranges={PARTNER_RANGES} value={range} onChange={(r) => setRange(partnerRange(r))} />
              <TagFilter tags={tags.data?.rows ?? []} value={tag} onChange={setTag} />
              <Checkbox label="Show deleted" checked={deleted} onChange={(e) => setDeleted(e.target.checked)} />
              {scope.canWrite('links.write') ? (
                <Button variant="ghost" size="sm" onClick={() => setManage(true)}>
                  Manage tags
                </Button>
              ) : null}
            </>
          }
        />
      )}
      {editing !== null && options.data !== undefined ? (
        <LinkDialog
          options={options.data}
          {...(editing === 'new' ? {} : { link: editing })}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            list.refresh();
          }}
        />
      ) : null}
      {manage ? <ManageTagsDialog tags={tags} onChanged={list.refresh} onClose={() => setManage(false)} /> : null}
      {faces !== null ? (
        <Dialog open onClose={() => setFaces(null)} title={`Addresses of ${faces.name}`}>
          <Addresses faces={faces.faces} />
        </Dialog>
      ) : null}
    </>
  );
}

export default function PartnerLinks(): ReactNode {
  return <LinksPanel />;
}
