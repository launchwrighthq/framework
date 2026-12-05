// `/v1/unsubscribe/<token>` (RFC 8058). `GET` shows what the link stops and a
// button; a mail scanner that follows the link stops nothing. `POST` stops the type: the one-click
// `List-Unsubscribe-Post` of a mail client, or the button. The signed token is the only check.
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { escapeHtml } from '@launchwrighthq/kernel';
import { readUnsubscribeToken, type UnsubscribeClaim } from '../services/unsubscribe.mts';
import { NOTIFY } from '../tokens.mts';

function claimOf(ctx: RequestContext): UnsubscribeClaim {
  const secret = ctx.get(NOTIFY).settings.unsubscribe.secret;
  const claim = secret === undefined ? null : readUnsubscribeToken(secret, ctx.params.token ?? '');
  if (claim === null || !ctx.get(NOTIFY).catalog.has(claim.type)) throw new HttpError(404, 'notify.unsubscribe.invalid', 'This unsubscribe link is not valid');
  return claim;
}

function wantsHtml(ctx: RequestContext): boolean {
  return (ctx.req.headers.get('accept') ?? '').includes('text/html');
}

function page(title: string, body: string): Response {
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">${body}</body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

/** `GET /v1/unsubscribe/:token`: the type that the link stops. HTML with a confirm button for a browser, else `{ type, done: false }`. */
export function showUnsubscribe({ ctx }: HandlerArgs): Response {
  const claim = claimOf(ctx);
  if (!wantsHtml(ctx)) return Response.json({ type: claim.type, done: false });
  return page(
    'Unsubscribe',
    `<h1>Unsubscribe</h1><p>Stop the notifications of the kind <code>${escapeHtml(claim.type)}</code>?</p><form method="post"><button type="submit">Unsubscribe</button></form>`,
  );
}

/** `POST /v1/unsubscribe/:token`: turns off every channel of the type for the user. A repeat is not an error. */
export async function confirmUnsubscribe({ ctx }: HandlerArgs): Promise<Response> {
  const claim = claimOf(ctx);
  const channels = await ctx.get(NOTIFY).unsubscribe(claim.userId, claim.tenantId, claim.type);
  if (!wantsHtml(ctx)) return Response.json({ type: claim.type, done: true, channels });
  return page('Unsubscribed', `<h1>Unsubscribed</h1><p>You get no more notifications of the kind <code>${escapeHtml(claim.type)}</code>.</p>`);
}
