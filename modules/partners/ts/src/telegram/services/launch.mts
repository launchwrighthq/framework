// The Mini App launch through a partner bot. A leased bot opens the Mini App at `?bot=<id>` with the
// start payload as `startapp`; the app posts the launch with its `initData` before and after the
// `initData` sign-in. The route checks the Ed25519 signature of Telegram for that bot id, so it needs
// no token. It captures the reader's link on the visitor of the cookie in the same request, so no
// second request can fail between the launch and the sign-up. A call after the sign-in gives the
// reader's `bot.started` fact its app user.
import { requestTenant, VISITORS } from '@launchwrighthq/auth';
import { type HandlerArgs, HttpError, moduleRoutes, type ModuleRouteTable, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { LINK_DETAILS, type LinkRow, parseStartPayload, REFERRAL_CAPTURE, REFERRAL_LINKS } from '@launchwrighthq/referrals';
import type { CapturedLink } from '@launchwrighthq/referrals/client';
import { verifyInitDataSignature } from '@launchwrighthq/telegram/miniapp';
import type { LaunchedLink } from '../../services/bot-attribution.mts';
import { PARTNER_BOT_ATTRIBUTION } from '../../services/bots-setup.mts';
import { PARTNER_ACCOUNTS } from '../../tokens.mts';

const launchInput = z.object({
  bot: z.string().regex(/^[1-9][0-9]{0,19}$/),
  initData: z.string().min(1).max(8192),
  /** The `startapp` query value of the launch address: a web app button carries no `start_param`. */
  startapp: z.string().regex(/^[A-Za-z0-9_-]{0,512}$/).optional(),
});

/** The capture outcome of the launch and the target that the app opens. `none`: nothing to capture. */
export type BotLaunchAnswer = CapturedLink;

export interface BotLaunchOptions {
  /** The Ed25519 public key of Telegram as hex. Default: the production key. */
  publicKey?: string;
}

/**
 * `POST /v1/partners/bot-launch` `{ bot, initData, startapp? }`. A bad body answers 400
 * `partners.bot_launch.input`, a bad signature 401 `partners.bot_launch.init_data`. A bot that
 * serves no partner answers `{ outcome: 'none', target: null }`.
 */
export function postBotLaunch(opts: BotLaunchOptions = {}) {
  return async ({ ctx, input }: HandlerArgs): Promise<Response> => {
    const parsed = launchInput.safeParse(input ?? {});
    if (!parsed.success) throw new HttpError(400, 'partners.bot_launch.input', 'The launch needs the bot id and the initData of Telegram.', { cause: parsed.error });
    const body = parsed.data;
    const tenantId = requestTenant(ctx);
    if (tenantId === undefined) throw new HttpError(400, 'partners.bot_launch.tenant', 'The request names no tenant');
    let reader: ReturnType<typeof verifyInitDataSignature>;
    try {
      reader = verifyInitDataSignature(body.initData, Number(body.bot), { ...(opts.publicKey !== undefined ? { publicKey: opts.publicKey } : {}), now: Math.floor(ctx.get(CLOCK).now() / 1000) });
    } catch (cause) {
      throw new HttpError(401, 'partners.bot_launch.init_data', 'Telegram did not sign this launch for that bot.', { cause });
    }
    const userId = await ctx.get(PARTNER_ACCOUNTS).telegramUser(tenantId, reader.user.id);
    const payload = reader.startParam !== '' ? reader.startParam : (body.startapp ?? '');
    const out = await ctx.get(PARTNER_BOT_ATTRIBUTION).launch(tenantId, body.bot, { tgUserId: reader.user.id, userId, payload });
    return out === null ? answerOf({ outcome: 'none', target: null }) : answerLink(ctx, tenantId, out);
  };
}

function answerOf(answer: BotLaunchAnswer): Response {
  return Response.json(answer, { headers: { 'cache-control': 'no-store' } });
}

/** What the link opens, or null for the main page. */
async function targetOf(ctx: RequestContext, link: LinkRow | null | undefined): Promise<BotLaunchAnswer['target']> {
  if (link == null || !ctx.container.has(LINK_DETAILS)) return null;
  return ctx.get(LINK_DETAILS).target(link);
}

/** Captures the link of a launch on the visitor of the cookie, or gives its target alone when there is nothing to capture. */
async function answerLink(ctx: RequestContext, tenantId: string, launched: LaunchedLink): Promise<Response> {
  if (!launched.capture) {
    const token = parseStartPayload(launched.payload, ctx.get(REFERRAL_LINKS).prefix)?.token ?? '';
    return answerOf({ outcome: 'none', target: await targetOf(ctx, await ctx.get(REFERRAL_LINKS).resolve(tenantId, token)) });
  }
  const visitors = ctx.get(VISITORS);
  const cookie = visitors.ensure(ctx.req);
  const visitor = await visitors.touch(tenantId, cookie.value);
  const { outcome, link } = await ctx.get(REFERRAL_CAPTURE).arrive(tenantId, visitor.id, { kind: 'telegram', startParam: launched.payload });
  const res = answerOf({ outcome, target: await targetOf(ctx, link) });
  if (cookie.setCookie !== undefined) res.headers.append('set-cookie', cookie.setCookie);
  return res;
}

/**
 * The guest route of the Mini App launch through a partner bot, 30 a minute per address. Mount it
 * beside `partnersRoutes` in an app that runs custom bots: `buildHonoApp(app, [..., partnerBotLaunchRoutes()])`.
 */
export function partnerBotLaunchRoutes(opts: BotLaunchOptions = {}): ModuleRouteTable {
  return moduleRoutes('partners', (r) => {
    r.group({ name: 'partners-bot-launch', prefix: '/v1/partners', locales: 'none' }, (g) => {
      g.post('/bot-launch', postBotLaunch(opts), { id: 'partners.bot-launch', rateLimit: '30/min', bodyLimit: '12kb' });
    });
  });
}
