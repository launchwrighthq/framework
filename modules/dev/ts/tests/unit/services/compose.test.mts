import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { type ComposeRunner, isLoopback, parseDevConfig, pickServices, PortRegistry, portsFile, renderCompose, serviceEnv, Services, wanted } from '../../../src/index.mts';
import { createBuckets, MINIO_IMAGE, MINIO_LOCAL, selectServices } from '../../../src/services/compose.mts';
import { readModuleDev } from '../../../src/services/module-dev.mts';
import { PRIVATE_FILE_MODE } from '../../support/host.mts';
import { MODULES } from '../../support/modules.mts';
import { rejection, SELF_HOST } from '../../support/process.mts';
import { tempDir } from '../../support/project.mts';

// Config and registry values: no test binds these ports.
const REDIS_ALT = 6380;
const RABBITMQ_ALT = 5673;
const POSTGRES = 5432;
const RABBITMQ = 5672;
/** The container port of mailpit SMTP in the echo fixture, which the fake bind check reports taken. */
const SMTP_TAKEN = 1025;
const CLICKHOUSE = { image: 'clickhouse/clickhouse-server:25.8', ports: { http: 8123, native: 9000 } };

/** Module echo of the fixtures, with its dev service mailpit. */
async function echoModule() {
  return [{ module: 'echo', requires: [], dev: (await readModuleDev(join(MODULES, 'echo', 'manifest.toml'))).dev }];
}

function fakeRunner(result = { code: 0, stdout: '', stderr: '' }): { runner: ComposeRunner; calls: Array<{ args: string[]; cwd: string; capture: boolean; follow?: boolean }> } {
  const calls: Array<{ args: string[]; cwd: string; capture: boolean; follow?: boolean }> = [];
  return {
    calls,
    runner: async (args, opts) => {
      calls.push({ args, ...opts });
      return result;
    },
  };
}

describe('pickServices', () => {
  it('picks postgres for a pg db, redis and rabbitmq from the picked drivers, and dev.services', () => {
    const config = { db: { url: 'postgres://x' }, cache: { default: 'redis' }, queue: { driver: 'rabbitmq' } };
    expect(pickServices(config, parseDevConfig({})).map((s) => s.kind)).toEqual(['postgres', 'redis', 'rabbitmq']);
    expect(pickServices({ db: { driver: 'pglite' } }, parseDevConfig({}))).toEqual([]);
    const dev = parseDevConfig({ dev: { services: { redis: { compose: 'cache', port: REDIS_ALT, when: 'REDIS_URL is loopback' } } } });
    expect(pickServices({}, dev)).toEqual([{ kind: 'redis', name: 'cache', image: 'redis:7', port: REDIS_ALT, when: 'REDIS_URL is loopback', migrate: false, optional: false, source: 'dev.services.redis' }]);
  });

  it('picks the built-in redis for a queue on the bullmq driver', () => {
    expect(pickServices({ queue: { default: 'bullmq' } }, parseDevConfig({})).map((s) => [s.kind, s.source])).toEqual([['redis', 'built-in']]);
    expect(pickServices({ queue: { driver: 'bullmq' }, cache: { default: 'redis' } }, parseDevConfig({})).map((s) => s.kind)).toEqual(['redis']);
  });

  it('puts the image services of dev.services after the built-in kinds and the module services last', async () => {
    const dev = parseDevConfig({ dev: { services: { clickhouse: CLICKHOUSE, redis: {} } } });
    const services = pickServices({ db: {} }, dev, await echoModule());
    expect(services.map((s) => [s.name, s.kind, s.source])).toEqual([
      ['postgres', 'postgres', 'built-in'],
      ['redis', 'redis', 'dev.services.redis'],
      ['clickhouse', 'image', 'dev.services.clickhouse'],
      ['mailpit', 'image', 'module echo'],
    ]);
    expect(services[2]?.keys?.ports).toEqual([
      { name: 'http', container: CLICKHOUSE.ports.http, host: CLICKHOUSE.ports.http },
      { name: 'native', container: CLICKHOUSE.ports.native, host: CLICKHOUSE.ports.native },
    ]);
  });

  it('refuses a module service with the name of a dev.services entry', async () => {
    const dev = parseDevConfig({ dev: { services: { mailpit: { image: 'mailpit:old' } } } });
    const modules = await echoModule();
    expect(() => pickServices({}, dev, modules)).toThrow(expect.objectContaining({ code: 'dev.services.clash' }));
  });
});

describe('selectServices', () => {
  const dev = parseDevConfig({ dev: { services: { postgres: { when: 'DATABASE_URL is loopback' }, clickhouse: { ...CLICKHOUSE, optional: true } } } });
  const all = pickServices({}, dev);

  it('starts an optional service only when a name picks it', () => {
    expect(selectServices(all, {}, {}).map((s) => s.name)).toEqual(['postgres']);
    expect(selectServices(all, { with: ['clickhouse'] }, {}).map((s) => s.name)).toEqual(['postgres', 'clickhouse']);
    expect(selectServices(all, { only: ['clickhouse'] }, {}).map((s) => s.name)).toEqual(['postgres', 'clickhouse']);
  });

  it('leaves out a service of --without, of a false when and of --no-services', () => {
    expect(selectServices(all, { without: ['postgres'] }, {})).toEqual([]);
    expect(selectServices(all, {}, { DATABASE_URL: 'postgres://db.example.test/x' })).toEqual([]);
    expect(selectServices(all, { services: false, with: ['clickhouse'] }, {})).toEqual([]);
  });
});

describe('renderCompose', () => {
  it('writes one service per pick on 127.0.0.1, with a volume and a health check', () => {
    const text = renderCompose('shop', pickServices({ db: {}, cache: { default: 'redis' } }, parseDevConfig({})));
    expect(text).toContain('name: shop\n');
    expect(text).toContain('  postgres:\n    image: postgres:17\n');
    expect(text).toContain('      POSTGRES_DB: shop\n');
    expect(text).toContain('      - "127.0.0.1:5432:5432"\n');
    expect(text).toContain('      test: ["CMD-SHELL", "pg_isready -U lw"]\n');
    expect(text).toContain('  redis:\n    image: redis:7\n');
    expect(text).toContain('volumes:\n  postgres-data:\n  redis-data:\n');
  });

  it('maps the rabbitmq management port 10000 above the AMQP port', () => {
    const text = renderCompose('p', pickServices({ q: { default: 'rabbitmq' } }, parseDevConfig({ dev: { services: { rabbitmq: { port: RABBITMQ_ALT } } } })));
    expect(text).toContain('"127.0.0.1:5673:5672"');
    expect(text).toContain('"127.0.0.1:15673:15672"');
  });

  it('writes MinIO from dev.services with its S3 port, the console on the next port and a volume', () => {
    const dev = parseDevConfig({ dev: { services: { minio: { when: 'S3_ENDPOINT is loopback' } } } });
    const services = pickServices({ storage: { driver: 's3' } }, dev);
    expect(services.map((s) => [s.kind, s.when])).toEqual([['minio', 'S3_ENDPOINT is loopback']]);
    const text = renderCompose('p', services);
    expect(text).toContain(`  minio:\n    image: ${MINIO_IMAGE}\n`);
    expect(text).toContain(`      MINIO_ROOT_USER: ${MINIO_LOCAL.user}\n      MINIO_ROOT_PASSWORD: ${MINIO_LOCAL.password}\n`);
    expect(text).toContain('"127.0.0.1:9000:9000"');
    expect(text).toContain('"127.0.0.1:9001:9001"');
    expect(text).toContain('      - minio-data:/data\n');
    expect(text).toContain('http://127.0.0.1:9000/minio/health/live');
  });
});

describe('renderCompose with an image service', () => {
  it('writes the ports, the env key names, the volumes and the health check, and no env value', async () => {
    const text = renderCompose('shop', pickServices({}, parseDevConfig({}), await echoModule()));
    expect(text).toContain('  mailpit:\n    image: "axllent/mailpit:v1.27"\n');
    expect(text).toContain('    environment:\n      MP_SMTP_AUTH: "user:${MAIL_PASSWORD}"\n');
    expect(text).toContain('    ports:\n      - "127.0.0.1:1025:1025"\n      - "127.0.0.1:8025:8025"\n');
    expect(text).toContain('    volumes:\n      - mailpit-data:/data\n');
    expect(text).toContain('      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:8025/livez"]\n');
    expect(text).toContain('volumes:\n  mailpit-data:\n');
  });

  it('doubles a dollar sign that is not an env reference', () => {
    const dev = parseDevConfig({ dev: { services: { box: { image: 'box:1', containerEnv: { PRICE: '$5 for {env.USER_NAME}' }, health: { cmd: 'test "$HOME"' } } } } });
    const text = renderCompose('p', pickServices({}, dev));
    expect(text).toContain('      PRICE: "$$5 for ${USER_NAME}"\n');
    expect(text).toContain('["CMD-SHELL", "test \\"$$HOME\\""]');
  });
});

describe('renderCompose with extra keys', () => {
  it('writes the extra keys of a service as they are', () => {
    const dev = parseDevConfig({ dev: { services: { postgres: { extra: { ulimits: { nofile: 65536 }, command: ['postgres', '-c', 'fsync=off'] } } } } });
    const text = renderCompose('p', pickServices({}, dev));
    expect(text).toContain('    ulimits: {"nofile":65536}\n    command: ["postgres","-c","fsync=off"]\n');
  });

  it('refuses an extra key that lw writes itself', () => {
    const dev = parseDevConfig({ dev: { services: { box: { image: 'box:1', ports: { http: 80 }, extra: { ports: ['1:1'] } } } } });
    expect(() => renderCompose('p', pickServices({}, dev))).toThrow(expect.objectContaining({ code: 'dev.services.extra', context: { service: 'box', keys: ['ports'] } }));
  });

  it('refuses an unknown service key and names the closest known key', () => {
    expect(() => parseDevConfig({ dev: { services: { postgres: { shmsize: '1g' } } } })).toThrow(
      expect.objectContaining({ code: 'config.key.unknown', context: expect.objectContaining({ key: 'dev.services.postgres.shmsize', closest: 'dev.services.postgres.shmSize' }) }),
    );
  });
});

describe('configured service keys', () => {
  const dev = parseDevConfig({
    dev: {
      services: {
        postgres: { user: 'acme', password: 'acme-local', database: 'acme_db', volume: 'acme-pg', shmSize: '256m' },
        rabbitmq: { user: 'acme', password: 'acme-local', vhost: 'acme' },
      },
    },
  });
  const services = pickServices({}, dev);

  it('writes the configured user, database, vhost, volume and shared memory into the compose file', () => {
    const text = renderCompose('shop', services);
    expect(text).toContain('    shm_size: 256m\n    environment:\n      POSTGRES_USER: acme\n      POSTGRES_PASSWORD: acme-local\n      POSTGRES_DB: acme_db\n');
    expect(text).toContain('      - acme-pg:/var/lib/postgresql/data\n');
    expect(text).toContain('      test: ["CMD-SHELL", "pg_isready -U acme"]\n');
    expect(text).toContain('      RABBITMQ_DEFAULT_USER: acme\n      RABBITMQ_DEFAULT_PASS: acme-local\n      RABBITMQ_DEFAULT_VHOST: acme\n');
    expect(text).toContain('volumes:\n  acme-pg:\n  rabbitmq-data:\n');
  });

  it('gives the surfaces the service URLs with the configured values', () => {
    expect(serviceEnv('shop', services)).toEqual({
      LW_SERVICE_POSTGRES_URL: `postgresql://acme:acme-local@127.0.0.1:${POSTGRES}/acme_db`,
      LW_SERVICE_RABBITMQ_URL: `amqp://acme:acme-local@127.0.0.1:${RABBITMQ}/acme`,
    });
  });

  it('keeps the default user, password and database without the keys', () => {
    expect(serviceEnv('my-shop', pickServices({ db: {} }, parseDevConfig({})))).toEqual({ LW_SERVICE_POSTGRES_URL: `postgresql://lw:lw@127.0.0.1:${POSTGRES}/my_shop` });
  });

  it('gives MinIO its URL and static storage credentials', () => {
    const [minio] = pickServices({}, parseDevConfig({ dev: { services: { minio: {} } } }));
    expect(serviceEnv('shop', minio ? [minio] : [])).toEqual({
      LW_SERVICE_MINIO_URL: `http://${MINIO_LOCAL.user}:${MINIO_LOCAL.password}@127.0.0.1:${minio?.port}`,
      LW_SERVICE_MINIO_CREDENTIALS: 'static',
    });
  });

  it('gives no service URL for a service of any image', () => {
    expect(serviceEnv('shop', pickServices({}, parseDevConfig({ dev: { services: { clickhouse: CLICKHOUSE } } })))).toEqual({});
  });
});

describe('when', () => {
  it('starts a service only while its key points at this machine', () => {
    const [pg] = pickServices({}, parseDevConfig({ dev: { services: { postgres: { when: 'DATABASE_URL is loopback' } } } }));
    expect(wanted(pg!, { DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/x' })).toBe(true);
    expect(wanted(pg!, { DATABASE_URL: 'postgres://u:p@db.example.test:5432/x' })).toBe(false);
    expect(wanted(pg!, {})).toBe(true);
    expect(isLoopback('localhost')).toBe(true);
    expect(isLoopback('http://[::1]:80')).toBe(true);
    expect(isLoopback('10.0.0.5')).toBe(false);
  });
});

describe('Services', () => {
  async function setup(runner: ComposeRunner, commonDir = '/repo/.git') {
    const root = await tempDir();
    const ports = new PortRegistry(portsFile(join(root, 'config')), { isFree: async () => true, host: SELF_HOST });
    const services = pickServices({ db: {} , cache: { default: 'redis' } }, parseDevConfig({}));
    return { root, ports, s: new Services({ root, commonDir }, 'shop', services, runner, ports) };
  }

  it('up writes .lw/compose.yml, holds the ports and runs docker compose up --wait', async () => {
    const fake = fakeRunner();
    const { root, ports, s } = await setup(fake.runner);
    await s.up();
    expect(await readFile(join(root, '.lw', 'compose.yml'), 'utf8')).toContain('name: shop');
    expect(fake.calls).toEqual([{ args: ['-f', join(root, '.lw', 'compose.yml'), '-p', 'shop', 'up', '-d', '--wait', 'postgres', 'redis'], cwd: root, capture: false }]);
    expect((await ports.list()).map((l) => [l.owner, l.port, l.kind])).toEqual([
      ['/repo/.git#service#postgres', 5432, 'service'],
      ['/repo/.git#service#redis', 6379, 'service'],
    ]);
  });

  it('refuses a service port that another project holds', async () => {
    const fake = fakeRunner();
    const { ports, s } = await setup(fake.runner);
    await ports.claim([{ owner: '/other/.git#service#postgres', port: POSTGRES, strict: true }], 'service');
    const err = await rejection(s.up(['postgres']));
    expect(err.code).toBe('dev.port.taken');
    expect(fake.calls).toEqual([]);
  });

  it('down removes the named services and frees their ports', async () => {
    const fake = fakeRunner();
    const { ports, s } = await setup(fake.runner);
    await s.up();
    await s.down(['redis']);
    expect(fake.calls[1]!.args.slice(4)).toEqual(['rm', '--stop', '--force', 'redis']);
    expect((await ports.list()).map((l) => l.owner)).toEqual(['/repo/.git#service#postgres']);
    await s.down();
    expect(fake.calls[2]!.args.slice(4)).toEqual(['down']);
    expect(await ports.list()).toEqual([]);
  });

  it('status gives the ps output and logs passes --follow', async () => {
    const fake = fakeRunner({ code: 0, stdout: 'NAME STATUS\nshop-postgres-1 running\n', stderr: '' });
    const { s } = await setup(fake.runner);
    expect(await s.status()).toContain('shop-postgres-1 running');
    expect(fake.calls[0]).toMatchObject({ capture: true });
    await s.logs(['postgres'], true);
    expect(fake.calls[1]!.args.slice(4)).toEqual(['logs', '--tail', '200', '--follow', 'postgres']);
  });

  it('asks the runner for a follow run only when logs follows', async () => {
    const fake = fakeRunner();
    const { s } = await setup(fake.runner);
    await s.logs(['postgres'], true);
    await s.logs(['postgres']);
    expect(fake.calls.map((c) => c.follow)).toEqual([true, undefined]);
  });

  it('fails with dev.services.failed and the stderr tail when docker compose fails', async () => {
    const { s } = await setup(fakeRunner({ code: 1, stdout: '', stderr: 'Error: port is already allocated\n' }).runner);
    const err = await rejection(s.up(['redis']));
    expect(err.code).toBe('dev.services.failed');
    expect(err.message).toContain('port is already allocated');
  });

  it('gives each port of an image service a registry port and reads its env keys from a private file', async () => {
    const root = await tempDir();
    const ports = new PortRegistry(portsFile(join(root, 'config')), { isFree: async (p) => p !== SMTP_TAKEN, host: SELF_HOST });
    const seen: Array<{ args: string[]; env: string; mode: number }> = [];
    const runner: ComposeRunner = async (args) => {
      const file = args[1]!;
      seen.push({ args, env: await readFile(file, 'utf8'), mode: (await stat(file)).mode & 0o777 });
      return { code: 0, stdout: '', stderr: '' };
    };
    const services = pickServices({}, parseDevConfig({}), await echoModule());
    const s = new Services({ root, commonDir: '/repo/.git' }, 'shop', services, runner, ports, { MAIL_PASSWORD: 'local-test-pass', OTHER: 'x' });
    await s.up(['mailpit']);
    expect(services[0]?.keys?.ports.map((p) => [p.name, p.host])).toEqual([['smtp', SMTP_TAKEN + 1], ['http', 8025]]);
    expect((await ports.list()).map((l) => [l.owner, l.port])).toEqual([['/repo/.git#service#mailpit.smtp', SMTP_TAKEN + 1], ['/repo/.git#service#mailpit.http', 8025]]);
    expect(seen[0]?.args[0]).toBe('--env-file');
    expect(seen[0]?.args.slice(2)).toEqual(['-f', join(root, '.lw', 'compose.yml'), '-p', 'shop', 'up', '-d', '--wait', 'mailpit']);
    expect([seen[0]?.env, seen[0]?.mode]).toEqual(["MAIL_PASSWORD='local-test-pass'\n", PRIVATE_FILE_MODE]);
    expect(await readFile(join(root, '.lw', 'compose.yml'), 'utf8')).not.toContain('local-test-pass');
    await expect(stat(seen[0]!.args[1]!)).rejects.toThrow();
  });

  it('refuses to start an image service whose env key the env file does not set', async () => {
    const root = await tempDir();
    const fake = fakeRunner();
    const s = new Services({ root, commonDir: '/repo/.git' }, 'shop', pickServices({}, parseDevConfig({}), await echoModule()), fake.runner);
    const err = await rejection(s.up());
    expect([err.code, fake.calls]).toEqual(['dev.services.env', []]);
    expect(err.message).toContain('MAIL_PASSWORD');
  });

  it('refuses an unknown service name', async () => {
    const { s } = await setup(fakeRunner().runner);
    expect(() => s.select(['mysql'])).toThrow(/Unknown service mysql. Services of this project: postgres, redis/);
  });

  it('up creates the buckets of dev.services.minio after the health checks pass', async () => {
    const root = await tempDir();
    const fake = fakeRunner();
    const bucket = fakeS3([200, 409]);
    const dev = parseDevConfig({ dev: { services: { minio: { buckets: ['media', 'exports'] } } } });
    const s = new Services({ root, commonDir: '/repo/.git' }, 'shop', pickServices({}, dev), fake.runner, undefined, {}, { fetch: bucket.fetch, clock: fakeClock(AT) });
    await s.up();
    expect(fake.calls).toHaveLength(1);
    expect(bucket.calls.map((c) => [c.method, c.url])).toEqual([
      ['PUT', 'http://127.0.0.1:9000/media'],
      ['PUT', 'http://127.0.0.1:9000/exports'],
    ]);
  });
});

/** A fixed signing time. */
const AT = '2026-01-02T03:04:05Z';
/** The signature that `SignatureV4` of `@smithy/signature-v4` 5.7.5 gives `PUT /media` on 127.0.0.1:9000 at `AT` with `MINIO_LOCAL`. */
const SDK_SIGNATURE = '526c5406c65b18a38a8c58e07e2a6508b4337bb93e5c8a32103b42c971a43c68';

/** An S3 API that answers each bucket PUT with the next status. A 409 says that the user owns the bucket. */
function fakeS3(statuses: number[], body409 = '<Error><Code>BucketAlreadyOwnedByYou</Code></Error>') {
  const calls: Array<{ method: string; url: string; headers: Record<string, string> }> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    calls.push({ method: String(init?.method), url: String(input), headers: init?.headers as Record<string, string> });
    const status = statuses[calls.length - 1] ?? 500;
    return new Response(status === 409 ? body409 : status === 200 ? '' : '<Error><Code>AccessDenied</Code></Error>', { status });
  };
  return { calls, fetch };
}

describe('dev.services.minio.buckets', () => {
  it('takes bucket names on minio and refuses the key on another kind and a bad name', () => {
    expect(pickServices({}, parseDevConfig({ dev: { services: { minio: { buckets: ['media.v2'] } } } }))[0]?.buckets).toEqual(['media.v2']);
    expect(() => parseDevConfig({ dev: { services: { redis: { buckets: ['media'] } } } })).toThrow(/minio kind only/);
    expect(() => parseDevConfig({ dev: { services: { minio: { buckets: ['Media'] } } } })).toThrow(/S3 bucket name/);
  });
});

describe('createBuckets', () => {
  it('sends one SigV4 PUT per bucket with the user of the URL', async () => {
    const s3 = fakeS3([200]);
    await createBuckets(`http://${MINIO_LOCAL.user}:${MINIO_LOCAL.password}@127.0.0.1:9000`, ['media'], { fetch: s3.fetch, clock: fakeClock(AT) });
    const [call] = s3.calls;
    expect(call?.headers).toEqual({
      'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      'x-amz-date': '20260102T030405Z',
      authorization: `AWS4-HMAC-SHA256 Credential=${MINIO_LOCAL.user}/20260102/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${SDK_SIGNATURE}`,
    });
  });

  it('counts a bucket that the user owns as created', async () => {
    const s3 = fakeS3([409]);
    await createBuckets('http://u:p@127.0.0.1:9000', ['media'], { fetch: s3.fetch, clock: fakeClock(AT) });
    expect(s3.calls).toHaveLength(1);
  });

  it('throws dev.services.bucket for a refused PUT and for an S3 API that does not answer', async () => {
    const refused = await rejection(createBuckets('http://u:p@127.0.0.1:9000', ['media'], { fetch: fakeS3([403]).fetch, clock: fakeClock(AT) }));
    expect([refused.code, refused.message]).toEqual(['dev.services.bucket', expect.stringContaining('HTTP 403')]);
    const other = await rejection(createBuckets('http://u:p@127.0.0.1:9000', ['media'], { fetch: fakeS3([409], '<Error><Code>OperationAborted</Code></Error>').fetch, clock: fakeClock(AT) }));
    expect(other.code).toBe('dev.services.bucket');
    const down: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    expect((await rejection(createBuckets('http://u:p@127.0.0.1:9000', ['media'], { fetch: down, clock: fakeClock(AT) }))).code).toBe('dev.services.bucket');
  });
});
