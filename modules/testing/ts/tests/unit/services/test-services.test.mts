import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { testImageService, testingConfig } from '../../../src/config.mts';
import type { Plan } from '../../../src/services/record.mts';
import { type DevApi, ensureServices, plannedServices } from '../../../src/services/test-services.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

type Runner = NonNullable<Parameters<typeof ensureServices>[2]>['runner'];

async function workspace(): Promise<{ root: string; configDir: string }> {
  const root = await tmpDir();
  const modules: Record<string, string> = {
    db: '[testing]\nservices = ["postgres"]\n',
    cache: '[testing]\nservices = ["redis"]\n',
    queue: '[testing]\nservices = ["postgres", "redis", "rabbitmq"]\n',
    env: '',
    storage: '[testing]\nservices = ["minio"]\n',
  };
  for (const [name, testing] of Object.entries(modules)) {
    await mkdir(join(root, 'modules', name, 'ts'), { recursive: true });
    await writeFile(join(root, 'modules', name, 'module.toml'), `name = "${name}"\n${testing}`);
  }
  await mkdir(join(root, 'apps', 'api'), { recursive: true });
  return { root, configDir: join(root, 'config') };
}

function plan(dirs: string[], tiers: Plan['tiers'] = ['unit', 'integration', 'guards']): Plan {
  return { reason: 'test', full: false, files: [], tiers, packages: dirs.map((dir) => ({ name: dir, dir, languages: ['ts'], why: 'changed' })) };
}

function recorder(): { runner: Runner; calls: string[][] } {
  const calls: string[][] = [];
  const runner: Runner = async (args) => {
    calls.push(args);
    return { code: 0, stdout: '', stderr: '' };
  };
  return { runner, calls };
}

describe('plannedServices', () => {
  it('reads the services of each planned module', async () => {
    const { root } = await workspace();
    expect(plannedServices(plan(['modules/db/ts', 'modules/cache/ts']), root)).toEqual(['postgres', 'redis']);
    expect(plannedServices(plan(['modules/env/ts']), root)).toEqual([]);
  });

  it('gives a project package the services of every module', async () => {
    const { root } = await workspace();
    expect(plannedServices(plan([join(root, 'apps', 'api')]), root)).toEqual(['postgres', 'redis', 'rabbitmq', 'minio']);
  });

  it('reads the services of the installed modules in a project', async () => {
    const root = await tmpDir();
    await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: { '@launchwrighthq/db': '^1.0.0' }, devDependencies: { '@launchwrighthq/cache': '^1.0.0' } }));
    for (const [name, services] of [
      ['db', '["postgres"]'],
      ['cache', '["redis"]'],
    ] as const) {
      const dir = join(root, 'node_modules', '@launchwrighthq', name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'package.json'), `{ "name": "@launchwrighthq/${name}" }`);
      await writeFile(join(dir, 'module.toml'), `name = "${name}"\n[testing]\nservices = ${services}\n`);
    }
    await mkdir(join(root, 'apps', 'api'), { recursive: true });
    expect(plannedServices(plan(['apps/api']), root)).toEqual(['postgres', 'redis']);
  });

  it('starts every service for a project whose module manifests cannot be read', async () => {
    const root = await tmpDir();
    await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: { '@launchwrighthq/db': '^1.0.0' } }));
    await mkdir(join(root, 'apps', 'api'), { recursive: true });
    expect(plannedServices(plan(['apps/api']), root)).toEqual(['postgres', 'redis', 'rabbitmq', 'minio']);
  });

  it('reads minio from the services of a module', async () => {
    const { root } = await workspace();
    expect(plannedServices(plan(['modules/storage/ts']), root)).toEqual(['minio']);
  });

  it('adds the testing.services of the config to a plan with integration tests', async () => {
    const { root } = await workspace();
    expect(plannedServices(plan(['modules/cache/ts']), root, ['minio', 'rabbitmq'])).toEqual(['redis', 'rabbitmq', 'minio']);
    expect(plannedServices(plan(['modules/cache/ts'], ['unit', 'guards']), root, ['minio'])).toEqual([]);
  });
});

describe('ensureServices', () => {
  it('starts the services that the planned modules list', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    const env = await ensureServices(plan(['modules/cache/ts']), root, { runner, configDir, env: {} });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(-1)[0]).toMatch(/^redis-[0-9a-f]{8}$/);
    expect(env.LW_TEST_REDIS_URL).toMatch(/^redis:\/\/127\.0\.0\.1:\d+$/);
    expect(env.LW_TEST_DATABASE_URL).toBeUndefined();
    expect(env.LW_TEST_RUN_ID).toBe(`p${process.pid}`);
    expect(env.LW_TEST_CHECKOUT).toBe(root);
  });

  it('starts a service of testing.services that no planned module lists', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    const env = await ensureServices(plan(['modules/env/ts']), root, { runner, configDir, env: {}, configured: ['redis'] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(-1)[0]).toMatch(/^redis-[0-9a-f]{8}$/);
    expect(env.LW_TEST_REDIS_URL).toMatch(/^redis:\/\/127\.0\.0\.1:\d+$/);
  });

  it('creates the testing.buckets on the Compose MinIO after it starts', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    const created: Array<[string, readonly string[]]> = [];
    const loadDev = async (): Promise<DevApi> => {
      const dev = (await import('@launchwrighthq/dev')) as unknown as DevApi;
      return { ...dev, createBuckets: async (url: string, buckets: readonly string[]) => void created.push([url, buckets]) };
    };
    const env = await ensureServices(plan(['modules/storage/ts']), root, { runner, configDir, loadDev, env: {}, buckets: ['media'] });
    expect(calls).toHaveLength(1);
    expect(created).toEqual([[env.LW_TEST_S3_URL, ['media']]]);
    expect(env.LW_TEST_S3_CREDENTIALS).toBe('static');
  });

  it('starts nothing for a plan without the integration tier', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    expect(await ensureServices(plan(['modules/db/ts'], ['unit', 'guards']), root, { runner, configDir, env: {} })).toEqual({});
    expect(calls).toEqual([]);
  });

  it('starts the services of an integration file outside the planned tiers', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    const failed: Plan = { ...plan(['modules/env/ts'], ['unit', 'guards']), files: ['modules/db/ts/tests/integration/testing/template.test.mts'] };
    const env = await ensureServices(failed, root, { runner, configDir, env: {} });
    expect(calls[0]!.at(-1)).toBe('postgres');
    expect(env.LW_TEST_DATABASE_URL).toMatch(/^postgresql:\/\//);
    expect(env.LW_TEST_REDIS_URL).toBeUndefined();
  });

  it('fails with testing.services when Docker is missing', async () => {
    const { root, configDir } = await workspace();
    const runner: Runner = async () => {
      throw new LaunchwrightError('dev.docker.missing', 'docker is not on PATH.');
    };
    await expect(ensureServices(plan(['modules/db/ts']), root, { runner, configDir, env: {} })).rejects.toMatchObject({
      code: 'testing.services',
      message: expect.stringMatching(/Docker[\s\S]*lw test services up/),
    });
  });

  it('fails with testing.services when a service does not answer in 30 s', async () => {
    const { root, configDir } = await workspace();
    const runner: Runner = async () => ({ code: 1, stdout: '', stderr: 'container lw-test-postgres-1 is unhealthy' });
    await expect(ensureServices(plan(['modules/db/ts']), root, { runner, configDir, env: {} })).rejects.toMatchObject({
      code: 'testing.services',
      message: expect.stringMatching(/30 s[\s\S]*unhealthy[\s\S]*lw test services status/),
    });
  });

  it('passes testing.servicesWaitSeconds to the start and names it in a failure', async () => {
    const { root, configDir } = await workspace();
    const waitSeconds = testingConfig.parse({ servicesWaitSeconds: 75 }).servicesWaitSeconds;
    const calls: string[][] = [];
    const runner: Runner = async (args) => {
      calls.push(args);
      return { code: 1, stdout: '', stderr: 'container lw-test-postgres-1 is unhealthy' };
    };
    await expect(ensureServices(plan(['modules/db/ts']), root, { runner, configDir, env: {}, waitSeconds })).rejects.toMatchObject({
      code: 'testing.services',
      message: expect.stringContaining(`did not start in ${waitSeconds} s`),
    });
    expect(calls[0]!.slice(calls[0]!.indexOf('--wait-timeout'), -1)).toEqual(['--wait-timeout', String(waitSeconds)]);
  });

  it('fails with testing.services when the dev module is not installed', async () => {
    const { root, configDir } = await workspace();
    const missing = Object.assign(new Error("Cannot find package '@launchwrighthq/dev'"), { code: 'ERR_MODULE_NOT_FOUND' });
    const loadDev = async (): Promise<never> => {
      throw missing;
    };
    await expect(ensureServices(plan(['modules/db/ts']), root, { configDir, loadDev, env: {} })).rejects.toMatchObject({
      code: 'testing.services',
      message: expect.stringContaining('lw add dev'),
    });
  });
});

describe('ensureServices on devbox', () => {
  const devboxEnv = { DEVBOX_TOKENS: '8', LW_TEST_DATABASE_URL: 'postgresql+psycopg://wt_ab12:secret@127.0.0.1:5435/wt_ab12' };

  it('uses the devbox Postgres, Redis and broker in a devbox workspace', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    const env = await ensureServices(plan(['modules/queue/ts']), root, { runner, configDir, env: devboxEnv });
    expect(calls).toEqual([]);
    expect(env).toMatchObject({
      LW_TEST_DATABASE_URL: 'postgresql://wt_ab12:secret@127.0.0.1:5435/wt_ab12',
      LW_TEST_REDIS_URL: 'redis://127.0.0.1:6379',
      LW_TEST_RABBITMQ_URL: 'amqp://guest:guest@127.0.0.1:5672',
      LW_TEST_RABBITMQ_API_URL: 'http://guest:guest@127.0.0.1:15672',
      LW_TEST_CHECKOUT: root,
    });
    expect(env.LW_TEST_RUN_ID).toMatch(/^p\d{7,}$/);
  });

  it('uses the workspace Redis in a devbox workspace without Postgres', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    const env = await ensureServices(plan(['modules/cache/ts']), root, { runner, configDir, env: { DEVBOX_TOKENS: '8' } });
    expect(calls).toEqual([]);
    expect(env).toMatchObject({ LW_TEST_REDIS_URL: 'redis://127.0.0.1:6379', LW_TEST_CHECKOUT: root });
    expect(env.LW_TEST_DATABASE_URL).toBeUndefined();
  });

  it('fails with testing.services when a devbox workspace has no Postgres for a plan that needs it', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    await expect(ensureServices(plan(['modules/db/ts']), root, { runner, configDir, env: { DEVBOX_TOKENS: '8' } })).rejects.toMatchObject({
      code: 'testing.services',
      message: expect.stringContaining('name postgres in DEVBOX_SERVICES'),
    });
    expect(calls).toEqual([]);
  });

  it('joins the endpoint and the keys of the devbox MinIO into LW_TEST_S3_URL', async () => {
    const { root, configDir } = await workspace();
    const s3 = { LW_TEST_S3_ENDPOINT: 'http://127.0.0.1:9000', LW_TEST_S3_ACCESS_KEY: '0a1b2c', LW_TEST_S3_SECRET_KEY: '3d4e5f' };
    const { runner, calls } = recorder();
    const env = await ensureServices(plan(['modules/storage/ts']), root, { runner, configDir, env: { DEVBOX_TOKENS: '8', ...s3 } });
    expect(calls).toEqual([]);
    expect(env.LW_TEST_S3_URL).toBe(`http://${s3.LW_TEST_S3_ACCESS_KEY}:${s3.LW_TEST_S3_SECRET_KEY}@127.0.0.1:9000`);
    expect(env.LW_TEST_S3_CREDENTIALS).toBe('static');
  });

  it('creates the testing.buckets on the devbox MinIO', async () => {
    const { root, configDir } = await workspace();
    const s3 = { LW_TEST_S3_ENDPOINT: 'http://127.0.0.1:9000', LW_TEST_S3_ACCESS_KEY: '0a1b2c', LW_TEST_S3_SECRET_KEY: '3d4e5f' };
    const created: Array<[string, readonly string[]]> = [];
    const loadDev = async (): Promise<DevApi> => ({ createBuckets: async (url: string, buckets: readonly string[]) => void created.push([url, buckets]) }) as unknown as DevApi;
    const env = await ensureServices(plan(['modules/storage/ts']), root, { configDir, loadDev, env: { DEVBOX_TOKENS: '8', ...s3 }, buckets: ['media', 'exports'] });
    expect(created).toEqual([[env.LW_TEST_S3_URL, ['media', 'exports']]]);
  });

  it('creates no bucket for a run without MinIO', async () => {
    const { root, configDir } = await workspace();
    const created: string[] = [];
    const loadDev = async (): Promise<DevApi> => ({ createBuckets: async (url: string) => void created.push(url) }) as unknown as DevApi;
    await ensureServices(plan(['modules/cache/ts']), root, { configDir, loadDev, env: { DEVBOX_TOKENS: '8' }, buckets: ['media'] });
    expect(created).toEqual([]);
  });

  it('fails with testing.services when a devbox workspace has no MinIO for a plan that needs it', async () => {
    const { root, configDir } = await workspace();
    await expect(ensureServices(plan(['modules/storage/ts']), root, { runner: recorder().runner, configDir, env: { DEVBOX_TOKENS: '8' } })).rejects.toMatchObject({
      code: 'testing.services',
      message: expect.stringContaining('name minio in DEVBOX_SERVICES'),
    });
  });

  it('starts Compose when DEVBOX_TOKENS is not set', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    const env = await ensureServices(plan(['modules/cache/ts']), root, { runner, configDir, env: { LW_TEST_DATABASE_URL: devboxEnv.LW_TEST_DATABASE_URL } });
    expect(calls).toHaveLength(1);
    expect(env.LW_TEST_REDIS_URL).toMatch(/^redis:\/\/127\.0\.0\.1:\d+$/);
  });

  it('refuses a Postgres older than the minimum a module declares', async () => {
    const { root, configDir } = await workspace();
    await writeFile(join(root, 'modules', 'db', 'module.toml'), 'name = "db"\n[testing]\nservices = ["postgres"]\npostgres = "17"\n');
    await writeFile(join(root, 'modules', 'queue', 'module.toml'), 'name = "queue"\n[testing]\nservices = ["postgres"]\npostgres = "15"\n');
    const opts = { runner: recorder().runner, configDir, env: devboxEnv };
    await expect(ensureServices(plan(['modules/db/ts']), root, { ...opts, serverVersion: async () => 160004 })).rejects.toMatchObject({
      code: 'testing.services',
      message: expect.stringMatching(/module db needs Postgres 17 or later[\s\S]*is 16 \(server_version_num 160004\)/),
    });
    await expect(ensureServices(plan(['modules/db/ts']), root, { ...opts, serverVersion: async () => 170002 })).resolves.toMatchObject({ LW_TEST_RUN_ID: expect.any(String) });
  });

  it('reads no server version when no module declares a minimum', async () => {
    const { root, configDir } = await workspace();
    const asked: string[] = [];
    const serverVersion = async (url: string): Promise<number> => {
      asked.push(url);
      return 90000;
    };
    await ensureServices(plan(['modules/db/ts']), root, { runner: recorder().runner, configDir, env: devboxEnv, serverVersion });
    expect(asked).toEqual([]);
  });
});

describe('ensureServices with a test image', () => {
  const mailpit = testImageService.parse({
    name: 'mailpit',
    image: 'axllent/mailpit:v1.21',
    ports: { smtp: 1025 },
    env: { LW_TEST_SMTP_URL: 'smtp://127.0.0.1:{port.smtp}' },
    health: { cmd: 'wget -qO- http://127.0.0.1:8025/livez' },
  });

  it('starts a custom image of testing.services and gives its env', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    const env = await ensureServices(plan(['modules/env/ts']), root, { runner, configDir, env: {}, configured: ['redis', mailpit] });
    expect(calls.map((c) => c.at(-1))).toEqual([expect.stringMatching(/^redis-[0-9a-f]{8}$/), 'mailpit']);
    expect(calls[1]!.slice(2, 4)).toEqual(['-p', expect.stringMatching(/^lw-test-[0-9a-f]{8}$/)]);
    expect(env.LW_TEST_SMTP_URL).toMatch(/^smtp:\/\/127\.0\.0\.1:\d+$/);
  });

  it('starts no image for a plan without integration tests', async () => {
    const { root, configDir } = await workspace();
    const { runner, calls } = recorder();
    expect(await ensureServices(plan(['modules/env/ts'], ['unit']), root, { runner, configDir, env: {}, configured: [mailpit] })).toEqual({});
    expect(calls).toEqual([]);
  });

  it('refuses a test image in a devbox workspace and names it', async () => {
    const { root, configDir } = await workspace();
    await expect(ensureServices(plan(['modules/env/ts']), root, { runner: recorder().runner, configDir, env: { DEVBOX_TOKENS: '8' }, configured: [mailpit] })).rejects.toMatchObject({
      code: 'testing.services',
      message: expect.stringContaining('mailpit'),
    });
  });
});
