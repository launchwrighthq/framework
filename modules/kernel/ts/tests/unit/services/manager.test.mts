import { describe, expect, it } from 'vitest';
import { z } from '../../../src/index.mts';
import {
  BaseDriver,
  BootError,
  CONFIG,
  createApp,
  createContainer,
  type Container,
  type DriverFactory,
  jsonLogger,
  LaunchwrightError,
  Manager,
  type ManagerConfig,
  provider,
  token,
} from '../../../src/index.mts';

class Transport extends BaseDriver {
  constructor(
    name: string,
    readonly cfg: Record<string, unknown>,
    caps: string[] = [],
  ) {
    super(name, '1', caps);
  }
}

class KeyedTransport extends Transport {
  constructor(cfg: Record<string, unknown>) {
    const parsed = z.strictObject({ apiKey: z.string() }).parse(cfg);
    super('keyed', parsed, ['templates']);
  }
}

class BucketTransport extends Transport {
  constructor(cfg: Record<string, unknown>) {
    super('s3', z.object({ bucket: z.string(), region: z.string() }).parse(cfg));
  }
}

class MailManager extends Manager<Transport> {
  protected readonly kind = 'mail';
  protected readonly drivers: Record<string, DriverFactory<Transport>> = {
    log: (cfg) => new Transport('log', cfg, ['templates']),
    bare: (cfg) => new Transport('bare', cfg),
    keyed: (cfg) => new KeyedTransport(cfg),
    s3: (cfg) => new BucketTransport(cfg),
  };
}

class StrictMailManager extends MailManager {
  protected override readonly requiredCapabilities = ['templates'];
}

const cfg = (c: Partial<ManagerConfig>): ManagerConfig => ({ default: 'log', drivers: {}, ...c });

describe('Manager', () => {
  it('returns the default driver with its config', () => {
    const m = new MailManager(cfg({ drivers: { log: { level: 'info' } } }), createContainer());
    const d = m.driver();
    expect(d.name).toBe('log');
    expect(d.cfg).toEqual({ level: 'info' });
  });

  it('caches a named driver', () => {
    const m = new MailManager(cfg({}), createContainer());
    expect(m.driver('bare')).toBe(m.driver('bare'));
    expect(m.driver('bare')).not.toBe(m.driver('log'));
  });

  it('throws kernel.driver.unknown for an unknown driver', () => {
    const m = new MailManager(cfg({}), createContainer());
    expect(() => m.driver('postmark')).toThrowError(
      expect.objectContaining({ code: 'kernel.driver.unknown' }),
    );
  });

  it('adds a driver with extend()', () => {
    const m = new MailManager(cfg({ drivers: { postmark: { token: 'x' } } }), createContainer());
    const out = m.extend('postmark', (c) => new Transport('postmark', c));
    expect(out).toBe(m);
    expect(m.driver('postmark').name).toBe('postmark');
    expect(m.driver('postmark').cfg).toEqual({ token: 'x' });
  });

  it('passes the container to the factory', () => {
    const c: Container = createContainer();
    let seen: Container | undefined;
    const m = new MailManager(cfg({ default: 'custom' }), c).extend('custom', (_cfg, container) => {
      seen = container;
      return new Transport('custom', {});
    });
    m.driver();
    expect(seen).toBe(c);
  });

  it('checkDrivers() fails on a missing capability', () => {
    const m = new StrictMailManager(cfg({ drivers: { bare: {} } }), createContainer());
    expect(() => m.checkDrivers()).toThrowError(BootError);
    expect(() => m.checkDrivers()).toThrowError(/templates/);
  });

  it('checkDrivers() passes when every configured driver has the capabilities', () => {
    const m = new StrictMailManager(cfg({ drivers: { log: {} } }), createContainer());
    expect(() => m.checkDrivers()).not.toThrow();
  });

  it('checkDrivers() fails with config.key.unknown that names a driver key the driver lacks', () => {
    const m = new MailManager(cfg({ default: 'keyed', drivers: { keyed: { apiKey: 'k', apiKye: 'k' } } }), createContainer());
    expect(() => m.checkDrivers()).toThrowError(/mail\.drivers\.keyed\.apiKye/);
    expect(() => m.checkDrivers()).toThrowError(expect.objectContaining({ code: 'config.key.unknown' }));
  });

  it('checkDrivers() fails on an unknown default driver', () => {
    const m = new MailManager(cfg({ default: 'nope' }), createContainer());
    expect(() => m.checkDrivers()).toThrowError(LaunchwrightError);
  });

  it('fails at boot with the module, the key and the env file when a driver key is missing', async () => {
    const MAIL = token<MailManager>('mail');
    const mail = provider({
      name: 'mail',
      config: {
        section: 'mail',
        schema: z.object({ default: z.string(), drivers: z.record(z.string(), z.record(z.string(), z.unknown())) }),
      },
      register(app) {
        app.singleton(MAIL, (c) => new MailManager(c.get(CONFIG).section<ManagerConfig>('mail'), c));
      },
      boot(app) {
        app.get(MAIL).checkDrivers();
      },
    });
    const app = createApp({
      providers: [mail],
      config: { mail: { default: 'keyed', drivers: { keyed: {} } } },
      env: 'production',
      logger: jsonLogger({ write: () => undefined }),
    });
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    const e = err as BootError;
    expect(e.message).toContain('mail');
    expect(e.message).toContain('mail.drivers.keyed.apiKey');
    expect(e.message).toContain('.env.production');
  });
});

describe('Manager.build', () => {
  const s3 = () => new MailManager(cfg({ drivers: { s3: { bucket: 'b1', region: 'eu' } } }), createContainer());

  it('merges the overrides into the configured settings and keeps the cached driver', () => {
    const m = s3();
    const built = m.build('s3', { bucket: 'b2' });
    expect(built.cfg).toEqual({ bucket: 'b2', region: 'eu' });
    expect(m.driver('s3').cfg).toEqual({ bucket: 'b1', region: 'eu' });
    expect(m.driver('s3')).not.toBe(built);
  });

  it('returns a new driver on each call', () => {
    const m = s3();
    expect(m.build('s3', { bucket: 'b2' })).not.toBe(m.build('s3', { bucket: 'b2' }));
    expect(m.build('s3')).not.toBe(m.driver('s3'));
  });

  it('builds a driver that extend() adds', () => {
    const m = new MailManager(cfg({ drivers: { postmark: { token: 'x' } } }), createContainer());
    m.extend('postmark', (c) => new Transport('postmark', c));
    expect(m.build('postmark', { token: 'y' }).cfg).toEqual({ token: 'y' });
  });

  it('throws kernel.driver.unknown for an unknown driver', () => {
    expect(() => s3().build('postmark', { token: 'x' })).toThrowError(
      expect.objectContaining({ code: 'kernel.driver.unknown', context: { kind: 'mail', driver: 'postmark' } }),
    );
  });

  it('throws kernel.driver.build with the key when an override fails validation', () => {
    expect(() => s3().build('s3', { bucket: 5 })).toThrowError(
      expect.objectContaining({ code: 'kernel.driver.build', context: expect.objectContaining({ key: 'bucket' }) }),
    );
  });
});

describe('Manager.checkDrivers in a deployed environment', () => {
  const MAIL = token<MailManager>('mail.local');
  const mail = provider({
    name: 'mail',
    config: { section: 'mail', schema: z.object({ default: z.string(), drivers: z.record(z.string(), z.record(z.string(), z.unknown())) }) },
    register(app) {
      app.singleton(MAIL, (c) => new MailManager(c.get(CONFIG).section<ManagerConfig>('mail'), c));
    },
    boot(app) {
      app.get(MAIL).checkDrivers();
    },
  });
  const boot = (env: string, kernel: Record<string, unknown>) =>
    createApp({ providers: [mail], config: { kernel, mail: { default: 'log', drivers: {} } }, env, logger: jsonLogger({ write: () => undefined }) })
      .boot()
      .then(
        () => undefined,
        (e: unknown) => e,
      );

  it('refuses a local driver when the environment is in kernel.deployedEnvs', async () => {
    expect(await boot('production', { deployedEnvs: ['production'] })).toMatchObject({
      code: 'kernel.driver.local',
      context: { module: 'mail', key: 'mail.default', envFile: '.env.production' },
    });
  });

  it('accepts a local driver in an environment that is not deployed', async () => {
    expect(await boot('production', {})).toBeUndefined();
    expect(await boot('local', { deployedEnvs: ['production'] })).toBeUndefined();
  });

  it('accepts a local driver that kernel.allowLocalDrivers names', async () => {
    expect(await boot('production', { deployedEnvs: ['production'], allowLocalDrivers: ['mail.log'] })).toBeUndefined();
  });
});

describe('Manager.checkDrivers with a replica-local driver', () => {
  class ReplicaCache extends Transport {
    readonly allowsReplicaLocal = true;
  }
  class StoreManager extends Manager<Transport> {
    protected readonly kind = 'store';
    protected readonly drivers: Record<string, DriverFactory<Transport>> = {
      memory: (c) => new ReplicaCache('memory', c),
      scratch: (c) => new Transport('scratch', c),
    };
  }
  const STORE = token<StoreManager>('store.local');
  const store = provider({
    name: 'store',
    config: { section: 'store', schema: z.object({ default: z.string(), drivers: z.record(z.string(), z.record(z.string(), z.unknown())) }) },
    register(app) {
      app.singleton(STORE, (c) => new StoreManager(c.get(CONFIG).section<ManagerConfig>('store'), c));
    },
    boot(app) {
      app.get(STORE).checkDrivers();
    },
  });
  const kernel = { deployedEnvs: ['production'], localDrivers: ['fake', 'log', 'memory', 'scratch'] };
  const boot = (driver: string) =>
    createApp({ providers: [store], config: { kernel, store: { default: driver, drivers: {} } }, env: 'production', logger: jsonLogger({ write: () => undefined }) })
      .boot()
      .then(
        () => undefined,
        (e: unknown) => e,
      );

  it('accepts a local driver that sets allowsReplicaLocal', async () => {
    expect(await boot('memory')).toBeUndefined();
  });

  it('refuses a local driver without allowsReplicaLocal', async () => {
    expect(await boot('scratch')).toMatchObject({ code: 'kernel.driver.local', context: { module: 'store', key: 'store.default' } });
  });

  it('refuses a memory driver without allowsReplicaLocal under the default kernel.localDrivers', async () => {
    class MemoryStoreManager extends StoreManager {
      protected override readonly drivers: Record<string, DriverFactory<Transport>> = { memory: (c) => new Transport('memory', c) };
    }
    const MEM = token<MemoryStoreManager>('store.memory');
    const memStore = provider({
      name: 'store',
      config: store.config,
      register(app) {
        app.singleton(MEM, (c) => new MemoryStoreManager(c.get(CONFIG).section<ManagerConfig>('store'), c));
      },
      boot(app) {
        app.get(MEM).checkDrivers();
      },
    });
    const app = createApp({
      providers: [memStore],
      config: { kernel: { deployedEnvs: ['production'] }, store: { default: 'memory', drivers: {} } },
      env: 'production',
      logger: jsonLogger({ write: () => undefined }),
    });
    await expect(app.boot()).rejects.toMatchObject({ code: 'kernel.driver.local', context: { module: 'store', key: 'store.default' } });
  });
});

describe('Manager driver entries with a driver key', () => {
  const twoStores = () =>
    new MailManager(cfg({ default: 's3', drivers: { s3: { bucket: 'b1', region: 'eu' }, media: { driver: 's3', bucket: 'media', region: 'us' } } }), createContainer());

  it('builds an entry with the factory that its driver key names', () => {
    const m = twoStores();
    expect(m.driver('media')).toBeInstanceOf(BucketTransport);
    expect([m.driver('media').cfg, m.driver('s3').cfg]).toEqual([
      { bucket: 'media', region: 'us' },
      { bucket: 'b1', region: 'eu' },
    ]);
    expect(m.factoryName('media')).toBe('s3');
  });

  it('checks a second driver of one factory at boot', () => {
    const m = twoStores();
    m.checkDrivers();
    expect(m.driver('media')).not.toBe(m.driver('s3'));
  });

  it('names an entry whose driver key is unknown', () => {
    const m = new MailManager(cfg({ drivers: { media: { driver: 'gcs' } } }), createContainer());
    expect(() => m.checkDrivers()).toThrowError(expect.objectContaining({ code: 'kernel.driver.unknown', context: expect.objectContaining({ key: 'mail.drivers.media' }) }));
  });
});
