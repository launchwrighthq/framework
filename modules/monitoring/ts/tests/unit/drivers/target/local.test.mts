import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CommandRunner, LocalStackTarget } from '../../../../src/index.mts';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'lw-monitoring-local-'));
  roots.push(root);
  return join(root, 'stack');
}

describe('LocalStackTarget', () => {
  it('runs docker compose up -d for the project in the stack folder', async () => {
    const calls: Array<{ cmd: string; args: string[]; cwd: string }> = [];
    const run: CommandRunner = async (cmd, args, opts) => {
      calls.push({ cmd, args, cwd: opts.cwd });
      return { code: 0, stdout: '', stderr: '' };
    };
    const dir = folder();
    const r = await new LocalStackTarget({ dir }, { run }).apply({ project: 'mon', files: { 'compose.yml': 'name: mon\n' }, env: {} });
    expect(r).toMatchObject({ target: 'local', location: dir, started: true });
    expect(calls).toEqual([{ cmd: 'docker', args: ['compose', '--project-name', 'mon', 'up', '-d', '--remove-orphans'], cwd: dir }]);
  });

  it('a failed compose run throws monitoring.target.start, and the message holds no env value', async () => {
    const run: CommandRunner = async () => ({ code: 1, stdout: '', stderr: 'error: bad value sekret-token for MON_TOKEN\n' });
    const err = await new LocalStackTarget({ dir: folder() }, { run })
      .apply({ project: 'mon', files: { 'compose.yml': 'name: mon\n' }, env: { MON_TOKEN: 'sekret-token' } })
      .then(
        () => undefined,
        (e: unknown) => e as Error & { code: string },
      );
    expect(err?.code).toBe('monitoring.target.start');
    expect(err?.message).toContain('bad value [redacted] for MON_TOKEN');
    expect(err?.message).not.toContain('sekret');
  });
});
