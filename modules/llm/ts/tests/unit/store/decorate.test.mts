// A consumer wraps the framework LlmManager through the container, with no subclass.
import { dbProvider } from '@launchwrighthq/db';
import { type App, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import type { LlmManager } from '../../../src/index.mts';
import { LLM, llmProvider } from '../../../src/store/index.mts';

const quiet = jsonLogger({ write: () => undefined });

/** A proxy that counts the `chat` calls and passes every member to the manager. */
function counting(inner: LlmManager, calls: string[]): LlmManager {
  return new Proxy(inner, {
    get(target, prop) {
      const member = Reflect.get(target, prop, target) as unknown;
      if (prop === 'chat') {
        return (task: string, ...rest: unknown[]) => {
          calls.push(task);
          return (member as (...args: unknown[]) => unknown).call(target, task, ...rest);
        };
      }
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
}

describe('LLM decorated by a consumer provider', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('counts the chat calls of the framework manager', async () => {
    const calls: string[] = [];
    const consumer = provider({ name: 'app', requires: ['llm'], register: (a) => a.decorate(LLM, (inner) => counting(inner, calls)) });
    app = createApp({
      providers: [dbProvider, llmProvider, consumer],
      config: { db: { driver: 'pglite' }, llm: { profiles: { primary: { driver: 'fake', defaultModel: 'fake-small' } }, tasks: { summarize: 'primary' }, ledger: { enabled: false } } },
      logger: quiet,
    });
    await app.boot();
    const result = await app.get(LLM).chat('summarize', { messages: [{ role: 'user', content: 'Hello.' }] });
    expect(result.route.profile).toBe('primary');
    expect(calls).toEqual(['summarize']);
    expect(app.bindings().find((b) => b.token === 'llm')).toMatchObject({ boundBy: 'llm', decoratedBy: ['app'] });
  });
});
