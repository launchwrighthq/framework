import { afterEach, describe, expect, it, vi } from 'vitest';
import { type App, BootError, createApp, jsonLogger, LaunchwrightError, provider, redactLists, setRedactLists } from '@launchwrighthq/kernel';
import { REDACTED, redact, SEALED_BOX, SealedBox, SECRETS, SECRETS_ENV, secretsConfig, secretsProvider } from '../../src/index.mts';
import { LEGACY_KEY, sealNonceBodyTag } from '../support/legacy.mts';
import { STORE_FILE } from '../support/paths.mts';

const sealed = { key: Buffer.alloc(32, 1).toString('base64'), indexKey: Buffer.alloc(32, 2).toString('base64') };
const silent = jsonLogger({ write: () => undefined });
let booted: App | undefined;

/** A project provider that binds `env` as the env slice of the app. */
const envSlice = (env: Record<string, string>) => provider({ name: 'env-slice', register: (app) => app.instance(SECRETS_ENV, env) });

async function bootError(config: Record<string, unknown>, env: Record<string, string> = {}): Promise<BootError> {
  const start = async (): Promise<void> => {
    const app = createApp({ providers: [secretsProvider, envSlice(env)], config: { secrets: config }, env: 'production' });
    await app.boot();
  };
  const error = await start().catch((err: unknown) => err);
  expect(error).toBeInstanceOf(BootError);
  return error as BootError;
}

async function boot(secrets: Record<string, unknown>): Promise<App> {
  const app = createApp({ providers: [secretsProvider], config: { secrets: { default: 'fake', ...secrets } }, env: 'local', logger: silent });
  booted = app;
  await app.boot();
  return app;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await booted?.shutdown();
  booted = undefined;
  setRedactLists({});
});

describe('secretsProvider', () => {
  it('binds SECRETS with the default driver and SEALED_BOX from config', async () => {
    const app = createApp({
      providers: [secretsProvider],
      config: { secrets: { default: 'file', drivers: { file: { path: STORE_FILE } }, sealed } },
    });
    await app.boot();
    expect(await app.get(SECRETS).driver().get('APP_NAME')).toBe('demo-app');
    const box = app.get(SEALED_BOX);
    expect(box).toBeInstanceOf(SealedBox);
    expect(box.open(box.seal('x', 'a'), 'a')).toBe('x');
  });

  it('gives SEALED_BOX the legacy readers of config secrets.legacy', async () => {
    const app = await boot({ sealed, legacy: { 'legacy-b': { layout: 'nonce-body-tag', key: LEGACY_KEY.toString('base64') } } });
    expect(app.get(SEALED_BOX).openSealedOrLegacy(sealNonceBodyTag('JBSWY3DP'), 'totp:1', 'legacy-b')).toBe('JBSWY3DP');
  });

  it('refuses a configured column whose AAD does not match aadFixed', () => {
    const column = { table: 'users', column: 'totp_secret' };
    expect(secretsConfig.parse({ columns: { totp: { ...column, aad: 'users.totp:{id}' } } }).columns.totp).toEqual({ ...column, id: 'id', aad: 'users.totp:{id}', aadFixed: false, plain: 'utf8' });
    for (const bad of [{ aad: 'totp' }, { aad: 'totp:{id}', aadFixed: true }, { aad: 'x:{id}', table: 'users; drop' }]) {
      expect(secretsConfig.safeParse({ columns: { totp: { ...column, ...bad } } }).success).toBe(false);
    }
  });

  it('a missing file path fails boot with BootError that names the key and the env file', async () => {
    const error = await bootError({ default: 'file' });
    expect(error.context.key).toBe('secrets.drivers.file.path');
    expect(error.message).toContain('secrets.drivers.file.path');
    expect(error.message).toContain('.env.production');
  });

  it('a missing region of a configured AWS driver fails boot with the key named', async () => {
    const error = await bootError({ default: 'fake', drivers: { 'aws-ssm': { path: '/app/' } } });
    expect(error.context.key).toBe('secrets.drivers.aws-ssm.region');
  });

  it('a missing Infisical key fails boot with the key named', async () => {
    const error = await bootError({ default: 'infisical', drivers: { infisical: { clientId: 'id' } } });
    expect(error.context.key).toBe('secrets.drivers.infisical.clientSecret');
  });

  it('an unknown default driver fails boot', async () => {
    const error = await bootError({ default: 'vault' });
    expect(error.context.key).toBe('secrets.default');
  });

  it('a sealed key of the wrong length fails boot with the key named', async () => {
    const error = await bootError({ default: 'fake', sealed: { ...sealed, indexKey: 'c2hvcnQ=' } });
    expect(error.context.key).toBe('secrets.sealed.indexKey');
    expect(error.message).not.toContain('c2hvcnQ=');
  });

  it('boots a sealed section without indexKey and refuses a blind index', async () => {
    const app = createApp({ providers: [secretsProvider], config: { secrets: { default: 'fake', sealed: { key: sealed.key } } } });
    await app.boot();
    expect(() => app.get(SEALED_BOX).blindIndex('alice@example.com')).toThrow(expect.objectContaining({ code: 'secrets.sealed.no_index' }));
  });

  it('binds SEALED_BOX with the keys of the env keys that secrets.sealed.keys names, and seals with the current one', async () => {
    const keys = { k2026: 'LW_TEST_SEALED_K2026' };
    const env = envSlice({ LW_TEST_SEALED_K2026: Buffer.alloc(32, 5).toString('base64') });
    const app = createApp({ providers: [secretsProvider, env], config: { secrets: { default: 'fake', sealed: { ...sealed, keys, current: 'k2026' } } } });
    await app.boot();
    expect(app.get(SEALED_BOX).currentKeyId).toBe('k2026');
  });

  it('a short key, an unset env key or a current id with no key fails boot with the key named', async () => {
    const short = await bootError({ default: 'fake', sealed: { ...sealed, keys: { k2026: 'LW_TEST_SEALED_SHORT' } } }, { LW_TEST_SEALED_SHORT: 'c2hvcnQ=' });
    expect(short.context.key).toBe('secrets.sealed.keys.k2026');
    const unset = await bootError({ default: 'fake', sealed: { ...sealed, keys: { k2026: 'LW_TEST_SEALED_UNSET' } } });
    expect(unset.context.key).toBe('secrets.sealed.keys.k2026');
    expect(((unset.cause as Error).cause as Error).message).toBe('the env key LW_TEST_SEALED_UNSET of key id k2026 is not set');
    expect((await bootError({ default: 'fake', sealed: { ...sealed, current: 'k2027' } })).context.key).toBe('secrets.sealed.current');
  });

  it('refuses a key value in secrets.sealed.keys, which takes env key names', async () => {
    const error = await bootError({ default: 'fake', sealed: { ...sealed, keys: { k2026: Buffer.alloc(32, 5).toString('base64') } } });
    expect(error.context.key).toBe('secrets.sealed.keys.k2026');
    expect(error.message).not.toContain(Buffer.alloc(32, 5).toString('base64'));
  });

  it('reads no env key of the process env when the app binds no SECRETS_ENV', async () => {
    vi.stubEnv('LW_TEST_SEALED_K2026', Buffer.alloc(32, 5).toString('base64'));
    const keys = { k2026: 'LW_TEST_SEALED_K2026' };
    const app = createApp({ providers: [secretsProvider], config: { secrets: { default: 'fake', sealed: { indexKey: sealed.indexKey, keys, current: 'k2026' } } }, logger: silent });
    booted = app;
    await app.boot();
    expect(() => app.get(SEALED_BOX)).toThrow(expect.objectContaining({ code: 'secrets.sealed.key', context: { key: 'secrets.sealed.keys.k2026' } }));
  });

  it('boots a deployed app with no store and refuses a store read with the key named', async () => {
    const app = createApp({ providers: [secretsProvider], config: { secrets: { default: 'none', sealed } }, env: 'production', logger: silent });
    booted = app;
    await app.boot();
    const error = await app.get(SECRETS).driver().get('API_TOKEN').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect(error).toMatchObject({ code: 'secrets.store.none', context: { key: 'API_TOKEN' } });
    const box = app.get(SEALED_BOX);
    expect(box.open(box.seal('x', 'a'), 'a')).toBe('x');
  });

  it('SEALED_BOX without config throws a clear error at first use', async () => {
    const app = createApp({ providers: [secretsProvider], config: { secrets: { default: 'fake' } } });
    await app.boot();
    expect(() => app.get(SEALED_BOX)).toThrow(/secrets\.sealed/);
  });
});

describe('secretsProvider: a process that holds no sealing key', () => {
  const keys = { k2026: 'LW_TEST_SEALED_ACCOUNT', k2025: 'LW_TEST_SEALED_OLD' };
  const noKey = { indexKey: sealed.indexKey, keys, current: 'k2026' };

  it('boots with redaction when the env sets no env key of sealed.keys and sealed.key is unset', async () => {
    await boot({ sealed: noKey, redact: { words: ['otp'] } });
    expect(redact({ otp: '123456', name: 'a' })).toEqual({ otp: REDACTED, name: 'a' });
  });

  it('throws secrets.sealed.key that names the env key at the first SEALED_BOX use', async () => {
    const app = await boot({ sealed: noKey });
    expect(() => app.get(SEALED_BOX)).toThrow(expect.objectContaining({ code: 'secrets.sealed.key', context: { key: 'secrets.sealed.keys.k2026' } }));
  });

  it('fails boot with secrets.sealed.key when the env sets one env key of sealed.keys and lacks another', async () => {
    const error = await bootError({ default: 'fake', sealed: noKey }, { LW_TEST_SEALED_ACCOUNT: Buffer.alloc(32, 5).toString('base64') });
    expect(error.context.key).toBe('secrets.sealed.keys.k2025');
    expect((error.cause as LaunchwrightError).code).toBe('secrets.sealed.key');
  });

  it('fails boot with secrets.sealed.key when a module resolves SEALED_BOX in its boot', async () => {
    const sealer = provider({ name: 'sealer', requires: ['secrets'], register: () => undefined, boot: (app) => void app.get(SEALED_BOX) });
    const app = createApp({ providers: [secretsProvider, sealer], config: { secrets: { default: 'fake', sealed: noKey } }, logger: silent });
    const error = await app.boot().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BootError);
    expect(((error as BootError).cause as LaunchwrightError).code).toBe('secrets.sealed.key');
  });
});

describe('secretsProvider: secrets.redact', () => {
  it('gives the redact lists of the config to every redaction of the process', async () => {
    await boot({ redact: { words: ['otp'], allow: ['sort_key'] } });
    expect(redactLists()).toEqual({ words: ['otp'], allow: ['sort_key'] });
  });

  it('clears the lists of an earlier app when the config has none', async () => {
    setRedactLists({ words: ['otp'] });
    await boot({});
    expect(redactLists()).toEqual({ words: [], allow: [] });
  });

  it('fails boot for a redact word without a letter or a digit', async () => {
    const err = await boot({ redact: { words: ['--'] } }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).context).toMatchObject({ word: '--', module: 'secrets' });
  });
});
