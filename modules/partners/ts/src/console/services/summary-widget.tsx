/** @jsxImportSource react */
// The partner summary widget of the operator dashboard: the claims through partner links, the
// confirmed ones and what partners earned in the range, and what the program owes now.
import { CounterGroup, defineWidget, useConsole, usePoll, useWidgetData, type WidgetDef, type WidgetProps } from '@launchwrighthq/console/react';
import { BlockSkeleton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { PartnerSummaryView } from '../http/summary.mts';
import { money, partnerRange, PARTNER_RANGES } from '../../partner/console/figures.tsx';

const PLACEHOLDER = <BlockSkeleton height={88} />;

/** Sums in several currencies, `$1,200.00 + €80.00`, or `0` when nothing is there. */
const sums = (rows: PartnerSummaryView['earned']): string => (rows.length === 0 ? '0' : rows.map((r) => money(r.minor, r.currency)).join(' + '));

function PartnerSummary({ range }: WidgetProps): ReactNode {
  const { client } = useConsole();
  const query = { range: partnerRange(range) };
  const data = useWidgetData(usePoll((signal) => client.get<PartnerSummaryView>('/partners-summary', query, signal), 60_000, { key: query.range }));
  if (data === undefined) return PLACEHOLDER;
  return (
    <CounterGroup
      label="Partner summary"
      range={query.range}
      compare={false}
      counters={[
        { key: 'claims', label: 'Claims', value: data.claims },
        { key: 'confirmed', label: 'Confirmed', value: data.confirmed },
        { key: 'earned', label: 'Earned', value: 0, format: () => sums(data.earned) },
        { key: 'owed', label: 'Owed now', value: 0, format: () => sums(data.owed) },
      ]}
    />
  );
}

/** The operator dashboard widgets of `partners`. Pass them to `ConsoleApp` in `widgets`. */
export const PARTNERS_WIDGETS: readonly WidgetDef[] = [
  defineWidget({
    id: 'partners.summary',
    title: 'Partners',
    hint: 'Claims through partner links, confirmed claims and partner earnings in the range, and what the program owes now.',
    module: 'partners',
    permission: 'partners.read',
    span: 2,
    ranges: PARTNER_RANGES,
    defaultRange: '30d',
    placeholder: PLACEHOLDER,
    component: PartnerSummary,
  }),
];
