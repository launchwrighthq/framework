import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { devCommands, type DevContext, logFile, logsDir, runDev } from '../../../src/index.mts';
import { until } from '../../support/process.mts';
import { testProject } from '../../support/project.mts';

/** A surface that prints seven lines, then waits. */
const TALKER = {
  dev: {
    project: 'fixture',
    envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' },
    surfaces: { talker: { cmd: 'for i in 1 2 3 4 5 6 7; do echo "line $i"; done; exec sleep 30' } },
  },
};

const aborts: AbortController[] = [];
afterEach(() => {
  for (const c of aborts.splice(0)) c.abort();
});

function command(ctx: DevContext, name: string) {
  const spec = devCommands(async () => ctx).find((c) => c.name === name);
  if (!spec) throw new Error(`no command ${name}`);
  return spec;
}

async function text(file: string): Promise<string | undefined> {
  return readFile(file, 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return undefined;
    throw cause;
  });
}

describe('SurfaceLogs', () => {
  it('writes a 0600 log file per surface that lw dev logs reads from another context', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const run = runDev(t.ctx({ config: TALKER }), { services: false });
    const file = logFile(logsDir(t.root, 'local'), 'talker');
    await until(async () => ((await text(file))?.includes('line 7') ? true : undefined), 'the seventh line in the log file');
    expect((await stat(file)).mode & 0o777).toBe(0o600);

    const reader: string[] = [];
    const ctx = t.ctx({ config: TALKER, out: (l) => reader.push(l) });
    expect(await command(ctx, 'dev logs').run(['talker'], { lines: '5' })).toBe(0);
    expect(reader).toEqual(['line 3', 'line 4', 'line 5', 'line 6', 'line 7']);
    reader.length = 0;
    expect(await command(ctx, 'dev logs').run([], { lines: '2' })).toBe(0);
    expect(reader).toEqual(['[talker] line 6', '[talker] line 7']);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('writes no log file and says so once when git does not ignore the log folder', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const shown: string[] = [];
    const git = async (args: string[]) => ({ code: args[0] === 'check-ignore' ? 1 : 0, stdout: '', stderr: '' });
    const ctx = t.ctx({ config: TALKER, git, supervisor: { killAfterMs: 500, out: (_n, l) => shown.push(l) } });
    const run = runDev(ctx, { services: false });
    await until(() => (shown.includes('line 7') ? true : undefined), 'the seventh line on the terminal');
    t.controller.abort();
    expect(await run).toBe(0);
    expect(t.lines.err.filter((l) => l.startsWith('dev.logs.'))).toEqual(['dev.logs.tracked: git does not ignore .lw/run/logs, so the run writes no log file. Add .lw/ to .gitignore.']);
    expect(await readdir(join(t.root, '.lw', 'run'))).not.toContain('logs');
  });

  it('fails lw dev logs when the run of the env has no log file', async () => {
    const t = await testProject();
    expect(await command(t.ctx(), 'dev logs').run([], {})).toBe(1);
    expect(t.lines.err).toEqual([`lw dev logs: no log file in ${logsDir(t.root, 'local')}`]);
  });
});
