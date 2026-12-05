import { describe, expect, it } from 'vitest';
import { labCtx, rootFlag } from '../../../src/commands/lab-context.mts';

describe('rootFlag', () => {
  it('takes --root DIR and --root=DIR out of the arguments', () => {
    expect(rootFlag(['list', '--root', '/tmp/p', '--json'])).toEqual({ args: ['list', '--json'], root: '/tmp/p' });
    expect(rootFlag(['--root=sub', 'pricing'])).toEqual({ args: ['pricing'], root: 'sub' });
  });

  it('leaves the words after -- alone', () => {
    expect(rootFlag(['a', '--', '--root', 'x'])).toEqual({ args: ['a', '--', '--root', 'x'] });
  });
});

describe('labCtx', () => {
  it('resolves --root against the folder that lw runs in', () => {
    expect(labCtx({ cwd: '/project', root: '../other', out: () => undefined, err: () => undefined }).root).toBe('/other');
  });
});
