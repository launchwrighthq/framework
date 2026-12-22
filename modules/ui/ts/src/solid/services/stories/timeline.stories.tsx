/** @jsxImportSource solid-js */
import { defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import { LOCALES } from '../../../stories/services/sample-controls.mts';
import { Timeline, type TimelineEvent } from '../timeline.tsx';

const EVENTS: TimelineEvent[] = [
  { id: 'placed', at: '2026-12-14T09:00:00Z', title: 'Order placed', tone: 'info' },
  { id: 'paid', at: '2026-12-14T09:05:00Z', title: 'Payment received', body: 'Card ending 4242', tone: 'success' },
  { id: 'packed', at: '2026-12-14T15:30:00Z', title: 'Packed', tone: 'neutral' },
  { id: 'failed', at: '2026-12-15T11:10:00Z', title: 'Delivery failed', body: 'No one was at the address.', tone: 'error' },
];

const LOG: TimelineEvent[] = [
  { id: 'refund', at: '2026-12-15T14:32:08Z', title: 'Refund sent', aside: '€ 19.00', tone: 'success' },
  { id: 'retry', at: '2026-12-15T11:10:41Z', title: 'Payment failed', badge: 'Retry 2', aside: '1.2 s', tone: 'error', focused: true },
  { id: 'edit', at: '2026-12-14T16:05:00Z', title: 'Address changed', body: 'By the customer', tone: 'info' },
  { id: 'placed', at: '2026-12-12T09:00:00Z', title: 'Order placed', tone: 'neutral' },
];

export const timelineStories: Story[] = [
  defineStory({
    id: 'timeline',
    layout: 'fill',
    group: 'Content',
    component: Timeline,
    about: 'A list of events in the given order, each with its time, a title, a body and a tone marker. Day groups put one head over the events of a day. The exact time is a tooltip.',
    controls: {
      label: text('Order history', { about: 'The name of the list for assistive technology.' }),
      events: json(EVENTS, { type: 'TimelineEvent[]', about: 'The events: id, at, title, body, tone, badge, aside, focused and onOpen.' }),
      groupBy: select(['', 'day'], '', { about: 'Day puts the events of one calendar day under one head.' }),
      locale: select(LOCALES, 'en', { about: 'The language of the times.' }),
    },
    presets: { days: { groupBy: 'day', events: LOG }, empty: { events: [] }, german: { locale: 'de' } },
  }),
];
