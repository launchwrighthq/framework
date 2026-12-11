import { BaseDriver, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type ProviderCall, type ProviderResponse, providerRequest } from '@launchwrighthq/kernel/fetch';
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
    const res = await this.request('get', key, 'GET', `/api/v3/secrets/raw/${encodeURIComponent(key)}?${this.scope()}`, undefined, [404]);
    if (res.status === 404) return undefined;
    return (res.body as { secret?: RawSecret } | null)?.secret?.secretValue;
  }

  async set(key: string, value: string): Promise<void> {
    const path = `/api/v3/secrets/raw/${encodeURIComponent(key)}`;
    const body = { workspaceId: this.c.projectId, environment: this.c.environment, secretPath: this.c.secretPath, secretValue: value };
    const update = await this.request('set', key, 'PATCH', path, body, [404]);
    if (update.status !== 404) return;
    await this.request('set', key, 'POST', path, { ...body, type: 'shared' });
  }

  async list(prefix: string): Promise<string[]> {
    const res = await this.request('list', prefix, 'GET', `/api/v3/secrets/raw?${this.scope()}`);
    return ((res.body as { secrets?: RawSecret[] } | null)?.secrets ?? [])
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
    const credentials = { clientId: this.c.clientId, clientSecret: this.c.clientSecret };
    const res = await this.call('login', 'universal-auth', { method: 'POST', url: `${this.c.siteUrl}/api/v1/auth/universal-auth/login`, json: credentials });
    const body = res.body as { accessToken?: string; expiresIn?: number } | null;
    if (!body?.accessToken) throw this.fail('login', 'universal-auth', 'the response has no accessToken');
    this.token = { value: body.accessToken, expiresAt: this.clock.now() + (body.expiresIn ?? 0) * 1000 };
    return body.accessToken;
  }

  private async request(op: string, key: string, method: string, path: string, body?: object, allow: readonly number[] = []): Promise<ProviderResponse> {
    const token = await this.accessToken();
    const req: ProviderCall = { method, url: `${this.c.siteUrl}${path}`, headers: { authorization: `Bearer ${token}` }, ...(body ? { json: body } : {}) };
    return this.call(op, key, req, allow);
  }

  /**
   * Sends one request through the kernel provider client. It follows no redirect, so no
   * credential leaves the site. Its errors become `secrets.infisical.<op>` with the status only,
   * never the response body. A 401 or 403 drops the token, so the next call logs in again.
   */
  private async call(op: string, key: string, req: ProviderCall, allow: readonly number[] = []): Promise<ProviderResponse> {
    try {
      return await providerRequest(fetch, { area: 'secrets.infisical', supplier: 'infisical', req, allow, timeoutMs: this.c.timeoutMs });
    } catch (cause) {
      if (!(cause instanceof LaunchwrightError)) throw cause;
      const status = cause.context.status;
      if (status === 401 || status === 403) this.token = undefined;
      throw this.fail(op, key, failureReason(cause.code, status), withoutDetail(cause, status));
    }
  }
}

/** The kernel error without its provider message, which quotes the response body. */
function withoutDetail(error: LaunchwrightError, status: unknown): LaunchwrightError {
  if (error.context.detail === undefined) return error;
  const context = { ...error.context };
  delete context.detail;
  return new LaunchwrightError(error.code, `infisical: HTTP ${String(status)}`, { context });
}

/** The reason in the message of a failed call, from the kernel error code and the status. */
function failureReason(code: string, status: unknown): string {
  if (typeof status !== 'number') return 'network error';
  if (code.endsWith('.read')) return 'the response is not JSON';
  if (code.endsWith('.redirect')) return `redirect HTTP ${status}, not followed`;
  return `HTTP ${status}`;
}
