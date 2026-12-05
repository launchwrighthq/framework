import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from '../../../src/index.mts';
import {
  APP,
  BootError,
  CONFIG,
  createApp,
  EVENTS,
  jsonLogger,
  LOGGER,
  provider,
  type Provider,
  type Stamp,
} from '../../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });

function catchSync(f: () => unknown): unknown {
  try {
    f();
  } catch (err) {
    return err;
  }
  throw new Error('expected a throw');
}

describe('createApp and boot', () => {
  it('binds the core tokens', () => {
    const app = createApp({ providers: [], config: {}, logger: silent });
    expect(app.get(APP)).toBe(app);
    expect(app.get(CONFIG)).toBe(app.config);
    expect(app.get(LOGGER)).toBe(app.log);
    expect(app.get(EVENTS)).toBe(app.events);
  });

  it('registers all providers before it boots any, and boots in requires order', async () => {
    const calls: string[] = [];
    const make = (name: string, requires: string[] = []): Provider =>
      provider({
        name,
        requires,
        register: () => void calls.push(`register:${name}`),
        boot: async () => void calls.push(`boot:${name}`),
      });
    const app = createApp({
      providers: [make('http', ['db', 'kernel']), make('db', ['observe']), make('observe')],
      config: {},
      logger: silent,
    });
    await app.boot();
    const boots = calls.filter((c) => c.startsWith('boot:'));
    expect(boots).toEqual(['boot:observe', 'boot:db', 'boot:http']);
    expect(calls.findIndex((c) => c.startsWith('boot:'))).toBe(3);
  });

  it('throws BootError when a required provider is missing', () => {
    const err = catchSync(() =>
      createApp({
        providers: [provider({ name: 'telegram', requires: ['queue'], register: () => undefined })],
        config: {},
        logger: silent,
      }),
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).message).toContain('telegram');
    expect((err as BootError).message).toContain('queue');
  });

  it('throws BootError on a provider cycle', () => {
    const err = catchSync(() =>
      createApp({
        providers: [
          provider({ name: 'a', requires: ['b'], register: () => undefined }),
          provider({ name: 'b', requires: ['a'], register: () => undefined }),
        ],
        config: {},
        logger: silent,
      }),
    );
    expect(err).toBeInstanceOf(BootError);
  });

  it('throws BootError naming the module, the key and the env file for an invalid config section', () => {
    const mail = provider({
      name: 'mail',
      config: { section: 'mail', schema: z.object({ default: z.string(), from: z.string() }) },
      register: () => undefined,
    });
    const err = catchSync(() =>
      createApp({ providers: [mail], config: { mail: { default: 'log' } }, env: 'local', logger: silent }),
    );
    expect(err).toBeInstanceOf(BootError);
    const e = err as BootError;
    expect(e.message).toContain('mail');
    expect(e.message).toContain('mail.from');
    expect(e.message).toContain('.env.local');
    expect(e.context).toMatchObject({ module: 'mail', key: 'mail.from', envFile: '.env.local' });
  });

  it('gives the parsed section with defaults through config.section()', async () => {
    const mail = provider({
      name: 'mail',
      config: { section: 'mail', schema: z.object({ default: z.string().default('log') }) },
      register: () => undefined,
    });
    const app = createApp({ providers: [mail], config: {}, logger: silent });
    expect(app.config.section<{ default: string }>('mail')).toEqual({ default: 'log' });
  });

  it('wraps a boot failure in BootError that names the module', async () => {
    const app = createApp({
      providers: [
        provider({
          name: 'cache',
          register: () => undefined,
          boot: () => {
            throw new Error('redis refused the connection');
          },
        }),
      ],
      config: {},
      logger: silent,
    });
    await expect(app.boot()).rejects.toThrowError(BootError);
    await expect(app.boot()).rejects.toThrowError(/cache/);
  });

  it('runs shutdown in reverse boot order, then disposes singletons', async () => {
    const calls: string[] = [];
    const make = (name: string, requires: string[] = []) =>
      provider({ name, requires, register: () => undefined, shutdown: () => void calls.push(name) });
    const app = createApp({ providers: [make('b', ['a']), make('a')], config: {}, logger: silent });
    await app.boot();
    await app.shutdown();
    expect(calls).toEqual(['b', 'a']);
  });
});

describe('process role', () => {
  const app = (kernel: Record<string, unknown>) => createApp({ providers: [], config: { kernel }, logger: silent });

  it('runs every part with the default role', () => {
    const a = app({});
    expect(a.role).toBe('all');
    expect([a.runs('web'), a.runs('worker'), a.runs('jobs')]).toEqual([true, true, true]);
  });

  it('runs only the web part with role web', () => {
    const a = app({ role: 'web' });
    expect([a.runs('web'), a.runs('worker'), a.runs('jobs')]).toEqual([true, false, false]);
  });

  it('runs no scheduled job with remoteDb', () => {
    const a = app({ role: 'worker', remoteDb: true });
    expect(a.remoteDb).toBe(true);
    expect([a.runs('web'), a.runs('worker'), a.runs('jobs')]).toEqual([false, true, false]);
  });

  it('refuses a role that is not all, web or worker', () => {
    expect(() => app({ role: 'cron' })).toThrow(expect.objectContaining({ code: 'kernel.config.invalid' }));
  });
});

describe('app.deployed', () => {
  it('is true only for an environment in kernel.deployedEnvs', () => {
    const make = (env: string | undefined) =>
      createApp({ providers: [], config: { kernel: { deployedEnvs: ['production'] } }, logger: silent, ...(env === undefined ? {} : { env }) }).deployed;
    expect([make('production'), make('local'), make(undefined)]).toEqual([true, false, false]);
  });
});

describe('app.bootRule', () => {
  it('fails boot before any provider boots when a rule finds a problem', async () => {
    const booted: string[] = [];
    const app = createApp({
      providers: [
        provider({
          name: 'mail',
          register: (a) => a.bootRule('mail.sender-needs-domain', () => ({ key: 'mail.from', reason: 'needs a domain that tenancy serves' })),
          boot: () => void booted.push('mail'),
        }),
      ],
      config: {},
      env: 'staging',
      logger: silent,
    });
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect(err).toMatchObject({
      code: 'kernel.boot.rule',
      context: { module: 'mail', rule: 'mail.sender-needs-domain', key: 'mail.from', envFile: '.env.staging' },
    });
    expect((err as BootError).message).toBe(
      'Boot failed in module "mail": boot rule "mail.sender-needs-domain" refuses the config: key "mail.from" needs a domain that tenancy serves. Check .env.staging.',
    );
    expect(booted).toEqual([]);
  });

  it('boots when every rule passes and gives the rule the app', async () => {
    const seen: unknown[] = [];
    const app = createApp({
      providers: [provider({ name: 'm', register: (a) => a.bootRule('m.reads-kernel', (x) => void seen.push(x.role)) })],
      config: { kernel: { role: 'worker' } },
      logger: silent,
    });
    await app.boot();
    expect(seen).toEqual(['worker']);
  });

  it('refuses a second rule with the same name', () => {
    const app = createApp({ providers: [], config: {}, logger: silent });
    app.bootRule('one', () => undefined);
    expect(() => app.bootRule('one', () => undefined)).toThrow(expect.objectContaining({ code: 'kernel.boot.rule.duplicate' }));
  });

  it('names the rule and keeps the cause when a check throws', async () => {
    const cause = new Error('cannot read');
    const app = createApp({ providers: [], config: {}, logger: silent });
    app.bootRule('throws', () => {
      throw cause;
    });
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'kernel.boot.rule', context: { rule: 'throws' }, cause });
  });
});

describe('createApp and section stamp', () => {
  const stamp: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07Z' };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives every app the dev stamp when the config has none', () => {
    const app = createApp({ providers: [], config: {}, logger: silent });
    expect(app.config.section<Stamp>('stamp')).toMatchObject({ version: '0.0.0', release: 'dev', commit: null });
  });

  it('validates a given stamp and refuses a bad release', () => {
    expect(createApp({ providers: [], config: { stamp }, logger: silent }).config.section<Stamp>('stamp')).toEqual(stamp);
    const err = catchSync(() => createApp({ providers: [], config: { stamp: { ...stamp, release: 'latest' } }, logger: silent }));
    expect(err).toMatchObject({ code: 'kernel.config.invalid', context: { module: 'kernel', key: 'stamp.release' } });
  });

  it('binds the stamp release on each line of the default logger', () => {
    const lines: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((line) => lines.push(String(line)) > 0);
    createApp({ providers: [], config: { stamp } }).log.child({ job: 1 }).info('ran');
    vi.restoreAllMocks();
    expect(lines.map((l) => JSON.parse(l) as Record<string, unknown>)).toEqual([expect.objectContaining({ msg: 'ran', job: 1, release: '1842-a1b2c3d' })]);
  });
});
