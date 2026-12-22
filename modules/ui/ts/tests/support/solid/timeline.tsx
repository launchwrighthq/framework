/** @jsxImportSource solid-js */
// The Timeline cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { FactsProvider, Timeline, type TimelineEvent } from '../../../src/solid/index.mts';

const FACTS = { now: Date.UTC(2026, 11, 22, 12), timeZone: 'UTC', viewport: 'desktop' as const };

/** The ids of the opened events. */
export const opened: string[] = [];

const events: TimelineEvent[] = [
  { id: 'refund', at: '2026-12-22T09:30:15Z', title: 'Refund sent', badge: 'Retry 2', aside: '1.2 s', focused: true, onOpen: () => opened.push('refund') },
  { id: 'paid', at: '2026-12-22T08:00:00Z', title: 'Paid', body: 'Card ending 4242', tone: 'success' },
  { id: 'placed', at: '2026-12-20T23:59:00Z', title: 'Placed' },
];

export const cases: Record<string, () => JSX.Element> = {
  days: () => (
    <FactsProvider facts={FACTS} locale="en-GB" live={false}>
      <Timeline label="History" groupBy="day" events={events} />
    </FactsProvider>
  ),
  flat: () => (
    <FactsProvider facts={FACTS} locale="en-GB" live={false}>
      <Timeline label="History" events={events} />
    </FactsProvider>
  ),
};
