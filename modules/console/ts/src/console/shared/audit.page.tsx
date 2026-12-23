import { CodePanel, Dialog } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import type { AuditFilterField, AuditFiltersView, AuditOrderView, AuditPageView, AuditRowView } from '../../audit/http/audit.mts';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { DataGrid, type GridFilter, type GridQuery } from '../../react/services/data-grid.tsx';
import type { GridSort } from '../../react/services/grid-state.mts';
import { StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { useSearchParams } from '../../react/services/router.tsx';
import { ActorCell, IdCopy } from './actor-cell.tsx';
import { canReadPeople, type Person, withPeople } from './people.mts';

export { auditFacts as meta } from './page-facts.mts';

/** An audit row with the person of its actor. */
type AuditRow = AuditRowView & { person: Person | null };

/** The sortable column keys and the `order` field of the endpoint for each. */
const ORDER_FIELDS: Readonly<Record<string, 'at' | 'actor' | 'action'>> = { at: 'at', actorId: 'actor', action: 'action' };
const DEFAULT_SORT: GridSort = { key: 'at', dir: 'desc' };
const MENUS: readonly { key: AuditFilterField; label: string }[] = [
  { key: 'actor', label: 'Actor' },
  { key: 'action', label: 'Action' },
  { key: 'entity', label: 'Entity' },
];

function orderOf(sort: GridSort | null): AuditOrderView {
  const s = sort ?? DEFAULT_SORT;
  const field = ORDER_FIELDS[s.key] ?? 'at';
  return s.dir === 'desc' ? (`-${field}` as const) : field;
}

/** The values of the three filter menus, read once per page view. While the read is out or after it failed, each menu is empty. */
function useMenuValues(): Partial<Record<AuditFilterField, string[]>> {
  const { client } = useConsole();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const lists = await Promise.all(MENUS.map((m) => client.get<AuditFiltersView>('/audit/filters', { field: m.key }, signal)));
      return Object.fromEntries(MENUS.map((m, i) => [m.key, lists[i]?.values ?? []]));
    },
    [client],
  );
  return usePoll(load, null).data ?? {};
}

/** The select filters: the distinct values, and a value of the URL that the list lacks. */
function menuFilters(values: Partial<Record<AuditFilterField, string[]>>, params: URLSearchParams): GridFilter[] {
  return MENUS.map((m) => {
    const list = values[m.key] ?? [];
    const current = params.get(m.key);
    const all = current !== null && current !== '' && !list.includes(current) ? [current, ...list] : list;
    return { key: m.key, label: m.label, type: 'select', options: all.map((v) => ({ value: v, label: v })) };
  });
}

/** The audit log of the tenant: page numbers, a sort on time, actor and action, a time range, select filters, and the changed keys of each write. */
export default function Audit(): ReactNode {
  const { client, can, me } = useConsole();
  const [params] = useSearchParams();
  const [open, setOpen] = useState<AuditRow | null>(null);
  const people = canReadPeople(me.modules, can);
  const values = useMenuValues();
  const filters = useMemo(() => [{ key: 'at', label: 'Time', type: 'date-range' as const }, ...menuFilters(values, params), { key: 'entityId', label: 'Entity id', type: 'text' as const }], [values, params]);
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const { atFrom, atTo, ...filters } = q.filters;
    const query = { limit: q.pageSize, offset: (q.page - 1) * q.pageSize, order: orderOf(q.sort), ...filters, ...(atFrom ? { from: atFrom } : {}), ...(atTo ? { to: atTo } : {}) };
    const page = await client.get<AuditPageView>('/audit', query, signal);
    return { rows: await withPeople(client, page.rows, (r) => r.actorId, { read: people, signal }) };
  };
  return (
    <>
      <DataGrid<AuditRow>
        id="audit"
        label="Audit log"
        paging="offset"
        pageSizes={[50, 100, 200]}
        defaultSort={DEFAULT_SORT}
        source={source}
        rowKey={(r) => r.id}
        fill
        onRowClick={setOpen}
        selectedRowId={open?.id ?? null}
        filters={filters}
        columns={[
          { key: 'at', label: 'Time', sortable: true, render: (r) => <TimeCell at={r.at} /> },
          { key: 'actorId', label: 'Actor', sortable: true, minWidth: 200, render: (r) => <ActorCell id={r.actorId} person={r.person} /> },
          { key: 'via', label: 'Channel', render: (r) => (r.via ? <StatePill tone={r.impersonatorId ? 'warning' : 'neutral'}>{r.impersonatorId ? `${r.via}, impersonated` : r.via}</StatePill> : null) },
          { key: 'action', label: 'Action', sortable: true, render: (r) => <code>{r.action}</code> },
          { key: 'entity', label: 'Entity' },
          { key: 'entityId', label: 'Entity id', render: (r) => (r.entityId ? <IdCopy id={r.entityId} /> : null) },
        ]}
      />
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? `${open.action} ${open.entity ?? ''} ${open.entityId ?? ''}`.trim() : ''}>
        {open ? (
          <>
            <CodePanel label="Before" code={JSON.stringify(open.before, null, 2)} />
            <CodePanel label="After" code={JSON.stringify(open.after, null, 2)} />
          </>
        ) : null}
      </Dialog>
    </>
  );
}
