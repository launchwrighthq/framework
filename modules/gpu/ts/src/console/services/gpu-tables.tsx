/** @jsxImportSource react */
// The tables of the GPU page: groups, card types, suppliers, pools and machines.
import { DataGrid, type GridColumn, Icon, Link, StatePill, TimeCell } from '@launchwrighthq/console/react';
import { StatusBadge } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { moneyText } from '../../services/money-text.mts';
import { settingKey, settingRow } from '../../services/setting-keys.mts';
import type { FleetState, HostRow, LimitRow, PoolRow } from '../../services/state.mts';
import { GpuCell, SpendCell, TwoLines } from './gpu-parts.tsx';
import type { Target } from './gpu-target.mts';
import { durationText, limitStatus, plainText, plural, reasonText, shortMoney } from './gpu-text.mts';

export interface TableProps {
  state: FleetState;
  /** The URL that opens the panel of a target. */
  href: (target: Target) => string;
  open: (target: Target) => void;
}

function NameLink({ target, href }: { target: Target; href: TableProps['href'] }): ReactNode {
  return <Link to={href(target)}>{target.name}</Link>;
}

function groupLine(state: FleetState, limit: LimitRow): string {
  const pools = state.groups.find((group) => group.name === limit.name)?.pools.length ?? 0;
  const shares = Object.entries(limit.share?.daily ?? {}).filter(([, minor]) => minor > 0);
  return [plural(pools, 'pool'), ...shares.map(([currency, minor]) => `${shortMoney(minor, currency)} guaranteed`)].join(', ');
}

/** The suppliers of a group, or the muted name of the level that they come from. */
function GroupSuppliers({ state, group }: { state: FleetState; group: string }): ReactNode {
  const row = settingRow(state, settingKey('group', group, 'suppliers'));
  if (row?.own && Array.isArray(row.value)) return row.value.join(', ');
  return <span className="lw-gpu-muted">{row?.level ?? 'built in'}</span>;
}

export function GroupsTable({ state, href, open }: TableProps): ReactNode {
  const columns: GridColumn<LimitRow>[] = [
    { key: 'name', label: 'Group', grow: true, minWidth: 180, render: (l) => <TwoLines main={<NameLink target={{ level: 'group', name: l.name }} href={href} />} sub={groupLine(state, l)} /> },
    { key: 'spent', label: 'Spent today', width: 212, render: (l) => <SpendCell state={state} limit={l} /> },
    { key: 'gpus', label: 'GPUs', width: 150, render: (l) => <GpuCell limit={l} /> },
    {
      key: 'state',
      label: 'State',
      width: 170,
      render: (l) => {
        const status = limitStatus(state, l);
        return <StatusBadge tone={status.tone}>{status.text}</StatusBadge>;
      },
    },
    { key: 'suppliers', label: 'Suppliers', width: 130, render: (l) => <GroupSuppliers state={state} group={l.name} /> },
    { key: 'cards', label: 'Cards', width: 130, render: (l) => state.groups.find((group) => group.name === l.name)?.cards.join(', ') || 'any' },
    { key: 'open', label: '', width: 48, render: () => <Icon name="chevron-right" size={16} /> },
  ];
  return (
    <DataGrid<LimitRow>
      id="gpu.groups"
      label="Groups"
      plain
      rows={state.limits.filter((l) => l.level === 'group')}
      rowKey={(l) => l.name}
      onRowClick={(l) => open({ level: 'group', name: l.name })}
      emptyText="The plan has no group."
      columns={columns}
    />
  );
}

/** The GPUs of the project at a supplier that rents nothing here. */
function ownedGpus(state: FleetState, limit: LimitRow): number {
  const hosts = state.hosts.filter((host) => limit.level === 'supplier' && host.supplier === limit.name);
  return hosts.every((host) => host.owned) ? hosts.reduce((sum, host) => sum + host.gpus, 0) : 0;
}

function gpusText(state: FleetState, limit: LimitRow): string {
  const owned = ownedGpus(state, limit);
  if (owned > 0) return `${plural(owned, 'GPU')}, not counted`;
  return limit.maxGpus === null ? plural(limit.gpus, 'GPU') : `${limit.gpus} of ${plural(limit.maxGpus, 'GPU')}`;
}

/** A row for each card type or supplier of the plan, and for each other one with a limit or a use. */
function limitRows(state: FleetState, level: 'card' | 'supplier'): LimitRow[] {
  const rows = state.limits.filter((limit) => limit.level === level);
  const names = level === 'card' ? state.cards.map((card) => card.name) : state.suppliers;
  const free = names.filter((name) => !rows.some((row) => row.name === name));
  return [...rows, ...free.map((name): LimitRow => ({ level, name, mode: 'run', daily: null, maxGpus: null, spent: {}, gpus: 0, reached: null, text: null, share: null, kept: null }))];
}

/** The limits of the card types or of the suppliers. */
export function LimitsTable({ state, href, open, level, label }: TableProps & { level: 'card' | 'supplier'; label: string }): ReactNode {
  const columns: GridColumn<LimitRow>[] = [
    {
      key: 'name',
      label: level === 'card' ? 'Card' : 'Supplier',
      grow: true,
      minWidth: 120,
      render: (l) => <TwoLines main={<NameLink target={{ level, name: l.name }} href={href} />} sub={l.mode === 'run' ? null : limitStatus(state, l).text} />,
    },
    {
      key: 'spent',
      label: 'Spent today',
      width: 212,
      render: (l) =>
        ownedGpus(state, l) > 0 ? (
          <span>
            Free <span className="lw-gpu-muted">own machine</span>
          </span>
        ) : (
          <SpendCell state={state} limit={l} />
        ),
    },
    { key: 'gpus', label: 'GPUs', width: 160, render: (l) => <span className="lw-gpu-muted">{gpusText(state, l)}</span> },
  ];
  return (
    <DataGrid<LimitRow>
      id={`gpu.${level}s`}
      label={label}
      plain
      rows={limitRows(state, level)}
      rowKey={(l) => l.name}
      onRowClick={(l) => open({ level, name: l.name })}
      columns={columns}
    />
  );
}

function PoolWait({ pool }: { pool: PoolRow }): ReactNode {
  const more = [pool.text, pool.cut, pool.error].filter((text): text is string => text !== null).map(plainText);
  if (pool.reason === null && more.length === 0) return <span className="lw-gpu-muted">Nothing</span>;
  return (
    <div className="lw-gpu-lines lw-gpu-wrap">
      <span>{pool.reason === null ? 'Fewer machines than wanted' : reasonText(pool.reason)}</span>
      {more.map((text) => (
        <span key={text} className="lw-gpu-muted">
          {text}
        </span>
      ))}
    </div>
  );
}

export function PoolsTable({ state, href, open }: TableProps): ReactNode {
  const columns: GridColumn<PoolRow>[] = [
    { key: 'name', label: 'Pool', width: 200, render: (p) => <TwoLines main={<NameLink target={{ level: 'pool', name: p.name }} href={href} />} sub={p.services.join(', ')} /> },
    { key: 'group', label: 'Group', width: 120 },
    { key: 'hosts', label: 'Machines', width: 140, render: (p) => <TwoLines main={`${p.hosts} of ${p.max}`} sub={p.min > 0 ? `at least ${p.min}` : null} /> },
    { key: 'reason', label: 'Waits for', grow: true, minWidth: 240, render: (p) => <PoolWait pool={p} /> },
    { key: 'since', label: 'Since', width: 140, render: (p) => <TimeCell at={p.since} /> },
  ];
  return (
    <DataGrid<PoolRow>
      id="gpu.pools"
      label="Pools"
      plain
      rows={state.pools}
      rowKey={(p) => p.name}
      onRowClick={(p) => open({ level: 'pool', name: p.name })}
      emptyText="The plan has no pool."
      columns={columns}
    />
  );
}

function hostState(host: HostRow, now: number): { text: string; tone: 'success' | 'neutral' | 'warning' } {
  if (host.stopAt !== null) return { text: `Stops in ${durationText((Date.parse(host.stopAt) - now) / 1000)}`, tone: 'warning' };
  if (host.state !== 'ready') return { text: host.state, tone: 'neutral' };
  return host.busy ? { text: 'busy', tone: 'success' } : { text: 'idle', tone: 'neutral' };
}

export function MachinesTable({ state, now }: { state: FleetState; now: number }): ReactNode {
  const columns: GridColumn<HostRow>[] = [
    {
      key: 'label',
      label: 'Machine',
      grow: true,
      minWidth: 220,
      render: (h) => <TwoLines main={h.label} sub={[h.purpose, h.waitsForImage ? 'waits for a new image' : null].filter((text) => text !== null).join(', ')} />,
    },
    { key: 'pool', label: 'Pool', width: 130 },
    { key: 'card', label: 'Card', width: 140, render: (h) => `${h.gpus} x ${h.card}` },
    { key: 'supplier', label: 'Supplier', width: 120 },
    {
      key: 'state',
      label: 'State',
      width: 160,
      render: (h) => {
        const { text, tone } = hostState(h, now);
        return <StatePill tone={tone}>{text}</StatePill>;
      },
    },
    {
      key: 'priceMinor',
      label: 'Cost',
      width: 150,
      render: (h) => (h.owned ? <TwoLines main="Free" sub="own machine" /> : <TwoLines main={`${moneyText(h.priceMinor, h.currency)} an hour`} sub={`${moneyText(h.spentMinor, h.currency)} today`} />),
    },
    { key: 'createdAt', label: 'Started', width: 130, render: (h) => <TimeCell at={h.createdAt} /> },
  ];
  return <DataGrid<HostRow> id="gpu.machines" label="Machines" plain rows={state.hosts} rowKey={(h) => h.id} emptyText="No machine runs now." columns={columns} />;
}
