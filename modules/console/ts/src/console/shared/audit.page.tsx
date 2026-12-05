import { Badge, Dialog, type SelectOption } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import type { AuditFilterField, AuditFiltersView, AuditOrderView, AuditPageView, AuditRowView } from '../../audit/http/audit.mts';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { DataGrid, type GridFilter, type GridQuery } from '../../react/services/data-grid.tsx';
import type { GridSort } from '../../react/services/grid-state.mts';
import { consolePage } from '../../react/services/page.mts';
import { useSearchParams } from '../../react/services/router.tsx';

export const meta = consolePage({
  path: '/audit',
  permission: 'audit.read',
  nav: { group: 'operations', label: 'console.nav.audit', icon: 'list', order: 30 },
});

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

/** The values of the three filter menus, read once per page view. While the read is out or after it failed, each menu has `Any` alone. */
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

/** The select filters: `Any`, the distinct values, and a value of the URL that the list lacks. */
function menuFilters(values: Partial<Record<AuditFilterField, string[]>>, params: URLSearchParams, any: string): GridFilter[] {
  return MENUS.map((m) => {
    const list = values[m.key] ?? [];
    const current = params.get(m.key);
    const all = current !== null && current !== '' && !list.includes(current) ? [current, ...list] : list;
    const options: SelectOption[] = [{ value: '', label: any }, ...all.map((v) => ({ value: v, label: v }))];
    return { key: m.key, label: m.label, type: 'select', options };
  });
}

/** The audit log of the tenant: page numbers, a sort on time, actor and action, select filters, and the changed keys of each write. */
export default function Audit(): ReactNode {
  const { client, t } = useConsole();
  const [params] = useSearchParams();
  const [open, setOpen] = useState<AuditRowView | null>(null);
  const values = useMenuValues();
  const any = t('console.grid.any');
  const filters = useMemo(() => [...menuFilters(values, params, any), { key: 'entityId', label: 'Entity id', type: 'text' as const }], [values, params, any]);
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const query = { limit: q.pageSize, offset: (q.page - 1) * q.pageSize, order: orderOf(q.sort), ...q.filters };
    const page = await client.get<AuditPageView>('/audit', query, signal);
    return { rows: page.rows };
  };
  return (
    <>
      <DataGrid<AuditRowView>
        id="audit"
        label="Audit log"
        paging="offset"
        pageSizes={[50, 100, 200]}
        defaultSort={DEFAULT_SORT}
        source={source}
        rowKey={(r) => r.id}
        onRowClick={setOpen}
        filters={filters}
        columns={[
          { key: 'at', label: 'Time', kind: 'datetime', sortable: true },
          { key: 'actorId', label: 'Actor', sortable: true, render: (r) => (r.impersonatorId ? `${r.actorId} (as ${r.impersonatorId})` : r.actorId) },
          { key: 'via', label: 'Channel', render: (r) => (r.via ? <Badge>{r.via}</Badge> : null) },
          { key: 'action', label: 'Action', sortable: true },
          { key: 'entity', label: 'Entity' },
          { key: 'entityId', label: 'Entity id' },
        ]}
      />
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? `${open.action} ${open.entity ?? ''} ${open.entityId ?? ''}`.trim() : ''}>
        {open ? (
          <>
            <h3>Before</h3>
            <pre className="lw-console-json">{JSON.stringify(open.before, null, 2)}</pre>
            <h3>After</h3>
            <pre className="lw-console-json">{JSON.stringify(open.after, null, 2)}</pre>
          </>
        ) : null}
      </Dialog>
    </>
  );
}
