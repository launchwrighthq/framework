// The fixture grid of the e2e tests: a grid with every filter type, a row of totals, bulk actions
// and an open row. No playground page has all of them.
import { DataGrid, type DataGridCommonProps, type GridColumn, type GridFilter } from '@launchwrighthq/console/react';
import { type ReactNode, useState } from 'react';

interface Person {
  id: string;
  name: string;
  email: string;
  plan: string;
  status: string;
  staff: boolean;
  orders: number;
  spent: number;
  joined: string;
}

const PLANS = ['Free', 'Pro', 'Team'];
const STATUSES = ['active', 'invited', 'blocked'];
/** The first day of the rows. One row per day follows it. */
const FIRST_DAY = Date.parse('2026-09-01T09:00:00Z');
const DAY_MS = 86_400_000;
const COUNT = 90;

const PEOPLE: readonly Person[] = Array.from({ length: COUNT }, (_, i) => ({
  id: `p${i + 1}`,
  name: `Person ${String(i + 1).padStart(2, '0')}`,
  email: `person${i + 1}@example.org`,
  plan: PLANS[i % PLANS.length] ?? '',
  status: STATUSES[i % STATUSES.length] ?? '',
  staff: i % 10 === 0,
  orders: i,
  spent: i * 12.5,
  joined: new Date(FIRST_DAY + i * DAY_MS).toISOString(),
}));

const title = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const FILTERS: GridFilter[] = [
  { key: 'status', label: 'Status', type: 'multi', options: STATUSES.map((value) => ({ value, label: title(value), count: PEOPLE.filter((p) => p.status === value).length })) },
  { key: 'plan', label: 'Plan', type: 'select', options: PLANS.map((value) => ({ value, label: value })) },
  { key: 'joined', label: 'Joined', type: 'date-range' },
  { key: 'orders', label: 'Orders', type: 'number-range', min: 0, hint: 'Whole numbers from 0. An empty end has no limit.' },
  { key: 'staff', label: 'Staff', type: 'boolean' },
];

const COLUMNS: GridColumn<Person>[] = [
  { key: 'name', label: 'Name', sortable: true, minWidth: 128 },
  { key: 'email', label: 'Email', minWidth: 184 },
  { key: 'plan', label: 'Plan', minWidth: 96 },
  { key: 'status', label: 'Status', kind: 'status', cell: { tone: (v) => (v === 'active' ? 'success' : v === 'blocked' ? 'error' : 'neutral') } },
  { key: 'staff', label: 'Staff', kind: 'boolean' },
  { key: 'orders', label: 'Orders', kind: 'number', sortable: true, hint: 'Paid orders only. A refund lowers the count.' },
  { key: 'spent', label: 'Spent', kind: 'money', cell: { currency: 'EUR' }, sortable: true },
  { key: 'joined', label: 'Joined', kind: 'date', sortable: true },
];

const sum = (read: (p: Person) => number): number => PEOPLE.reduce((total, p) => total + read(p), 0);

function PeopleGrid(props: Partial<DataGridCommonProps<Person>>): ReactNode {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <DataGrid<Person>
      id="e2e-people"
      label="People"
      search="people"
      rows={PEOPLE}
      rowKey={(p) => p.id}
      filters={FILTERS}
      columns={COLUMNS}
      selectedRowId={open}
      onRowClick={(p) => setOpen(p.id)}
      totalRow={{ label: `Total of ${COUNT} people`, values: { orders: sum((p) => p.orders), spent: sum((p) => p.spent) } }}
      bulkActions={[
        { id: 'invite', label: 'Invite again', run: () => undefined },
        { id: 'block', label: 'Block', danger: true, run: () => undefined },
      ]}
      rowActions={() => [{ id: 'open', label: 'Open', run: () => undefined }]}
      {...props}
    />
  );
}

/** The grid that fills the window. */
export const GridPage = (): ReactNode => <PeopleGrid fill />;

/** The grid whose filters wait for "Apply", with compact rows and the totals in the foot. */
export const ApplyGridPage = (): ReactNode => (
  <PeopleGrid id="e2e-apply" filterMode="apply" density="compact" totalRow={{ label: 'Total', values: { orders: sum((p) => p.orders) }, at: 'foot' }} />
);
