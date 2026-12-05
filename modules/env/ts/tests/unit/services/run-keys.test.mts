import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { environmentSuffix, parseCiSecrets, runKeySet } from '../../../src/index.mts';

describe('runKeySet', () => {
  it('lets the CI secrets replace the env file and the shell replace both', () => {
    const keys = runKeySet({
      file: { GHCR_TOKEN: 'file-token', DATABASE_URL: 'postgres://file', ONLY_FILE: 'from-file' },
      shell: { LW_CI_SECRETS: JSON.stringify({ GHCR_TOKEN: 'ci-token', DATABASE_URL: 'postgres://ci' }), DATABASE_URL: 'postgres://shell', PATH: '/usr/bin' },
      environment: 'production',
    });
    expect(keys.values).toEqual({ GHCR_TOKEN: 'ci-token', DATABASE_URL: 'postgres://shell', ONLY_FILE: 'from-file', PATH: '/usr/bin' });
    expect(keys.sources).toEqual({ GHCR_TOKEN: 'ci', DATABASE_URL: 'shell', ONLY_FILE: 'file', PATH: 'shell' });
  });

  it('names each key that the shell replaced with another value', () => {
    const keys = runKeySet({
      file: { GHCR_TOKEN: 'file-token', DEPLOY_SSH_KEY: 'same-key' },
      shell: { GHCR_TOKEN: 'shell-token', DEPLOY_SSH_KEY: 'same-key', HOME: '/home/op' },
      environment: 'production',
    });
    expect(keys.shellReplaced).toEqual(['GHCR_TOKEN']);
  });

  it('gives a PEM key that the env tool folded onto one line its line breaks back', () => {
    const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\nBBBB\n-----END OPENSSH PRIVATE KEY-----\n';
    const folded = pem.replaceAll('\n', '\\n');
    const keys = runKeySet({ file: { DEPLOY_SSH_KEY: folded }, shell: { LW_CI_SECRETS: JSON.stringify({ SECOND_KEY: folded }) }, environment: 'production' });
    expect([keys.values.DEPLOY_SSH_KEY, keys.values.SECOND_KEY]).toEqual([pem, pem]);
  });

  it('keeps a backslash n in a value that is no PEM key', () => {
    const keys = runKeySet({ file: { PATTERN: 'a\\nb' }, shell: {}, environment: 'production' });
    expect(keys.values.PATTERN).toBe('a\\nb');
  });

  it('keeps LW_CI_SECRETS itself out of the values', () => {
    const keys = runKeySet({ file: {}, shell: { LW_CI_SECRETS: JSON.stringify({ GHCR_TOKEN: 'ci-token' }) }, environment: 'production' });
    expect(Object.keys(keys.values)).toEqual(['GHCR_TOKEN']);
  });

  it('replaces a key with its staging key for the staging environment only', () => {
    const file = { DATABASE_URL: 'postgres://prod', DATABASE_URL_STAGING: 'postgres://staging' };
    const staging = runKeySet({ file, shell: {}, environment: 'staging' });
    const production = runKeySet({ file, shell: {}, environment: 'production' });
    expect([staging.values.DATABASE_URL, production.values.DATABASE_URL]).toEqual(['postgres://staging', 'postgres://prod']);
    expect([staging.environmentReplaced, production.environmentReplaced]).toEqual([['DATABASE_URL'], []]);
  });

  it('lets an environment key of the env file win over a shell value of the plain key', () => {
    // The environment pass runs after the merge of the three sources.
    const keys = runKeySet({ file: { DATABASE_URL_EU_WEST: 'postgres://eu' }, shell: { DATABASE_URL: 'postgres://shell' }, environment: 'eu-west' });
    expect(keys.values.DATABASE_URL).toBe('postgres://eu');
  });

  it('lists the keys of the file, the CI secrets and the shell replacements as operator keys', () => {
    const keys = runKeySet({
      file: { GHCR_TOKEN: 'file-token', DATABASE_URL: 'postgres://file' },
      shell: { LW_CI_SECRETS: JSON.stringify({ TAILSCALE_AUTHKEY: 'tskey-ci' }), DATABASE_URL: 'postgres://shell', HOME: '/home/op' },
      environment: 'production',
    });
    expect(keys.operatorKeys).toEqual(['DATABASE_URL', 'GHCR_TOKEN', 'TAILSCALE_AUTHKEY']);
  });
});

describe('environmentSuffix', () => {
  it('upper-cases the name and turns each dash into an underscore', () => {
    expect(environmentSuffix('eu-west-2')).toBe('EU_WEST_2');
  });
});

describe('parseCiSecrets', () => {
  it('refuses invalid JSON without quoting the text', () => {
    const text = '{"GHCR_TOKEN": "ghp-sekret-value",';
    let err: unknown;
    try {
      parseCiSecrets(text);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('env.ci-secrets.invalid');
    expect(`${(err as Error).message} ${String((err as Error).cause)}`).not.toContain('sekret');
  });

  it('refuses a value that is not a string and names its key', () => {
    expect(() => parseCiSecrets(JSON.stringify({ RETRIES: 3 }))).toThrow('LW_CI_SECRETS key RETRIES is not a string');
  });
});
