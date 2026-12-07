import { BootError, CONFIG, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { perfConfig, perfProvider } from '../../src/index.mts';

describe('perfProvider', () => {
  it('boots with no perf section and binds nothing', async () => {
    const app = createApp({ providers: [perfProvider], config: {} });
    await app.boot();
    expect(app.get(CONFIG).section('perf')).toEqual(perfConfig.parse(undefined));
    expect(app.bindings().filter((b) => b.boundBy === 'perf')).toEqual([]);
  });

  it('fails boot with a BootError that names the perf section for an unknown key', async () => {
    const err = await Promise.resolve()
      .then(() => createApp({ providers: [perfProvider], config: { perf: { budget: {} } } }).boot())
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as Error).message).toContain('"perf"');
  });
});
