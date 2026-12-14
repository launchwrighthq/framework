import { createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { opsCommand, opsProvider } from '../../../src/index.mts';

/** The values of the config: fake keys that the output must never hold. */
const RUNPOD_VALUE = 'rp-fake-value-1234';

const CONFIG = {
  gpu: { fleet: { drivers: { runpod: { apiKey: RUNPOD_VALUE } } } },
  llm: { profiles: { deepseek: { driver: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', keyRef: 'LLM_DEEPSEEK_API_KEY' } } },
  ops: { alerts: { default: 'fake' } },
};

async function discover(config: Record<string, unknown>): Promise<{ code: number; out: string[] }> {
  const app = createApp({ providers: [opsProvider], config: { ops: { alerts: { default: 'fake' } } } });
  await app.boot();
  const out: string[] = [];
  const code = await opsCommand.run(['status', '--discover'], { app, config, out: (l) => out.push(l), err: () => undefined });
  await app.shutdown();
  return { code, out };
}

describe('lw ops status --discover', () => {
  it('lists the runpod and deepseek accounts with their key names and no value', async () => {
    const r = await discover(CONFIG);
    expect(r.code).toBe(0);
    expect(r.out).toEqual([
      'runpod/gpu  gpu.fleet.drivers.runpod  RUNPOD_API_KEY  probe',
      'deepseek/llm  llm.profiles.deepseek  LLM_DEEPSEEK_API_KEY (secrets store)  probe',
    ]);
    expect(r.out.join('\n')).not.toContain(RUNPOD_VALUE);
  });

  it('says when an explicit account replaces one, a skip removes one, or discovery is off', async () => {
    const r = await discover({ ...CONFIG, ops: { status: { accounts: [{ driver: 'runpod', label: 'gpu', apiKey: 'x' }] } }, opsStatus: { skip: ['deepseek/llm'] } });
    expect(r.out).toEqual([
      'runpod/gpu  gpu.fleet.drivers.runpod  RUNPOD_API_KEY  replaced by ops.status.accounts',
      'deepseek/llm  llm.profiles.deepseek  LLM_DEEPSEEK_API_KEY (secrets store)  skipped by opsStatus.skip',
    ]);
    expect((await discover({ ...CONFIG, opsStatus: { discover: false } })).out).toEqual(['discovery is off (opsStatus.discover is false)']);
  });
});
