import type { EnvKey } from '@launchwrighthq/env';
import { FakeSecretsDriver } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';
import type { EarlierStep } from '../../../src/drivers/step/contract.mts';
import { computedKeys, releaseEnv } from '../../../src/services/release-env.mts';
import { parseTargets } from '../../../src/services/targets.mts';

const ROUTES = '198.51.100.1=gw1,198.51.100.3=gw2';
const key = (name: string, extra: Partial<EnvKey> = {}): EnvKey => ({ name, type: 'string', secret: false, required: true, summary: 's', block: 'Mail', ...extra });
const compute = (outputs: Record<string, unknown>, extra: Partial<EarlierStep> = {}): EarlierStep => ({ name: 'mail-routes', kind: 'compute', state: 'changed', outputs, ...extra });

describe('computedKeys', () => {
  it('gives each listed key the env value of a compute step of the run', () => {
    expect(computedKeys(['MAIL_IP_ROUTES'], [compute({ env: { MAIL_IP_ROUTES: ROUTES, OTHER: 'x' } })])).toEqual({ values: { MAIL_IP_ROUTES: ROUTES }, waits: [] });
  });

  it('fails with deploy.env.computed when no compute step gives a listed key', () => {
    const err = (() => {
      try {
        return computedKeys(['MAIL_IP_ROUTES'], [compute({ env: { OTHER: ROUTES } })]);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toMatchObject({ code: 'deploy.env.computed', context: { keys: ['MAIL_IP_ROUTES'] } });
    expect((err as Error).message).not.toContain(ROUTES);
  });

  it('waits for a compute step whose env only its apply gives', () => {
    expect(computedKeys(['MAIL_IP_ROUTES'], [compute({}, { state: 'planned', pending: ['env'] })])).toEqual({ values: {}, waits: ['mail-routes.env'] });
  });
});

describe('releaseEnv with computed keys', () => {
  it('adds a computed key to the store keys and reads no store value for it', async () => {
    const store = new FakeSecretsDriver({ values: { DATABASE_URL: 'postgres://db/app', MAIL_IP_ROUTES: 'stale' } });
    expect(await releaseEnv({ store, app: 'backend', env: 'production', keys: ['DATABASE_URL', 'MAIL_IP_ROUTES'], computed: { MAIL_IP_ROUTES: ROUTES } })).toEqual({
      DATABASE_URL: 'postgres://db/app',
      MAIL_IP_ROUTES: ROUTES,
    });
  });

  it('fills a required registry key of the app from the computed value', async () => {
    const registry = { keys: [key('MAIL_IP_ROUTES', { apps: ['backend'] })], environments: {} };
    const store = new FakeSecretsDriver({ values: {} });
    expect(await releaseEnv({ registry, store, app: 'backend', env: 'production', computed: { MAIL_IP_ROUTES: ROUTES } })).toEqual({ MAIL_IP_ROUTES: ROUTES });
    expect(await releaseEnv({ registry, store, app: 'web', env: 'production', computed: { MAIL_IP_ROUTES: ROUTES } })).toEqual({});
  });

  it('refuses a computed key that the env registry does not declare', async () => {
    const registry = { keys: [key('PORT', { required: false })], environments: {} };
    const err = await releaseEnv({ registry, store: new FakeSecretsDriver({ values: {} }), app: 'backend', env: 'production', computed: { MAIL_IP_ROUTES: ROUTES } }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'deploy.env.computed', context: { keys: ['MAIL_IP_ROUTES'] } });
    expect((err as Error).message).not.toContain(ROUTES);
  });
});

describe('targetsFile [secrets] computed', () => {
  it('reads the computed key names and refuses a name that is not an env key', () => {
    expect(parseTargets('project = "acme"\n[secrets]\nbackend = "fake"\ncomputed = ["MAIL_IP_ROUTES"]').secrets?.computed).toEqual(['MAIL_IP_ROUTES']);
    expect(() => parseTargets('project = "acme"\n[secrets]\nbackend = "fake"\ncomputed = ["mail routes"]')).toThrow(expect.objectContaining({ code: 'deploy.targets.invalid' }));
  });
});
