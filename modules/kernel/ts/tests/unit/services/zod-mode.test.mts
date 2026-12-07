// zod probes `Function` when it builds its first object schema, unless jitless is set first. A page
// policy without 'unsafe-eval' reports that probe on each page load.
import { afterEach, describe, expect, it, vi } from 'vitest';

async function zodAfterMode(): Promise<typeof import('zod').z> {
  vi.resetModules();
  await import('../../../src/services/zod-mode.mts');
  return (await import('zod')).z;
}

afterEach(async () => {
  delete (await import('zod')).z.config().jitless;
  vi.unstubAllGlobals();
});

describe('zod-mode', () => {
  it('sets zod jitless in a page that has a document', async () => {
    vi.stubGlobal('document', {});
    const z = await zodAfterMode();
    expect(z.config().jitless).toBe(true);
  });

  it('keeps the zod parser compiler in Node with no document', async () => {
    const z = await zodAfterMode();
    expect(z.config().jitless).toBeUndefined();
  });
});
