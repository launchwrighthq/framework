/** @jsxImportSource react */
// The Audience page of the console: where users come from, on which devices, how to reach them and
// in which language. Each card keeps its own range; the brand select scopes every card to one
// tenant. A product card of `audienceCards` sits after the framework card that it names.
import { AudienceCardContext, type AudienceCardDef, consolePage, useConsole } from '@launchwrighthq/console/react';
import { type ReactNode, useContext, useMemo } from 'react';
import { AcquisitionCard } from './acquisition-card.tsx';
import { AUDIENCE_CSS } from './audience-css.mts';
import { BrandSelect, useBrand } from './brand-select.tsx';
import { DevicesCard } from './devices-card.tsx';
import { GeoCard } from './geo-card.tsx';
import { LanguagesCard } from './languages-card.tsx';
import { ReachCard } from './reach-card.tsx';
import { AudienceScopeContext, CARD_RANGES, DEFAULT_RANGE } from './scope.mts';
import { SeoPagesCard } from './seo-pages-card.tsx';
import { SeoQueriesCard } from './seo-queries-card.tsx';

export const meta = consolePage({
  path: '/audience',
  permission: 'audience.read',
  nav: { group: 'people', label: 'Audience', icon: 'globe', order: 5 },
  description: 'Where users come from, on which devices, and how to reach them.',
});

/** A framework card: its id for `audienceCards`, its width, and the modules it needs besides `audience`. */
interface FrameworkCard {
  id: string;
  wide: boolean;
  /** At least one of these modules is on. Absent: always. */
  anyOf?: readonly string[];
  render: () => ReactNode;
}

/** The framework cards, top to bottom. Two half cards share a row. */
export const FRAMEWORK_CARDS: readonly FrameworkCard[] = [
  { id: 'geo', wide: true, render: () => <GeoCard /> },
  {
    id: 'engine',
    wide: false,
    render: () => <AcquisitionCard by="engine" title="Users by search engine" hint="Users whose first visit came from a search engine." othersLabel="Other search engines" />,
  },
  {
    id: 'social',
    wide: false,
    render: () => <AcquisitionCard by="social" title="Users by social media" hint="Users whose first visit came from a social network." othersLabel="Other social media" />,
  },
  {
    id: 'source',
    wide: false,
    render: () => <AcquisitionCard by="source" title="Users by source" hint="Each user counts once, by the source of the first visit." othersLabel="Others" />,
  },
  {
    id: 'channel',
    wide: false,
    render: () => <AcquisitionCard by="channel" title="Users by channel" hint="The engine, network, site or product channel of the first visit." othersLabel="Others" />,
  },
  { id: 'devices', wide: false, render: () => <DevicesCard /> },
  { id: 'reach', wide: false, anyOf: ['notify', 'telegram'], render: () => <ReachCard /> },
  { id: 'languages', wide: true, render: () => <LanguagesCard /> },
  { id: 'seo-queries', wide: true, render: () => <SeoQueriesCard /> },
  { id: 'seo-pages', wide: true, render: () => <SeoPagesCard /> },
];

interface Slot {
  key: string;
  wide: boolean;
  node: ReactNode;
}

/** The cards in page order: each framework card whose modules are on, each followed by its product cards. */
export function pageSlots(modules: readonly string[], can: (leaf: string | null) => boolean, products: readonly AudienceCardDef[], tenant: string | null): Slot[] {
  const props = { tenant, range: DEFAULT_RANGE, ranges: CARD_RANGES };
  return FRAMEWORK_CARDS.flatMap((card) => {
    const on = card.anyOf === undefined || card.anyOf.some((m) => modules.includes(m));
    const own: Slot[] = on ? [{ key: card.id, wide: card.wide, node: card.render() }] : [];
    const after = products
      .filter((p) => p.after === card.id && can(p.permission ?? null))
      .map((p) => ({ key: `product:${p.id}`, wide: p.wide ?? true, node: <p.component {...props} /> }));
    return [...own, ...after];
  });
}

export default function Audience(): ReactNode {
  const { me, can } = useConsole();
  const products = useContext(AudienceCardContext);
  const [tenant, pick] = useBrand();
  const scope = useMemo(() => ({ tenant }), [tenant]);
  return (
    <div className="lw-audience">
      <style href="lw-audience" precedence="default">
        {AUDIENCE_CSS}
      </style>
      <BrandSelect tenant={tenant} onPick={pick} />
      <AudienceScopeContext.Provider value={scope}>
        <div className="lw-audience-grid">
          {pageSlots(me.modules, can, products, tenant).map((slot) => (
            <div key={slot.key} className="lw-audience-slot" data-card={slot.key} data-wide={slot.wide ? 'true' : 'false'}>
              {slot.node}
            </div>
          ))}
        </div>
      </AudienceScopeContext.Provider>
    </div>
  );
}
