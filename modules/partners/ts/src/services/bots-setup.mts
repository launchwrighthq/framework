// The custom bots part of `partners`: its config, its tokens and its registration. The provider
// calls `registerBots` in `register()` after the money part, and `bootBots` in `boot()`. The app
// binds `PARTNER_BOT_MANAGER` from the managed bot manager of `telegram` and `PARTNER_BOT_ART` from
// a `storage` driver; without the manager, partners file requests and an operator reviews them,
// and the steps that need Telegram answer 409 `partners.bot.no_manager`.
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB, type Db } from '@launchwrighthq/db';
import { type Actor, type App, CLOCK, CONFIG, type Container, token, z } from '@launchwrighthq/kernel';
import { OUTBOX } from '@launchwrighthq/queue';
import { REFERRAL_LINKS, type ReferralsConfig } from '@launchwrighthq/referrals';
import type { PartnerStatePayload } from '../events.mts';
import type { PartnerBotRow } from '../schema.mts';
import { BotAttributionService } from './bot-attribution.mts';
import { BrandArtRegistry, PARTNER_BRAND_ARTS } from './bots-arts.mts';
import type { BotAvatarSource } from './bots-avatar.mts';
import { BotLinkService } from './bot-links.mts';
import { BOT_KIND, BOT_UPDATE_KIND, botKind, type BotUpdatePayload, botUpdateKind, type BotReviewSource } from './bot-requests.mts';
import { BotService } from './bots.mts';
import { BOTS_SYSTEM, BotLeaseService } from './bots-lease.mts';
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
/** The profile photo source of the bots. `partnerBotsTelegram` binds it. */
export const PARTNER_BOT_AVATAR = token<BotAvatarSource>('partners.bot-avatar');

const stamper = (c: Container) => (partnerId: string) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now());
/** The `close` of `APPROVALS`, which `RequestQueue` leaves out: a queue without it keeps the request open. */
type ClosingQueue = RequestQueue & { close?(kind: string, subject: string, actor: Actor, opts: { tx: Db }): Promise<unknown> };

const closer =
  (queue: () => RequestQueue) =>
  async (bot: PartnerBotRow, tx: Db): Promise<void> => {
    await (queue() as ClosingQueue).close?.(BOT_KIND, bot.id, BOTS_SYSTEM(bot.tenantId), { tx });
  };

const managerOf = (c: Container) => (): BotManagerPort | undefined => (c.has(PARTNER_BOT_MANAGER) ? c.get(PARTNER_BOT_MANAGER) : undefined);

export interface BotsParts {
  queue: () => RequestQueue;
  config?: Partial<BotsConfig>;
}

/** Binds the bot services and registers the request kinds `partners.bot` and `partners.bot_update`. */
export function registerBots(app: App, parts: BotsParts): void {
  const cfg = botsConfig.parse(parts.config ?? {});
  app.instance(PARTNER_BOTS_CONFIG, cfg);
  app.instance(PARTNER_BRAND_ARTS, new BrandArtRegistry());
  const prefix = (c: Container): string => c.get(CONFIG).section<ReferralsConfig>('referrals').link.prefix;
  app.singleton(PARTNER_BOT_LINKS, (c) => new BotLinkService(c.get(DB), { referrals: c.get(REFERRAL_LINKS), audit: () => c.get(AUDIT), linkCap: (p) => c.get(PARTNER_LINKS).cap(p), tokenPrefix: prefix(c), clock: c.get(CLOCK) }));
  app.singleton(PARTNER_BOT_ATTRIBUTION, (c) => new BotAttributionService(c.get(DB), { links: c.get(PARTNER_BOT_LINKS), facts: c.get(PARTNER_FACTS), tokenPrefix: prefix(c), stamp: stamper(c), clock: c.get(CLOCK) }));
  app.singleton(PARTNER_BOTS, (c) => new BotService(c.get(DB), { queue: () => c.get(PARTNER_REQUEST_QUEUE), audit: () => c.get(AUDIT), manager: managerOf(c), maxBots: cfg.maxBots, stamp: stamper(c), clock: c.get(CLOCK) }));
  app.singleton(
    PARTNER_BOT_LEASES,
    (c) =>
      new BotLeaseService(c.get(DB), {
        manager: managerOf(c),
        links: c.get(PARTNER_BOT_LINKS),
        attribution: () => c.get(PARTNER_BOT_ATTRIBUTION),
        audit: () => c.get(AUDIT),
        stamp: stamper(c),
        closeRequest: closer(parts.queue),
        avatar: () => (c.has(PARTNER_BOT_AVATAR) ? c.get(PARTNER_BOT_AVATAR) : undefined),
        clock: c.get(CLOCK),
      }),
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

/** The fields of `approvals.request_approved` that the bots read. */
interface ApprovedPayload {
  requestId: string;
  tenantId: string;
  kind: string;
}

/** An approved `partners.bot_update`: the Telegram profile of the bot takes the new face. */
async function profileAfterEdit(app: App, approved: ApprovedPayload): Promise<void> {
  if (approved.kind !== BOT_UPDATE_KIND) return;
  const request = await app.get(PARTNER_REQUEST_QUEUE).get(BOTS_SYSTEM(approved.tenantId), approved.requestId);
  if (request === undefined) return;
  const leases = app.get(PARTNER_BOT_LEASES);
  await leases.refreshProfile(await leases.bot(approved.tenantId, (request.payload as BotUpdatePayload).botId));
}

/**
 * Adds the listeners of the bots, which the outbox runs once per event, after the commit. On
 * `partners.state_changed`, a partner that goes off suspends its live bots, on again lifts that
 * suspension, and a removed partner deletes its bots and ends their leases. On
 * `approvals.request_approved` of a bot edit, the Telegram profile of the bot takes the new face.
 * Gives the release of both.
 */
export function bootBots(app: App, outbox: FactOutbox = app.get(OUTBOX) as FactOutbox): () => void {
  const edits = outbox.on<ApprovedPayload>('approvals.request_approved', (env) => profileAfterEdit(app, env.payload), { name: 'partners.bots.profile' });
  const states = outbox.on<PartnerStatePayload>(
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
  return () => {
    edits();
    states();
  };
}
