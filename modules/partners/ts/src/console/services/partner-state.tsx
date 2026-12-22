/** @jsxImportSource react */
// The state pill of a partner and the text of a sum, which the pages of `partners` and the Partner
// tab of the user page share.
import { type PillTone, StatePill } from '@launchwrighthq/console/react';
import type { ReactNode } from 'react';
import type { PartnerView } from '../http/partners.mts';

const STATE: Record<PartnerView['status'], { label: string; tone: PillTone }> = {
  active: { label: 'Active', tone: 'success' },
  inactive: { label: 'Off', tone: 'neutral' },
  removed: { label: 'Removed', tone: 'error' },
};

/** Minor units as a sum, `12,480.20 USD`. */
export const money = (minor: number, currency: string): string =>
  `${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export function StateBadge({ status }: { status: PartnerView['status'] }): ReactNode {
  return <StatePill tone={STATE[status].tone}>{STATE[status].label}</StatePill>;
}
