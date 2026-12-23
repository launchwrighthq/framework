import { Button } from '@launchwrighthq/ui/react';
import { boolean, defineStory, json, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { StatStrip, type StatStripCell, type StatStripProps } from '../chart-stat-strip.tsx';
import { withoutEmpty } from './chart-samples.mts';

const CELLS: StatStripCell[] = [
  { key: 'orders', label: 'Orders', value: '1,240', delta: { current: 1240, prior: 1100 } },
  { key: 'revenue', label: 'Revenue', value: '$48,200', delta: { current: 48_200, prior: 45_900 } },
  { key: 'refunds', label: 'Refunds', value: '64', delta: { current: 64, prior: 48, inverse: true } },
  { key: 'buyers', label: 'Buyers', value: '812', share: '33%', shareHint: '33% of Registered' },
];

const RICH_CELLS: StatStripCell[] = [
  { key: 'online', label: 'Online now', value: '128', live: true, hint: 'People with an open page in the last minute.', below: 'Peak today 214' },
  { key: 'orders', label: 'Orders', value: '1,240', delta: { current: 1240, prior: 1100 }, secondary: ['Web 740', 'Mobile 500'] },
  { key: 'buyers', label: 'Buyers', value: '812', share: '33%', shareHint: '33% of Registered', below: 'Goal 900' },
  { key: 'renewals', label: 'Renewals', value: 'Not yet', muted: true, hint: 'The first renewal is due after 30 days.' },
];

const SEVEN_CELLS: StatStripCell[] = ['Visits', 'Sign-ups', 'Trials', 'Orders', 'Renewals', 'Refunds', 'Exports'].map((label, i) => ({
  key: label.toLowerCase(),
  label,
  value: String(7000 - i * 950),
}));

const LONG_CELLS: StatStripCell[] = [
  { key: 'first', label: 'Orders that a customer collects in a store', value: '1,204,310', delta: { current: 1_204_310, prior: 1_100_000 } },
  { key: 'second', label: 'Reminders that wait for an address', value: '18,420', delta: { current: 18_420, prior: 20_100 } },
];

function StatStripStory({ action, ...props }: Omit<StatStripProps, 'action'> & { action: string }): ReactNode {
  return <StatStrip {...withoutEmpty(props)} {...(action === '' ? {} : { action: <Button size="sm" variant="secondary">{action}</Button> })} />;
}

export const statStripStories: Story[] = [
  defineStory<unknown>({
    id: 'stat-strip',
    group: 'Charts',
    component: StatStrip,
    render: StatStripStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about: 'A row of figures that wraps on a narrow screen: stat cards, or hairline cells in one box. With a title the strip is a card.',
    controls: {
      cells: json(CELLS, {
        type: 'StatStripCell[]',
        about: 'The figures: key, label, value, hint, corner, delta, loading, share, shareHint and muted. The cells look also draws secondary, live and below.',
      }),
      appearance: select(['cards', 'cells'], 'cards', { about: 'One stat card per cell, or hairline cells in one bordered box.' }),
      label: text('Sales', { about: 'The name of the strip for assistive technology.' }),
      title: text('', { type: 'ReactNode', about: 'A heading. With it the strip is a card with the cells in its body.' }),
      hint: text('', { about: 'The text of an (i) tooltip after the title. It needs a title.' }),
      action: text('', { type: 'ReactNode', about: 'A control on the right of the title. It needs a title. This story shows the text in a button.' }),
      bare: boolean(false, { about: 'The cells draw no box of their own, for use inside a card or a box of the caller.' }),
      loading: boolean(false, { about: 'Every cell is still out: the labels stay and each value is a skeleton.' }),
    },
    presets: {
      cells: { appearance: 'cells' },
      'cells with every line': { appearance: 'cells', cells: RICH_CELLS },
      'titled card': { appearance: 'cells', title: 'Sales', hint: 'Paid orders only.', action: 'Export' },
      loading: { loading: true },
      'one cell loading': { appearance: 'cells', cells: CELLS.map((cell) => (cell.key === 'revenue' ? { ...cell, loading: true } : cell)) },
      'seven cells': { appearance: 'cells', cells: SEVEN_CELLS },
      'long labels': { appearance: 'cells', cells: LONG_CELLS },
      bare: { appearance: 'cells', bare: true },
    },
  }),
];
