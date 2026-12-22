import { fileURLToPath } from 'node:url';
import { type EnvKey, loadEnvRegistry, moduleKeys } from '@launchwrighthq/env';
import { FakeSecretsDriver } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';
import { extraServiceEnv, releaseEnv } from '../../../src/index.mts';

const TABLE = { rabbitmq: { RABBITMQ_DEFAULT_USER: 'RABBITMQ_USER', RABBITMQ_DEFAULT_PASS: 'RABBITMQ_PASSWORD' } };
const key = (name: string, extra: Partial<EnvKey> = {}): EnvKey => ({ name, type: 'string', secret: true, required: false, summary: 's', block: 'Queue', ...extra });

describe('extraServiceEnv', () => {
  it('maps each container variable to the value of its store key', async () => {
    const store = new FakeSecretsDriver({ values: { RABBITMQ_USER: 'acme', RABBITMQ_PASSWORD: 'rabbit-sekret' } });
    expect(await extraServiceEnv({ store, env: 'production', table: TABLE })).toEqual({ rabbitmq: { RABBITMQ_DEFAULT_USER: 'acme', RABBITMQ_DEFAULT_PASS: 'rabbit-sekret' } });
  });

  it('takes a plain value of the environment, then the key default, when the store has none', async () => {
    const store = new FakeSecretsDriver({ values: { RABBITMQ_PASSWORD: 'rabbit-sekret' } });
    const registry = { keys: [key('RABBITMQ_USER', { default: 'guest' })], environments: { production: { RABBITMQ_USER: 'acme' } } };
    expect((await extraServiceEnv({ store, env: 'production', registry, table: TABLE })).rabbitmq?.RABBITMQ_DEFAULT_USER).toBe('acme');
    expect((await extraServiceEnv({ store, env: 'staging', registry, table: TABLE })).rabbitmq?.RABBITMQ_DEFAULT_USER).toBe('guest');
  });

  it('refuses a store key of scope operator with deploy.env.operator, which names the key and no value', async () => {
    const store = new FakeSecretsDriver({ values: { RABBITMQ_USER: 'acme', RABBITMQ_PASSWORD: 'rabbit-sekret' } });
    const registry = { keys: [key('RABBITMQ_USER'), key('RABBITMQ_PASSWORD', { scope: 'operator' })], environments: {} };
    const err = await extraServiceEnv({ store, env: 'production', registry, table: TABLE }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.operator', context: { extra: 'rabbitmq', env: 'production', keys: ['RABBITMQ_PASSWORD'] } });
    expect((err as Error).message).not.toContain('sekret');
  });

  it('throws deploy.env.missing that names the extra and the keys and no value', async () => {
    const store = new FakeSecretsDriver({ values: { RABBITMQ_USER: 'acme-sekret' } });
    const err = await extraServiceEnv({ store, env: 'production', table: TABLE }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.missing', context: { extra: 'rabbitmq', env: 'production', keys: ['RABBITMQ_PASSWORD'] } });
    expect(JSON.stringify(err)).not.toContain('sekret');
    expect((err as Error).message).not.toContain('sekret');
  });
});

const TELEGRAM_ENV = fileURLToPath(new URL('../../../../../telegram/env.toml', import.meta.url));

/** DEPLOY_SSH_KEY is operator-only, AWS_REGION is a key of both, PORT an app key. None has an apps list, so each reaches the app. */
const SCOPED = { keys: [key('DEPLOY_SSH_KEY', { scope: 'operator' }), key('AWS_REGION', { scope: 'both' }), key('PORT')], environments: { production: { PORT: '8080' } } };

describe('releaseEnv', () => {
  it('refuses an operator-only key that holds a value, with deploy.env.operator that names the key and no value', async () => {
    const store = new FakeSecretsDriver({ values: { DEPLOY_SSH_KEY: 'ssh-sekret', AWS_REGION: 'eu-central-1' } });
    const err = await releaseEnv({ registry: SCOPED, store, app: 'api', env: 'production' }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.operator', context: { app: 'api', env: 'production', keys: ['DEPLOY_SSH_KEY'] } });
    expect((err as Error).message).toContain('operator-only keys DEPLOY_SSH_KEY');
    expect(JSON.stringify(err)).not.toContain('ssh-sekret');
    expect((err as Error).message).not.toContain('ssh-sekret');
  });

  it.each(['SESSION', 'APP', 'USER_ID'])('refuses the %s key of a Telegram owner account, which module telegram declares', async (field) => {
    const name = `TELEGRAM_ACCOUNT_MAIN_${field}`;
    const registry = await loadEnvRegistry([TELEGRAM_ENV]);
    // The app installs module telegram, so each key and family of the module is a key of the app.
    const slice = { processes: ['web'], moduleKeys: moduleKeys([registry]) };
    const store = new FakeSecretsDriver({ values: { [name]: 'account-sekret' } });
    const err = await releaseEnv({ registry, store, app: 'api', env: 'production', slice }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.operator', context: { app: 'api', keys: [name] } });
    expect((err as Error).message).not.toContain('sekret');
  });

  it('gives an app the keys of scope both and app, and passes over an operator-only key with no value', async () => {
    const store = new FakeSecretsDriver({ values: { AWS_REGION: 'eu-central-1' } });
    expect(await releaseEnv({ registry: SCOPED, store, app: 'api', env: 'production' })).toEqual({ AWS_REGION: 'eu-central-1', PORT: '8080' });
  });

  it('refuses a key with no scope that a module of the app gives scope operator', async () => {
    const store = new FakeSecretsDriver({ values: { GHCR_TOKEN: 'ghcr-sekret' } });
    const registry = { keys: [key('GHCR_TOKEN')], environments: {} };
    const slice = { processes: ['web'], moduleKeys: new Set(['GHCR_TOKEN']), operatorKeys: new Set(['GHCR_TOKEN']) };
    await expect(releaseEnv({ registry, store, app: 'api', env: 'production', slice })).rejects.toMatchObject({ code: 'deploy.env.operator', context: { keys: ['GHCR_TOKEN'] } });
  });

  it('passes over a required operator-only key with no value', async () => {
    const registry = { ...SCOPED, keys: [key('DEPLOY_SSH_KEY', { scope: 'operator', required: true }), key('PORT', { required: true })] };
    expect(await releaseEnv({ registry, store: new FakeSecretsDriver(), app: 'api', env: 'production' })).toEqual({ PORT: '8080' });
  });

  it('passes over a required key with no value that a module of the app scopes as operator', async () => {
    const registry = { keys: [key('GHCR_TOKEN', { required: true }), key('PORT', { required: true })], environments: { production: { PORT: '8080' } } };
    const slice = { processes: ['web'], moduleKeys: new Set(['GHCR_TOKEN', 'PORT']), operatorKeys: new Set(['GHCR_TOKEN']) };
    expect(await releaseEnv({ registry, store: new FakeSecretsDriver(), app: 'api', env: 'production', slice })).toEqual({ PORT: '8080' });
  });

  it('still requires a key of scope both and a key with no scope', async () => {
    const registry = { keys: [key('DEPLOY_SSH_KEY', { scope: 'operator', required: true }), key('AWS_REGION', { scope: 'both', required: true }), key('PORT', { required: true })], environments: {} };
    const err = await releaseEnv({ registry, store: new FakeSecretsDriver(), app: 'api', env: 'production' }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.missing', context: { app: 'api', env: 'production', keys: ['AWS_REGION', 'PORT'] } });
  });

  it('never takes the example value of a key as its value', async () => {
    // example is a placeholder for the reader of a template; only default is a fallback.
    const store = new FakeSecretsDriver({ values: { PORT: '8080' } });
    const optional = { keys: [key('PORT'), key('SENTRY_DSN', { example: 'https://key@sentry.example/1' })], environments: {} };
    expect(await releaseEnv({ registry: optional, store, app: 'api', env: 'production' })).toEqual({ PORT: '8080' });
    const required = { keys: [key('PORT'), key('SENTRY_DSN', { required: true, example: 'https://key@sentry.example/1' })], environments: {} };
    await expect(releaseEnv({ registry: required, store, app: 'api', env: 'production' })).rejects.toMatchObject({ code: 'deploy.env.missing', context: { keys: ['SENTRY_DSN'] } });
  });

  describe('a key limited to production', () => {
    const registry = { keys: [key('STRIPE_LIVE_KEY', { required: true, environments: ['production'] }), key('PORT', { required: true })], environments: { staging: { PORT: '8081' } } };

    it('requires the limited key in production and names it in deploy.env.missing', async () => {
      const store = new FakeSecretsDriver({ values: { PORT: '8080' } });
      await expect(releaseEnv({ registry, store, app: 'api', env: 'production' })).rejects.toMatchObject({ code: 'deploy.env.missing', context: { env: 'production', keys: ['STRIPE_LIVE_KEY'] } });
    });

    it('carries the limited key and the key with no list in production', async () => {
      const store = new FakeSecretsDriver({ values: { PORT: '8080', STRIPE_LIVE_KEY: 'sk-live' } });
      expect(await releaseEnv({ registry, store, app: 'api', env: 'production' })).toEqual({ PORT: '8080', STRIPE_LIVE_KEY: 'sk-live' });
    });

    it('leaves the limited key out of staging, even with a store value, and keeps the key with no list', async () => {
      const store = new FakeSecretsDriver({ values: { STRIPE_LIVE_KEY: 'sk-live' } });
      expect(await releaseEnv({ registry, store, app: 'api', env: 'staging' })).toEqual({ PORT: '8081' });
    });

    it('still requires the key with no list in staging', async () => {
      const empty = { ...registry, environments: {} };
      await expect(releaseEnv({ registry: empty, store: new FakeSecretsDriver(), app: 'api', env: 'staging' })).rejects.toMatchObject({ code: 'deploy.env.missing', context: { env: 'staging', keys: ['PORT'] } });
    });
  });

  it('lets the project scope of a key win over the operator scope of a module', async () => {
    const store = new FakeSecretsDriver({ values: { GHCR_TOKEN: 'ghcr-value' } });
    const registry = { keys: [key('GHCR_TOKEN', { scope: 'both' })], environments: {} };
    const slice = { processes: ['web'], moduleKeys: new Set(['GHCR_TOKEN']), operatorKeys: new Set(['GHCR_TOKEN']) };
    expect(await releaseEnv({ registry, store, app: 'api', env: 'production', slice })).toEqual({ GHCR_TOKEN: 'ghcr-value' });
  });
});

describe('the tool scope in a deploy', () => {
  const TOKEN = 'assets-sekret';

  it('refuses a tool key that holds a value with deploy.env.tool, which names the key and no value', async () => {
    const store = new FakeSecretsDriver({ values: { ASSETS_TOKEN: TOKEN, PORT: '8080' } });
    const registry = { keys: [key('ASSETS_TOKEN', { scope: 'tool' }), key('PORT')], environments: {} };
    const err = await releaseEnv({ registry, store, app: 'api', env: 'production' }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.tool', context: { app: 'api', env: 'production', keys: ['ASSETS_TOKEN'] } });
    expect((err as Error).message).toContain('tool keys ASSETS_TOKEN');
    expect(JSON.stringify(err)).not.toContain(TOKEN);
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it('refuses a family member of scope tool that a plain environment value gives', async () => {
    const family = { ...key('ASSETS_<STORE>_ACCESS_KEY_ID', { scope: 'tool' }), members: [] };
    const registry = { keys: [key('PORT')], families: [family], environments: { production: { ASSETS_GL_ACCESS_KEY_ID: TOKEN, PORT: '8080' } } };
    const err = await releaseEnv({ registry, store: new FakeSecretsDriver(), app: 'api', env: 'production' }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.tool', context: { keys: ['ASSETS_GL_ACCESS_KEY_ID'] } });
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it('refuses a key with no scope that a module of the app gives scope tool', async () => {
    const store = new FakeSecretsDriver({ values: { ASSETS_TOKEN: TOKEN } });
    const registry = { keys: [key('ASSETS_TOKEN')], environments: {} };
    const slice = { processes: ['web'], moduleKeys: new Set(['ASSETS_TOKEN']), toolKeys: new Set(['ASSETS_TOKEN']) };
    await expect(releaseEnv({ registry, store, app: 'api', env: 'production', slice })).rejects.toMatchObject({ code: 'deploy.env.tool', context: { keys: ['ASSETS_TOKEN'] } });
  });

  it('passes over a required tool key with no value and gives the app keys', async () => {
    const registry = { keys: [key('ASSETS_TOKEN', { scope: 'tool', required: true }), key('PORT', { required: true })], environments: { production: { PORT: '8080' } } };
    expect(await releaseEnv({ registry, store: new FakeSecretsDriver(), app: 'api', env: 'production' })).toEqual({ PORT: '8080' });
  });

  it('refuses a store key of scope tool in an extra service with deploy.env.tool', async () => {
    const store = new FakeSecretsDriver({ values: { RABBITMQ_USER: 'acme', RABBITMQ_PASSWORD: TOKEN } });
    const registry = { keys: [key('RABBITMQ_USER'), key('RABBITMQ_PASSWORD', { scope: 'tool' })], environments: {} };
    const err = await extraServiceEnv({ store, env: 'production', registry, table: TABLE }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.tool', context: { extra: 'rabbitmq', env: 'production', keys: ['RABBITMQ_PASSWORD'] } });
    expect(JSON.stringify(err)).not.toContain(TOKEN);
  });
});
