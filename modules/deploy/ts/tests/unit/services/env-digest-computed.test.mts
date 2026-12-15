import { FakeSecretsDriver } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';
import type { EarlierStep } from '../../../src/drivers/step/contract.mts';
import type { Release } from '../../../src/drivers/target/contract.mts';
import { envFileMap } from '../../../src/services/compose-apps.mts';
import { releaseEnvDigest } from '../../../src/services/env-digest.mts';
import { computedKeys, releaseEnv } from '../../../src/services/release-env.mts';

const settings = { services: { backend: { app: 'backend' } } };
const DIGEST = `sha256:${'1'.repeat(64)}`;
const IMAGE = 'ghcr.io/acme/backend:r1';

/** The release of the backend app with the env that the run gives it: the store keys and the computed MAIL_IP_ROUTES of a compute step. */
async function backendRelease(routes: string): Promise<Release> {
  const earlier: EarlierStep[] = [{ name: 'mail-routes', kind: 'compute', state: 'changed', outputs: { env: { MAIL_IP_ROUTES: routes } } }];
  const store = new FakeSecretsDriver({ values: { DATABASE_URL: 'postgres://db/app' } });
  const env = await releaseEnv({ store, app: 'backend', env: 'production', keys: ['DATABASE_URL'], computed: computedKeys(['MAIL_IP_ROUTES'], earlier).values });
  return { id: 'r1', image: IMAGE, digest: DIGEST, apps: { backend: { image: IMAGE, digest: DIGEST, env } } };
}

describe('releaseEnvDigest with computed keys', () => {
  it('puts MAIL_IP_ROUTES into the env file of the backend, and a new value makes a new digest', async () => {
    const first = await backendRelease('198.51.100.1=gw1');
    const second = await backendRelease('198.51.100.1=gw1,198.51.100.3=gw2');
    expect(envFileMap(settings, first).get('.env.backend')).toEqual({ DATABASE_URL: 'postgres://db/app', MAIL_IP_ROUTES: '198.51.100.1=gw1' });
    expect(releaseEnvDigest(settings, first)).not.toBe(releaseEnvDigest(settings, second));
    expect(releaseEnvDigest(settings, first)).toBe(releaseEnvDigest(settings, await backendRelease('198.51.100.1=gw1')));
  });
});
