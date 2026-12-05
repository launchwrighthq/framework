import { randomUUID } from 'node:crypto';
import { z } from '@launchwrighthq/kernel';
import { type Area, type FetchLike, readBody, requestJson } from './http.mts';

/** The four keys of a Contabo API login. The status probe and the cost source share them. */
export const contaboAuthConfig = z.strictObject({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  username: z.string().min(1),
  password: z.string().min(1),
  authUrl: z.url().default('https://auth.contabo.com/auth/realms/contabo/protocol/openid-connect/token'),
  url: z.url().default('https://api.contabo.com/v1'),
});
export type ContaboAuthConfig = z.infer<typeof contaboAuthConfig>;

const token = z.object({ access_token: z.string().min(1) });

export const contaboInstance = z.object({
  instanceId: z.number(),
  displayName: z.string().nullish(),
  name: z.string(),
  status: z.string(),
  productId: z.string(),
  createdDate: z.string().nullish(),
  cancelDate: z.string().nullish(),
});
export type ContaboInstance = z.infer<typeof contaboInstance>;

const page = z.object({
  data: z.array(contaboInstance),
  _pagination: z.object({ page: z.number(), totalPages: z.number() }),
});

/**
 * Every VPS on the account, cancelled ones included while Contabo still lists them.
 * It mints a token with the password grant (the only POST), then reads every page of
 * `GET /compute/instances`. Contabo wants a new `x-request-id` (a UUID) on each call.
 */
export async function contaboInstances(fetchFn: FetchLike, area: Area, cfg: ContaboAuthConfig): Promise<ContaboInstance[]> {
  const form = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    username: cfg.username,
    password: cfg.password,
    grant_type: 'password',
  });
  const minted = await requestJson(fetchFn, area, 'contabo', {
    method: 'POST',
    url: cfg.authUrl,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const bearer = readBody(token, minted.body, area, 'contabo', 'token').access_token;
  const out: ContaboInstance[] = [];
  for (let n = 1, pages = 1; n <= pages; n += 1) {
    const { body } = await requestJson(fetchFn, area, 'contabo', {
      url: `${cfg.url}/compute/instances?page=${n}&size=100`,
      headers: { authorization: `Bearer ${bearer}`, 'x-request-id': randomUUID() },
    });
    const parsed = readBody(page, body, area, 'contabo', 'instances');
    out.push(...parsed.data);
    pages = parsed._pagination.totalPages;
  }
  return out;
}
