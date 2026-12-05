import { describe, expect, it } from 'vitest';
import { createApp, jsonLogger } from '../../../src/index.mts';

describe('HealthRegistry', () => {
  it('runs every check and reports a thrown check as not ok', async () => {
    const app = createApp({ providers: [], config: {}, logger: jsonLogger({ write: () => undefined }) });
    app.health.register('db', async () => ({ ok: true }));
    app.health.register('cache', async () => {
      throw new Error('refused');
    });
    expect(await app.health.run()).toEqual({ db: { ok: true }, cache: { ok: false, detail: 'refused' } });
  });
});
