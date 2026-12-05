import { describe, expect, it } from 'vitest';
import { shell } from '../../../release/publish.mts';

describe('shell', () => {
  it('stops a stuck step when its timeout passes', () => {
    expect(() => shell(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { quiet: true, timeoutMs: 300 })).toThrow(
      expect.objectContaining({ code: 'release.publish', context: { timeoutMs: 300 } }),
    );
  });
});
