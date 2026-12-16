/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import type { StatusTone } from '../../../services/kit-rules.mts';
import { boolean, date, defineStory, json, number, select, type Story, text } from '../../../stories/index.mts';
import { Alert, CodePanel, EmptyState, PageHeader, RelativeTime, Spinner, StatCard, StatusBadge, Timeline, type TimelineEvent } from '../content.tsx';
import { Button } from '../controls.tsx';
import { Breadcrumb, type Crumb } from '../wayfinding.tsx';

const STATUS_TONES = ['neutral', 'info', 'success', 'warning', 'error'];
const LOCALES = ['en', 'de', 'fr', 'ja'];

const EVENTS: TimelineEvent[] = [
  { id: 'placed', at: '2026-12-14T09:00:00Z', title: 'Order placed', tone: 'info' },
  { id: 'paid', at: '2026-12-14T09:05:00Z', title: 'Payment received', body: 'Card ending 4242', tone: 'success' },
  { id: 'packed', at: '2026-12-14T15:30:00Z', title: 'Packed', tone: 'neutral' },
  { id: 'failed', at: '2026-12-15T11:10:00Z', title: 'Delivery failed', body: 'No one was at the address.', tone: 'error' },
];

const CRUMBS: Crumb[] = [
  { label: 'Billing', href: '#billing' },
  { label: 'Invoices', href: '#invoices' },
  { label: 'INV-2026-0042' },
];

function actionButton(label: string): JSX.Element {
  return label ? (
    <Button variant="secondary" size="sm">
      {label}
    </Button>
  ) : undefined;
}

function AlertStory(props: { tone: StatusTone; title: string; children: string; action: string }): JSX.Element {
  return (
    <Alert tone={props.tone} title={props.title} action={actionButton(props.action)}>
      {props.children}
    </Alert>
  );
}

function EmptyStateStory(props: { title: string; description: string; actions: string }): JSX.Element {
  return <EmptyState title={props.title} description={props.description} actions={actionButton(props.actions)} />;
}

function PageHeaderStory(props: { title: string; description: string; breadcrumb: Crumb[]; actions: string }): JSX.Element {
  return (
    <PageHeader
      title={props.title}
      description={props.description}
      breadcrumb={props.breadcrumb.length > 0 ? <Breadcrumb items={props.breadcrumb} /> : undefined}
      actions={actionButton(props.actions)}
    />
  );
}

export const contentStories: Story[] = [
  defineStory<unknown>({
    id: 'alert',
    layout: 'fill',
    group: 'Content',
    component: Alert,
    render: AlertStory,
    about: 'A banner in the page flow. An error or a warning banner is an alert, another banner is a polite status.',
    controls: {
      tone: select(STATUS_TONES, 'info', { type: 'StatusTone', about: 'The colour and the role of the banner.' }),
      title: text('Planned maintenance', { about: 'The first line of the banner.' }),
      children: text('The service is read only on Sunday from 02:00 to 04:00 UTC.', { about: 'The body of the banner.', multiline: true }),
      action: text('', { type: 'JSX.Element', about: 'A control on the right. This story shows the text in a button.' }),
    },
    presets: {
      error: { tone: 'error', title: 'Payment failed', children: 'The bank declined the card.', action: 'Retry' },
      warning: { tone: 'warning', title: 'Plan limit near', children: 'You used 90% of the storage of the plan.' },
      success: { tone: 'success', title: 'Import done', children: '240 contacts are in the list.' },
    },
  }),
  defineStory({
    id: 'code-panel',
    layout: 'fill',
    group: 'Content',
    component: CodePanel,
    about: 'A block of code with its name and a copy button.',
    controls: {
      code: text('curl https://api.example.com/v1/invoices \\\n  -H "Authorization: Bearer $API_TOKEN"', { about: 'The code text.', multiline: true }),
      label: text('curl', { about: 'The name of the block.' }),
      copyLabel: text('Copy', { about: 'The label of the copy button.' }),
      copiedLabel: text('Copied', { about: 'The label of the copy button after a copy.' }),
    },
    presets: { json: { label: 'JSON', code: '{\n  "id": "inv_42",\n  "total": 1280,\n  "currency": "EUR",\n  "status": "paid"\n}' } },
  }),
  defineStory<unknown>({
    id: 'empty-state',
    layout: 'fill',
    group: 'Content',
    component: EmptyState,
    render: EmptyStateStory,
    about: 'What a list or a page shows when it has nothing: a title, a reason and a next step.',
    controls: {
      title: text('No invoices yet', { about: 'The main line.' }),
      description: text('Invoices show here after the first order.', { about: 'The reason, under the title.' }),
      actions: text('Create an invoice', { type: 'JSX.Element', about: 'A next step. This story shows the text in a button.' }),
    },
    presets: { filtered: { title: 'No match', description: 'No invoice matches the filters.', actions: 'Clear the filters' }, 'no action': { actions: '' } },
  }),
  defineStory<unknown>({
    id: 'page-header',
    layout: 'fill',
    group: 'Content',
    component: PageHeader,
    render: PageHeaderStory,
    about: 'The top of a page: the h1, a line under it, a breadcrumb above it and the actions of the page.',
    controls: {
      title: text('Invoices', { about: 'The h1 of the page.' }),
      description: text('Every invoice of the workspace, newest first.', { about: 'A line under the title.' }),
      breadcrumb: json(CRUMBS, { type: 'JSX.Element', about: 'A breadcrumb above the title. This story draws the crumbs with Breadcrumb.' }),
      actions: text('New invoice', { type: 'JSX.Element', about: 'Controls on the right. This story shows the text in a button.' }),
    },
    presets: { plain: { breadcrumb: [], actions: '' }, 'long text': { title: 'Invoices of the website redesign project for the spring campaign' } },
  }),
  defineStory({
    id: 'relative-time',
    group: 'Content',
    component: RelativeTime,
    about: 'A time as "5 minutes ago" in a time element. The exact time is its title.',
    controls: {
      at: date('2026-12-15T09:30:00Z', { about: 'An ISO time, a Date or milliseconds.' }),
      tickMs: number(30_000, { min: 0, max: 600_000, step: 1000, about: 'Writes the text again on this interval, in milliseconds. 0 turns it off.' }),
      locale: select(LOCALES, 'en', { about: 'The language of the text.' }),
    },
    presets: { german: { locale: 'de' }, 'last year': { at: '2025-06-01T12:00:00Z' }, 'no tick': { tickMs: 0 } },
  }),
  defineStory({
    id: 'spinner',
    group: 'Feedback',
    component: Spinner,
    about: 'A busy indicator with an accessible name.',
    controls: { label: text('Loading', { about: 'The accessible name.' }) },
    presets: { saving: { label: 'Saving' } },
  }),
  defineStory({
    id: 'stat-card',
    group: 'Content',
    component: StatCard,
    about: 'One figure with its label: a dashboard tile. While loading, a skeleton takes the place of the value.',
    controls: {
      label: text('Revenue', { about: 'The name of the figure.' }),
      value: text('$12,480', { type: 'JSX.Element', about: 'The figure.' }),
      hint: text('+8% on the last 30 days', { type: 'JSX.Element', about: 'A line under the value.' }),
      corner: text('', { type: 'JSX.Element', about: 'A comparison or a small control level with the label.' }),
      icon: text('', { type: 'JSX.Element', about: 'A glyph in a tinted tile on the right.' }),
      loading: boolean(false, { about: 'The value is still out: the card is busy.' }),
    },
    presets: { loading: { loading: true }, 'with corner': { corner: 'Dec', icon: '$' }, 'no hint': { hint: '' } },
  }),
  defineStory({
    id: 'status-badge',
    group: 'Content',
    component: StatusBadge,
    about: 'A state word with a coloured dot, for example "Active" or "Failed". The word carries the meaning, the colour only helps.',
    controls: {
      children: text('Active', { about: 'The state word.' }),
      tone: select(STATUS_TONES, 'success', { type: 'StatusTone', about: 'The colour of the dot.' }),
    },
    presets: { failed: { tone: 'error', children: 'Failed' }, pending: { tone: 'warning', children: 'Pending' }, draft: { tone: 'neutral', children: 'Draft' } },
  }),
  defineStory({
    id: 'timeline',
    layout: 'fill',
    group: 'Content',
    component: Timeline,
    about: 'A list of events in the given order, each with its time, a title, a body and a tone marker.',
    controls: {
      label: text('Order history', { about: 'The name of the list for assistive technology.' }),
      events: json(EVENTS, { type: 'TimelineEvent[]', about: 'The events: id, at, title, body and tone.' }),
      locale: select(LOCALES, 'en', { about: 'The language of the times.' }),
    },
    presets: { empty: { events: [] }, german: { locale: 'de' } },
  }),
];
