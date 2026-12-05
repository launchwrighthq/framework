import type { HandlerArgs } from '@launchwrighthq/http';
import { DYNAMIC_CONFIG } from '../../tokens.mts';

/**
 * `GET /v1/config/public`: the value in force of each `public: true` key, as `{ values }`, with an
 * ETag. A request whose `If-None-Match` holds the current ETag gets 304 and no body, so a client
 * that polls downloads the values only after a change.
 */
export function publicConfig({ ctx }: HandlerArgs): Response {
  const { values, etag } = ctx.get(DYNAMIC_CONFIG).publicValues();
  const headers = { etag, 'cache-control': 'no-cache' };
  const match = ctx.req.headers.get('if-none-match');
  if (match !== null && match.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag)) return new Response(null, { status: 304, headers });
  return Response.json({ values }, { headers });
}
