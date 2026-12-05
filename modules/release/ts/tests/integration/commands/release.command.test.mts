import { describe, expect, it } from 'vitest';
import { releaseCommand } from '../../../src/index.mts';
import { repo, sink } from '../../support/repo.mts';

async function run(cwd: string, args: string[], config: Record<string, unknown> = {}): Promise<{ code: number; out: string[]; err: string[]; commands: string[] }> {
  const out = sink();
  const err = sink();
  const commands: string[] = [];
  const code = await releaseCommand.run(args, {
    cwd,
    out: out.write,
    err: err.write,
    config,
    now: new Date('2026-11-20T00:00:00Z'),
    run: (command) => {
      commands.push(command);
      return 0;
    },
  });
  return { code, out: out.lines, err: err.lines, commands };
}

describe('lw release', () => {
  it('runs the verify command and the base branch of config section release', async () => {
    const r = await repo('0.1.0');
    r.git('checkout', '-q', '-b', 'trunk');
    r.commit('feat: first feature');
    const result = await run(r.root, [], { release: { base: 'trunk', verify: 'make gate' } });
    expect(result.code).toBe(0);
    expect(result.commands).toEqual(['make gate']);
    expect(r.read('VERSION')).toBe('0.2.0\n');
    expect(result.out.at(-1)).toBe('push with: git push --atomic origin trunk refs/tags/v0.2.0');
  });

  it('gives each git call the budget of config key release.gitTimeoutMs', async () => {
    const r = await repo('0.1.0');
    r.commit('fix: a fix');
    // No git process starts and ends within 1 ms, so the first call runs past the budget.
    const result = await run(r.root, ['--dry-run'], { release: { gitTimeoutMs: 1 } });
    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(/^release: release\.git: cannot run git status/);
  });

  it('prints the plan of a named version on a dry run', async () => {
    const r = await repo('0.1.0');
    r.commit('fix: a fix');
    const result = await run(r.root, ['1.0.0', '--dry-run']);
    expect(result.code).toBe(0);
    expect(result.out[0]).toBe('release 0.1.0 -> 1.0.0 (explicit: named by the argument)');
    expect(r.read('VERSION')).toBe('0.1.0\n');
  });

  it('refuses an unknown option, two bumps, a bad bump and a bad config key', async () => {
    const r = await repo('0.1.0');
    r.commit('fix: a fix');
    expect((await run(r.root, ['--force'])).code).toBe(2);
    expect((await run(r.root, ['patch', 'minor'])).err[0]).toBe('lw release takes one bump, not patch minor');
    expect((await run(r.root, ['huge'])).code).toBe(2);
    const bad = await run(r.root, [], { release: { stamp: 'x' } });
    expect(bad.code).toBe(1);
    expect(bad.err[0]).toMatch(/^release: release\.config\.invalid: config key release/);
  });
});
