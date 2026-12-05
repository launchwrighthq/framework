import { BaseDriver, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { isRedirect } from '@launchwrighthq/kernel/fetch';
import { STORE_SPEC_VERSION, type SecretsDriver } from './contract.mts';

/** The default of `refreshMs`. */
const REFRESH_MS = 60_000;

export const infisicalConfig = z.strictObject({
  /** The Infisical instance. */
  siteUrl: z.url().default('https://app.infisical.com'),
  /** A machine identity with Universal Auth. */
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  /** The project (workspace) id. */
  projectId: z.string().min(1),
  /** The environment slug, for example `prod`. */
  environment: z.string().min(1),
  secretPath: z.string().startsWith('/').default('/'),
  timeoutMs: z.number().int().min(1).default(10_000),
  /** The time before the token expires at which the driver logs in again. */
  refreshMs: z.number().int().min(0).default(REFRESH_MS),
});

interface RawSecret {
  secretKey?: string;
  secretValue?: string;
}

/**
 * Infisical, through its REST API with a Universal Auth machine identity. It reads and writes
 * shared secrets of one project, environment and path. It supports `write` and `list`.
 */
export class InfisicalSecretsDriver extends BaseDriver implements SecretsDriver {
  private readonly c: z.infer<typeof infisicalConfig>;
  private token: { value: string; expiresAt: number } | undefined;
  private login: Promise<string> | undefined;

  /** `clock` times the expiry of the login token. */
  constructor(
    cfg: Record<string, unknown>,
    private readonly clock: Clock = systemClock,
  ) {
    super('infisical', STORE_SPEC_VERSION, ['write', 'list']);
    this.c = infisicalConfig.parse(cfg);
    this.c.siteUrl = this.c.siteUrl.replace(/\/$/, '');
  }

  async get(key: string): Promise<string | undefined> {
    const res = await this.request('get', key, 'GET', `/api/v3/secrets/raw/${encodeURIComponent(key)}?${this.scope()}`);
    if (res.status === 404) return undefined;
    await this.ensureOk('get', key, res);
    const body = (await this.json('get', key, res)) as { secret?: RawSecret };
    return body.secret?.secretValue;
  }

  async set(key: string, value: string): Promise<void> {
    const path = `/api/v3/secrets/raw/${encodeURIComponent(key)}`;
    const body = { workspaceId: this.c.projectId, environment: this.c.environment, secretPath: this.c.secretPath, secretValue: value };
    const update = await this.request('set', key, 'PATCH', path, body);
    if (update.status !== 404) {
      await this.ensureOk('set', key, update);
      return;
    }
    await update.body?.cancel();
    const create = await this.request('set', key, 'POST', path, { ...body, type: 'shared' });
    await this.ensureOk('set', key, create);
  }

  async list(prefix: string): Promise<string[]> {
    const res = await this.request('list', prefix, 'GET', `/api/v3/secrets/raw?${this.scope()}`);
    await this.ensureOk('list', prefix, res);
    const body = (await this.json('list', prefix, res)) as { secrets?: RawSecret[] };
    return (body.secrets ?? [])
      .map((s) => s.secretKey)
      .filter((k): k is string => typeof k === 'string' && k.startsWith(prefix))
      .sort();
  }

  private scope(): string {
    return new URLSearchParams({
      workspaceId: this.c.projectId,
      environment: this.c.environment,
      secretPath: this.c.secretPath,
    }).toString();
  }

  private fail(op: string, key: string, reason: string, cause?: unknown): LaunchwrightError {
    return new LaunchwrightError(`secrets.infisical.${op}`, `infisical: ${op} of "${key}" failed (${reason})`, {
      ...(cause !== undefined ? { cause } : {}),
      context: { driver: 'infisical', op, secret: key },
    });
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - this.clock.now() > this.c.refreshMs) return this.token.value;
    this.login ??= this.doLogin().finally(() => {
      this.login = undefined;
    });
    return this.login;
  }

  private async doLogin(): Promise<string> {
    let res: Response;
    try {
      res = await fetch(`${this.c.siteUrl}/api/v1/auth/universal-auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: this.c.clientId, clientSecret: this.c.clientSecret }),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.c.timeoutMs),
      });
    } catch (cause) {
      throw this.fail('login', 'universal-auth', 'network error', cause);
    }
    await this.ensureOk('login', 'universal-auth', res);
    const body = (await this.json('login', 'universal-auth', res)) as { accessToken?: string; expiresIn?: number };
    if (!body.accessToken) throw this.fail('login', 'universal-auth', 'the response has no accessToken');
    this.token = { value: body.accessToken, expiresAt: this.clock.now() + (body.expiresIn ?? 0) * 1000 };
    return body.accessToken;
  }

  private async request(op: string, key: string, method: string, path: string, body?: object): Promise<Response> {
    const token = await this.accessToken();
    try {
      return await fetch(`${this.c.siteUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.c.timeoutMs),
      });
    } catch (cause) {
      throw this.fail(op, key, 'network error', cause);
    }
  }

  /**
   * Throws on a status other than 2xx. The message has the status only, never the response body.
   * Every request sends `redirect: 'manual'`, so a 3xx ends here and no credential leaves the site.
   */
  private async ensureOk(op: string, key: string, res: Response): Promise<void> {
    if (res.ok) return;
    await res.body?.cancel();
    if (res.status === 401 || res.status === 403) this.token = undefined;
    throw this.fail(op, key, isRedirect(res) ? `redirect HTTP ${res.status}, not followed` : `HTTP ${res.status}`);
  }

  private async json(op: string, key: string, res: Response): Promise<unknown> {
    try {
      return await res.json();
    } catch (cause) {
      throw this.fail(op, key, 'the response is not JSON', cause);
    }
  }
}
