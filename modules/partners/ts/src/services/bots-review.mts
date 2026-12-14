// The bot views of the pages and of the request review: each bot with its open requests, its
// default link and its figures, and for a reviewer its lease and the pooled bot that holds the
// username it asks for.
import type { Db } from '@launchwrighthq/db';
import { and, eq } from 'drizzle-orm';
import { type PartnerBotRow, partnerBots } from '../schema.mts';
import type { BotService } from './bots.mts';
import type { BotLeaseService } from './bots-lease.mts';
import type { BotManagerPort } from './bots-manager.mts';
import { botFigures, type BotView, botView, defaultLinks, type LeaseInfo, leaseInfo } from './bots-views.mts';
import { partnerError } from './errors.mts';
import type { Window } from './facts-range.mts';

/** A pooled bot whose username the request asks for. */
export interface PooledMatch {
  telegramBotId: string;
  username: string;
  freeSince: string | null;
}

export interface BotReviewView {
  bot: BotView;
  lease: LeaseInfo | null;
  /** While the bot waits for Telegram: the pooled bot that holds the username it asks for. */
  pooledMatch: PooledMatch | null;
}

export interface BotReviewDeps {
  bots: BotService;
  leases: BotLeaseService;
  manager: () => BotManagerPort | undefined;
}

export class BotReview {
  constructor(
    protected readonly db: Db,
    protected readonly deps: BotReviewDeps,
  ) {}

  /** The views of bots of one partner, with their figures in the window. */
  async views(tenantId: string, partnerId: string, bots: readonly PartnerBotRow[], w: Window): Promise<BotView[]> {
    const [open, defaults, figures] = await Promise.all([
      this.deps.bots.openRequestsOfPartner(tenantId, partnerId),
      defaultLinks(this.db, bots),
      botFigures(
        this.db,
        bots.map((b) => b.id),
        w,
      ),
    ]);
    return bots.map((b) => {
      const extra = { open: open.filter((r) => (r.payload as { botId?: string }).botId === b.id), link: b.linkId === null ? null : (defaults.get(b.linkId) ?? null) };
      const f = figures.get(b.id);
      return botView(b, f === undefined ? extra : { ...extra, figures: f });
    });
  }

  /** The review detail of a bot request. */
  async review(tenantId: string, botId: string): Promise<BotReviewView> {
    const [bot] = await this.db
      .select()
      .from(partnerBots)
      .where(and(eq(partnerBots.tenantId, tenantId), eq(partnerBots.id, botId)));
    if (bot === undefined) throw partnerError(404, 'partners.bot.unknown', `No bot ${botId}.`, { bot: botId });
    const [view] = await this.views(tenantId, bot.partnerId, [bot], { from: null, to: null });
    const port = this.deps.manager();
    const lease = await leaseInfo(port, bot);
    const waiting = bot.state === 'requested' || (bot.state === 'approved' && (lease === null || lease.botId === null));
    let pooledMatch: PooledMatch | null = null;
    if (waiting && port !== undefined) {
      const want = bot.suggestedUsername.toLowerCase();
      const found = (await this.deps.leases.pool(tenantId)).find((p) => p.username?.toLowerCase() === want);
      if (found !== undefined) pooledMatch = { telegramBotId: String(found.botId), username: found.username ?? want, freeSince: found.freeSince?.toISOString() ?? null };
    }
    return { bot: view as BotView, lease, pooledMatch };
  }
}
