import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { restartFile, restartTargets, takeRestartRequest, writeRestartRequest } from '../../../src/index.mts';
import { PRIVATE_FILE_MODE } from '../../support/host.mts';
import { tempDir } from '../../support/project.mts';

const SURFACES = ['api', 'web', 'admin.serve', 'admin.beat', 'jobs.worker-1', 'jobs.worker-2'];

describe('restartTargets', () => {
  it('expands an app and a process with a count to its surfaces', () => {
    expect(restartTargets(['admin'], SURFACES)).toEqual(['admin.serve', 'admin.beat']);
    expect(restartTargets(['jobs.worker', 'api'], SURFACES)).toEqual(['api', 'jobs.worker-1', 'jobs.worker-2']);
    expect(restartTargets(['web'], SURFACES)).toEqual(['web']);
  });

  it('refuses a name of no surface with dev.surface.unknown', () => {
    expect(() => restartTargets(['nope', 'api'], SURFACES)).toThrow(expect.objectContaining({ code: 'dev.surface.unknown', message: expect.stringContaining('Unknown surface nope') as unknown }));
  });
});

describe('restart request file', () => {
  it('writes the names once, and the run takes and removes them', async () => {
    const root = await tempDir();
    const file = restartFile(root, 'local');
    expect(file).toBe(join(root, '.lw', 'run', 'dev-local.restart'));
    expect(await takeRestartRequest(file)).toBeNull();
    await writeRestartRequest(file, ['api', 'web']);
    expect((await stat(file)).mode & 0o777).toBe(PRIVATE_FILE_MODE);
    expect(await readFile(file, 'utf8')).toBe('api\nweb\n');
    expect(await takeRestartRequest(file)).toEqual(['api', 'web']);
    expect(await takeRestartRequest(file)).toBeNull();
  });
});
