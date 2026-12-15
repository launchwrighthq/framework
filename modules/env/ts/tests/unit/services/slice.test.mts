import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EnvFileError, type EnvRegistry, loadEnvRegistry, moduleKeys, readValue, sliceEnv } from '../../../src/index.mts';
import { FIXTURE_PATHS, FIXTURES } from '../../support/paths.mts';

const EXPECTED = JSON.parse(readFileSync(join(FIXTURES, 'slice', 'expected.json'), 'utf8')) as Record<
  string,
  Record<string, Record<string, string>>
>;

describe('sliceEnv', () => {
  it('returns only the keys of the app, in registry order, for each environment', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    for (const [environment, apps] of Object.entries(EXPECTED)) {
      for (const [app, expected] of Object.entries(apps)) {
        const slice = sliceEnv(registry, app, registry.environments[environment] ?? {});
        expect(slice, `${environment}/${app}`).toEqual(expected);
        expect(Object.keys(slice)).toEqual(Object.keys(expected));
      }
    }
  });

  it('leaves a key with only an example unset, as lw dev gets it', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    expect(registry.keys.find((k) => k.name === 'LOG_SAMPLE_RATE')?.example).toBe('0.25');
    expect(sliceEnv(registry, 'api', registry.environments.local!)).not.toHaveProperty('LOG_SAMPLE_RATE');
  });

  it('drops a value whose key the registry does not declare', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    expect(sliceEnv(registry, 'ai', { UNDECLARED: 'x', LOG_JSON: 'false' })).toEqual({ LOG_JSON: 'false' });
  });

  it('keeps a family member that no members list names, for the apps of the family only', () => {
    const family = { name: 'BOT_TOKEN_<SLUG>', type: 'string' as const, secret: true, required: false, summary: 's', block: 'Bots', apps: ['api'] };
    const registry: EnvRegistry = {
      keys: [{ ...family, name: 'BOT_TOKEN_WEST', family: family.name }],
      families: [{ ...family, members: ['WEST'] }],
      environments: {},
    };
    const values = { BOT_TOKEN_WEST: 'w', BOT_TOKEN_EAST: 'e', UNDECLARED: 'x' };
    expect(sliceEnv(registry, 'api', values)).toEqual({ BOT_TOKEN_WEST: 'w', BOT_TOKEN_EAST: 'e' });
    expect(sliceEnv(registry, 'worker', values)).toEqual({});
  });

  it('gives a process the keys of its app modules and of an apps list that names the process', () => {
    const key = (name: string, apps?: string[]) => ({ name, type: 'string' as const, secret: false, required: false, summary: 's', block: 'B', ...(apps ? { apps } : {}) });
    const registry: EnvRegistry = {
      keys: [key('QUEUE_URL'), key('ADMIN_SECRET'), key('WORKER_LANES', ['reports.worker']), key('SHARED', ['reports']), key('PRODUCT_ONLY')],
      environments: {},
    };
    const values = { QUEUE_URL: 'q', ADMIN_SECRET: 'a', WORKER_LANES: 'w', SHARED: 's', PRODUCT_ONLY: 'p' };
    const queueModule = moduleKeys([{ keys: [key('QUEUE_URL')], environments: {} }]);
    expect(sliceEnv(registry, 'reports', values, { process: 'worker', moduleKeys: queueModule })).toEqual({ QUEUE_URL: 'q', WORKER_LANES: 'w', SHARED: 's' });
    expect(sliceEnv(registry, 'reports', values, { process: 'control', moduleKeys: queueModule })).toEqual({ QUEUE_URL: 'q', SHARED: 's' });
    expect(sliceEnv(registry, 'reports', values)).toEqual({ QUEUE_URL: 'q', ADMIN_SECRET: 'a', SHARED: 's', PRODUCT_ONLY: 'p' });
  });

  it('leaves a key with no apps list out of a process whose app modules declare nothing', () => {
    const key = (name: string, apps?: string[]) => ({ name, type: 'string' as const, secret: false, required: false, summary: 's', block: 'B', ...(apps ? { apps } : {}) });
    const registry: EnvRegistry = { keys: [key('PRODUCT_ONLY'), key('ADMIN_BANNER', ['admin.serve'])], environments: {} };
    const values = { PRODUCT_ONLY: 'p', ADMIN_BANNER: 'b' };
    expect(sliceEnv(registry, 'admin', values, { process: 'serve' })).toEqual({ ADMIN_BANNER: 'b' });
    expect(sliceEnv(registry, 'admin', values, { process: 'serve', moduleKeys: new Set() })).toEqual({ ADMIN_BANNER: 'b' });
    expect(sliceEnv(registry, 'admin', values, { process: 'worker' })).toEqual({});
  });

  it('gives no app and no process a key or family member of scope tool', () => {
    // The tool key has no apps list, names the app in another, and its module is an app module: each path that reaches an app key.
    const base = { type: 'string' as const, secret: true, required: false, summary: 's', block: 'Assets', scope: 'tool' as const };
    const family = { ...base, name: 'ASSETS_<STORE>_SECRET_ACCESS_KEY' };
    const registry: EnvRegistry = {
      keys: [
        { ...base, name: 'ASSETS_TOKEN' },
        { ...base, name: 'ASSETS_NAMED', apps: ['api', 'api.web'] },
        { ...family, name: 'ASSETS_GL_SECRET_ACCESS_KEY', family: family.name },
        { ...base, name: 'PORT', block: 'Server', secret: false, scope: 'app' },
      ],
      families: [{ ...family, members: ['GL'] }],
      environments: {},
    };
    const values = { ASSETS_TOKEN: 't', ASSETS_NAMED: 'n', ASSETS_GL_SECRET_ACCESS_KEY: 'g', ASSETS_SEED_SECRET_ACCESS_KEY: 's', PORT: '3000' };
    const assetsModule = moduleKeys([registry]);
    expect(sliceEnv(registry, 'api', values)).toEqual({ PORT: '3000' });
    expect(sliceEnv(registry, 'api', values, { process: 'web' })).toEqual({});
    expect(sliceEnv(registry, 'api', values, { moduleKeys: assetsModule })).toEqual({ PORT: '3000' });
    expect(sliceEnv(registry, 'api', values, { process: 'web', moduleKeys: assetsModule })).toEqual({ PORT: '3000' });
  });
});

const SECRET = 'value-that-must-not-leak-71c3';

describe('readValue', () => {
  const writes: string[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    writes.length = 0;
  });

  /** Spies on every output channel, so a test can assert that nothing was written. */
  function captureOutput(): void {
    const record = (chunk: unknown): boolean => {
      writes.push(String(chunk));
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(record);
    vi.spyOn(process.stderr, 'write').mockImplementation(record);
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void writes.push(args.join(' ')));
    }
  }

  function envFile(text: string): string {
    const path = join(mkdtempSync(join(tmpdir(), 'lw-env-read-')), 'values.example');
    writeFileSync(path, text);
    return path;
  }

  it('returns the value of a key and writes nothing to stdout', async () => {
    const file = envFile(`# Database\nDATABASE_URL=${SECRET}\n`);
    captureOutput();
    expect(await readValue(file, 'DATABASE_URL')).toBe(SECRET);
    expect(writes).toEqual([]);
  });

  it('takes the last line of a key, and strips one pair of matching quotes', async () => {
    const file = envFile(`A=first\nA=second\nB="quoted # value"\nC='single'\nD="unbalanced\n`);
    expect(await readValue(file, 'A')).toBe('second');
    expect(await readValue(file, 'B')).toBe('quoted # value');
    expect(await readValue(file, 'C')).toBe('single');
    expect(await readValue(file, 'D')).toBe('"unbalanced');
  });

  it('returns undefined for a missing key', async () => {
    expect(await readValue(envFile('A=1\n'), 'B')).toBeUndefined();
  });

  it('ignores comments, headers and an empty value is an empty string', async () => {
    const file = envFile(`# A=commented\nA=\n`);
    expect(await readValue(file, 'A')).toBe('');
  });

  it('names the file, never a value, when the file cannot be read', async () => {
    const missing = join(tmpdir(), 'lw-env-read-missing', 'values.example');
    captureOutput();
    const error = await readValue(missing, 'A').catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(EnvFileError);
    expect((error as Error).message).toBe(`cannot read env file ${missing}`);
    expect((error as Error).cause).toBeDefined();
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect(error).toMatchObject({ name: 'EnvFileError', code: 'env.file.read', context: { file: missing } });
    expect(writes).toEqual([]);
  });
});
