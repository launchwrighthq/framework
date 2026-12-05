import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiCommand } from '../../../src/index.mts';

const FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'openapi', 'job-service.json');

let cwd: string;
let out: string[];
let err: string[];
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'lw-api-command-'));
  await copyFile(FIXTURE, join(cwd, 'job-service.json'));
  out = [];
  err = [];
});
afterEach(async () => rm(cwd, { recursive: true, force: true }));

const run = (args: string[]) => apiCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l) });

describe('lw api import', () => {
  it('writes the file to the default path with the name of the document', async () => {
    expect(await run(['import', 'job-service.json'])).toBe(0);
    const text = await readFile(join(cwd, 'packages/contract/src/job-service.gen.mts'), 'utf8');
    expect(text).toContain('export function createJobServiceClient(');
    expect(text).toContain('export function fakeJobService(');
    expect(out).toEqual(['wrote packages/contract/src/job-service.gen.mts']);
  });

  it('passes --check on a current file and fails it on a stale one', async () => {
    expect(await run(['import', 'job-service.json', 'jobs.gen.mts', '--name', 'Jobs'])).toBe(0);
    expect(await run(['import', 'job-service.json', 'jobs.gen.mts', '--name', 'Jobs', '--check'])).toBe(0);
    await writeFile(join(cwd, 'jobs.gen.mts'), '// edited\n');
    expect(await run(['import', 'job-service.json', 'jobs.gen.mts', '--name', 'Jobs', '--check'])).toBe(1);
    expect(err).toEqual(['stale: jobs.gen.mts. Run lw api import job-service.json jobs.gen.mts.']);
  });

  it('prints the usage and exits 2 without a document', async () => {
    expect(await run(['import'])).toBe(2);
    expect(err[0]).toMatch(/^usage: lw api import/);
  });

  it('exits 1 with the error code for a file that is not OpenAPI', async () => {
    await writeFile(join(cwd, 'bad.json'), '{"swagger":"2.0"}');
    expect(await run(['import', 'bad.json'])).toBe(1);
    expect(err[0]).toMatch(/^api\.import\.document: /);
  });
});
