import { describe, expect, it } from 'vitest';
import { devboxInputs } from '../../../src/services/step-inputs.mts';

describe('devboxInputs', () => {
  it.each([
    ['apps/web/**', ['apps/web/']],
    ['apps/web/**/*', ['apps/web/']],
    ['./package.json', ['package.json']],
    ['src/**/*.mts', ['src/*.mts']],
    ['src/**/index.mts', ['src/*/index.mts', 'src/index.mts']],
    ['**/schema.sql', ['*/schema.sql', 'schema.sql']],
    ['{apps,packages}/**', ['apps/', 'packages/']],
    ['src/*.{ts,{js,mjs}}', ['src/*.js', 'src/*.mjs', 'src/*.ts']],
    ['src/+(a|b)/x.ts', ['src/*/x.ts']],
    ['docs/release notes.md', ['docs/release?notes.md']],
  ])('gives the devbox patterns of %s', (glob, patterns) => {
    expect(devboxInputs([glob])).toEqual(patterns);
  });

  it('sorts the patterns of every glob and names each one once', () => {
    expect(devboxInputs(['b/**', 'a.json', 'b/**/*'])).toEqual(['a.json', 'b/']);
  });
});
