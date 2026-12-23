// The sample invoices of the grid stories and the answer of their endpoint. The times are fixed, so a story shows the same text on each day.
import type { StatusTone } from '@launchwrighthq/ui/react';
import type { GridSort } from '../grid-state.mts';
import { staticPage } from '../grid-static.mts';
import type { GridColumn, GridFilter, GridPage } from '../grid-types.mts';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export const STORY_NOW_ISO = '2026-12-15T10:00:00.000Z';
const STORY_NOW_MS = Date.parse(STORY_NOW_ISO);
export const storyNow = (): number => STORY_NOW_MS;

export interface Invoice {
  id: string;
  client: string;
  email: string;
  status: string;
  total: number;
  paidShare: number;
  issued: string;
  opened: string;
  reminders: boolean;
  note: string;
}

const CLIENTS = ['Ada Keller', 'Bruno Lindt', 'Chloe Moser', 'Dario Novak', 'Elena Ortiz', 'Felix Brandt', 'Greta Holm'];
const STATUSES = ['paid', 'sent', 'overdue', 'paid', 'draft'];
const NOTES = ['The client asked for one invoice per project and a copy to the accounting team.', 'Paid by bank transfer.', ''];

const pick = (list: readonly string[], at: number): string => list[at % list.length] ?? '';

function invoice(at: number): Invoice {
  const client = pick(CLIENTS, at);
  const status = pick(STATUSES, at);
  return {
    id: `INV-${1048 - at}`,
    client,
    email: `${client.toLowerCase().replace(' ', '.')}@example.com`,
    status,
    total: 180 + ((at * 137) % 900) + 0.5,
    paidShare: status === 'paid' ? 1 : status === 'draft' ? 0 : 0.25,
    issued: new Date(STORY_NOW_MS - (at * 2 + 1) * DAY_MS).toISOString().slice(0, 10),
    opened: new Date(STORY_NOW_MS - (at * at * 47 + 5) * MINUTE_MS).toISOString(),
    reminders: at % 3 !== 0,
    note: pick(NOTES, at),
  };
}

export const INVOICES: Invoice[] = Array.from({ length: 24 }, (_, at) => invoice(at));

export const COLUMNS: GridColumn<Invoice>[] = [
  { key: 'id', label: 'Invoice', sortable: true, width: 110 },
  { key: 'client', label: 'Client', sortable: true },
  { key: 'status', label: 'Status', kind: 'status', width: 110 },
  { key: 'total', label: 'Total', kind: 'money', cell: { currency: 'EUR' }, sortable: true, width: 120 },
  { key: 'issued', label: 'Issued', kind: 'date', sortable: true, width: 130 },
];

export const MANY_COLUMNS: GridColumn<Invoice>[] = [
  ...COLUMNS,
  { key: 'email', label: 'Email', kind: 'copy', width: 260 },
  { key: 'paidShare', label: 'Paid', kind: 'percent', cell: { digits: 0 }, sortable: true, width: 100, hint: 'The part of the total that the client paid.' },
  { key: 'opened', label: 'Last opened', kind: 'relative', sortable: true, width: 150 },
  { key: 'reminders', label: 'Reminders', kind: 'boolean', width: 120 },
  { key: 'note', label: 'Note', width: 220 },
];

const STATUS_OPTIONS = [
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'paid', label: 'Paid' },
  { value: 'overdue', label: 'Overdue' },
];

export const FILTERS: GridFilter[] = [
  { key: 'status', label: 'Status', type: 'chips', options: [{ value: '', label: 'All' }, ...STATUS_OPTIONS.filter((option) => option.value !== 'draft')] },
];

export const ALL_FILTERS: GridFilter[] = [
  { key: 'status', label: 'Status', type: 'multi', options: STATUS_OPTIONS },
  { key: 'client', label: 'Client', type: 'select', options: CLIENTS.map((client) => ({ value: client, label: client })) },
  { key: 'issued', label: 'Issued', type: 'date-range' },
  { key: 'total', label: 'Total', type: 'number-range', min: 0, hint: 'Amounts in euros, from 0.' },
  { key: 'reminders', label: 'Reminders', type: 'boolean' },
  { key: 'email', label: 'Email', type: 'text' },
];

const TONES: Readonly<Record<string, StatusTone>> = { paid: 'success', sent: 'info', overdue: 'error' };

/** The columns with the functions that the panel cannot edit: the tone of a status and the fixed clock. */
export function withCells(columns: readonly GridColumn<Invoice>[]): GridColumn<Invoice>[] {
  return columns.map((column) => {
    if (column.kind === 'status') return { ...column, cell: { ...column.cell, tone: (value: unknown) => TONES[String(value)] ?? 'neutral' } };
    return column.kind === 'relative' ? { ...column, cell: { ...column.cell, now: storyNow } } : column;
  });
}

const PAGING_KEYS: ReadonlySet<string> = new Set(['page', 'pageSize', 'sort', 'cursor']);

function sortOf(text: string | null): GridSort | null {
  if (text === null) return null;
  return text.startsWith('-') ? { key: text.slice(1), dir: 'desc' } : { key: text, dir: 'asc' };
}

/** The answer of the sample endpoint to a query of `EndpointGrid`. A cursor is the number of its page. */
export function invoicePage(query: URLSearchParams, paging: 'offset' | 'cursor'): GridPage<Invoice> {
  const cursor = query.get('cursor');
  const page = Number((paging === 'cursor' ? cursor : query.get('page')) ?? 1);
  const pageSize = Number(query.get('pageSize') ?? 25);
  const filters = Object.fromEntries([...query].filter(([key]) => !PAGING_KEYS.has(key)));
  const found = staticPage(INVOICES, { page, pageSize, sort: sortOf(query.get('sort')), cursor, filters }, { filterTypes: { status: 'chips' }, searchKeys: ['id', 'client', 'email'] });
  if (paging === 'offset') return found;
  return { rows: found.rows, nextCursor: page * pageSize < found.total ? String(page + 1) : null };
}
