// The landings part of `partners`: the template and asset source registries, the services of
// landings, placements, the page, its funnel and its offer holds, the gallery, the operator leaf
// `landings.write` and the `partners.landing` kind of the request queue. `registerLandings` runs in
// `register()` after `registerMoney`; `bootLandings` reads the files of the creatives through
// `storage` when that module is installed.
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, type Container, optionalPeer, token, type Token } from '@launchwrighthq/kernel';
import { definePermissions, PERMISSIONS } from '@launchwrighthq/rbac';
import { NamedRegistry } from '@launchwrighthq/referrals';
import type { Readable } from 'node:stream';
import { LandingEventService } from './landing-events.mts';
import { LandingPageService } from './landing-page.mts';
import { LandingHoldService } from './landing-page-offer.mts';
import { LandingService } from './landings.mts';
import { LandingGallery } from './landings-gallery.mts';
import { landingKind } from './landings-request.mts';
import type { FileReader } from './landings-zip.mts';
import { PARTNER_KIND } from './partners.mts';
import { PARTNER_REQUEST_KINDS, PARTNER_REQUEST_QUEUE } from './payouts-setup.mts';
import { PlacementService } from './placements.mts';
import { LANDING_FUNNEL } from './funnels.mts';
import { OfferService } from './offers.mts';
import { CONTENT_TARGETS, FUNNELS, OFFER_KINDS, PARTNER_OFFERS } from './registries-tokens.mts';
import { genericTemplate } from './templates-generic.mts';
import { ASSET_SOURCES, type AssetSource, LANDING_TEMPLATES, type LandingTemplate } from './templates.mts';

export const PARTNER_LANDINGS = token<LandingService>('partners.landings');
export const PARTNER_PLACEMENTS = token<PlacementService>('partners.placements');
export const LANDING_EVENTS = token<LandingEventService>('partners.landing-events');
export const LANDING_HOLDS = token<LandingHoldService>('partners.landing-holds');
export const LANDING_PAGES = token<LandingPageService>('partners.landing-pages');
export const LANDING_GALLERY = token<LandingGallery>('partners.landing-gallery');
/** Reads a stored file of a landing, for the creatives zip. Boot binds it to `storage` when that module is installed. */
export const LANDING_FILES = token<FileReader>('partners.landing-files');
/** The address of a stored file of a page document. Unbound: the key is the address. */
export const LANDING_FILE_URL = token<(key: string) => string>('partners.landing-file-url');

/** The operator leaf of the landings of every partner: the queue of landing requests and the public switch. */
export const landingsPermissions = definePermissions('landings', ['write']);

const STORAGE_PEER = '@launchwrighthq/storage';

/** The members of `@launchwrighthq/storage` that the creatives zip reads. */
interface StoragePeer {
  readonly STORAGE: Token<{ driver(name?: string): { get(key: string): Promise<Readable | null> } }>;
  readAll(stream: Readable): Promise<Uint8Array>;
}

const stamper = (c: Container) => (partnerId: string) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now());

function bindRegistries(app: App): void {
  if (!app.has(LANDING_TEMPLATES)) app.instance(LANDING_TEMPLATES, new NamedRegistry<LandingTemplate>('landing_template', 'partners').register(genericTemplate));
  if (!app.has(ASSET_SOURCES)) app.instance(ASSET_SOURCES, new NamedRegistry<AssetSource>('asset_source', 'partners'));
}

/**
 * Binds the registries and the services, registers `landings.write`, adds the `partners.landing`
 * kind and the `landing` funnel of the dashboard. It runs after the growth part binds `FUNNELS`.
 */
export function registerLandings(app: App): void {
  app.get(PERMISSIONS).register(landingsPermissions);
  bindRegistries(app);
  if (app.get(FUNNELS).find(LANDING_FUNNEL.name) === undefined) app.get(FUNNELS).register(LANDING_FUNNEL);
  app.singleton(
    PARTNER_LANDINGS,
    (c) => new LandingService(c.get(DB), { templates: c.get(LANDING_TEMPLATES), sources: c.get(ASSET_SOURCES), queue: () => c.get(PARTNER_REQUEST_QUEUE), audit: () => c.get(AUDIT), stamp: stamper(c), clock: c.get(CLOCK) }),
  );
  app.singleton(PARTNER_PLACEMENTS, (c) => new PlacementService(c.get(DB), { landings: c.get(PARTNER_LANDINGS), audit: () => c.get(AUDIT), stamp: stamper(c), clock: c.get(CLOCK) }));
  app.singleton(LANDING_EVENTS, (c) => new LandingEventService(c.get(DB), { clock: c.get(CLOCK) }));
  app.singleton(LANDING_HOLDS, (c) => new LandingHoldService(c.get(DB), { events: c.get(LANDING_EVENTS), clock: c.get(CLOCK) }));
  // The offers read the landing holds on the clock of the app, so the growth binding of the offers is replaced here.
  app.singleton(PARTNER_OFFERS, (c) => new OfferService(c.get(DB), { offers: c.get(OFFER_KINDS), holds: () => c.get(LANDING_HOLDS), clock: c.get(CLOCK) }));
  app.singleton(
    LANDING_PAGES,
    (c) =>
      new LandingPageService(c.get(DB), {
        landings: c.get(PARTNER_LANDINGS),
        placements: c.get(PARTNER_PLACEMENTS),
        events: c.get(LANDING_EVENTS),
        holds: c.get(LANDING_HOLDS),
        sources: c.get(ASSET_SOURCES),
        offers: c.get(OFFER_KINDS),
        clock: c.get(CLOCK),
      }),
  );
  app.singleton(LANDING_GALLERY, (c) => new LandingGallery(c.get(DB), { landings: c.get(PARTNER_LANDINGS), placements: c.get(PARTNER_PLACEMENTS), targets: c.get(CONTENT_TARGETS) }));
  app.get(PARTNER_REQUEST_KINDS).add(app.get(PARTNER_REQUEST_QUEUE), landingKind(() => app.get(PARTNER_LANDINGS)), 'Landing');
}

/** Binds `LANDING_FILES` to the default driver of `storage` when that module is installed and no provider bound it. */
export async function bootLandings(app: App): Promise<void> {
  if (app.has(LANDING_FILES)) return;
  const storage = await optionalPeer<StoragePeer>(STORAGE_PEER, () => import(/* @vite-ignore */ STORAGE_PEER));
  if (storage === undefined || !app.has(storage.STORAGE)) return;
  const store = app.get(storage.STORAGE);
  app.instance(LANDING_FILES, async (key) => {
    const body = await store.driver().get(key);
    return body === null ? null : storage.readAll(body);
  });
}
