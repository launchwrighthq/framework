// `POST /tg/bots/:botId`: the webhook of each bot. The runtime checks the secret header, dedupes the
// update id, answers at once and runs the update after the answer.
import type { HandlerArgs } from '@launchwrighthq/http';
import { TELEGRAM } from '../tokens.mts';

export async function receiveUpdate({ ctx }: HandlerArgs): Promise<Response> {
  const body = await ctx.req.text();
  const answer = await ctx.get(TELEGRAM).receiveWebhook(ctx.params.botId ?? '', ctx.req.headers.get('x-telegram-bot-api-secret-token'), body);
  const headers = answer.retryAfterSec !== undefined ? { 'retry-after': String(answer.retryAfterSec) } : undefined;
  return Response.json(answer.body, { status: answer.status, ...(headers ? { headers } : {}) });
}
