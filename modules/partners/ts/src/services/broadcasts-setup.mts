// The broadcasts part of `partners`: its tokens and its registration. `registerPartnerBroadcasts`
// runs in `register()` after the money part, which binds the request kinds; `bootPartnerBroadcasts`
// binds the ports to `broadcasts` when the app has that module, and adds the partner scope to it.
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, type Container, optionalPeer, type Token, token } from '@launchwrighthq/kernel';
import { BroadcastRequests, broadcastKind } from './broadcast-requests.mts';
import { PartnerBroadcastService } from './broadcasts.mts';
import {
  BROADCAST_ART_SOURCES,
  BROADCAST_DESTINATIONS,
  type BroadcastArtSource,
  type BroadcastCampaigns,
  type BroadcastCriteria,
  type BroadcastDestination,
  type BroadcastMarkup,
  type BroadcastsPorts,
  type BroadcastTranslator,
  PARTNER_BROADCAST_PORTS,
} from './broadcasts-registries.mts';
import { partnerScope } from './broadcasts-rules.mts';
import { BroadcastTemplates } from './broadcasts-templates.mts';
import { PARTNER_KIND } from './partners.mts';
import { PARTNER_REQUEST_KINDS, PARTNER_REQUEST_QUEUE } from './payouts-setup.mts';
import { partnersRegistry } from './registries.mts';
import { OFFER_KINDS } from './registries-tokens.mts';

/** The drafts, the checks and the reads of partner broadcasts. */
export const PARTNER_BROADCASTS = token<PartnerBroadcastService>('partners.broadcasts');
/** The requests of partner broadcasts and the daily cap. */
export const PARTNER_BROADCAST_REQUESTS = token<BroadcastRequests>('partners.broadcast-requests');
/** The saved drafts of each partner. */
export const PARTNER_BROADCAST_TEMPLATES = token<BroadcastTemplates>('partners.broadcast-templates');

const BROADCASTS_PEER = '@launchwrighthq/broadcasts';

/** The members of `@launchwrighthq/broadcasts` that `partners` reads. */
interface BroadcastsPeer {
  readonly BROADCASTS: Token<BroadcastCampaigns>;
  readonly BROADCAST_CRITERIA: Token<BroadcastCriteria>;
  readonly BROADCAST_MARKUP: Token<BroadcastMarkup>;
  readonly BROADCAST_TRANSLATOR: Token<BroadcastTranslator>;
}

const stamper = (c: Container) => (partnerId: string) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now());

/**
 * Binds the destination and art registries (unless an earlier provider bound one), the broadcast
 * services, and adds the kind `partners.broadcast` to the request queue. `perDay` is the cap of a
 * partner whose row names none.
 */
export function registerPartnerBroadcasts(app: App, opts: { perDay?: number } = {}): void {
  if (!app.has(BROADCAST_DESTINATIONS)) app.instance(BROADCAST_DESTINATIONS, partnersRegistry<BroadcastDestination>('broadcast_destination'));
  if (!app.has(BROADCAST_ART_SOURCES)) app.instance(BROADCAST_ART_SOURCES, partnersRegistry<BroadcastArtSource>('broadcast_art'));
  app.singleton(
    PARTNER_BROADCASTS,
    (c) =>
      new PartnerBroadcastService(c.get(DB), {
        ports: () => (c.has(PARTNER_BROADCAST_PORTS) ? c.get(PARTNER_BROADCAST_PORTS) : undefined),
        destinations: c.get(BROADCAST_DESTINATIONS),
        art: c.get(BROADCAST_ART_SOURCES),
        offers: c.get(OFFER_KINDS),
        audit: () => c.get(AUDIT),
        clock: c.get(CLOCK),
        stamp: stamper(c),
      }),
  );
  app.singleton(
    PARTNER_BROADCAST_REQUESTS,
    (c) =>
      new BroadcastRequests(c.get(DB), {
        broadcasts: () => c.get(PARTNER_BROADCASTS),
        queue: () => c.get(PARTNER_REQUEST_QUEUE),
        audit: () => c.get(AUDIT),
        clock: c.get(CLOCK),
        ...(opts.perDay !== undefined ? { perDay: opts.perDay } : {}),
        stamp: stamper(c),
      }),
  );
  app.singleton(PARTNER_BROADCAST_TEMPLATES, (c) => new BroadcastTemplates(c.get(DB)));
  app.get(PARTNER_REQUEST_KINDS).add(app.get(PARTNER_REQUEST_QUEUE), broadcastKind(() => app.get(PARTNER_BROADCAST_REQUESTS)), 'Broadcast');
}

/** The ports over the services of `broadcasts` in `app`. The translator is read at each call: `broadcasts` binds it at its boot. */
function portsOf(app: App, peer: BroadcastsPeer): BroadcastsPorts {
  return {
    campaigns: app.get(peer.BROADCASTS),
    criteria: app.get(peer.BROADCAST_CRITERIA),
    ...(app.has(peer.BROADCAST_MARKUP) ? { markup: app.get(peer.BROADCAST_MARKUP) } : {}),
    get translator() {
      return app.has(peer.BROADCAST_TRANSLATOR) ? app.get(peer.BROADCAST_TRANSLATOR) : undefined;
    },
  };
}

/**
 * Binds `PARTNER_BROADCAST_PORTS` over `broadcasts` when the app has that module and no provider
 * bound the ports, then adds the partner scope to its criteria. Without the module, the broadcast
 * routes answer 501 `partners.broadcasts.unavailable`.
 */
export async function bootPartnerBroadcasts(app: App): Promise<void> {
  if (!app.has(PARTNER_BROADCAST_PORTS)) {
    const peer = await optionalPeer<BroadcastsPeer>(BROADCASTS_PEER, () => import(/* @vite-ignore */ BROADCASTS_PEER));
    if (peer === undefined || !app.has(peer.BROADCASTS)) return;
    app.instance(PARTNER_BROADCAST_PORTS, portsOf(app, peer));
  }
  app.get(PARTNER_BROADCAST_PORTS).criteria.scope(partnerScope);
}
