import { LaunchwrightError } from '@launchwrighthq/kernel';
import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { GithubSecretsDriver, sealForGithub } from '../../../../src/index.mts';
import { githubApi, openForGithub } from '../../../support/github-api.mts';
import { replayFile } from '../../../support/recorded.mts';

const ENV_CONFIG = { owner: 'acme', repo: 'shop', environment: 'production', token: 'fixture-gh-token' };

describe('sealForGithub', () => {
  it('writes a libsodium sealed box that the key holder opens, with a new ephemeral key each time', () => {
    const publicKey = 'UKYUCbHd0DJemxa3AOcZ6XcsBwALG9d4bpB8ZT0gSV0=';
    const a = sealForGithub(publicKey, 'postgres://u:fixture-pw@db/app');
    expect(openForGithub(a)).toBe('postgres://u:fixture-pw@db/app');
    expect(Buffer.from(a, 'base64')).toHaveLength(32 + 16 + 'postgres://u:fixture-pw@db/app'.length);
    expect(sealForGithub(publicKey, 'x')).not.toBe(sealForGithub(publicKey, 'x'));
  });
});

describe('GithubSecretsDriver', () => {
  it('reads the environment key once, puts each sealed secret and lists the names', async () => {
    const fetch = replayFile('github/environment-secrets.json');
    const d = new GithubSecretsDriver(ENV_CONFIG, { fetch });
    await d.set('DATABASE_URL', 'postgres://u:fixture-pw@db/app');
    await d.set('SENTRY_DSN', 'https://k@errors.example.com/1');
    expect(await d.list('DATABASE_')).toEqual(['DATABASE_POOL_MAX', 'DATABASE_URL']);
    expect(fetch.remaining()).toBe(0);
    const put = fetch.sent.find((s) => s.method === 'PUT')!;
    const body = JSON.parse(put.body!) as { encrypted_value: string; key_id: string };
    expect(body.key_id).toBe('1000000000000000001');
    expect(openForGithub(body.encrypted_value)).toBe('postgres://u:fixture-pw@db/app');
    expect(put.headers.authorization).toBe('Bearer fixture-gh-token');
  });

  it('returns no value for any key', async () => {
    expect(await new GithubSecretsDriver(ENV_CONFIG, { fetch: replayFile('github/environment-secrets.json') }).get('DATABASE_URL')).toBeUndefined();
  });

  it('refuses a secret name that GitHub refuses before any request', async () => {
    const fetch = replayFile('github/environment-secrets.json');
    const error = await new GithubSecretsDriver(ENV_CONFIG, { fetch }).set('GITHUB_TOKEN', 'x').catch((e: unknown) => e);
    expect((error as LaunchwrightError).code).toBe('secrets.github.name');
    expect(fetch.sent).toEqual([]);
  });

  it('refuses a redirect and sends the token to no other host', async () => {
    const trap = await redirectTrap();
    const d = new GithubSecretsDriver({ owner: 'acme', repo: 'shop', token: 'fixture-gh-token', apiUrl: trap.origin });
    await expect(d.list('')).rejects.toMatchObject({ code: 'secrets.github.redirect', context: { status: 302 } });
    expect(trap.reached).toEqual([]);
  });

  it('names the status of a refused request and never the token', async () => {
    const api = githubApi({});
    const error = await new GithubSecretsDriver({ owner: 'acme', repo: 'shop', token: 'wrong-token' }, { fetch: api.fetch }).list('').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect(error).toMatchObject({ code: 'secrets.github.request', message: 'github: GET /repos/acme/shop/actions/secrets answered 401', context: { status: 401 } });
    expect((error as Error).message).not.toContain('wrong-token');
  });

  it('wraps a 2xx answer that is not JSON in the request error', async () => {
    const fetch = async (): Promise<Response> => new Response('<html>proxy sign-in</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    const error = await new GithubSecretsDriver(ENV_CONFIG, { fetch }).list('').catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'secrets.github.request', context: { status: 200 } });
    expect((error as Error).message).not.toContain('proxy sign-in');
    expect((error as Error).cause).toBeInstanceOf(SyntaxError);
  });
});
