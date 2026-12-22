// The fixture pages of the dashboard board: a board with a widget of a client and a widget to the
// edges of its frame, and the read-only board of another operator.
import { type DashboardLayout, defineWidget, type WidgetPickerProps } from '@launchwrighthq/console/react';
import { WidgetBoard } from '@launchwrighthq/console/react/board';
import { SearchableSelect } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

const CLIENTS = [
  { value: 'c-1', label: 'Northwind Studio' },
  { value: 'c-2', label: 'Blue Harbor Ltd' },
];
const nameOf = (id: string | undefined): string => CLIENTS.find((c) => c.value === id)?.label ?? '';

const ClientPicker = ({ value, onChange }: WidgetPickerProps): ReactNode => <SearchableSelect label="Client" options={CLIENTS} value={value} onChange={(next) => onChange(next ?? '')} />;

const WIDGETS = [
  defineWidget({
    id: 'fixture.client',
    title: 'Revenue of a client',
    hint: 'Asks for the client first',
    icon: 'user-round',
    h: 2,
    entity: { Picker: ClientPicker, Label: ({ entity }) => nameOf(entity), description: 'Pick the client that this widget shows.' },
    component: ({ entity }) => <p>Figures of {nameOf(entity)}</p>,
  }),
  defineWidget({
    id: 'fixture.bleed',
    title: 'To the edges',
    span: 2,
    h: 3,
    bleed: true,
    component: () => <div style={{ background: 'var(--lw-color-surface-container-high)' }} />,
  }),
];

const LAYOUT: DashboardLayout = {
  items: [
    { id: 'fixture.bleed', x: 0, y: 0, w: 2, h: 3 },
    { id: 'fixture.client', entity: 'c-1', x: 2, y: 0, w: 1, h: 2 },
    { id: 'notes.shared-users', x: 3, y: 0, w: 1, h: 2 },
  ],
  removed: ['partners.summary'],
};

export const BoardPage = (): ReactNode => <WidgetBoard widgets={WIDGETS} />;
export const ReadOnlyBoardPage = (): ReactNode => <WidgetBoard widgets={WIDGETS} readOnly layout={LAYOUT} owner="Mara Okafor" />;
