/** @jsxImportSource react */
// The Audience page of the console: where users come from, on which devices, how to reach them and
// in which language. Each card keeps its own range among the ranges of config `audience.ranges`;
// the brand select scopes every card to one tenant. A product card of `audienceCards` sits after
// the framework card that it names.
import { AudienceCardContext, type AudienceCardDef, consolePage, useConsole } from '@launchwrighthq/console/react';
import { type ReactNode, useContext, useMemo } from 'react';
import { AcquisitionCard } from './acquisition-card.tsx';
import { AUDIENCE_CSS } from './audience-css.mts';
import { BrandSelect, useBrand } from './brand-select.tsx';
import { DevicesCard } from './devices-card.tsx';
import { GeoCard } from './geo-card.tsx';
import { LanguagesCard } from './languages-card.tsx';
import { ReadState } from './parts.tsx';
import { ReachCard } from './reach-card.tsx';
import { type AudienceScope, AudienceScopeContext, type CardRange, PENDING_OPTIONS, useAudienceOptions } from './scope.mts';
import { SEO_RANGES } from './seo-grid.tsx';
import { SeoPagesCard } from './seo-pages-card.tsx';
import { SeoQueriesCard } from './seo-queries-card.tsx';

export const meta = consolePage({
  path: '/audience',
  permission: 'audience.read',
  nav: { group: 'overview', parent: 'users', label: 'console.nav.audience', icon: 'users', order: 20 },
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

/**
 * The cards of the page. They draw their heads and placeholders at once, and read their figures once
 * `ready`, so no card asks for a range the config leaves out. A product card takes its start range
 * as a prop, so it mounts once the options are in.
 */
function Cards({ scope }: { scope: AudienceScope }): ReactNode {
  const { me, can } = useConsole();
  const products = useContext(AudienceCardContext);
  return (
    <AudienceScopeContext.Provider value={scope}>
      <div className="lw-audience-grid">
        {pageSlots(me.modules, can, scope.ready ? products : [], scope).map((slot) => (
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
  const options = read.data;
  const scope = useMemo<AudienceScope>(() => ({ tenant, ...(options ?? PENDING_OPTIONS), ready: options !== undefined }), [tenant, options]);
  return (
    <div className="lw-audience">
      <style href="lw-audience" precedence="default">
        {AUDIENCE_CSS}
      </style>
      <BrandSelect tenant={tenant} onPick={pick} />
      {/* A failed read of the options shows its error with Retry above the cards. */}
      <ReadState read={read}>{() => null}</ReadState>
      <Cards scope={scope} />
    </div>
  );
}
