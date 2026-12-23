// One-time deep links: `TelegramLinks.mint(userId)` gives
// `https://t.me/<bot>?start=<token>`, and `/start <token>` in a private chat links that Telegram
// user to the app user. Only the SHA-256 of a token is stored. A user holds one token at a time. A
// Telegram user that another app user holds is refused, and the token stays for a second try.
import { randomBytes } from 'node:crypto';
import { type Db, DEFAULT_TENANT_ID, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { and, eq } from 'drizzle-orm';
import type { BotRef, TgContext } from '../engine/services/context.mts';
import { defineFeature, type FeatureDef } from '../engine/services/feature.mts';
import { botUsers, links } from '../schema.mts';

/** The start of each minted token. It tells a spent or replaced token from the payload of a campaign link. */
const TOKEN_PREFIX = 'lnk_';
const MINTED = /^lnk_[A-Za-z0-9_-]{32}$/;
/** A token in a `start` parameter: the prefix, and 24 random bytes in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const START = /^\/start(?:@[A-Za-z0-9_]+)?\s+([A-Za-z0-9_-]{16,64})\s*$/;

/** True when a `/start` payload has the shape of a link token. */
export function isLinkToken(payload: string): boolean {
  return TOKEN.test(payload);
}

/** True when a `/start` payload is a token that `mint` made, live or not. */
export function isMintedToken(payload: string): boolean {
  return MINTED.test(payload);
}

export interface MintedLink {
  /** The token. Show it only in the link; it is not stored. */
  token: string;
  /** `https://t.me/<username>?start=<token>`. */
  url: string;
  expiresAt: Date;
}

/** What `/start <token>` did. */
export type LinkOutcome = { kind: 'linked'; userId: string } | { kind: 'expired' } | { kind: 'conflict'; userId: string };

export interface TelegramLinksDeps {
  db: () => Db;
  clock: Pick<Clock, 'date'>;
  /** The bot of a link: its username for the URL and its tenant. */
  bot: (botId: number) => Promise<BotRef | undefined>;
  /** The life of a token. */
  ttlMs: number;
  log?: Logger;
}

export class TelegramLinks {
  constructor(private readonly deps: TelegramLinksDeps) {}

  /** A new one-time link of `botId` for the app user `userId`. An older token of the user ends. */
  async mint(userId: string, botId: number, opts: WriteOptions = {}): Promise<MintedLink> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').mint(userId, botId);
    const bot = await this.deps.bot(botId);
    if (!bot) throw new LaunchwrightError('telegram.bots.unknown', `No active bot has id ${botId}.`, { context: { botId } });
    if (!bot.username) throw new LaunchwrightError('telegram.links.username', `Bot "${bot.name}" has no username for a t.me link.`, { context: { bot: bot.name } });
    const token = `${TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`;
    const expiresAt = new Date(this.deps.clock.date().getTime() + this.deps.ttlMs);
    await this.deps.db().transaction(async (tx) => {
      await tx.delete(links).where(and(eq(links.botId, botId), eq(links.userId, userId)));
      await tx.insert(links).values({ tenantId: bot.tenantId ?? DEFAULT_TENANT_ID, botId, userId, tokenSha256: sha256(token), expiresAt });
    });
    return { token, url: `https://t.me/${bot.username}?start=${token}`, expiresAt };
  }

  /**
   * Spends a token for the Telegram user `tgUserId` in the private chat `chatId` of `bot`. An
   * unknown or expired token is `expired`. A Telegram user linked to another app user is `conflict`,
   * and the token stays.
   */
  async spend(bot: BotRef, token: string, tgUserId: number, chatId: number, opts: WriteOptions = {}): Promise<LinkOutcome> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').spend(bot, token, tgUserId, chatId);
    if (!isLinkToken(token)) return { kind: 'expired' };
    const hash = sha256(token);
    const now = this.deps.clock.date();
    return this.deps.db().transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(links)
        .where(and(eq(links.tokenSha256, hash), eq(links.botId, bot.id)))
        .for('update');
      if (!row) return { kind: 'expired' } as const;
      if (row.expiresAt.getTime() <= now.getTime()) {
        await tx.delete(links).where(eq(links.id, row.id));
        return { kind: 'expired' } as const;
      }
      const [held] = await tx
        .select({ userId: botUsers.userId })
        .from(botUsers)
        .where(and(eq(botUsers.botId, bot.id), eq(botUsers.tgUserId, tgUserId)));
      if (held?.userId && held.userId !== row.userId) return { kind: 'conflict', userId: row.userId } as const;
      await tx.delete(links).where(and(eq(links.botId, bot.id), eq(links.userId, row.userId)));
      await tx
        .insert(botUsers)
        .values({ tenantId: row.tenantId, botId: bot.id, tgUserId, chatId, userId: row.userId, writeAccessAt: now, writeAccessSource: 'message' })
        .onConflictDoUpdate({ target: [botUsers.botId, botUsers.tgUserId], set: { userId: row.userId, chatId } });
      this.deps.log?.info('telegram.links.linked', { botId: bot.id, tgUserId });
      return { kind: 'linked', userId: row.userId } as const;
    });
  }
}

export interface LinksFeatureOptions {
  links: () => TelegramLinks;
  /** The answer to the user. Default: a short English text per outcome. */
  reply?: (ctx: TgContext, outcome: LinkOutcome) => Promise<void>;
}

const TEXTS: Record<LinkOutcome['kind'], string> = {
  linked: 'Your Telegram account is linked.',
  expired: 'This link has expired. Open a new link from the app.',
  conflict: 'This Telegram account is linked to another account. Unlink it there first.',
};

/**
 * A middleware that spends `/start <token>` in a private chat before the project's own `/start`
 * runs. Any other `/start` goes on to the project's handler.
 */
export function linksFeature(opts: LinksFeatureOptions): FeatureDef {
  return defineFeature({
    name: 'telegram-links',
    middlewares: [
      async (ctx, next) => {
        const token = ctx.chat?.type === 'private' ? START.exec(ctx.text ?? '')?.[1] : undefined;
        if (!token || !ctx.from || !ctx.chat) {
          await next();
          return;
        }
        const outcome = await opts.links().spend(ctx.bot, token, ctx.from.id, ctx.chat.id);
        if (opts.reply) await opts.reply(ctx, outcome);
        else await ctx.reply(TEXTS[outcome.kind]);
      },
    ],
  });
}
