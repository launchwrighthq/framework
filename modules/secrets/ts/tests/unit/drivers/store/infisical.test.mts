import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { InfisicalSecretsDriver } from '../../../../src/index.mts';
import { INFISICAL, INFISICAL_ACCESS_TOKEN, StubCloud } from '../../../support/stub-cloud.mts';

const cloud = new StubCloud();
beforeAll(() => cloud.start());
afterAll(() => cloud.stop());

describe('InfisicalSecretsDriver', () => {
  it('logs in once and sends the access token as a bearer token', async () => {
    cloud.reset({ KEY_A: 'a', KEY_B: 'b' });
    const d = new InfisicalSecretsDriver({ siteUrl: cloud.url, ...INFISICAL });
    await Promise.all([d.get('KEY_A'), d.get('KEY_B'), d.list('')]);
    expect(cloud.calls('/api/v1/auth/universal-auth/login')).toHaveLength(1);
    for (const call of cloud.calls('/api/v3/')) expect(call.headers.authorization).toBe(`Bearer ${INFISICAL_ACCESS_TOKEN}`);
  });

  it('logs in again when the token is about to expire', async () => {
    cloud.reset({ KEY_A: 'a' });
    cloud.infisicalExpiresIn = 30;
    try {
      const d = new InfisicalSecretsDriver({ siteUrl: cloud.url, ...INFISICAL });
      await d.get('KEY_A');
      await d.get('KEY_A');
      expect(cloud.calls('/api/v1/auth/universal-auth/login')).toHaveLength(2);
    } finally {
      cloud.infisicalExpiresIn = 7200;
    }
  });

  it('set tries PATCH first and creates a shared secret by POST after a 404', async () => {
    cloud.reset({});
    const d = new InfisicalSecretsDriver({ siteUrl: cloud.url, ...INFISICAL });
    await d.set('NEW_KEY', 'n');
    const calls = cloud.calls('/api/v3/').map((c) => [c.method, c.path]);
    expect(calls).toEqual([
      ['PATCH', '/api/v3/secrets/raw/NEW_KEY'],
      ['POST', '/api/v3/secrets/raw/NEW_KEY'],
    ]);
    expect(JSON.parse(cloud.calls('/api/v3/')[1]!.body)).toMatchObject({ type: 'shared', secretValue: 'n', environment: 'prod' });
  });

  it('a failed login throws with the status, never the client secret', async () => {
    cloud.reset({});
    const d = new InfisicalSecretsDriver({ siteUrl: cloud.url, ...INFISICAL, clientSecret: 'wrong-client-secret' });
    const error = await d.get('KEY_A').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('secrets.infisical.login');
    expect((error as Error).message).toContain('HTTP 401');
    expect((error as Error).message).not.toContain('wrong-client-secret');
  });

  it('keeps the response body out of every error of the cause chain', async () => {
    cloud.reset({});
    const d = new InfisicalSecretsDriver({ siteUrl: cloud.url, ...INFISICAL, clientSecret: 'wrong-client-secret' });
    const error = await d.get('KEY_A').catch((err: unknown) => err);
    const chain: unknown[] = [];
    for (let at: unknown = error; at instanceof Error; at = at.cause) chain.push({ message: at.message, context: (at as LaunchwrightError).context });
    expect(chain).toHaveLength(2);
    // The stub answers the failed login with error "UnauthorizedError" and message "Invalid credentials".
    expect(JSON.stringify(chain)).not.toMatch(/UnauthorizedError|Invalid credentials/);
    expect(chain[1]).toMatchObject({ context: { status: 401 } });
  });

  it('refuses a redirect and sends the bearer token to no other host', async () => {
    cloud.reset({ KEY_A: 'a' });
    const trap = await redirectTrap();
    cloud.infisicalRedirect = trap.target;
    const d = new InfisicalSecretsDriver({ siteUrl: cloud.url, ...INFISICAL });
    const error = await d.get('KEY_A').catch((err: unknown) => err);
    expect(error).toMatchObject({ code: 'secrets.infisical.get', message: 'infisical: get of "KEY_A" failed (redirect HTTP 302, not followed)' });
    expect(trap.reached).toEqual([]);
  });

  it('a missing clientId fails at construction with the key named', () => {
    const config: Record<string, unknown> = { ...INFISICAL };
    delete config.clientId;
    expect(() => new InfisicalSecretsDriver(config)).toThrow(/clientId/);
  });
});
