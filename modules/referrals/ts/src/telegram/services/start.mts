// The `/start <payload>` of a referral link in the product's own bot. A chat has no visitor that the
// sign-up can read, so the bot answers with a button that opens the Mini App with the same payload,
// and the Mini App captures it as its start parameter. `telegram` is an optional module, so the
// shapes below name the parts of its engine that the feature reads.
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { CONFIG, type Container } from '@launchwrighthq/kernel';
import { shareLinks } from '../../client/services/share.mts';
import type { ReferralsConfig } from '../../config.mts';
import { botAdapter } from '../../services/adapters.mts';
import type { LinkService } from '../../services/links.mts';
import { writeStartPayload } from '../../services/start-payload.mts';
import { REFERRAL_LINKS } from '../../tokens.mts';

export const REFERRAL_START_FEATURE = 'referral-start';

/** The parts of a `TgContext` that the feature reads. */
export interface StartContext {
  kind: string;
  text?: string | undefined;
  chat?: { type: string } | undefined;
  bot: { kind: string; username?: string | undefined; tenantId?: string | undefined };
  t(key: string): string;
  reply(text: string, extra: { keyboard: { text: string; url: string }[][] }): Promise<unknown>;
}

/** A `FeatureDef` of `telegram` with one middleware. */
export interface ReferralStartFeature {
  name: string;
  bots?: readonly string[];
  middlewares: ((ctx: StartContext, next: () => Promise<void>) => Promise<void>)[];
}

export interface ReferralStartDeps {
  links: () => Pick<LinkService, 'prefix' | 'resolve'>;
  /** The username of the bot, for a bot from config that names none. */
  bot?: string;
  /** The short name of the Mini App of the bot. Without it the button opens the main Mini App. */
  app?: string;
}

export interface ReferralStartOptions {
  /** The bots that answer, by config name. Default: each bot that is not a managed one. */
  bots?: readonly string[];
  /** The i18n key of the message. Default `telegram.managed.welcome`. */
  text?: string;
  /** The i18n key of the button. Default `telegram.managed.open`. */
  button?: string;
}

/** The deps of a booted app. */
export function referralStartDeps(app: Container): ReferralStartDeps {
  const { bot, app: short } = app.get(CONFIG).section<ReferralsConfig>('referrals').share;
  return { links: () => app.get(REFERRAL_LINKS), ...(bot === null ? {} : { bot }), ...(short === null ? {} : { app: short }) };
}

/**
 * Answers `/start <payload>` when the payload names a referral link of the tenant. Every other
 * message goes on, so the product keeps its own `/start`. A managed bot answers through the feature
 * of its lease.
 */
export function referralStartFeature(deps: ReferralStartDeps, opts: ReferralStartOptions = {}): ReferralStartFeature {
  return {
    name: REFERRAL_START_FEATURE,
    ...(opts.bots === undefined ? {} : { bots: opts.bots }),
    middlewares: [
      async (ctx, next) => {
        const { username = deps.bot, kind, tenantId } = ctx.bot;
        if (ctx.kind !== 'message' || ctx.chat?.type !== 'private' || kind === 'managed' || username === undefined) return next();
        const start = botAdapter(deps.links().prefix).parse({ kind: 'bot', text: ctx.text });
        if (start === null || (await deps.links().resolve(tenantId ?? DEFAULT_TENANT_ID, start.token)) === undefined) return next();
        const { telegram: url } = shareLinks(writeStartPayload(start), { bot: username, ...(deps.app === undefined ? {} : { app: deps.app }) });
        if (url === null) return next();
        await ctx.reply(ctx.t(opts.text ?? 'telegram.managed.welcome'), { keyboard: [[{ text: ctx.t(opts.button ?? 'telegram.managed.open'), url }]] });
      },
    ],
  };
}
