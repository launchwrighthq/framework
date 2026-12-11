// The policy file of the dev tailnet through the Tailscale API: an access token from an OAuth
// client, then a read, a validation and a write of `/api/v2/tailnet/-/acl`. The tailnet `-` is the
// tailnet of the credential. No message and no error holds the credential or the token.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest } from '@launchwrighthq/kernel/fetch';
import type { PolicyFile } from './tailnet-policy.mts';

export const TAILSCALE_API = 'https://api.tailscale.com';
const TOKEN_PATH = '/api/v2/oauth/token';
const ACL_PATH = '/api/v2/tailnet/-/acl';
const OAUTH_PREFIX = 'tskey-client-';
const AREA = 'tunnel.tailnet.policy';
const SUPPLIER = 'tailscale';
/** The status of a write whose `If-Match` names a policy that changed since the read. */
const PRECONDITION_FAILED = 412;

/** A fetch of text bodies, such as the global `fetch`. Tests pass one that replays recorded HTTP. */
export type PolicyFetch = ProviderFetch<string>;

export const globalPolicyFetch: PolicyFetch = (url, init) => fetch(url, init);

/** The client id of an OAuth client secret `tskey-client-<id>-<rest>`: its third field. */
export function oauthClientId(secret: string): string {
  const fields = secret.split('-');
  return fields.length > 3 ? (fields[2] as string) : '';
}

/** The live policy and its ETag, which a write sends back in `If-Match`. */
export interface LivePolicy {
  policy: PolicyFile;
  etag: string;
}

/** The policy calls with one access token. */
export interface PolicyApi {
  read(): Promise<LivePolicy>;
  /** The message of the API for a policy that is not valid, or undefined for a valid one. */
  validate(policy: PolicyFile): Promise<string | undefined>;
  /** Writes `policy` over the live one of `etag` and gives the new ETag. */
  write(policy: PolicyFile, etag: string): Promise<string>;
}

function readError(what: string): LaunchwrightError {
  return new LaunchwrightError(`${AREA}.read`, `${SUPPLIER}: the API gave no ${what}`, { context: { supplier: SUPPLIER, what } });
}

async function accessToken(fetchFn: PolicyFetch, apiUrl: string, credential: string): Promise<string> {
  if (!credential.startsWith(OAUTH_PREFIX)) return credential;
  const form = new URLSearchParams({ client_id: oauthClientId(credential), client_secret: credential, grant_type: 'client_credentials' });
  const req = { method: 'POST', url: `${apiUrl}${TOKEN_PATH}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() };
  const res = await providerRequest(fetchFn, { area: AREA, supplier: SUPPLIER, req, what: 'the access token request' });
  const token = (res.body as { access_token?: unknown } | null)?.access_token;
  if (typeof token !== 'string' || token === '') throw readError('access token');
  return token;
}

/**
 * The policy calls of the tailnet of `credential`: an OAuth client secret with the scope
 * `policy_file`, or an API access token. Errors are `tunnel.tailnet.policy.<suffix>` of
 * `providerRequest`, and `tunnel.tailnet.policy.changed` for a policy that changed after the read.
 */
export async function policyApi(fetchFn: PolicyFetch, credential: string, apiUrl: string = TAILSCALE_API): Promise<PolicyApi> {
  const headers = { authorization: `Bearer ${await accessToken(fetchFn, apiUrl, credential)}` };
  const call = (what: string, req: { method?: string; path: string; json?: unknown; ifMatch?: string }, allow: readonly number[] = []) =>
    providerRequest(fetchFn, {
      area: AREA,
      supplier: SUPPLIER,
      what,
      allow,
      req: { url: `${apiUrl}${req.path}`, ...(req.method === undefined ? {} : { method: req.method }), headers: { ...headers, ...(req.ifMatch === undefined ? {} : { 'if-match': req.ifMatch }) }, ...(req.json === undefined ? {} : { json: req.json }) },
    });
  return {
    async read() {
      const res = await call('the policy read', { path: ACL_PATH });
      const etag = res.headers.get('etag');
      if (etag === null || etag === '') throw readError('ETag of the policy');
      if (res.body === null || typeof res.body !== 'object' || Array.isArray(res.body)) throw readError('policy');
      return { policy: res.body as PolicyFile, etag };
    },
    async validate(policy) {
      const res = await call('the policy validation', { method: 'POST', path: `${ACL_PATH}/validate`, json: policy });
      const message = (res.body as { message?: unknown } | null)?.message;
      return typeof message === 'string' && message !== '' ? message : undefined;
    },
    async write(policy, etag) {
      const res = await call('the policy write', { method: 'POST', path: ACL_PATH, json: policy, ifMatch: etag }, [PRECONDITION_FAILED]);
      if (res.status === PRECONDITION_FAILED) {
        throw new LaunchwrightError(`${AREA}.changed`, 'The live policy changed after the read. Run the command again to read it anew.', { context: { supplier: SUPPLIER, status: res.status } });
      }
      const next = res.headers.get('etag');
      if (next === null || next === '') throw readError('ETag of the written policy');
      return next;
    },
  };
}
