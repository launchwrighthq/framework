// A local HTTP server that answers like AWS Secrets Manager, AWS SSM (JSON 1.1 protocol), EC2
// IMDSv2, the ECS credential endpoint and the Infisical REST API. The response shapes follow
// recorded responses of each service. No test calls a live service or needs a credential.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { safeEqual } from '@launchwrighthq/kernel';

export interface RecordedRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** The fixture role credentials that IMDS and the ECS endpoint hand out. */
export const ROLE_CREDENTIALS = {
  AccessKeyId: 'ASIAFIXTUREROLE00001',
  SecretAccessKey: 'fixture-role-secret-access-key',
  Token: 'fixture-role-session-token',
};
export const STATIC_CREDENTIALS = { accessKeyId: 'AKIDFIXTURESTATIC001', secretAccessKey: 'fixture-static-secret' };
export const IMDS_TOKEN = 'fixture-imds-session-token';
export const IMDS_ROLE = 'fixture-instance-role';
export const IMDS_REGION = 'eu-central-1';
export const ECS_RELATIVE_URI = '/v2/credentials/fixture-task';
export const ECS_AUTH_TOKEN = 'fixture-ecs-auth-token';
export const INFISICAL_ACCESS_TOKEN = 'fixture-infisical-access-token';
export const INFISICAL = {
  clientId: 'fixture-client-id',
  clientSecret: 'fixture-client-secret',
  projectId: 'fixture-project',
  environment: 'prod',
  secretPath: '/',
};

/** The page size of list calls, small so that the drivers must follow NextToken. */
const PAGE = 2;

export class StubCloud {
  readonly values = new Map<string, string>();
  readonly requests: RecordedRequest[] = [];
  /** When set, AWS calls fail with this error name and HTTP 400. */
  awsFailure: string | undefined;
  /** When set, the ECS endpoint requires this Authorization header. */
  ecsAuthToken: string | undefined;
  /** The Infisical login expiry in seconds. */
  infisicalExpiresIn = 7200;
  /** When set, each Infisical secrets call with a valid token answers 302 to this origin. */
  infisicalRedirect: string | undefined;
  private server: Server | undefined;
  url = '';

  async start(): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve, reject) => this.server?.close((err) => (err ? reject(err) : resolve())));
  }

  /** Sets the stored values and clears the recorded requests. */
  reset(values: Readonly<Record<string, string>>, opts: { prefix?: string } = {}): void {
    this.values.clear();
    for (const [k, v] of Object.entries(values)) this.values.set((opts.prefix ?? '') + k, v);
    this.requests.length = 0;
    this.awsFailure = undefined;
    this.infisicalRedirect = undefined;
  }

  /** The requests whose path starts with `path`, or whose AWS target ends with `path`. */
  calls(path: string): RecordedRequest[] {
    return this.requests.filter((r) => r.path.startsWith(path) || String(r.headers['x-amz-target'] ?? '').endsWith(path));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const rec: RecordedRequest = { method: req.method ?? 'GET', path: req.url ?? '/', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
    this.requests.push(rec);
    const target = req.headers['x-amz-target'];
    if (typeof target === 'string') return this.aws(target, rec, res);
    if (rec.path.startsWith('/latest/')) return this.imds(rec, res);
    if (rec.path.startsWith('/v2/credentials/')) return this.ecs(rec, res);
    if (rec.path.startsWith('/api/')) return this.infisical(rec, res);
    send(res, 404, 'text/plain', 'not found');
  }

  // AWS JSON 1.1 protocol: POST / with X-Amz-Target and a JSON body.
  private aws(target: string, rec: RecordedRequest, res: ServerResponse): void {
    const [service, op] = target.split('.') as [string, string];
    const ns = service === 'AmazonSSM' ? 'com.amazonaws.ssm' : 'com.amazonaws.secretsmanager';
    const error = (name: string, message: string): void => {
      res.setHeader('x-amzn-errortype', `${name}:http://internal.amazon.com/coral/${ns}/`);
      send(res, 400, 'application/x-amz-json-1.1', JSON.stringify({ __type: `${ns}#${name}`, message }));
    };
    const ok = (body: object): void => send(res, 200, 'application/x-amz-json-1.1', JSON.stringify(body));
    if (this.awsFailure) return error(this.awsFailure, 'The request failed.');
    const input = JSON.parse(rec.body || '{}') as Record<string, any>;
    const arn = (name: string): string => `arn:aws:secretsmanager:${IMDS_REGION}:000000000000:secret:${name}-AbCdEf`;
    const page = (names: string[]): { items: string[]; next?: string } => {
      const start = Number(input.NextToken ?? 0);
      const items = names.slice(start, start + PAGE);
      return start + PAGE < names.length ? { items, next: String(start + PAGE) } : { items };
    };

    switch (`${service}.${op}`) {
      case 'secretsmanager.GetSecretValue': {
        const v = this.values.get(input.SecretId);
        if (v === undefined) return error('ResourceNotFoundException', "Secrets Manager can't find the specified secret.");
        return ok({ ARN: arn(input.SecretId), Name: input.SecretId, SecretString: v, VersionId: 'v-1', VersionStages: ['AWSCURRENT'], CreatedDate: 1.7e9 });
      }
      case 'secretsmanager.PutSecretValue': {
        if (!this.values.has(input.SecretId)) return error('ResourceNotFoundException', "Secrets Manager can't find the specified secret.");
        this.values.set(input.SecretId, input.SecretString);
        return ok({ ARN: arn(input.SecretId), Name: input.SecretId, VersionId: 'v-2', VersionStages: ['AWSCURRENT'] });
      }
      case 'secretsmanager.CreateSecret': {
        if (this.values.has(input.Name)) return error('ResourceExistsException', 'The secret already exists.');
        this.values.set(input.Name, input.SecretString);
        return ok({ ARN: arn(input.Name), Name: input.Name, VersionId: 'v-1' });
      }
      case 'secretsmanager.ListSecrets': {
        const prefix: string = input.Filters?.find((f: any) => f.Key === 'name')?.Values?.[0] ?? '';
        const { items, next } = page([...this.values.keys()].filter((k) => k.startsWith(prefix)).sort());
        return ok({ SecretList: items.map((n) => ({ ARN: arn(n), Name: n, LastChangedDate: 1.7e9 })), ...(next ? { NextToken: next } : {}) });
      }
      case 'AmazonSSM.GetParameter': {
        const v = this.values.get(input.Name);
        if (v === undefined) return error('ParameterNotFound', '');
        return ok({ Parameter: { Name: input.Name, Type: 'SecureString', Value: v, Version: 1, DataType: 'text', ARN: `arn:aws:ssm:${IMDS_REGION}:000000000000:parameter${input.Name}` } });
      }
      case 'AmazonSSM.PutParameter': {
        if (input.Type !== 'SecureString' || input.Overwrite !== true) return error('ValidationException', 'expected SecureString with Overwrite');
        this.values.set(input.Name, input.Value);
        return ok({ Version: 2, Tier: 'Standard' });
      }
      case 'AmazonSSM.DescribeParameters': {
        const prefix: string = input.ParameterFilters?.find((f: any) => f.Key === 'Name' && f.Option === 'BeginsWith')?.Values?.[0] ?? '';
        const { items, next } = page([...this.values.keys()].filter((k) => k.startsWith(prefix)).sort());
        return ok({ Parameters: items.map((n) => ({ Name: n, Type: 'SecureString', Version: 1, Tier: 'Standard' })), ...(next ? { NextToken: next } : {}) });
      }
      default:
        return error('UnknownOperationException', `unknown operation ${target}`);
    }
  }

  private credentials(): Record<string, string> {
    return { ...ROLE_CREDENTIALS, Expiration: new Date(Date.now() + 6 * 3600_000).toISOString() };
  }

  // EC2 IMDSv2: a session token first, then each GET with that token.
  private imds(rec: RecordedRequest, res: ServerResponse): void {
    if (rec.path === '/latest/api/token') {
      if (rec.method !== 'PUT' || !rec.headers['x-aws-ec2-metadata-token-ttl-seconds']) return send(res, 400, 'text/plain', '');
      return send(res, 200, 'text/plain', IMDS_TOKEN);
    }
    if (!safeEqual(String(rec.headers['x-aws-ec2-metadata-token'] ?? ''), IMDS_TOKEN)) return send(res, 401, 'text/plain', '');
    const base = '/latest/meta-data/iam/security-credentials/';
    if (rec.path === base) return send(res, 200, 'text/plain', IMDS_ROLE);
    if (rec.path === base + IMDS_ROLE) {
      return send(res, 200, 'text/plain', JSON.stringify({ Code: 'Success', LastUpdated: new Date().toISOString(), Type: 'AWS-HMAC', ...this.credentials() }, null, 2));
    }
    if (rec.path === '/latest/meta-data/placement/region') return send(res, 200, 'text/plain', IMDS_REGION);
    send(res, 404, 'text/plain', '');
  }

  private ecs(rec: RecordedRequest, res: ServerResponse): void {
    if (this.ecsAuthToken && !safeEqual(String(rec.headers.authorization ?? ''), this.ecsAuthToken)) return send(res, 401, 'application/json', '{}');
    if (rec.path !== ECS_RELATIVE_URI) return send(res, 404, 'application/json', '{}');
    send(res, 200, 'application/json', JSON.stringify({ RoleArn: 'arn:aws:iam::000000000000:role/fixture-task-role', ...this.credentials() }));
  }

  // Infisical: Universal Auth login, then the v3 raw secrets API with a bearer token.
  private infisical(rec: RecordedRequest, res: ServerResponse): void {
    const json = (status: number, body: object): void => send(res, status, 'application/json; charset=utf-8', JSON.stringify(body));
    const url = new URL(rec.path, 'http://stub');
    if (url.pathname === '/api/v1/auth/universal-auth/login' && rec.method === 'POST') {
      const body = JSON.parse(rec.body) as { clientId?: string; clientSecret?: string };
      if (body.clientId !== INFISICAL.clientId || body.clientSecret !== INFISICAL.clientSecret) {
        return json(401, { statusCode: 401, message: 'Invalid credentials', error: 'UnauthorizedError' });
      }
      return json(200, { accessToken: INFISICAL_ACCESS_TOKEN, expiresIn: this.infisicalExpiresIn, accessTokenMaxTTL: 2592000, tokenType: 'Bearer' });
    }
    if (rec.headers.authorization !== `Bearer ${INFISICAL_ACCESS_TOKEN}`) return json(401, { statusCode: 401, message: 'Token missing', error: 'UnauthorizedError' });
    if (this.infisicalRedirect !== undefined) {
      res.writeHead(302, { location: `${this.infisicalRedirect}${rec.path}` }).end();
      return;
    }
    const raw = '/api/v3/secrets/raw';
    const scope = rec.method === 'GET' ? Object.fromEntries(url.searchParams) : (JSON.parse(rec.body) as Record<string, string>);
    if (scope.workspaceId !== INFISICAL.projectId || scope.environment !== INFISICAL.environment || scope.secretPath !== INFISICAL.secretPath) {
      return json(400, { statusCode: 400, message: 'Bad scope', error: 'BadRequestError' });
    }
    const secret = (key: string, value: string): object => ({
      id: `id-${key}`, _id: `id-${key}`, workspace: INFISICAL.projectId, environment: INFISICAL.environment, version: 1,
      type: 'shared', secretKey: key, secretValue: value, secretComment: '', secretPath: INFISICAL.secretPath,
    });
    if (url.pathname === raw && rec.method === 'GET') {
      return json(200, { secrets: [...this.values].map(([k, v]) => secret(k, v)), imports: [] });
    }
    if (url.pathname.startsWith(`${raw}/`)) {
      const key = decodeURIComponent(url.pathname.slice(raw.length + 1));
      const notFound = (): void => json(404, { statusCode: 404, message: `Secret with name '${key}' not found`, error: 'NotFound' });
      if (rec.method === 'GET') {
        const v = this.values.get(key);
        return v === undefined ? notFound() : json(200, { secret: secret(key, v) });
      }
      const value = (scope as { secretValue?: string }).secretValue ?? '';
      if (rec.method === 'PATCH') {
        if (!this.values.has(key)) return notFound();
        this.values.set(key, value);
        return json(200, { secret: secret(key, value) });
      }
      if (rec.method === 'POST') {
        if (this.values.has(key)) return json(400, { statusCode: 400, message: 'Secret already exist', error: 'BadRequestError' });
        this.values.set(key, value);
        return json(200, { secret: secret(key, value) });
      }
    }
    json(404, { statusCode: 404, message: 'Route not found', error: 'NotFound' });
  }
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) });
  res.end(body);
}
