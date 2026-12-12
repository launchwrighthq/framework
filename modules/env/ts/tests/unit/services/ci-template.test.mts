import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ciExtraLines, ciTemplateText, deployEnvironments, type EnvKey, type EnvRegistry, isEnvironmentKey } from '../../../src/index.mts';

const key = (name: string, block: string, extra: Partial<EnvKey> = {}): EnvKey => ({ name, type: 'string', secret: true, required: false, summary: 's', block, ...extra });
const REGISTRY: EnvRegistry = {
  keys: [key('DATABASE_URL', 'Database', { scope: 'both' }), key('GHCR_TOKEN', 'Registry', { scope: 'operator' }), key('PORT', 'Server')],
  environments: {},
};

describe('ciExtraLines', () => {
  it('gives the key lines that are no operator or both key, with the block that holds each one', () => {
    const text = '# Database\nDATABASE_URL=\nDATABASE_URL_STAGING=\n\n# Server\nPORT=3000\n\n# Sentry\nSENTRY_AUTH_TOKEN=\n';
    expect(ciExtraLines(REGISTRY, text)).toEqual([
      { key: 'DATABASE_URL_STAGING', block: 'Database', line: 'DATABASE_URL_STAGING=' },
      { key: 'PORT', block: 'Server', line: 'PORT=3000' },
      { key: 'SENTRY_AUTH_TOKEN', block: 'Sentry', line: 'SENTRY_AUTH_TOKEN=' },
    ]);
  });

  it('keeps the comment line directly above an extra key, and reads a header only where a block opens', () => {
    const text = '# Database\n# Postgres URL\nDATABASE_URL=\n# Staging copy\nDATABASE_URL_STAGING=\n\n# Sentry\nSENTRY_AUTH_TOKEN=\n';
    expect(ciExtraLines(REGISTRY, text)).toEqual([
      { key: 'DATABASE_URL_STAGING', block: 'Database', line: 'DATABASE_URL_STAGING=', comment: '# Staging copy' },
      { key: 'SENTRY_AUTH_TOKEN', block: 'Sentry', line: 'SENTRY_AUTH_TOKEN=' },
    ]);
  });

  it('drops the line of a launcher key, so a rewrite leaves it out', () => {
    const reg: EnvRegistry = { keys: [...REGISTRY.keys, key('WORKER_INDEX', 'Server', { launcher: true })], environments: {} };
    expect(ciExtraLines(reg, '# Server\nPORT=3000\nWORKER_INDEX=0\n')).toEqual([{ key: 'PORT', block: 'Server', line: 'PORT=3000' }]);
  });
});

describe('ciTemplateText', () => {
  it('writes the declared keys, then keeps the extra keys of the existing file', () => {
    expect(ciTemplateText(REGISTRY)).toBe('# Database\n# s\nDATABASE_URL=\n\n# Registry\n# s\nGHCR_TOKEN=\n');
    const existing = '# Database\nDATABASE_URL_STAGING=\nDATABASE_URL=\n\n# Sentry\nSENTRY_AUTH_TOKEN=\n';
    expect(ciTemplateText(REGISTRY, existing)).toBe('# Database\n# s\nDATABASE_URL=\nDATABASE_URL_STAGING=\n\n# Registry\n# s\nGHCR_TOKEN=\n\n# Sentry\nSENTRY_AUTH_TOKEN=\n');
  });

  it('gives back the same text on a rewrite of its own output with a commented extra key', () => {
    const existing = '# Database\n# s\nDATABASE_URL=\n# Staging copy\nDATABASE_URL_STAGING=\n\n# Registry\n# s\nGHCR_TOKEN=\n\n# Sentry\n# Token of the release upload\nSENTRY_AUTH_TOKEN=\n';
    expect(ciTemplateText(REGISTRY, existing)).toBe(existing);
  });
});

describe('isEnvironmentKey', () => {
  it('accepts <KEY>_<ENVIRONMENT> for a declared key and an environment, with - as _', () => {
    expect(isEnvironmentKey(REGISTRY, 'DATABASE_URL_STAGING', ['production', 'staging'])).toBe(true);
    expect(isEnvironmentKey(REGISTRY, 'GHCR_TOKEN_EU_WEST', ['eu-west'])).toBe(true);
  });

  it('refuses a key of an undeclared base or of an environment that the file lacks', () => {
    expect(isEnvironmentKey(REGISTRY, 'SENTRY_AUTH_TOKEN_STAGING', ['staging'])).toBe(false);
    expect(isEnvironmentKey(REGISTRY, 'DATABASE_URL_QA', ['staging'])).toBe(false);
    expect(isEnvironmentKey(REGISTRY, '_STAGING', ['staging'])).toBe(false);
  });
});

describe('deployEnvironments', () => {
  const root = (text?: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-env-ci-template-'));
    if (text !== undefined) {
      mkdirSync(join(dir, 'deploy'));
      writeFileSync(join(dir, 'deploy', 'environments.toml'), text);
    }
    return dir;
  };

  it('reads the environment names of deploy/environments.toml', async () => {
    expect(await deployEnvironments(root('[environments.production]\nbranch = "main"\n[environments.eu-west]\nextends = "production"\n'))).toEqual(['production', 'eu-west']);
  });

  it('gives no environment when the project has no environments file', async () => {
    expect(await deployEnvironments(root())).toEqual([]);
  });

  it('names the file and the position of a TOML error, never the source line', async () => {
    const err = await deployEnvironments(root('[environments.production]\nbranch = "sekret\n')).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'env.environments.read' });
    expect((err as Error).message).toMatch(/environments\.toml: not valid TOML: line 2, column \d+$/);
    expect((err as Error).message).not.toContain('sekret');
  });
});
