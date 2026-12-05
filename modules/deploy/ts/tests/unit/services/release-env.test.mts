import type { EnvKey } from '@launchwrighthq/env';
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

  it('lets the project scope of a key win over the operator scope of a module', async () => {
    const store = new FakeSecretsDriver({ values: { GHCR_TOKEN: 'ghcr-value' } });
    const registry = { keys: [key('GHCR_TOKEN', { scope: 'both' })], environments: {} };
    const slice = { processes: ['web'], moduleKeys: new Set(['GHCR_TOKEN']), operatorKeys: new Set(['GHCR_TOKEN']) };
    expect(await releaseEnv({ registry, store, app: 'api', env: 'production', slice })).toEqual({ GHCR_TOKEN: 'ghcr-value' });
  });
});
