import { describe, expect, it } from 'vitest';
import { withRunOutputIgnored } from '../../../src/services/gitignore.mts';

describe('withRunOutputIgnored', () => {
  it('appends the devbox output folder to a .gitignore that lacks it', () => {
    expect(withRunOutputIgnored(null)).toBe('/.build/\n');
    expect(withRunOutputIgnored('node_modules/')).toBe('node_modules/\n/.build/\n');
    expect(withRunOutputIgnored('node_modules/\n')).toBe('node_modules/\n/.build/\n');
  });

  it('keeps a .gitignore that already ignores the folder in any form', () => {
    for (const text of ['dist/\n/.build/\n', '.build\n', '  .build/  \n', '/.build\n']) expect(withRunOutputIgnored(text)).toBe(text);
  });
});
