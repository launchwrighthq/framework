import { DB } from '@launchwrighthq/db';
import type { Handler } from '@launchwrighthq/http';
import { lwSignature, receiveInbound } from '@launchwrighthq/webhooks';

/** The signing secret of the test partner. A fixed test value, never a real secret. */
export const PARTNER_SECRET = 'playground-partner-test-secret-0123456789';

/**
 * `POST /hooks/partner`: an inbound webhook from another Launchwright project. The `webhooks`
 * module checks the signature on the raw body and drops a second delivery of one message id.
 */
export const receivePartner: Handler = async ({ ctx }) => {
  const raw = new Uint8Array(await ctx.req.arrayBuffer());
  const hook = await ctx.get(DB).transaction((tx) => receiveInbound(tx, 'partner', raw, ctx.req.headers, lwSignature(PARTNER_SECRET)));
  return { ok: true, duplicate: hook.duplicate };
};
