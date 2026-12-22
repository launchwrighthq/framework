/** @jsxImportSource react */
// The Campaigns page of the partner console: the performance tiles of the listed campaigns in a
// range, one row per campaign with its costs and returns, the search, the links and tags filters,
// Show archived, the row menu (Open, Edit, Import spend), the campaign dialog and the spend import.
import { consolePage, DataGrid, type GridColumn, PrimaryAction, type RowAction, RangeSelect, TimeCell, useConsole, useNavigate, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Checkbox, SectionHead, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { z } from '@launchwrighthq/kernel';
import type { campaignListSchema, CampaignWire } from '../../http/campaigns-schema.mts';
import { CampaignDialog, useImportSave } from './campaign-dialog.tsx';
import { percentBp, signedPercentBp, usd } from './campaign-money.mts';
import { CampaignDays, CampaignState, CampaignTiles, NoLeadNote } from './campaign-parts.tsx';
import { count, partnerRange, PARTNER_RANGES, shows } from './figures.tsx';
import { useLinks } from './grid-filters.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { SpendImportDialog } from './spend-import-dialog.tsx';
import { ManageTagsDialog, TagCell, TagFilter, useTags } from './tags.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/campaigns',
  permission: 'campaigns.read',
  feature: 'campaigns',
  kinds: ['partner'],
  title: 'Campaigns',
  nav: partnerNav('campaigns'),
});

type CampaignList = z.infer<typeof campaignListSchema>;

const signedRoi = (bp: number | null): ReactNode => <span data-sign={bp === null ? undefined : bp < 0 ? 'minus' : 'plus'}>{signedPercentBp(bp)}</span>;

/** The columns of the grid. A figure that the viewer may not see has no column. */
function columns(rows: readonly CampaignWire[], tagCell: (c: CampaignWire) => ReactNode): GridColumn<CampaignWire>[] {
  const ranges = rows.map((c) => c.range);
  const paid: GridColumn<CampaignWire>[] = [
    { key: 'paying', label: 'Paying', render: (c) => count(c.range.paying ?? 0) },
    { key: 'cac', label: 'CAC', render: (c) => usd(c.range.cacMinor ?? null) },
  ];
  const earned: GridColumn<CampaignWire>[] = [
    { key: 'return', label: 'Return', render: (c) => usd(c.range.returnMinor ?? 0) },
    { key: 'roi', label: 'ROI', render: (c) => signedRoi(c.range.roiBp ?? null) },
    { key: 'roas', label: 'ROAS', render: (c) => percentBp(c.range.roasBp ?? null) },
  ];
  return [
    { key: 'name', label: 'Campaign', grow: true, sortable: true, render: (c) => c.name },
    { key: 'tags', label: 'Tags', render: tagCell },
    { key: 'status', label: 'Status', render: (c) => <CampaignState status={c.status} /> },
    { key: 'days', label: 'Days', width: 150, render: (c) => <CampaignDays c={c} /> },
    { key: 'links', label: 'Links', render: (c) => count(c.links.length) },
    { key: 'spend', label: 'Spend', render: (c) => usd(c.range.spendMinor) },
    {
      key: 'leads',
      label: 'Leads',
      render: (c) => (
        <span className="lw-partners-address">
          {count(c.range.leads)}
          <NoLeadNote c={c} />
        </span>
      ),
    },
    { key: 'cpl', label: 'CPL', render: (c) => usd(c.range.cplMinor) },
    ...(shows(ranges, 'paying') ? paid : []),
    ...(shows(ranges, 'returnMinor') ? earned : []),
    { key: 'createdAt', label: 'Created', sortable: true, render: (c) => <TimeCell at={c.createdAt} /> },
  ];
}

/** Edit and Import spend fit a campaign that is not archived and whose spend the partner types. */
const writable = (c: CampaignWire): boolean => c.status !== 'archived' && c.source === 'manual';

function useRowActions(open: (c: CampaignWire) => void, edit: (c: CampaignWire) => void, importInto: (c: CampaignWire) => void): (c: CampaignWire) => RowAction[] {
  const scope = usePartnerScope();
  const write = scope.canWrite('campaigns.write');
  return (c) => [
    { id: 'open', label: 'Open', run: () => open(c) },
    ...(write && writable(c) ? [{ id: 'edit', label: 'Edit', run: () => edit(c) }] : []),
    ...(write && writable(c) ? [{ id: 'import', label: 'Import spend', run: () => importInto(c) }] : []),
  ];
}

export interface CampaignsPanelProps {
  level?: 1 | 2;
  /** Opens one campaign page. Default: the address `/campaigns/<id>` of the partner console. */
  onOpen?: (id: string) => void;
}

/** The Campaigns panel, for the partner console and the Campaigns tab of the operator. */
export function CampaignsPanel({ level = 1, onOpen }: CampaignsPanelProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [range, setRange] = useState(partnerRange(params.get('range') ?? 'all'));
  const [archived, setArchived] = useState(false);
  const [tag, setTag] = useState('');
  const [link, setLink] = useState('');
  const [editing, setEditing] = useState<CampaignWire | 'new' | null>(null);
  const [importInto, setImportInto] = useState<CampaignWire | null>(null);
  const [manage, setManage] = useState(false);
  const tags = useTags();
  const links = useLinks();
  const query = { range, archived, ...(tag !== '' ? { tag } : {}) };
  const list = usePoll((signal) => client.get<CampaignList>(scope.path('/campaigns'), query, signal), 60_000, { key: `${scope.path('')}:${JSON.stringify(query)}` });
  const open = (c: CampaignWire): void => (onOpen === undefined ? void navigate(`/campaigns/${c.id}`) : onOpen(c.id));
  const rowActions = useRowActions(open, setEditing, setImportInto);
  const saveImport = useImportSave(() => list.refresh());
  const write = scope.canWrite('campaigns.write');
  const refreshTags = (): void => {
    list.refresh();
    tags.refresh();
  };
  const tagCell = (c: CampaignWire): ReactNode => (
    <TagCell kind="campaigns" rowId={c.id} rowName={c.name} current={c.tags} tags={tags.data?.rows ?? []} canWrite={write && c.status !== 'archived'} onChanged={refreshTags} onManage={() => setManage(true)} />
  );
  const data = list.data;
  const rows = data?.rows.filter((c) => link === '' || c.links.some((l) => l.id === link));
  const done = (): void => {
    setEditing(null);
    list.refresh();
  };
  const create = write ? { label: 'New campaign', onClick: () => setEditing('new') } : undefined;
  return (
    <>
      <PanelHead level={level} title="Campaigns" {...(create === undefined ? {} : { primary: create })} />
      <SectionHead level={2} title="Performance" actions={<RangeSelect variant="ghost" label="Range of the figures" ranges={PARTNER_RANGES} value={range} onChange={(r) => setRange(partnerRange(r))} />} />
      {data !== undefined ? <CampaignTiles label="Performance" figures={data.totals.range} prior={data.totals.prior} range={range} spendHint={`${count(data.rows.length)} campaigns`} /> : null}
      <DataGrid<CampaignWire>
        id="partner-campaigns"
        label="Campaigns"
        rows={rows}
        error={list.error}
        onRetry={list.refresh}
        rowKey={(c) => c.id}
        search="campaigns"
        emptyText="No campaigns yet."
        emptyIcon="megaphone"
        emptyDescription="A campaign puts the spend of an ad push beside the leads and the money of its links."
        emptyAction={create === undefined || archived || tag !== '' || link !== '' ? undefined : <PrimaryAction {...create} />}
        columns={columns(data?.rows ?? [], tagCell)}
        rowActions={rowActions}
        toolbar={
          <>
            <Select label="Links" options={[{ value: '', label: 'All links' }, ...links.map((l) => ({ value: l.id, label: `c${l.code} ${l.name}` }))]} value={link} onChange={(e) => setLink(e.currentTarget.value)} />
            <TagFilter tags={tags.data?.rows ?? []} value={tag} onChange={setTag} />
            <Checkbox label="Show archived" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
          </>
        }
      />
      {editing !== null ? <CampaignDialog campaign={editing === 'new' ? null : editing} links={links} onClose={() => setEditing(null)} onDone={done} /> : null}
      {importInto !== null ? (
        <SpendImportDialog
          target={{ id: importInto.id, name: importInto.name, startsOn: importInto.startsOn, endsOn: importInto.endsOn }}
          replaces={importInto.spendMinor}
          onSave={(result) => saveImport(importInto, result)}
          onClose={() => setImportInto(null)}
        />
      ) : null}
      {manage ? <ManageTagsDialog tags={tags} onChanged={list.refresh} onClose={() => setManage(false)} /> : null}
    </>
  );
}

export default function PartnerCampaigns(): ReactNode {
  return <CampaignsPanel />;
}
