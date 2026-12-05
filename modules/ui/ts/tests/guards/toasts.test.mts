// The source of the toast store imports nothing, so no kernel code reaches a browser bundle.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('the toast store source', () => {
  it('imports nothing, so no kernel reaches a browser bundle', () => {
    const source = readFileSync(fileURLToPath(new URL('../../src/services/toasts.mts', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/^import /m);
  });
});
