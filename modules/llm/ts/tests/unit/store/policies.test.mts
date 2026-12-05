// A consumer replaces each decision of the llm service by its token, with no subclass.
import { dbProvider } from '@launchwrighthq/db';
import { type App, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultAnswerCheck, defaultFailover, type FakeChatDriver } from '../../../src/index.mts';
import { LLM, LLM_ANSWER_CHECK, LLM_CHAIN_WALK, LLM_FAILOVER, llmProvider } from '../../../src/store/index.mts';

const quiet = jsonLogger({ write: () => undefined });
const llm = {
  profiles: { primary: { driver: 'fake', defaultModel: 'fake-small' }, backup: { driver: 'fake', defaultModel: 'fake-large' } },
  tasks: { summarize: 'primary|backup' },
  ledger: { enabled: false },
};

let app: App;

afterEach(async () => {
  await app.shutdown();
});

async function boot(register: (a: App) => void): Promise<App> {
  const consumer = provider({ name: 'app', requires: ['llm'], register });
  app = createApp({ providers: [dbProvider, llmProvider, consumer], config: { db: { driver: 'pglite' }, llm }, logger: quiet });
  await app.boot();
  return app;
}

const ask = { messages: [{ role: 'user' as const, content: 'Hello.' }] };

/** Makes the next answer of the `primary` link blank. Each profile has its own fake driver. */
function blankPrimary(a: App): void {
  (a.get(LLM).chatDriver('primary') as FakeChatDriver).push({ text: '' });
}

describe('llm policy tokens', () => {
  it('binds the default policies', async () => {
    await boot(() => undefined);
    expect(app.get(LLM_FAILOVER)).toBe(defaultFailover);
    expect(app.get(LLM_ANSWER_CHECK)).toBe(defaultAnswerCheck);
    blankPrimary(app);
    const result = await app.get(LLM).chat('summarize', ask);
    expect(result.route).toMatchObject({ profile: 'backup', position: 1 });
  });

  it('takes a failover policy that stops at a blank answer', async () => {
    await boot((a) => a.instance(LLM_FAILOVER, (input) => (input.err.kind === 'blank' ? { action: 'stop' } : defaultFailover(input))));
    blankPrimary(app);
    await expect(app.get(LLM).chat('summarize', ask)).rejects.toMatchObject({ code: 'llm.blank' });
  });

  it('takes an answer check that lets a blank answer pass', async () => {
    await boot((a) => a.decorate(LLM_ANSWER_CHECK, (inner) => (input) => (input.result.text === '' ? {} : inner(input))));
    blankPrimary(app);
    const result = await app.get(LLM).chat('summarize', ask);
    expect(result.text).toBe('');
    expect(result.route.profile).toBe('primary');
  });

  it('binds an answer check that rejects a text answer to a required tool call', async () => {
    await boot(() => undefined);
    const check = app.get(LLM_ANSWER_CHECK);
    const facts = { driver: 'fake', profile: 'primary', model: 'fake-small' };
    const call = { model: 'fake-small', ...ask, tools: [{ name: 't', description: 'd', parameters: {} }], toolChoice: 'required' as const };
    const text = { text: 'No tool needed.', toolCalls: [], stopReason: 'end' as const, usage: {}, model: 'fake-small' };
    expect(() => check({ result: text, call, facts })).toThrow(expect.objectContaining({ kind: 'rejected', message: 'The request requires a tool call, and the answer has none.' }));
    const withTool = { ...text, toolCalls: [{ id: 'c1', name: 't', arguments: {} }] };
    expect(check({ result: withTool, call, facts })).toEqual({});
    expect(check({ result: text, call: { ...call, toolChoice: 'auto' }, facts })).toEqual({});
  });

  it('takes a chain walk that tries the last link first', async () => {
    await boot((a) => a.instance(LLM_CHAIN_WALK, ({ links }) => [...links].reverse()));
    const result = await app.get(LLM).chat('summarize', ask);
    expect(result.route).toMatchObject({ profile: 'backup', position: 0 });
    expect(app.bindings().find((b) => b.token === 'llm.chain-walk')).toMatchObject({ boundBy: 'app' });
  });
});
