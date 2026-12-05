import { describe, expect, it } from 'vitest';
import { applyGitConfig, type GitRunner, parseDevConfig } from '../../../src/index.mts';
import { rejection } from '../../support/process.mts';

describe('git config on start', () => {
  function fakeGit(values: Record<string, string>, fail?: string) {
    const calls: string[][] = [];
    const run: GitRunner = async (args) => {
      calls.push(args);
      const key = args.at(-1)!;
      if (args[2] === '--get') return key in values ? { code: 0, stdout: `${values[key]}\n`, stderr: '' } : { code: 1, stdout: '', stderr: '' };
      if (args[2] === fail) return { code: 3, stdout: '', stderr: 'error: invalid key: bad\n' };
      values[args[2]!] = key;
      return { code: 0, stdout: '', stderr: '' };
    };
    return { calls, run, values };
  }

  it('sets only the keys whose value differs, in the local config', async () => {
    const git = fakeGit({ 'pull.rebase': 'true' });
    const lines: string[] = [];
    const changed = await applyGitConfig('/repo', { 'core.hooksPath': '.githooks', 'pull.rebase': 'true' }, git.run, (l) => lines.push(l));
    expect(changed).toEqual(['core.hooksPath']);
    expect(git.calls).toEqual([
      ['config', '--local', '--get', 'core.hooksPath'],
      ['config', '--local', 'core.hooksPath', '.githooks'],
      ['config', '--local', '--get', 'pull.rebase'],
    ]);
    expect(lines).toEqual(['git config core.hooksPath set to .githooks']);
  });

  it('fails with dev.git.config and the git message when git refuses a key', async () => {
    const git = fakeGit({}, 'core.bad');
    const err = await rejection(applyGitConfig('/repo', { 'core.bad': 'x' }, git.run, () => undefined));
    expect(err.code).toBe('dev.git.config');
    expect(err.message).toBe('git config core.bad failed: error: invalid key: bad');
  });

  it('checks the keys of dev.git and turns a boolean into text', () => {
    expect(parseDevConfig({ dev: { git: { 'core.hooksPath': '.githooks', 'pull.rebase': true } } }).git).toEqual({ 'core.hooksPath': '.githooks', 'pull.rebase': 'true' });
    expect(() => parseDevConfig({ dev: { git: { hooksPath: 'x' } } })).toThrow(/dev\.git/);
  });
});
