// `GET /go/:token` and `GET /go/:token/:face`: the hop of a link domain. The edge sends each request
// of a link domain to the app, and the hop answers 302 to the face of the link: the web app, the
// Mini App (`app`) or the bot chat (`chat`). The address is built from the link, so it never repeats
// the request.
import { AUTH, requestTenant } from '@launchwrighthq/auth';
import { DB } from '@launchwrighthq/db';
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { HOP_FACES } from '../services/links-addresses.mts';
import { type HopFace, hopLink, hopTarget } from '../services/links-hop.mts';
import { shareOptionsOf } from '../services/share-options.mts';

const TOKEN = /^[A-Za-z0-9_-]{1,64}$/;

const unknown = (): never => {
  throw new HttpError(404, 'partners.link.unknown', 'No such link.');
};

/** The hostname of the app, from `auth.baseUrl`. */
function appHostOf(ctx: RequestContext): string | null {
  const base = ctx.get(AUTH).config.baseUrl;
  return base !== undefined && URL.canParse(base) ? new URL(base).host : null;
}

function faceOf(raw: string | undefined): HopFace {
  if (raw === undefined) return 'web';
  const face = Object.entries(HOP_FACES).find(([, path]) => path === raw)?.[0];
  return face === undefined ? unknown() : (face as HopFace);
}

export async function getLinkHop({ ctx }: HandlerArgs): Promise<Response> {
  const token = ctx.params.token ?? '';
  if (!TOKEN.test(token)) unknown();
  const face = faceOf(ctx.params.face);
  const link = await hopLink(ctx.get(DB), { host: ctx.host ?? ctx.url.host, appHost: appHostOf(ctx), tenantId: requestTenant(ctx) ?? null, token });
  const location = link === null ? null : hopTarget(link, face, ctx.url.searchParams, shareOptionsOf(ctx.container));
  if (location === null) return unknown();
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
}
