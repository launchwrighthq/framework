// The custom bots part of `partners`: its config, its tokens and its registration. The provider
// calls `registerBots` in `register()` after the money part, and `bootBots` in `boot()`. The app
// binds `PARTNER_BOT_MANAGER` from the managed bot manager of `telegram` and `PARTNER_BOT_ART` from
// a `storage` driver; without the manager, partners file requests and an operator reviews them,
// and the steps that need Telegram answer 409 `partners.bot.no_manager`.
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, type Container, token, z } from '@launchwrighthq/kernel';
import { OUTBOX } from '@launchwrighthq/queue';
import { REFERRAL_LINKS, type ReferralsConfig } from '@launchwrighthq/referrals';
import type { PartnerStatePayload } from '../events.mts';
import { BotAttributionService } from './bot-attribution.mts';
import { BotLinkService } from './bot-links.mts';
import { botKind, botUpdateKind, type BotReviewSource } from './bot-requests.mts';
import { BotService } from './bots.mts';
import { BotLeaseService } from './bots-lease.mts';
import type { BotArtStore, BotManagerPort } from './bots-manager.mts';
import { BOTS_MAX } from './bots-rules.mts';
import { BotReview } from './bots-review.mts';
import type { FactEnvelope, FactOutbox } from './facts-hooks.mts';
import { PARTNER_KIND } from './partners.mts';
import { PARTNER_REQUEST_KINDS, PARTNER_REQUEST_QUEUE } from './payouts-setup.mts';
import { PARTNER_FACTS, PARTNER_LINKS } from './registries-tokens.mts';
import type { RequestQueue } from './requests.mts';

/**
 * Config of custom bots, the key `bots` of section `partners`.
 * - `maxBots`: the bot cap of a partner whose terms name none.
 * - `artUploadTtlS`: the life of the upload URL of a welcome art.
 */
export const botsConfig = z.strictObject({
  maxBots: z.number().int().min(0).max(100).default(BOTS_MAX),
  artUploadTtlS: z.number().int().min(60).max(3_600).default(900),
});
export type BotsConfig = z.infer<typeof botsConfig>;

/** The managed bot manager of `telegram`, in the shape that the bots call. The app binds it. */
export const PARTNER_BOT_MANAGER = token<BotManagerPort>('partners.bot-manager');
/** The store of the welcome art uploads: a `storage` driver. The app binds it. */
export const PARTNER_BOT_ART = token<BotArtStore>('partners.bot-art');
export const PARTNER_BOTS = token<BotService>('partners.bots');
export const PARTNER_BOT_LEASES = token<BotLeaseService>('partners.bot-leases');
export const PARTNER_BOT_LINKS = token<BotLinkService>('partners.bot-links');
export const PARTNER_BOT_ATTRIBUTION = token<BotAttributionService>('partners.bot-attribution');
export const PARTNER_BOT_REVIEW = token<BotReview>('partners.bot-review');
export const PARTNER_BOTS_CONFIG = token<BotsConfig>('partners.bots-config');

const stamper = (c: Container) => (partnerId: string) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now());
const managerOf = (c: Container) => (): BotManagerPort | undefined => (c.has(PARTNER_BOT_MANAGER) ? c.get(PARTNER_BOT_MANAGER) : undefined);

export interface BotsParts {
  queue: () => RequestQueue;
  config?: Partial<BotsConfig>;
}

/** Binds the bot services and registers the request kinds `partners.bot` and `partners.bot_update`. */
export function registerBots(app: App, parts: BotsParts): void {
  const cfg = botsConfig.parse(parts.config ?? {});
  app.instance(PARTNER_BOTS_CONFIG, cfg);
  const prefix = (c: Container): string => c.get(CONFIG).section<ReferralsConfig>('referrals').link.prefix;
  app.singleton(PARTNER_BOT_LINKS, (c) => new BotLinkService(c.get(DB), { referrals: c.get(REFERRAL_LINKS), audit: () => c.get(AUDIT), linkCap: (p) => c.get(PARTNER_LINKS).cap(p), tokenPrefix: prefix(c), clock: c.get(CLOCK) }));
  app.singleton(PARTNER_BOT_ATTRIBUTION, (c) => new BotAttributionService(c.get(DB), { links: c.get(PARTNER_BOT_LINKS), facts: c.get(PARTNER_FACTS), tokenPrefix: prefix(c), stamp: stamper(c), clock: c.get(CLOCK) }));
  app.singleton(PARTNER_BOTS, (c) => new BotService(c.get(DB), { queue: () => c.get(PARTNER_REQUEST_QUEUE), audit: () => c.get(AUDIT), manager: managerOf(c), maxBots: cfg.maxBots, stamp: stamper(c), clock: c.get(CLOCK) }));
  app.singleton(
    PARTNER_BOT_LEASES,
    (c) => new BotLeaseService(c.get(DB), { manager: managerOf(c), links: c.get(PARTNER_BOT_LINKS), attribution: () => c.get(PARTNER_BOT_ATTRIBUTION), audit: () => c.get(AUDIT), stamp: stamper(c), clock: c.get(CLOCK) }),
  );
  app.singleton(PARTNER_BOT_REVIEW, (c) => new BotReview(c.get(DB), { bots: c.get(PARTNER_BOTS), leases: c.get(PARTNER_BOT_LEASES), manager: managerOf(c) }));
  const source = (): BotReviewSource => {
    const leases = app.get(PARTNER_BOT_LEASES);
    return { review: (tenantId, botId) => app.get(PARTNER_BOT_REVIEW).review(tenantId, botId), audit: (tx, actor, action, bot, before, after) => leases.audit(tx, actor, action, bot, before, after), now: () => app.get(CLOCK).date() };
  };
  const kinds = app.get(PARTNER_REQUEST_KINDS);
  kinds.add(parts.queue(), botKind(source), 'Bot');
  kinds.add(parts.queue(), botUpdateKind(source), 'Bot edit');
}

/**
 * Adds the listener of `partners.state_changed`: a partner that goes off suspends its live bots, on
 * again lifts that suspension, and a removed partner deletes its bots and ends their leases. The
 * outbox runs it once per change, after the commit. Gives the release.
 */
export function bootBots(app: App, outbox: FactOutbox = app.get(OUTBOX) as FactOutbox): () => void {
  return outbox.on<PartnerStatePayload>(
    'partners.state_changed',
    async (env: FactEnvelope<PartnerStatePayload>) => {
      const { partnerId, from, to } = env.payload;
      const leases = app.get(PARTNER_BOT_LEASES);
      if (to === 'removed') await leases.partnerRemoved(partnerId);
      else if (to === 'inactive') await leases.partnerSwitched(partnerId, { on: false });
      else if (to === 'active' && from === 'inactive') await leases.partnerSwitched(partnerId, { on: true });
    },
    { name: 'partners.bots.partner-state' },
  );
}
