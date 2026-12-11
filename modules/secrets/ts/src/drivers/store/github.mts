import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type ProviderResponse, providerRequest } from '@launchwrighthq/kernel/fetch';
import { blake2b } from 'blakejs';
import nacl from 'tweetnacl';
import { STORE_SPEC_VERSION, type SecretsDriver } from './contract.mts';

export const githubConfig = z.strictObject({
  /** The repository owner and name. */
  owner: z.string().min(1),
  repo: z.string().min(1),
  /** The Actions environment. Without it, the driver writes repository secrets. */
  environment: z.string().min(1).optional(),
  /** A token with write access to the Actions secrets of the repository. Sent as a bearer token. */
  token: z.string().min(1),
  apiUrl: z.url().default('https://api.github.com'),
});

/** The part of `fetch` that the driver uses. Tests pass a recorded or in-memory fetch. */
export type GithubFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: 'manual' }) => Promise<Response>;

/** The 4xx and 5xx statuses. `providerRequest` returns them, and `call` gives the body in its error. */
const REFUSALS: readonly number[] = Array.from({ length: 200 }, (_, i) => 400 + i);

/** The secret name rule of GitHub: letters, digits and `_`, not a leading digit, not `GITHUB_`. */
const SECRET_NAME = /^(?!GITHUB_)[A-Z_][A-Z0-9_]*$/i;

/**
 * A libsodium sealed box (`crypto_box_seal`) of `value` for the X25519 public key `publicKey`
 * (base64): an ephemeral key pair, the nonce BLAKE2b-24(ephemeral public key | public key), and
 * XSalsa20-Poly1305. The output is base64(ephemeral public key | box), the form that GitHub opens.
 */
export function sealForGithub(publicKey: string, value: string): string {
  const recipient = Buffer.from(publicKey, 'base64');
  if (recipient.length !== nacl.box.publicKeyLength) {
    throw new LaunchwrightError('secrets.github.key', `the repository public key must be ${nacl.box.publicKeyLength} bytes, it is ${recipient.length}`);
  }
  const ephemeral = nacl.box.keyPair();
  const nonce = blake2b(Buffer.concat([ephemeral.publicKey, recipient]), undefined, nacl.box.nonceLength);
  const box = nacl.box(Buffer.from(value, 'utf8'), nonce, recipient, ephemeral.secretKey);
  return Buffer.concat([ephemeral.publicKey, box]).toString('base64');
}

/**
 * GitHub Actions secrets of one repository or one environment, through the REST API. GitHub never
 * returns a secret value, so the store has the capability `writeOnly`: `get` returns undefined
 * for every key, `set` encrypts the value with the public key of the repository or environment,
 * and `list` returns the secret names. `lw env push --store github` sends every key.
 */
export class GithubSecretsDriver extends BaseDriver implements SecretsDriver {
  private readonly c: z.infer<typeof githubConfig>;
  private readonly fetchFn: GithubFetch;
  private publicKey: Promise<{ key_id: string; key: string }> | undefined;

  constructor(cfg: Record<string, unknown>, opts: { fetch?: GithubFetch } = {}) {
    super('github', STORE_SPEC_VERSION, ['write', 'list', 'writeOnly']);
    this.c = githubConfig.parse(cfg);
    this.c.apiUrl = this.c.apiUrl.replace(/\/$/, '');
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
  }

  /** GitHub never returns a secret value: always undefined. */
  async get(_key: string): Promise<string | undefined> {
    return undefined;
  }

  async set(key: string, value: string): Promise<void> {
    if (!SECRET_NAME.test(key)) throw new LaunchwrightError('secrets.github.name', `${key} is not a GitHub secret name`, { context: { key } });
    const pk = await this.repositoryKey();
    const body = JSON.stringify({ encrypted_value: sealForGithub(pk.key, value), key_id: pk.key_id });
    await this.call('PUT', `${this.base()}/secrets/${encodeURIComponent(key)}`, key, body);
  }

  async list(prefix: string): Promise<string[]> {
    const names: string[] = [];
    for (let page = 1; ; page++) {
      const data = (await this.call('GET', `${this.base()}/secrets?per_page=100&page=${page}`)) as { total_count?: number; secrets?: Array<{ name: string }> } | null;
      const batch = data?.secrets ?? [];
      names.push(...batch.map((s) => s.name));
      if (batch.length < 100 || names.length >= (data?.total_count ?? 0)) break;
    }
    return names.filter((n) => n.startsWith(prefix)).sort();
  }

  private base(): string {
    const repo = `${this.c.apiUrl}/repos/${encodeURIComponent(this.c.owner)}/${encodeURIComponent(this.c.repo)}`;
    return this.c.environment === undefined ? `${repo}/actions` : `${repo}/environments/${encodeURIComponent(this.c.environment)}`;
  }

  private repositoryKey(): Promise<{ key_id: string; key: string }> {
    if (this.publicKey === undefined) {
      const read = (async () => {
        return (await this.call('GET', `${this.base()}/secrets/public-key`)) as { key_id: string; key: string };
      })();
      this.publicKey = read;
      // A failed read is not cached: the next set() reads the key again. The caller gets the error.
      read.catch(() => {
        if (this.publicKey === read) this.publicKey = undefined;
      });
    }
    return this.publicKey;
  }

  /** Sends one request through the kernel provider client and gives the parsed JSON body. */
  private async call(method: string, url: string, key?: string, body?: string): Promise<unknown> {
    const where = `${method} ${new URL(url).pathname}`;
    const keyContext = key ? { key } : {};
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.c.token}`,
      'x-github-api-version': '2022-11-28',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    };
    let res: ProviderResponse;
    try {
      res = await providerRequest(this.fetchFn, {
        area: 'secrets.github',
        supplier: 'github',
        req: { method, url, headers, ...(body !== undefined ? { body } : {}) },
        accept: 'application/vnd.github+json',
        allow: REFUSALS,
        expect: 'text',
      });
    } catch (cause) {
      throw noAnswer(cause, where, keyContext);
    }
    const text = res.body as string;
    if (res.status >= 400) {
      throw new LaunchwrightError('secrets.github.request', `github: ${where} answered ${res.status}`, {
        context: { status: res.status, ...keyContext },
      });
    }
    if (text === '') return null;
    try {
      return JSON.parse(text) as unknown;
    } catch (cause) {
      throw new LaunchwrightError('secrets.github.request', `github: ${where} answered ${res.status} with a body that is not JSON`, {
        cause,
        context: { status: res.status, ...keyContext },
      });
    }
  }
}

/** The error of a call with no answer, or with a redirect. A redirect is never followed, so the token goes to no other host. */
function noAnswer(cause: unknown, where: string, keyContext: { key?: string }): unknown {
  if (!(cause instanceof LaunchwrightError)) return cause;
  if (cause.code === 'secrets.github.redirect') {
    const status = cause.context.status;
    return new LaunchwrightError('secrets.github.redirect', `github: ${where} answered a redirect ${String(status)}, which is not followed`, {
      cause,
      context: { status, ...keyContext },
    });
  }
  return new LaunchwrightError('secrets.github.request', `github: ${where} failed`, { cause, context: keyContext });
}
