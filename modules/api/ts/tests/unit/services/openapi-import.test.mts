import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ImportDocument, pascal, renderImport, sampleOf } from '../../../src/index.mts';

const FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'openapi', 'job-service.json');
const doc = JSON.parse(readFileSync(FIXTURE, 'utf8')) as ImportDocument;

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lw-api-import-'));
  await writeFile(join(dir, 'jobs.gen.mts'), renderImport(doc, 'JobService', 'fixtures/openapi/job-service.json'));
});
afterAll(async () => rm(dir, { recursive: true, force: true }));

const USAGE = `import { createJobServiceClient, fakeJobService, type JobServiceJob } from './jobs.gen.mts';

const api = createJobServiceClient({ baseUrl: 'https://jobs.example.com', fetch: fakeJobService() });

export async function use(): Promise<string> {
  const job: JobServiceJob = await api.get_job({ job_id: 'j1' });
  const made = await api.create_job({ body: { kind: 'render', input: { a: 'b' } } });
  const list = await api.list_jobs({ limit: 5 });
  // @ts-expect-error kind must be a JobKind
  await api.create_job({ body: { kind: 'paint', input: {} } });
  // @ts-expect-error job_id is required
  await api.get_job({});
  return [job.state, made.queued, list.length].join();
}
`;

describe('renderImport', () => {
  it('writes types and a client that compile and refuse wrong calls', async () => {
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

  it('answers each operation from the fake: the example, a sample or a handler', async () => {
    const mod = (await import(pathToFileURL(join(dir, 'jobs.gen.mts')).href)) as Record<string, any>;
    const api = mod.createJobServiceClient({
      baseUrl: 'https://jobs.example.com',
      fetch: mod.fakeJobService({ create_job: (input: { body: { kind: string } }) => ({ id: `new-${input.body.kind}`, queued: true }) }),
    });
    expect(await api.get_job({ job_id: 'j1' })).toEqual({ id: 'j1', kind: 'render', state: 'done', progress: 1, error: null });
    expect(await api.create_job({ body: { kind: 'transcode', input: {} } })).toEqual({ id: 'new-transcode', queued: true });
    expect(await api.list_jobs({})).toEqual([]);
  });

  it('throws the service error on a route the fake does not know', async () => {
    const mod = (await import(pathToFileURL(join(dir, 'jobs.gen.mts')).href)) as Record<string, any>;
    const fetch = mod.fakeJobService();
    const res = await fetch('https://jobs.example.com/nope', { method: 'GET' });
    expect(res.status).toBe(404);
  });

  it('refuses a document without operation ids', () => {
    const bad = { openapi: '3.1.0', paths: { '/x': { get: { responses: {} } } } } as ImportDocument;
    expect(() => renderImport(bad, 'X', 'x.json')).toThrow(expect.objectContaining({ code: 'api.import.operation' }));
  });

  it('refuses a file that is not OpenAPI 3', () => {
    expect(() => renderImport({ paths: {} }, 'X', 'x.json')).toThrow(expect.objectContaining({ code: 'api.import.document' }));
  });
});

describe('sampleOf', () => {
  it('follows refs and picks the default, the first enum value and the non-null variant', () => {
    const schemas = doc.components?.schemas ?? {};
    expect(sampleOf({ $ref: '#/components/schemas/JobAccepted' }, schemas)).toEqual({ id: '', queued: true });
    expect(sampleOf({ $ref: '#/components/schemas/Job' }, schemas)).toEqual({ id: '', kind: 'render', state: 'queued', progress: 0, error: '' });
  });
});

describe('pascal', () => {
  it('turns a file name into a type name', () => {
    expect(pascal('job-service')).toBe('JobService');
    expect(pascal('2fa')).toBe('Api2fa');
  });
});
