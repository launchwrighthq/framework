import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { type ComposeRunner, MINIO_IMAGE, MINIO_LOCAL } from '../../../src/services/compose.mts';
import { portsFile, PortRegistry } from '../../../src/services/ports.mts';
import type { TestImage } from '../../../src/services/test-images.mts';
import { checkoutId, defaultConfigDir, TEST_PROJECT, TestServices } from '../../../src/services/test-services.mts';
import { SELF_HOST } from '../../support/process.mts';

interface Call {
  args: string[];
  cwd: string;
}

function recorder(code = 0): { runner: ComposeRunner; calls: Call[] } {
  const calls: Call[] = [];
  const runner: ComposeRunner = async (args, opts) => {
    calls.push({ args, cwd: opts.cwd });
    return { code, stdout: 'NAME STATUS\n', stderr: code === 0 ? '' : 'container lw-test-postgres-1 is unhealthy' };
  };
  return { runner, calls };
}

async function setup(): Promise<{ configDir: string; checkout: string; other: string }> {
  const root = await mkdtemp(join(tmpdir(), 'lw-'));
  const checkout = join(root, 'repo');
  const other = join(root, 'repo-worktree');
  await mkdir(checkout);
  await mkdir(other);
  return { configDir: join(root, 'config'), checkout, other };
}

const free = async (): Promise<boolean> => true;

describe('TestServices', () => {
  it('renders Postgres 17 with the test server settings', async () => {
    const { configDir, checkout } = await setup();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: free });
    await services.up(['postgres']);
    const text = await readFile(services.file, 'utf8');
    expect(text).toContain(`name: ${TEST_PROJECT}`);
    expect(text).toContain('image: postgres:17');
    for (const setting of ['fsync=off', 'synchronous_commit=off', 'full_page_writes=off', 'max_connections=300']) {
      expect(text).toContain(`"-c", "${setting}"`);
    }
    expect(text).toContain('shm_size: 1g');
    expect(text).toContain('pg_isready -h 127.0.0.1');
  });

  it('runs one Redis 7 without persistence per checkout', async () => {
    const { configDir, checkout } = await setup();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: free });
    await services.up(['redis']);
    const text = await readFile(services.file, 'utf8');
    const id = checkoutId(checkout);
    expect(id).toMatch(/^[0-9a-f]{8}$/);
    expect(text).toContain(`container_name: lw-test-redis-${id}`);
    expect(text).toMatch(/image: redis:7/);
    expect(text).toContain('command: ["redis-server", "--save", "", "--appendonly", "no"]');
  });

  it('starts only the asked services under the lw-test project', async () => {
    const { configDir, checkout } = await setup();
    const { runner, calls } = recorder();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner, isFree: free });
    const env = await services.up(['postgres', 'redis']);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args).toEqual(['-f', services.file, '-p', 'lw-test', 'up', '-d', '--wait', '--wait-timeout', '30', 'postgres', `redis-${checkoutId(checkout)}`]);
    expect(Object.keys(env).sort()).toEqual(['LW_TEST_DATABASE_URL', 'LW_TEST_REDIS_URL']);
    expect(env.LW_TEST_DATABASE_URL).toMatch(/^postgresql:\/\/lw:lw@127\.0\.0\.1:\d+\/lw_test$/);
    expect(env.LW_TEST_REDIS_URL).toMatch(/^redis:\/\/127\.0\.0\.1:\d+$/);
  });

  it('names the RabbitMQ URL and its management API', async () => {
    const { configDir, checkout } = await setup();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: free });
    const env = await services.up(['rabbitmq']);
    expect(env.LW_TEST_RABBITMQ_URL).toMatch(/^amqp:\/\/lw:lw@127\.0\.0\.1:\d+$/);
    expect(env.LW_TEST_RABBITMQ_API_URL).toMatch(/^http:\/\/lw:lw@127\.0\.0\.1:\d+$/);
    expect(await readFile(services.file, 'utf8')).toContain('image: rabbitmq:4-management');
  });

  it('names the S3 URL of MinIO with its root keys and no volume', async () => {
    const { configDir, checkout } = await setup();
    const { runner, calls } = recorder();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner, isFree: free });
    const env = await services.up(['minio']);
    const port = (await services.ports()).minio;
    expect(calls[0]!.args.at(-1)).toBe('minio');
    expect(env).toEqual({ LW_TEST_S3_URL: `http://${MINIO_LOCAL.user}:${MINIO_LOCAL.password}@127.0.0.1:${port}`, LW_TEST_S3_CREDENTIALS: 'static' });
    const text = await readFile(services.file, 'utf8');
    expect(text).toContain(`  minio:\n    image: ${MINIO_IMAGE}\n    command: ["server", "--quiet", "/data"]\n`);
    expect(text).toContain(`      - "127.0.0.1:${port}:9000"\n`);
    expect(text).toContain('/minio/health/live');
    expect(text).toContain('volumes:\n  postgres-data:\n');
    expect(text).not.toContain('minio-data');
  });

  it('assigns each port once per machine', async () => {
    const { configDir, checkout, other } = await setup();
    const first = await new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: free }).ports();
    const again = await new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: async () => false }).ports();
    const second = await new TestServices({ host: SELF_HOST, configDir, checkout: other, runner: recorder().runner, isFree: free }).ports();
    expect(again).toEqual(first);
    expect(second.postgres).toBe(first.postgres);
    expect(second.rabbitmq).toBe(first.rabbitmq);
    expect(second.redis).not.toBe(first.redis);
    const owners = (await new PortRegistry(portsFile(configDir), { holder: { pid: 0, start: null } }).list()).map((l) => l.owner);
    expect(owners).toContain(`lw-test#redis#${checkout}`);
    expect(owners).toContain(`lw-test#redis#${other}`);
  });

  it('skips a port that another process holds on the first claim', async () => {
    const { configDir, checkout } = await setup();
    const held = new Set([56432, 58000]);
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: async (port) => !held.has(port) });
    const ports = await services.ports();
    expect(ports.postgres).toBe(56433);
    expect(ports.redis).toBe(58001);
  });

  it('finds a Redis port for a checkout while 100 ports of its range are held', async () => {
    const { configDir, checkout } = await setup();
    const held = new Set(Array.from({ length: 100 }, (_, i) => 58000 + i));
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: async (port) => !held.has(port) });
    expect((await services.ports()).redis).toBe(58100);
  });

  it('lists every known checkout Redis in the compose file', async () => {
    const { configDir, checkout, other } = await setup();
    await new TestServices({ host: SELF_HOST, configDir, checkout: other, runner: recorder().runner, isFree: free }).up(['redis']);
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: free });
    await services.up(['redis']);
    const text = await readFile(services.file, 'utf8');
    expect(text).toContain(`redis-${checkoutId(checkout)}:`);
    expect(text).toContain(`redis-${checkoutId(other)}:`);
  });

  it('runs one compose call at a time across checkouts and keeps every Redis in the file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw-'));
    const configDir = join(root, 'config');
    const checkouts = await Promise.all(
      ['a', 'b', 'c', 'd'].map(async (name) => {
        await mkdir(join(root, name));
        return join(root, name);
      }),
    );
    let running = 0;
    let most = 0;
    const seen: Array<{ redis: string; text: string }> = [];
    const runner: ComposeRunner = async (args) => {
      running += 1;
      most = Math.max(most, running);
      const file = args[1]!;
      // Give the other ups 300 ms to reach their compose call. With the lock, none of them can.
      await vi.waitFor(
        () => {
          if (running < checkouts.length) throw new Error('the other ups wait');
        },
        { timeout: 300, interval: 10 },
      ).then(
        () => 'all started',
        () => 'alone',
      );
      seen.push({ redis: args.at(-1)!, text: await readFile(file, 'utf8') });
      running -= 1;
      return { code: 0, stdout: '', stderr: '' };
    };
    const all = checkouts.map((checkout) => new TestServices({ host: SELF_HOST, configDir, checkout, runner, isFree: free }));
    await Promise.all(all.map((s) => s.up(['redis'])));
    expect(most).toBe(1);
    for (const call of seen) expect(call.text).toContain(`  ${call.redis}:`);
    const text = await readFile(all[0]!.file, 'utf8');
    for (const checkout of checkouts) expect(text).toContain(`redis-${checkoutId(checkout)}:`);
  });

  it('waits the configured seconds for the health checks', async () => {
    const { configDir, checkout } = await setup();
    const { runner, calls } = recorder();
    const waitSeconds = 45;
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner, isFree: free, waitSeconds });
    await services.up(['postgres']);
    expect(calls[0]!.args).toEqual(['-f', services.file, '-p', 'lw-test', 'up', '-d', '--wait', '--wait-timeout', String(waitSeconds), 'postgres']);
    expect(await readFile(services.file, 'utf8')).toContain(`      retries: ${waitSeconds}\n`);
  });

  it('gives up on the compose lock after the configured lock wait', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw-'));
    const configDir = join(root, 'config');
    await mkdir(join(root, 'a'));
    await mkdir(join(root, 'b'));
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered = false;
    const slow: ComposeRunner = async () => {
      entered = true;
      await held;
      return { code: 0, stdout: '', stderr: '' };
    };
    const first = new TestServices({ host: SELF_HOST, configDir, checkout: join(root, 'a'), runner: slow, isFree: free }).up(['postgres']);
    await vi.waitFor(() => expect(entered).toBe(true));
    const second = new TestServices({ host: SELF_HOST, configDir, checkout: join(root, 'b'), runner: recorder().runner, isFree: free, lockWaitMs: 1 });
    await expect(second.up(['redis'])).rejects.toMatchObject({ code: 'dev.lock.timeout' });
    release();
    await first;
  });

  it('wraps a failed start in dev.services.failed with the compose output', async () => {
    const { configDir, checkout } = await setup();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder(1).runner, isFree: free });
    await expect(services.up(['postgres'])).rejects.toMatchObject({ code: 'dev.services.failed', message: expect.stringContaining('unhealthy') });
  });

  it('stops every lw-test service and keeps the ports on down', async () => {
    const { configDir, checkout } = await setup();
    const { runner, calls } = recorder();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner, isFree: free });
    const before = await services.ports();
    await services.down();
    expect(calls.at(-1)!.args).toEqual(['-f', services.file, '-p', 'lw-test', 'rm', '--stop', '--force', 'postgres', 'rabbitmq', 'minio', `redis-${checkoutId(checkout)}`]);
    expect(await services.ports()).toEqual(before);
  });

  it('removes the Redis and the lease of a removed checkout', async () => {
    const { configDir, checkout, other } = await setup();
    await new TestServices({ host: SELF_HOST, configDir, checkout: other, runner: recorder().runner, isFree: free }).ports();
    const { runner, calls } = recorder();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner, isFree: free });
    await services.ports();
    expect((await services.checkouts()).map((c) => c.root).sort()).toEqual([checkout, other].sort());
    await services.removeCheckout(other);
    expect(calls.at(-1)!.args).toEqual(['-f', services.file, '-p', 'lw-test', 'rm', '--stop', '--force', `redis-${checkoutId(other)}`]);
    expect((await services.checkouts()).map((c) => c.root)).toEqual([checkout]);
  });
});

describe('TestServices with test images', () => {
  const mailpit: TestImage = {
    name: 'mailpit',
    image: 'axllent/mailpit:v1.21',
    ports: { smtp: 1025, api: 8025 },
    env: { LW_TEST_SMTP_URL: 'smtp://127.0.0.1:{port.smtp}', LW_TEST_MAIL_API: 'http://127.0.0.1:{port.api}' },
    containerEnv: { MP_SMTP_AUTH_ACCEPT_ANY: '1' },
    health: 'wget -qO- http://127.0.0.1:8025/livez',
  };

  it('starts a custom image in the project of the checkout and gives its env', async () => {
    const { configDir, checkout } = await setup();
    const { runner, calls } = recorder();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner, isFree: free });
    const env = await services.up([], [mailpit]);
    expect(calls.map((c) => c.args)).toEqual([['-f', services.imageFile, '-p', `lw-test-${checkoutId(checkout)}`, 'up', '-d', '--wait', '--wait-timeout', '30', 'mailpit']]);
    const smtp = Number(new URL(env.LW_TEST_SMTP_URL!).port);
    const api = Number(new URL(env.LW_TEST_MAIL_API!).port);
    expect(smtp).not.toBe(api);
    const text = await readFile(services.imageFile, 'utf8');
    expect(text).toContain(`image: "${mailpit.image}"`);
    expect(text).toContain(`- "127.0.0.1:${smtp}:1025"`);
    expect(text).toContain(`- "127.0.0.1:${api}:8025"`);
    expect(text).toContain('MP_SMTP_AUTH_ACCEPT_ANY: "1"');
  });

  it('keeps the ports of a test image across runs', async () => {
    const { configDir, checkout } = await setup();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner: recorder().runner, isFree: free });
    expect(await services.up([], [mailpit])).toEqual(await services.up([], [mailpit]));
  });

  it('stops the test images of the checkout on down', async () => {
    const { configDir, checkout } = await setup();
    const { runner, calls } = recorder();
    const services = new TestServices({ host: SELF_HOST, configDir, checkout, runner, isFree: free });
    await services.up([], [mailpit]);
    await services.down();
    expect(calls.at(-1)!.args).toEqual(['-f', services.imageFile, '-p', `lw-test-${checkoutId(checkout)}`, 'down']);
  });
});

describe('defaultConfigDir', () => {
  it('takes LW_CONFIG_DIR, then XDG_CONFIG_HOME, then ~/.config on linux and darwin', () => {
    expect(defaultConfigDir({ LW_CONFIG_DIR: '/x', XDG_CONFIG_HOME: '/xdg' }, '/home/u', 'linux')).toBe('/x');
    expect(defaultConfigDir({ XDG_CONFIG_HOME: '/xdg' }, '/home/u', 'darwin')).toBe('/xdg/launchwright');
    expect(defaultConfigDir({}, '/home/u', 'darwin')).toBe('/home/u/.config/launchwright');
  });

  it('puts the state folder under LOCALAPPDATA on win32, else under AppData\\Local of the profile', () => {
    expect(defaultConfigDir({ LOCALAPPDATA: 'D:\\Local' }, 'C:\\Users\\Dev', 'win32')).toBe('D:\\Local\\launchwright');
    expect(defaultConfigDir({}, 'C:\\Users\\Dev', 'win32')).toBe('C:\\Users\\Dev\\AppData\\Local\\launchwright');
    expect(defaultConfigDir({ LW_CONFIG_DIR: 'E:\\lw' }, 'C:\\Users\\Dev', 'win32')).toBe('E:\\lw');
  });
});
