/** @jsxImportSource react */
// The Audience page of the console: where users come from, on which devices, how to reach them and
// in which language. Each card keeps its own range among the ranges of config `audience.ranges`;
// the brand select scopes every card to one tenant. A product card of `audienceCards` sits after
// the framework card that it names.
import { AudienceCardContext, type AudienceCardDef, consolePage, useConsole } from '@launchwrighthq/console/react';
import { BlockSkeleton } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext, useMemo } from 'react';
import { AcquisitionCard } from './acquisition-card.tsx';
import { AUDIENCE_CSS } from './audience-css.mts';
import { BrandSelect, useBrand } from './brand-select.tsx';
import { DevicesCard } from './devices-card.tsx';
import { GeoCard } from './geo-card.tsx';
import { LanguagesCard } from './languages-card.tsx';
import { ReadState } from './parts.tsx';
import { ReachCard } from './reach-card.tsx';
import { type AudienceScope, AudienceScopeContext, type CardRange, type RangeOptions, useAudienceOptions } from './scope.mts';
import { SEO_RANGES } from './seo-grid.tsx';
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
  /** The card offers only these ranges, so it shows when the config offers one of them. Absent: every range. */
  ranges?: readonly CardRange[];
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
  { id: 'seo-queries', wide: true, ranges: SEO_RANGES, render: () => <SeoQueriesCard /> },
  { id: 'seo-pages', wide: true, ranges: SEO_RANGES, render: () => <SeoPagesCard /> },
];

interface Slot {
  key: string;
  wide: boolean;
  node: ReactNode;
}

/**
 * The cards in page order: each framework card whose modules are on and whose ranges the config
 * offers, each followed by its product cards.
 */
export function pageSlots(modules: readonly string[], can: (leaf: string | null) => boolean, products: readonly AudienceCardDef[], scope: AudienceScope): Slot[] {
  const props = { tenant: scope.tenant, range: scope.defaultRange, ranges: scope.ranges };
  return FRAMEWORK_CARDS.flatMap((card) => {
    const ranged = card.ranges === undefined || card.ranges.some((r) => scope.ranges.includes(r));
    const on = ranged && (card.anyOf === undefined || card.anyOf.some((m) => modules.includes(m)));
    const own: Slot[] = on ? [{ key: card.id, wide: card.wide, node: card.render() }] : [];
    const after = products
      .filter((p) => p.after === card.id && can(p.permission ?? null))
      .map((p) => ({ key: `product:${p.id}`, wide: p.wide ?? true, node: <p.component {...props} /> }));
    return [...own, ...after];
  });
}

/** The height of the page placeholder while the configured ranges read: about one card. */
const PENDING_HEIGHT = 320;

/** The cards of the page. They mount once the ranges are in, so no card asks for a range the config leaves out. */
function Cards({ tenant, options }: { tenant: string | null; options: RangeOptions }): ReactNode {
  const { me, can } = useConsole();
  const products = useContext(AudienceCardContext);
  const scope = useMemo(() => ({ tenant, ...options }), [tenant, options]);
  return (
    <AudienceScopeContext.Provider value={scope}>
      <div className="lw-audience-grid">
        {pageSlots(me.modules, can, products, scope).map((slot) => (
          <div key={slot.key} className="lw-audience-slot" data-card={slot.key} data-wide={slot.wide ? 'true' : 'false'}>
            {slot.node}
          </div>
        ))}
      </div>
    </AudienceScopeContext.Provider>
  );
}

export default function Audience(): ReactNode {
  const [tenant, pick] = useBrand();
  const read = useAudienceOptions();
  return (
    <div className="lw-audience">
      <style href="lw-audience" precedence="default">
        {AUDIENCE_CSS}
      </style>
      <BrandSelect tenant={tenant} onPick={pick} />
      <ReadState read={read}>{(options) => (options === undefined ? <BlockSkeleton height={PENDING_HEIGHT} /> : <Cards tenant={tenant} options={options} />)}</ReadState>
    </div>
  );
}
