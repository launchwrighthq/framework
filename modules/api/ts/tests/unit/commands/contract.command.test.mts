import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProjectConfig, projectSections } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contractCommand } from '../../../src/index.mts';

const here = dirname(fileURLToPath(import.meta.url));
const routes = join(here, '../../support/routes.mts');
const schema = join(here, '../../../../../audit/ts/src/schema.mts');
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lw-api-contract-'));
});
afterEach(async () => rm(dir, { recursive: true, force: true }));

const sections = (config: unknown): Record<string, unknown> => projectSections(parseProjectConfig(config), 'local', { stamp: { version: '0.1.0', release: 'dev', commit: null, builtAt: '2026-11-16T00:00:00.000Z' } });

const python = async (_code: string, input: string): Promise<string> => `# ${(JSON.parse(input) as { tables: unknown[] }).tables.length} tables\n`;

describe('contractCommand', () => {
  it('writes contracts/apps.json from the apps section', async () => {
    const out: string[] = [];
    const config = sections({ modules: { queue: {} }, apps: { api: { runtime: 'node' }, worker: { runtime: 'python', processes: { worker: { command: 'acme-worker', lanes: ['task'] } } } } });
    expect(await contractCommand.run([], { cwd: dir, out: (l) => out.push(l), err: () => undefined, sources: [routes], config })).toBe(0);
    expect(out).toContain('wrote contracts/apps.json');
    const json = JSON.parse(await readFile(join(dir, 'contracts/apps.json'), 'utf8')) as { apps: Record<string, { processes: Record<string, unknown> }> };
    expect(Object.keys(json.apps)).toEqual(['api', 'worker']);
    expect(json.apps.worker!.processes).toEqual({ worker: { command: 'acme-worker', port: false, lanes: ['task'], count: 1 } });
  });

  it('writes the module sections that appsSections gives into contracts/apps.json', async () => {
    const config = sections({ modules: { queue: {} }, apps: { worker: { runtime: 'python' } } });
    let given: Record<string, unknown> = { queue: { lanes: ['task'] } };
    const seen: string[][] = [];
    const appsSections = async (apps: Array<{ name: string }>) => {
      seen.push(apps.map((a) => a.name));
      return { sections: given, dropped: ['queue.url builds its value from env key QUEUE_URL, so Python does not get it. Read the key whole.'] };
    };
    const err: string[] = [];
    const opts = { cwd: dir, out: () => undefined, err: (l: string) => err.push(l), sources: [routes], config, appsSections };
    expect(await contractCommand.run([], opts)).toBe(0);
    expect(seen).toEqual([['worker']]);
    expect(err).toEqual(['sections.queue.url builds its value from env key QUEUE_URL, so Python does not get it. Read the key whole.']);
    expect((JSON.parse(await readFile(join(dir, 'contracts/apps.json'), 'utf8')) as { sections: unknown }).sections).toEqual(given);
    given = { queue: { lanes: ['task', 'media'] } };
    expect(await contractCommand.run(['--check'], opts)).toBe(1);
    expect(err).toContain('stale: contracts/apps.json. Run lw contract.');
  });

  it('keeps the sections of contracts/apps.json when no appsSections is given', async () => {
    const config = sections({ modules: { queue: {} }, apps: { worker: { runtime: 'python' } } });
    const kept = { queue: { lanes: ['task'] } };
    const opts = { cwd: dir, out: () => undefined, err: () => undefined, sources: [routes], config };
    expect(await contractCommand.run([], { ...opts, appsSections: async () => ({ sections: kept, dropped: [] }) })).toBe(0);
    expect(await contractCommand.run([], opts)).toBe(0);
    expect((JSON.parse(await readFile(join(dir, 'contracts/apps.json'), 'utf8')) as { sections: unknown }).sections).toEqual(kept);
    expect(await contractCommand.run(['--check'], opts)).toBe(0);
  });

  it('writes tables.py into each Python app package and each contract folder', async () => {
    await mkdir(join(dir, 'apps/worker/src/acme_worker'), { recursive: true });
    await writeFile(join(dir, 'apps/worker/src/acme_worker/__init__.py'), '');
    const base = { modules: {}, apps: { api: { runtime: 'node' }, worker: { runtime: 'python' } } };
    const opts = { cwd: dir, out: () => undefined, err: () => undefined, sources: [routes], schemaSources: [schema], python };
    expect(await contractCommand.run([], { ...opts, config: sections(base) })).toBe(0);
    expect(await readFile(join(dir, 'apps/worker/src/acme_worker/tables.py'), 'utf8')).toBe('# 1 tables\n');
    const own = sections({ ...base, contract: { python: ['packages/core/src/core/db'], ts: ['packages/web/src'] } });
    expect(await contractCommand.run([], { ...opts, config: own })).toBe(0);
    expect(await readFile(join(dir, 'packages/core/src/core/db/tables.py'), 'utf8')).toBe('# 1 tables\n');
    expect(await readFile(join(dir, 'packages/web/src/api.gen.mts'), 'utf8')).toContain('export function createClient');
  });

  it('writes contracts/config.json from the config document export and checks it', async () => {
    const config = sections({ modules: { config: { pythonKeys: ['acme.config'] } } });
    const calls: unknown[] = [];
    let text = '{ "version": 1, "entries": [] }\n';
    const configDocument = async (o: { cwd: string; config?: Record<string, unknown> | undefined }): Promise<string> => {
      calls.push([o.cwd, o.config === config]);
      return text;
    };
    const err: string[] = [];
    const opts = { cwd: dir, out: () => undefined, err: (l: string) => err.push(l), sources: [routes], config, configDocument };
    expect(await contractCommand.run([], opts)).toBe(0);
    expect(calls).toEqual([[dir, true]]);
    expect(await readFile(join(dir, 'contracts/config.json'), 'utf8')).toBe(text);
    text = '{ "version": 1, "entries": [{ "key": "acme.limit" }] }\n';
    expect(await contractCommand.run(['--check'], opts)).toBe(1);
    expect(err).toContain('stale: contracts/config.json. Run lw contract.');
  });

  it('writes the config document to config.document and checks that file', async () => {
    const config = sections({ modules: { config: { document: 'contracts/keys.json' } } });
    let text = '{ "version": 1, "entries": [] }\n';
    const err: string[] = [];
    const opts = { cwd: dir, out: () => undefined, err: (l: string) => err.push(l), sources: [routes], config, configDocument: async () => text };
    expect(await contractCommand.run([], opts)).toBe(0);
    expect(await readFile(join(dir, 'contracts/keys.json'), 'utf8')).toBe(text);
    text = '{ "version": 1, "entries": [{ "key": "acme.limit" }] }\n';
    expect(await contractCommand.run(['--check'], opts)).toBe(1);
    expect(err).toEqual(['stale: contracts/keys.json. Run lw contract.']);
  });

  it('reads the route table of the node app at its own path when no source is given', async () => {
    await mkdir(join(dir, 'services/web/src'), { recursive: true });
    await writeFile(join(dir, 'services/web/src/routes.mts'), `export { default } from ${JSON.stringify(routes)};\n`);
    const config = sections({ modules: {}, apps: { web: { runtime: 'node', path: 'services/web' } } });
    const given: string[] = [];
    const found: string[] = [];
    expect(await contractCommand.run([], { cwd: dir, out: (l) => given.push(l), err: () => undefined, sources: [routes], config })).toBe(0);
    expect(await contractCommand.run([], { cwd: dir, out: (l) => found.push(l), err: () => undefined, config })).toBe(0);
    expect(found.at(-1)).toBe(given.at(-1));
  });

  it('reports a contract list that is not a list of folders', async () => {
    const err: string[] = [];
    const config = { ...sections({}), contract: { python: 'packages/db' } };
    expect(await contractCommand.run([], { cwd: dir, out: () => undefined, err: (l) => err.push(l), sources: [routes], config })).toBe(1);
    expect(err[0]).toContain('api.contract.targets');
  });
});
