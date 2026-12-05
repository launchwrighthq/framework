import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { routes } from '@launchwrighthq/http';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCatalogue, clientName, contractCommand, endpoint, renderClient, renderPythonClient, snake, tsType, z } from '../../../src/index.mts';
import table from '../../support/routes.mts';
import { bearer, bootApi, EDITOR } from '../../support/api.mts';

const here = dirname(fileURLToPath(import.meta.url));
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lw-api-client-'));
});
afterAll(async () => rm(dir, { recursive: true, force: true }));

const USAGE = `import { ApiClientError, createClient, type V1NotesListOutput } from './api.gen.mts';

const api = createClient({ baseUrl: 'https://api.example.com', headers: { authorization: 'Bearer lw_x' } });

export async function use(): Promise<string> {
  const page: V1NotesListOutput = await api.v1.notes.list({ q: 'Wel', page: 2 });
  const all = await api.v1.notes.list();
  const one = await api.v1.notes.get({ id: 'c1' });
  const made = await api.v1.notes.create({ name: 'Sage' }, { idempotencyKey: 'k' });
  const published = await api.v1.notes.publish({ id: 'c1' });
  const status: 'draft' | 'published' = published.status;
  const v2 = await api.v2.notes.list({ cursor: 'x' });
  const next: string | null = v2.next;
  // @ts-expect-error id is required
  await api.v1.notes.get({});
  // @ts-expect-error name must be a string
  await api.v1.notes.create({ name: 1 });
  // @ts-expect-error no such method
  await api.v1.notes.remove({ id: 'c1' });
  if (made instanceof ApiClientError) return 'never';
  return [page.page, all.items.length, one.name, status, next].join();
}
`;

describe('the typed client', () => {
  it('names methods by resource and action', () => {
    const cat = buildCatalogue([table]);
    expect(cat.entries.map((e) => clientName(e).join('.'))).toEqual([
      'notes.list',
      'notes.get',
      'notes.create',
      'notes.publish',
      'broken.list',
      'ping.list',
      'notes.list',
    ]);
    const named = routes((r) => r.api({ version: 'v1' }, (a) => a.post('/auth/magic', endpoint({ summary: 'x', permission: null, handle: () => null }), { id: 'magic-link.request' })));
    expect(clientName(buildCatalogue([named]).entries[0] as never)).toEqual(['magicLink', 'request']);
  });

  it('writes TS types from JSON Schema', () => {
    expect(tsType({ type: 'object', properties: { a: { type: 'string' }, b: { type: ['number', 'null'] } }, required: ['a'] })).toBe('{\n  a: string;\n  b?: number | null;\n}');
    expect(tsType({ enum: ['x', 'y'] })).toBe('"x" | "y"');
    expect(tsType({ type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'integer' }] } })).toBe('Array<string | number>');
    expect(tsType({ type: 'object', additionalProperties: { type: 'boolean' } })).toBe('{\n  [key: string]: boolean;\n}');
    expect(tsType({ $ref: '#/$defs/x' })).toBe('unknown');
  });

  it('compiles against the fixture catalogue and refuses wrong calls', async () => {
    await writeFile(join(dir, 'api.gen.mts'), renderClient(buildCatalogue([table])));
    await writeFile(join(dir, 'usage.mts'), USAGE);
    const program = ts.createProgram([join(dir, 'usage.mts')], {
      strict: true,
      noEmit: true,
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      allowImportingTsExtensions: true,
      noUncheckedIndexedAccess: true,
      lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'],
      types: [],
    });
    const diagnostics = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(diagnostics).toEqual([]);
  });

  it('calls the API through fetch', async () => {
    const api = await bootApi();
    try {
      const key = await api.key(EDITOR, ['notes.read', 'notes.write', 'notes.publish']);
      const file = join(dir, 'runtime.gen.mts');
      await writeFile(file, renderClient(buildCatalogue([table])));
      const mod = (await import(pathToFileURL(file).href)) as { createClient: (o: unknown) => any; ApiClientError: new (...a: unknown[]) => Error };
      const client = mod.createClient({
        baseUrl: 'http://localhost/',
        headers: () => bearer(key),
        fetch: (url: string, init: RequestInit) => api.hono.request(url, init),
      });
      expect(await client.v1.notes.list({ q: 'Dra' })).toEqual({ items: [{ id: 'c2', name: 'Draft', status: 'published' }], page: 1 });
      expect(await client.v1.notes.get({ id: 'c1' })).toMatchObject({ id: 'c1' });
      const made = await client.v1.notes.create({ name: 'Sage' }, { idempotencyKey: 'once' });
      expect(await client.v1.notes.create({ name: 'Sage' }, { idempotencyKey: 'once' })).toEqual(made);
      const err = await client.v1.notes.create({ name: 'S' }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(mod.ApiClientError);
      expect(err).toMatchObject({ status: 400, code: 'api.input.invalid' });
    } finally {
      await api.close();
    }
  });

  it('refuses two endpoints with one client name', () => {
    const e = endpoint({ summary: 'x', permission: null, handle: () => null });
    const twice = routes((r) =>
      r.api({ version: 'v1' }, (a) => {
        a.get('/things', e);
        a.get('/things/', e, { id: 'things.list' });
      }),
    );
    expect(() => renderClient(buildCatalogue([twice]))).toThrow(expect.objectContaining({ code: 'api.client.collision' }));
  });
});

describe('lw contract', () => {
  it('writes the client and one OpenAPI document per version, and --check finds stale files', async () => {
    const project = join(dir, 'project');
    await mkdir(project, { recursive: true });
    const out: string[] = [];
    const err: string[] = [];
    const opts = { cwd: project, out: (l: string) => out.push(l), err: (l: string) => err.push(l), sources: [join(here, '../../support/routes.mts')] };
    expect(await contractCommand.run([], opts)).toBe(0);
    expect(out).toContain('wrote packages/contract/src/api.gen.mts');
    expect(out).toContain('wrote contracts/api/v1.openapi.json');
    expect(out).toContain('wrote contracts/api/v2.openapi.json');
    expect(await readFile(join(project, 'packages/contract/src/api.gen.mts'), 'utf8')).toContain('export function createClient');
    expect(await contractCommand.run(['--check'], opts)).toBe(0);
    await writeFile(join(project, 'contracts/api/v1.openapi.json'), '{}\n');
    expect(await contractCommand.run(['--check'], opts)).toBe(1);
    expect(err).toEqual(['stale: contracts/api/v1.openapi.json. Run lw contract.']);
    expect(await contractCommand.run(['a', 'b'], opts)).toBe(2);
  });

  it('writes the snapshot, tables.py and the Python client for a Python app, and --check finds a stale tables.py', async () => {
    const project = join(dir, 'python-project');
    await mkdir(join(project, 'apps/ai/src/app_ai'), { recursive: true });
    await writeFile(join(project, 'apps/ai/src/app_ai/__init__.py'), '');
    const out: string[] = [];
    const err: string[] = [];
    const rendered: string[] = [];
    const python = async (_code: string, input: string): Promise<string> => {
      rendered.push(input);
      const snapshot = JSON.parse(input) as { tables: Array<{ name: string }> };
      return `# tables: ${snapshot.tables.map((t) => t.name).join(', ')}\n`;
    };
    const opts = {
      cwd: project,
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
      sources: [join(here, '../../support/routes.mts')],
      schemaSources: [join(here, '../../../../../audit/ts/src/schema.mts')],
      config: { db: { tables: { audit: { log: 'audit_events' } } } },
      python,
    };
    expect(await contractCommand.run([], opts)).toBe(0);
    expect(out).toContain('wrote contracts/db/snapshot.json');
    expect(out).toContain('wrote apps/ai/src/app_ai/tables.py');
    expect(out).toContain('wrote apps/ai/src/app_ai/api_client.py');
    expect(await readFile(join(project, 'apps/ai/src/app_ai/tables.py'), 'utf8')).toBe('# tables: audit_events\n');
    expect(JSON.parse(rendered[0] as string)).toEqual(JSON.parse(await readFile(join(project, 'contracts/db/snapshot.json'), 'utf8')));
    const client = await readFile(join(project, 'apps/ai/src/app_ai/api_client.py'), 'utf8');
    expect(client).toContain('class ApiClient:');
    expect(client).toContain('self.v1 = _V1(t)');
    expect(client).toContain('def publish(self, data: Mapping[str, Any], *, idempotency_key: str | None = None) -> Any:');
    expect(client).toContain('return self._t.call("POST", "/v1/notes/:id/publish", data, idempotency_key)');

    expect(await contractCommand.run(['--check'], opts)).toBe(0);
    await writeFile(join(project, 'apps/ai/src/app_ai/tables.py'), '# edited\n');
    expect(await contractCommand.run(['--check'], opts)).toBe(1);
    expect(err).toEqual(['stale: apps/ai/src/app_ai/tables.py. Run lw contract.']);
  });

  it('names Python methods in snake case and keeps clear of keywords', () => {
    expect(snake('notesList')).toBe('notes_list');
    expect(snake('import')).toBe('import_');
    expect(snake('magic-link')).toBe('magic_link');
    expect(renderPythonClient(buildCatalogue([table]))).toContain('self.notes = _V1Notes(t)');
  });

  it('reports a source that does not import', async () => {
    const err: string[] = [];
    const code = await contractCommand.run([], { cwd: dir, out: () => undefined, err: (l) => err.push(l), sources: ['./missing.mts'] });
    expect(code).toBe(1);
    expect(err[0]).toMatch(/^api\.contract\.import: /);
  });

  it('keeps z on the public API for endpoint files', () => {
    expect(z.string().parse('x')).toBe('x');
  });
});
