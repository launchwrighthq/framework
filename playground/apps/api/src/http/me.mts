import { sessionActorOf, USERS } from '@launchwrighthq/auth';
import { type Handler, HttpError } from '@launchwrighthq/http';

/** The cookie that `GET /me` sets. A server render of the profile page passes it on to the browser. */
export const SEEN_COOKIE = 'playground_seen';

/**
 * `GET /me` in the `account` group: the display name of the signed-in reader. It also sets
 * `playground_seen=1`, the mark of a reader who opened the profile once.
 */
export const currentReader: Handler = async ({ ctx }) => {
  const actor = sessionActorOf(ctx);
  if (actor === undefined) throw new HttpError(401, 'playground.me.unauthenticated', 'Sign in first');
  const user = await ctx.get(USERS).find(actor.tenantId, actor.userId);
  return Response.json(
    { displayName: user?.displayName ?? null },
    { headers: { 'cache-control': 'no-store', 'set-cookie': `${SEEN_COOKIE}=1; Path=/; Max-Age=31536000; SameSite=Lax; Secure` } },
  );
};
