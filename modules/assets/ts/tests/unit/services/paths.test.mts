import { describe, expect, it } from 'vitest';
import { globMatcher, plainPathProblem, setPathProblem, staticPart } from '../../../src/services/paths.mts';

describe('plainPathProblem', () => {
  it('accepts a path of plain names', () => {
    expect(plainPathProblem('lab/run-1/runs/out.json')).toBeUndefined();
  });

  it.each([
    ['lab/x/../y', 'has an empty, "." or ".." segment'],
    ['lab/./y', 'has an empty, "." or ".." segment'],
    ['lab/.cache/y', 'has the dot segment ".cache"'],
    ['/etc/passwd', 'is absolute'],
    ['lab\\x', 'holds a backslash or a NUL byte'],
  ])('refuses the path %s', (path, problem) => {
    expect(plainPathProblem(path)).toBe(problem);
  });
});

describe('setPathProblem', () => {
  it('refuses a set path that leaves the repository', () => {
    expect(setPathProblem('../shared/data')).toBe('path "../shared/data" has an empty, "." or ".." segment; a set path stays inside the repository');
  });

  it('accepts a folder glob with a star segment', () => {
    expect(setPathProblem('lab/*/runs')).toBeUndefined();
  });
});

describe('globMatcher', () => {
  it('splits a path into the matched folder and the rest', () => {
    expect(globMatcher('lab/*/runs').exec('lab/exp-1/runs/a/b.json')?.slice(1)).toEqual(['lab/exp-1/runs', 'a/b.json']);
  });

  it('does not let a star cross a folder', () => {
    expect(globMatcher('lab/*/runs').exec('lab/a/b/runs/x')).toBeNull();
  });
});

describe('staticPart', () => {
  it('keeps the segments before the first wildcard', () => {
    expect([staticPart('lab/*/runs'), staticPart('apps/ml/data'), staticPart('*/x')]).toEqual(['lab', 'apps/ml/data', '']);
  });
});
