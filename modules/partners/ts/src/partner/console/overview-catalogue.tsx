/** @jsxImportSource react */
// The widgets of the partner Overview with their leaves, their switch and their first size, and
// the layout that a person who never saved one sees. A product adds widgets: it wraps `ConsoleApp`
// in `<PartnerWidgetsContext.Provider value={[...]}>`, and `partnerWidgets` refuses an id that is
// taken.
import { defineWidget, type WidgetDef, type WidgetFilter, type WidgetInput } from '@launchwrighthq/console/react';
import { createContext } from 'react';
import { KeyedRegistry } from '../../services/registries-console.mts';
import { CAMPAIGN_PLACEHOLDER, CampaignsWidget, CampaignWidget, campaignFilter } from './campaign-widgets.tsx';
import { FIRST_RANGE, PARTNER_RANGES } from './figures.tsx';
import { REALTIME_WIDGETS } from './realtime-widgets.tsx';
import {
  ByLinkWidget,
  CHART_PLACEHOLDER,
  ConversionWidget,
  DailyWidget,
  GeoWidget,
  LinkWidget,
  LIST_PLACEHOLDER,
  PaymentsWidget,
  PaymentTotalsWidget,
  PayoutsWidget,
  TILES_PLACEHOLDER,
  TilesWidget,
  UsersDailyWidget,
} from './overview-widgets.tsx';

/** The width of a widget in the 4 columns of the board. */
export type WidgetSize = 1 | 2 | 3 | 4;

export interface PartnerWidget {
  def: WidgetDef;
  /** Every leaf that the widget needs. */
  leaves: readonly string[];
  /** A switch of the partner that the widget needs, such as `payments`. */
  feature?: string;
  size: WidgetSize;
  /** The board holds more than one, each with its own filters. */
  repeatable?: boolean;
  /** The drawer asks for the value of the first filter before Add, such as the campaign of the Campaign widget. */
  pickFirst?: boolean;
}

/** The widgets of the product, after the framework widgets. A widget with the id of another one throws `partners.widget.duplicate`. */
export const PartnerWidgetsContext = createContext<readonly PartnerWidget[]>([]);

/** The most widgets on one board. */
export const BOARD_MAX = 24;

/** A partner widget: the ranges of the partner pages, 30 days at first. */
export const partnerWidget = (input: Omit<WidgetInput, 'ranges' | 'defaultRange'>, rest: Omit<PartnerWidget, 'def'>): PartnerWidget => ({
  def: defineWidget({ ...input, ranges: PARTNER_RANGES, defaultRange: FIRST_RANGE, permission: rest.leaves[0] ?? null }),
  ...rest,
});

export const PARTNER_WIDGETS: readonly PartnerWidget[] = [
  partnerWidget({ id: 'partner.payouts', title: 'Payouts', hint: 'Your terms, your balances and what you earned.', placeholder: TILES_PLACEHOLDER, component: PayoutsWidget }, { leaves: ['settlements.read'], size: 4 }),
  partnerWidget({ id: 'partner.tiles', title: 'Overview', hint: 'Opens, new users, goals, payments and revenue against the prior period.', placeholder: TILES_PLACEHOLDER, component: TilesWidget }, { leaves: ['overview.read'], size: 4 }),
  partnerWidget({ id: 'partner.users-daily', title: 'Users per UTC day', hint: 'New and returning users.', placeholder: CHART_PLACEHOLDER, component: UsersDailyWidget }, { leaves: ['overview.read'], size: 2 }),
  partnerWidget({ id: 'partner.conversion', title: 'Conversion', hint: 'The link funnel, each product funnel and your goals.', placeholder: LIST_PLACEHOLDER, component: ConversionWidget }, { leaves: ['overview.read'], size: 2 }),
  partnerWidget({ id: 'partner.daily', title: 'Conversions per UTC day', hint: 'By the day of sign-up.', placeholder: CHART_PLACEHOLDER, component: DailyWidget }, { leaves: ['overview.read'], size: 2 }),
  partnerWidget({ id: 'partner.geo', title: 'Geo', hint: 'Users and revenue by country.', placeholder: LIST_PLACEHOLDER, component: GeoWidget }, { leaves: ['overview.read'], size: 2 }),
  partnerWidget(
    { id: 'partner.payments', title: 'Payments', hint: 'Net revenue and what you earned per day.', placeholder: CHART_PLACEHOLDER, component: PaymentsWidget },
    { leaves: ['overview.read', 'payments.read'], feature: 'payments', size: 2 },
  ),
  partnerWidget({ id: 'partner.by-link', title: 'By link', hint: 'One row per link.', placeholder: LIST_PLACEHOLDER, component: ByLinkWidget }, { leaves: ['overview.read'], size: 2 }),
  partnerWidget(
    { id: 'partner.payment-totals', title: 'Payment totals', hint: 'Net revenue, refunded, payments, renewals and paying users.', placeholder: TILES_PLACEHOLDER, component: PaymentTotalsWidget },
    { leaves: ['payments.read'], feature: 'payments', size: 4 },
  ),
  partnerWidget({ id: 'partner.link', title: 'Link', hint: 'The counters and the funnel of one link.', placeholder: TILES_PLACEHOLDER, component: LinkWidget }, { leaves: ['links.read'], size: 2, repeatable: true }),
  partnerWidget(
    { id: 'partner.campaigns', title: 'Campaigns', hint: 'Spend, leads, CPL, return and profit of live campaigns.', placeholder: CAMPAIGN_PLACEHOLDER, component: CampaignsWidget },
    { leaves: ['campaigns.read'], feature: 'campaigns', size: 4 },
  ),
  {
    def: defineWidget({ id: 'partner.campaign', title: 'Campaign', hint: "One campaign's tiles, spend and leads. Pick a campaign.", permission: 'campaigns.read', placeholder: CAMPAIGN_PLACEHOLDER, component: CampaignWidget }),
    leaves: ['campaigns.read'],
    feature: 'campaigns',
    size: 4,
    repeatable: true,
    pickFirst: true,
  },
  ...REALTIME_WIDGETS,
];

/** The framework widgets, then the widgets of the product. An id that two widgets share throws `partners.widget.duplicate`. */
export const partnerWidgets = (product: readonly PartnerWidget[]): PartnerWidget[] =>
  new KeyedRegistry<PartnerWidget>('widget', (w) => w.def.id)
    .register(...PARTNER_WIDGETS, ...product)
    .list();

/** The layout of a person who never saved one. */
export const DEFAULT_LAYOUT: readonly string[] = ['partner.payouts', 'partner.tiles', 'partner.conversion', 'partner.daily', 'partner.users-daily', 'partner.payments', 'partner.geo', 'partner.by-link'];

/** The widget with the link select filled from the links of the partner, or the campaign select from its campaigns. */
export function withLinkFilter(w: PartnerWidget, linkOptions: WidgetFilter['options'], campaignOptions: WidgetFilter['options'] = []): PartnerWidget {
  if (w.def.id === 'partner.campaign') return { ...w, def: defineWidget({ ...w.def, filters: [campaignFilter(campaignOptions)] }) };
  if (w.def.id !== 'partner.link') return w;
  const filter: WidgetFilter = { key: 'link', label: 'Link', options: [{ value: '', label: 'Pick a link' }, ...linkOptions], default: '' };
  return { ...w, def: defineWidget({ ...w.def, filters: [filter] }) };
}
