import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock, tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import exampleCommand, { type ExampleParts } from '../../../src/commands/example.command.mts';
import { exampleRoutes } from '../../../src/commands/example-run.mts';
import { fakeBrowser, makeAdapter, makeExampleEntry } from '../../support/examples.mts';

const ORIGIN = 'http://127.0.0.1:4999';
const SERVER = { command: 'node serve.mts', readyPath: '/v1/console/me' };
const ADMIN = { title: 'Admin example', kind: 'console', app: 'apps/console', kit: 'react', frame: 'desktop', server: SERVER, routes: ['/users'] };
const CONFIG = { build: { examples: { admin: ADMIN } } };

/** The record parts on fakes: the adapter routes `/`, and the page of each route answers one list call. */
function recordParts(): Partial<ExampleParts> {
  const browser = fakeBrowser(
    {
      [`${ORIGIN}/`]: [{ url: `${ORIGIN}/v1/console/me`, body: '{"id":"u1"}' }],
      [`${ORIGIN}/users`]: [{ url: `${ORIGIN}/v1/users?page=1`, body: '{"items":[],"at":"2026-01-01T00:00:00Z"}' }],
    },
    {},
    { [`POST ${ORIGIN}/v1/users`]: { url: `${ORIGIN}/v1/users`, status: 201, body: '{"id":"u2","name":"Ada"}' } },
  );
  return {
    adapter: async () => makeAdapter(['/']),
    startServer: async () => ({ url: ORIGIN, stop: async () => undefined }),
    launchBrowser: async () => browser,
    fileName: async () => (method, path, query) => `${method}${path.replaceAll('/', '_')}${query === '' ? '' : `__${query}`}.json`,
    clock: fakeClock('2026-12-16T12:00:00Z'),
  };
}

async function run(args: string[], cwd: string, parts: Partial<ExampleParts> = {}): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await exampleCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l), config: CONFIG, parts });
  return { code, out, err };
}

describe('lw example record', () => {
  it('writes one fixture file per API call and the screenshot of the first route beside the folder', async () => {
    const root = await tmpDir();
    const result = await run(['record', 'admin'], root, recordParts());
    expect(result).toEqual({ code: 0, out: ['recorded admin: 2 files in examples/admin/fixtures'], err: [] });
    expect(await readdir(join(root, 'examples/admin/fixtures'))).toEqual(['GET_v1_console_me.json', 'GET_v1_users__page=1.json']);
    expect(await readFile(join(root, 'examples/admin/screenshot.png'), 'utf8')).toBe(`png of ${ORIGIN}/`);
  });

  it('passes --check when the fixtures differ in their values and dates only', async () => {
    const root = await tmpDir();
    await run(['record', 'admin'], root, recordParts());
    const file = join(root, 'examples/admin/fixtures/GET_v1_users__page=1.json');
    await writeFile(file, (await readFile(file, 'utf8')).replace('2026-12-16T12:00:00Z', '2025-05-05T05:05:05Z'));
    const me = join(root, 'examples/admin/fixtures/GET_v1_console_me.json');
    await writeFile(me, (await readFile(me, 'utf8')).replace('"u1"', '"0193b8a0-7c2e-7000-8000-000000000001"'));
    await writeFile(join(root, 'examples/admin/screenshot.png'), 'an older picture');
    expect(await run(['record', 'admin', '--check'], root, recordParts())).toEqual({ code: 0, out: ['fixtures of admin match: 2 files in examples/admin/fixtures'], err: [] });
    expect(await readFile(join(root, 'examples/admin/screenshot.png'), 'utf8')).toBe('an older picture');
  });

  it('fails --check with each call that comes, goes or changes its shape, and writes nothing', async () => {
    const root = await tmpDir();
    const dir = join(root, 'examples/admin/fixtures');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'GET_v1_old.json'), JSON.stringify({ method: 'GET', path: '/v1/old', query: '', status: 200, body: {} }));
    const users = { method: 'GET', path: '/v1/users', query: 'page=1', status: 200, body: { items: 'none', at: '2026-01-01T00:00:00Z' } };
    await writeFile(join(dir, 'GET_v1_users__page=1.json'), JSON.stringify(users));
    const result = await run(['record', 'admin', '--check'], root, recordParts());
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      'fixtures of admin differ from examples/admin/fixtures; run lw example record admin:',
      '  added GET /v1/console/me',
      '  removed GET /v1/old',
      '  changed GET /v1/users?page=1: 200 {at:string,items:string} became 200 {at:string,items:[]}',
    ]);
    expect(await readdir(dir)).toEqual(['GET_v1_old.json', 'GET_v1_users__page=1.json']);
  });

  it('records the answer of each action of actions.json, and --check finds a new one', async () => {
    const root = await tmpDir();
    await run(['record', 'admin'], root, recordParts());
    const action = { page: '/users', label: 'Add user', method: 'POST', path: '/v1/users', body: { name: 'Ada' } };
    await writeFile(join(root, 'examples/admin/actions.json'), JSON.stringify({ actions: [action] }));
    const check = await run(['record', 'admin', '--check'], root, recordParts());
    expect([check.code, check.err.slice(1)]).toEqual([1, ['  added POST /v1/users']]);
    expect((await run(['record', 'admin'], root, recordParts())).out).toEqual(['recorded admin: 3 files in examples/admin/fixtures']);
  });

  it('exits 1 with build.example.fixture for a committed fixture that is not a fixture', async () => {
    const root = await tmpDir();
    const dir = join(root, 'examples/admin/fixtures');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'GET_v1_old.json'), '{}');
    const result = await run(['record', 'admin', '--check'], root, recordParts());
    expect([result.code, result.err]).toEqual([1, ['lw example record: build.example.fixture: Fixture GET_v1_old.json has no method, path, query or status. Run lw example record again.']]);
  });

  it('exits 1 with the code of an unknown example', async () => {
    expect(await run(['record', 'mobile'], await tmpDir(), recordParts())).toEqual({
      code: 1,
      out: [],
      err: ['lw example record: build.example.unknown: Config build.examples has no example mobile. Examples: admin.'],
    });
  });
});

describe('lw example build', () => {
  it('builds the example with the flags and prints the output folder', async () => {
    const root = await tmpDir();
    const bases: unknown[] = [];
    const build: ExampleParts['build'] = async (config) => {
      bases.push(config.base);
      const out = config.build?.outDir as string;
      await mkdir(out, { recursive: true });
      await writeFile(join(out, 'index.html'), '<html></html>');
    };
    const result = await run(['build', 'admin', '--out', 'site/admin', '--base', '/framework/examples/admin/'], root, { adapter: async () => makeAdapter([]), build });
    expect(result).toEqual({ code: 0, out: ['built example admin: site/admin'], err: [] });
    expect(bases).toEqual(['/framework/examples/admin/']);
  });

  it('exits 2 for a base without the last slash', async () => {
    const result = await run(['build', 'admin', '--base', '/admin'], await tmpDir(), { adapter: async () => makeAdapter([]) });
    expect(result.code).toBe(2);
    expect(result.err[0]).toBe('lw example build: --base /admin must start and end with /');
  });
});

describe('lw example list', () => {
  it('prints each entry with its defaults as JSON', async () => {
    const result = await run(['list', '--json'], '/project');
    expect(JSON.parse(result.out.join('\n'))).toEqual([{ ...ADMIN, name: 'admin', base: '/', apiPattern: '^/(v1|account|auth)/', fixtures: 'examples/admin/fixtures' }]);
  });

  it('prints one line per entry without --json', async () => {
    expect((await run(['list'], '/project')).out).toEqual(['admin  console  apps/console  Admin example']);
  });
});

describe('lw example', () => {
  it('prints the usage and exits 2 for an unknown subcommand', async () => {
    const result = await run(['publish'], '/project');
    expect(result.code).toBe(2);
    expect(result.err[0]).toMatch(/^usage: lw example record/);
  });
});

describe('exampleRoutes', () => {
  it('gives the adapter routes, then the entry routes, each once', async () => {
    expect(await exampleRoutes('/project', makeExampleEntry({ routes: ['/users', '/audit'] }), makeAdapter(['/', '/users']))).toEqual(['/', '/users', '/audit']);
  });
});
