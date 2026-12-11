// The service: chain walk, retry-same versus failover-next, the ledger rows, flags, prompts and the cap.
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeCacheDriver } from '@launchwrighthq/cache';
import { BaseDriver, BootError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import {
  CHAT_SPEC_VERSION,
  type ChatCall,
  type ChatDriver,
  type ChatEvent,
  ConcurrencyCap,
  FakeChatDriver,
  type LlmDeps,
  type LlmEvent,
  LlmError,
  LlmManager,
  llmConfig,
  knownRates,
  MemoryLedger,
  mergedOptions,
  OMIT,
  PromptLibrary,
  withoutOmit,
} from '../../../src/index.mts';

const PROMPTS = fileURLToPath(new URL('../../../../fixtures/prompts', import.meta.url));

function httpError(status: number, retryAfterMs?: number): LlmError {
  const kind = status === 429 ? 'rate_limit' : status >= 500 ? 'server' : status === 401 ? 'auth' : 'invalid_request';
  return new LlmError({ kind, status, driver: 'scripted', ...(retryAfterMs === undefined ? {} : { retryAfterMs }) }, `HTTP ${status}`);
}

function setup(cfg: Record<string, unknown> = {}, deps: LlmDeps = {}) {
  const fakes: Record<string, FakeChatDriver> = { a: new FakeChatDriver({ name: 'scripted' }), b: new FakeChatDriver({ name: 'scripted' }) };
  const config = llmConfig.parse({
    profiles: { a: { driver: 'scripted', defaultModel: 'model-a' }, b: { driver: 'scripted', defaultModel: 'model-b' } },
    tasks: { summarize: 'a|b' },
    ...cfg,
  });
  const ledger = new MemoryLedger();
  const sleeps: number[] = [];
  const m = new LlmManager(config, { ledger, sleep: async (ms) => void sleeps.push(ms), random: () => 1, ...deps });
  m.extend('scripted', { chat: (p) => fakes[p.name] as FakeChatDriver });
  return { m, ledger, sleeps, fakes };
}

const ask = { messages: [{ role: 'user' as const, content: 'Summarize this.' }] };

async function failure(p: Promise<unknown>): Promise<LlmError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LlmError);
  return err as LlmError;
}

describe('failover and retry', () => {
  it('fails over from a blank answer to the next profile and writes a ledger row for both', async () => {
    const { m, ledger, fakes } = setup();
    fakes.a?.push({ text: '' });
    const r = await m.chat('summarize', ask);
    expect(r.route).toMatchObject({ profile: 'b', position: 1, attempt: 1, source: 'task' });
    expect(ledger.rows.map((row) => [row.profile, row.chainPosition, row.status, row.errorKind])).toEqual([
      ['a', 0, 'error', 'blank'],
      ['b', 1, 'ok', null],
    ]);
  });

  it('does not fail over on a malformed request (HTTP 400) and reports a caller error', async () => {
    const { m, ledger, fakes } = setup();
    fakes.a?.push(httpError(400));
    const err = await failure(m.chat('summarize', ask));
    expect(err.code).toBe('llm.request.invalid');
    expect(err.kind).toBe('invalid_request');
    expect(fakes.b?.calls).toHaveLength(0);
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]).toMatchObject({ profile: 'a', status: 'error', httpStatus: 400, errorKind: 'invalid_request' });
  });

  it('retries a 429 on the same link after retry-after', async () => {
    const { m, ledger, sleeps, fakes } = setup();
    fakes.a?.push(httpError(429, 2000));
    const r = await m.chat('summarize', ask);
    expect(sleeps).toEqual([2000]);
    expect(r.route).toMatchObject({ profile: 'a', attempt: 2 });
    expect(ledger.rows.map((row) => [row.profile, row.attempt, row.status])).toEqual([
      ['a', 1, 'error'],
      ['a', 2, 'ok'],
    ]);
  });

  it('fails over at once when retry-after is longer than retry.maxMs', async () => {
    const { m, sleeps, fakes } = setup();
    fakes.a?.push(httpError(429, 120_000));
    const r = await m.chat('summarize', ask);
    expect(sleeps).toEqual([]);
    expect(r.route.profile).toBe('b');
  });

  it('retries a 5xx with backoff, then fails over when the retries end', async () => {
    const { m, ledger, sleeps, fakes } = setup();
    fakes.a?.push(httpError(503), httpError(502), httpError(500));
    const r = await m.chat('summarize', ask);
    expect(sleeps).toEqual([500, 1000]);
    expect(r.route.profile).toBe('b');
    expect(ledger.rows.map((row) => `${row.profile}#${row.attempt}:${row.status}`)).toEqual(['a#1:error', 'a#2:error', 'a#3:error', 'b#1:ok']);
  });

  it('fails over on a refused credential and on a refusal, without a retry', async () => {
    const { m, sleeps, fakes } = setup({ profiles: { a: { driver: 'scripted', defaultModel: 'x' }, b: { driver: 'scripted', defaultModel: 'y' }, c: { driver: 'scripted', defaultModel: 'z' } }, tasks: { summarize: 'a|b|c' } });
    fakes['c'] = new FakeChatDriver({ name: 'scripted' });
    fakes.a?.push(httpError(401));
    fakes.b?.push({ text: 'I cannot help with that.', stopReason: 'refusal' });
    const r = await m.chat('summarize', ask);
    expect(sleeps).toEqual([]);
    expect(r.route.profile).toBe('c');
  });

  it('fails over from an answer that is not the JSON that the schema asks for, and parses the JSON', async () => {
    const { m, fakes } = setup();
    fakes.a?.push({ text: 'Sure! Here it is.' });
    fakes.b?.push({ text: '```json\n{"answer":"Paris"}\n```' });
    const r = await m.chat('summarize', { ...ask, schema: { schema: { type: 'object' } } });
    expect(r.json).toEqual({ answer: 'Paris' });
    expect(r.route.profile).toBe('b');
  });

  it('throws llm.chain.failed that names every failed link when all fail', async () => {
    const { m, fakes } = setup();
    fakes.a?.push(httpError(401));
    fakes.b?.push({ text: '' });
    const err = await failure(m.chat('summarize', ask));
    expect(err.code).toBe('llm.chain.failed');
    expect(err.kind).toBe('blank');
    expect(err.message).toContain('0: a:model-a llm.auth');
    expect(err.message).toContain('1: b:model-b llm.blank');
  });

  it('stops on a caller abort', async () => {
    const { m, fakes } = setup();
    const ac = new AbortController();
    ac.abort();
    fakes.a?.push(new Error('aborted by the caller'));
    const err = await failure(m.chat('summarize', ask, { signal: ac.signal }));
    expect(err.kind).toBe('aborted');
    expect(fakes.b?.calls).toHaveLength(0);
  });
});

describe('routing', () => {
  it('takes a per-request chain, and refuses a bad one as a caller error', async () => {
    const { m } = setup();
    expect((await m.chat('summarize', ask, { chain: 'b:other-model' })).route).toMatchObject({ profile: 'b', model: 'other-model', source: 'request' });
    expect((await failure(m.chat('summarize', ask, { chain: 'b | a' }))).code).toBe('llm.request.invalid');
    expect((await failure(m.chat('summarize', ask, { chain: 'ghost' }))).code).toBe('llm.request.invalid');
  });

  it('routes a task without a chain to the fallback chain', async () => {
    const { m } = setup({ fallback: 'b' });
    expect((await m.chat('classify', ask)).route).toMatchObject({ profile: 'b', source: 'fallback' });
  });

  it('applies the link flags: nothink, json, notemp and nocache', async () => {
    const { m, fakes } = setup({ tasks: { summarize: 'a::nothink,json,notemp,nocache' } });
    await m.chat('summarize', {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Long context.', cache: '1h' }] }],
      systemCache: '5m',
      system: 'Be brief.',
      temperature: 0.2,
      thinking: 'on',
      schema: { schema: { type: 'object' } },
    });
    const call = fakes.a?.calls[0] as ChatCall;
    expect(call.thinking).toBe('off');
    expect(call.schemaMode).toBe('prompt');
    expect(call.temperature).toBeUndefined();
    expect(call.systemCache).toBeUndefined();
    expect(call.messages[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Long context.' }] });
  });

  it('reads the key per call from the key reference, and fails over when the store has no value', async () => {
    const keys = async (ref: string) => (ref === 'B_KEY' ? 'sk-b' : undefined);
    const { m, ledger, fakes } = setup(
      { profiles: { a: { driver: 'scripted', defaultModel: 'x', keyRef: 'A_KEY' }, b: { driver: 'scripted', defaultModel: 'y', keyRef: 'B_KEY' } } },
      { keys },
    );
    const r = await m.chat('summarize', ask);
    expect(r.route.profile).toBe('b');
    expect(fakes.b?.calls[0]?.apiKey).toBe('sk-b');
    expect(ledger.rows[0]).toMatchObject({ errorKind: 'config' });
    expect(ledger.rows[0]?.error).toContain('A_KEY');
    expect(ledger.rows[0]?.error).not.toContain('sk-b');
  });

  it('passes providerOptions through and gives providerMetadata back', async () => {
    const { m, fakes } = setup();
    const r = await m.chat('summarize', { ...ask, providerOptions: { scripted: { seed: 7 } } });
    expect(fakes.a?.calls[0]?.providerOptions).toEqual({ scripted: { seed: 7 } });
    expect(r.providerMetadata).toEqual({ fake: { calls: 1 } });
  });
});

describe('the ledger row', () => {
  it('carries the task, the prompt name and hash, the caller, the tokens and the cost', async () => {
    const prices = { priceFor: async () => ({ driver: 'scripted', model: 'model-a', effectiveFrom: new Date(0), inputUsdPerMtok: 2, outputUsdPerMtok: 10 }) };
    const lib = new PromptLibrary(PROMPTS);
    const { m, ledger, fakes } = setup({ tasks: { 'demo.answer': 'a' } }, { prices, prompts: lib });
    fakes.a?.push({ text: '{"ok":true}', usage: { inputTokens: 1000, outputTokens: 100 } });
    const r = await m.run('demo/answer', {}, {}, { tenant: '0190f0f0-0000-7000-8000-000000000001', actor: 'user:42', jobId: 'job-9' });
    expect(r.json).toEqual({ ok: true });
    expect(fakes.a?.calls[0]?.schema?.schema).toMatchObject({ required: ['ok'] });
    expect(fakes.a?.calls[0]?.messages).toEqual([{ role: 'user', content: 'Answer ok.' }]);
    const row = ledger.rows[0];
    expect(row).toMatchObject({
      task: 'demo.answer',
      modality: 'chat',
      promptName: 'demo/answer',
      promptHash: lib.load('demo/answer').hash,
      tenantId: '0190f0f0-0000-7000-8000-000000000001',
      actor: 'user:42',
      jobId: 'job-9',
      inputTokens: 1000,
      outputTokens: 100,
      costUsd: 0.003,
      requestChars: 'Answer ok.'.length,
      responseChars: '{"ok":true}'.length,
    });
  });

  const usage = { inputTokens: 1000, outputTokens: 100 };
  const costAt = (rate: { inputPerMTok: number; outputPerMTok: number }): number => (usage.inputTokens * rate.inputPerMTok + usage.outputTokens * rate.outputPerMTok) / 1_000_000;
  const known = knownRates.find((r) => r.driver === 'anthropic') as (typeof knownRates)[number];

  it('prices a row from llm.prices.rates when no price table is bound', async () => {
    const rate = { driver: 'scripted', model: 'model-a', inputPerMTok: 2, outputPerMTok: 10 };
    const { m, ledger, fakes } = setup({ prices: { rates: [rate] } });
    fakes.a?.push({ text: 'ok', usage });
    await m.chat('summarize', ask);
    expect(ledger.rows[0]?.costUsd).toBe(costAt(rate));
  });

  it('prices a row from knownRates when neither the table nor the config has a rate', async () => {
    const { m, ledger, fakes } = setup({ profiles: { a: { driver: 'anthropic', defaultModel: `${known.model}-20260101` } }, tasks: { summarize: 'a' } });
    m.extend('anthropic', { chat: () => fakes.a as FakeChatDriver });
    fakes.a?.push({ text: 'ok', usage });
    await m.chat('summarize', ask);
    expect(ledger.rows[0]?.costUsd).toBe(costAt(known));
  });

  it('takes the price table before the configured rates, and the configured rates before knownRates', async () => {
    const configured = { driver: 'anthropic', model: known.model, inputPerMTok: known.inputPerMTok * 2, outputPerMTok: known.outputPerMTok * 2 };
    const table = { inputPerMTok: 7, outputPerMTok: 70 };
    const cfg = { profiles: { a: { driver: 'anthropic', defaultModel: known.model } }, tasks: { summarize: 'a' }, prices: { rates: [configured] } };
    const fromConfig = setup(cfg);
    fromConfig.m.extend('anthropic', { chat: () => fromConfig.fakes.a as FakeChatDriver });
    fromConfig.fakes.a?.push({ text: 'ok', usage });
    await fromConfig.m.chat('summarize', ask);
    expect(fromConfig.ledger.rows[0]?.costUsd).toBe(costAt(configured));

    const prices = { priceFor: async () => ({ driver: 'anthropic', model: known.model, effectiveFrom: new Date(0), inputUsdPerMtok: table.inputPerMTok, outputUsdPerMtok: table.outputPerMTok }) };
    const fromTable = setup(cfg, { prices });
    fromTable.m.extend('anthropic', { chat: () => fromTable.fakes.a as FakeChatDriver });
    fromTable.fakes.a?.push({ text: 'ok', usage });
    await fromTable.m.chat('summarize', ask);
    expect(fromTable.ledger.rows[0]?.costUsd).toBe(costAt(table));
  });

  it('logs one warning for a model that has no price in any source', async () => {
    const warned: string[] = [];
    const log = { debug: () => undefined, info: () => undefined, warn: (msg: string) => void warned.push(msg), error: () => undefined, child: () => log };
    const { m, ledger } = setup({}, { log });
    await m.chat('summarize', ask);
    await m.chat('summarize', ask);
    expect(ledger.rows.map((row) => row.costUsd)).toEqual([null, null]);
    expect(warned).toEqual(['llm model has no price; its ledger rows have no cost']);
  });

  it('logs no price warning for a model of the fake driver', async () => {
    const warned: string[] = [];
    const log = { debug: () => undefined, info: () => undefined, warn: (msg: string) => void warned.push(msg), error: () => undefined, child: () => log };
    const { m } = setup({ profiles: { a: { driver: 'fake', defaultModel: 'fake-small' } }, tasks: { summarize: 'a' } }, { log });
    await m.chat('summarize', ask);
    expect(warned).toEqual([]);
  });

  it('sends llm.maxTokensDefault when no maxTokens is set and warns once on a model that always thinks', async () => {
    const warned: Array<{ msg: string; fields: unknown }> = [];
    const log = { debug: () => undefined, info: () => undefined, warn: (msg: string, fields?: unknown) => void warned.push({ msg, fields }), error: () => undefined, child: () => log };
    const cfg = { maxTokensDefault: 8000, profiles: { a: { driver: 'scripted', defaultModel: 'claude-opus-5-5' } }, tasks: { summarize: 'a' } };
    const { m, fakes } = setup(cfg, { log });
    await m.chat('summarize', ask);
    await m.chat('summarize', { ...ask, maxTokens: 300 });
    await m.chat('summarize', ask);
    expect(fakes.a?.calls.map((c) => c.maxTokens)).toEqual([cfg.maxTokensDefault, 300, cfg.maxTokensDefault]);
    expect(warned.filter((w) => w.msg.includes('maxTokens')).map((w) => w.fields)).toEqual([{ task: 'summarize', profile: 'a', model: 'claude-opus-5-5', maxTokens: cfg.maxTokensDefault }]);
  });

  it('logs a ledger write failure and keeps the answer', async () => {
    const logged: string[] = [];
    const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: (msg: string) => void logged.push(msg), child: () => log };
    const { m } = setup({}, { ledger: { record: async () => Promise.reject(new Error('db down')) }, log });
    expect((await m.chat('summarize', ask)).text).toContain('Fake answer');
    expect(logged).toEqual(['llm ledger write failed']);
  });

  it('records the stop reason of a kept chat answer that hits max tokens', async () => {
    const { m, ledger, fakes } = setup({ limits: { summarize: { onTruncated: 'accept' } } });
    fakes.a?.push({ text: 'A cut answer', stopReason: 'max_tokens' });
    await m.chat('summarize', ask);
    expect(ledger.rows.map((row) => [row.status, row.stopReason])).toEqual([['ok', 'max_tokens']]);
  });

  it('records the stop reason of a kept streamed answer that hits max tokens', async () => {
    const { m, ledger, fakes } = setup({ limits: { summarize: { onTruncated: 'accept' } } });
    fakes.a?.push({ text: 'A cut answer', stopReason: 'max_tokens' });
    for await (const e of m.stream('summarize', ask)) void e;
    expect(ledger.rows.map((row) => [row.status, row.stopReason])).toEqual([['ok', 'max_tokens']]);
  });

  it('keeps the stop reason of a refused answer on its error row', async () => {
    const { m, ledger, fakes } = setup();
    fakes.a?.push({ text: 'I cannot help with that.', stopReason: 'refusal' });
    await m.chat('summarize', ask);
    expect(ledger.rows.map((row) => [row.profile, row.errorKind, row.stopReason])).toEqual([
      ['a', 'refusal', 'refusal'],
      ['b', null, 'end'],
    ]);
  });
});

/** A chat driver whose stream gives one delta and then fails. */
class BrokenStream extends BaseDriver implements ChatDriver {
  constructor() {
    super('scripted', CHAT_SPEC_VERSION, ['stream']);
  }
  async chat(): Promise<never> {
    throw new Error('not used');
  }
  async *stream(): AsyncIterable<ChatEvent> {
    yield { type: 'text', delta: 'Half an ans' };
    throw new LlmError({ kind: 'server', status: 500 }, 'the stream broke');
  }
}

describe('stream', () => {
  async function collect(it: AsyncIterable<LlmEvent>): Promise<LlmEvent[]> {
    const out: LlmEvent[] = [];
    for await (const e of it) out.push(e);
    return out;
  }

  it('fails over before the first delta', async () => {
    const { m, ledger, fakes } = setup({ retry: { attempts: 0 } });
    fakes.a?.push(httpError(500));
    const events = await collect(m.stream('summarize', ask));
    expect(events.at(-1)).toMatchObject({ type: 'finish', result: { route: { profile: 'b' } } });
    expect(ledger.rows.map((r) => r.status)).toEqual(['error', 'ok']);
  });

  it('fails over from a blank stream', async () => {
    const { m, fakes } = setup();
    fakes.a?.push({ text: '' });
    const events = await collect(m.stream('summarize', ask));
    expect(events.filter((e) => e.type === 'text').length).toBeGreaterThan(0);
  });

  it('does not fail over after the first delta', async () => {
    const { m, ledger, fakes } = setup();
    m.extend('scripted', { chat: (p) => (p.name === 'a' ? new BrokenStream() : (fakes.b as FakeChatDriver)) });
    const seen: LlmEvent[] = [];
    const err = await failure(
      (async () => {
        for await (const e of m.stream('summarize', ask)) seen.push(e);
      })(),
    );
    expect(err.kind).toBe('server');
    expect(seen).toEqual([{ type: 'text', delta: 'Half an ans' }]);
    expect(fakes.b?.calls).toHaveLength(0);
    expect(ledger.rows).toHaveLength(1);
  });
});

describe('a driver without chat', () => {
  it('fails over from a profile whose driver has no chat', async () => {
    const { m, ledger } = setup({
      profiles: { a: { driver: 'nochat', defaultModel: 'x' }, b: { driver: 'scripted', defaultModel: 'y' } },
    });
    m.extend('nochat', {});
    expect((await m.chat('summarize', ask)).route.profile).toBe('b');
    expect(ledger.rows[0]).toMatchObject({ profile: 'a', errorKind: 'unsupported' });
  });
});

describe('concurrency cap', () => {
  it('fails over with capacity when the profile stays at its cap', async () => {
    const cap = new ConcurrencyCap(new FakeCacheDriver(), { waitMs: 40, pollMs: 5 });
    const { m, ledger, fakes } = setup({ profiles: { a: { driver: 'scripted', defaultModel: 'x', maxInflight: 1 }, b: { driver: 'scripted', defaultModel: 'y' } } }, { cap });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    fakes.a?.push(async () => {
      started();
      await held;
      return { text: 'first' };
    });
    const first = m.chat('summarize', ask);
    // The first call holds the only slot of profile a once its driver runs.
    await running;
    const second = await m.chat('summarize', ask);
    expect(second.route.profile).toBe('b');
    release();
    expect((await first).route.profile).toBe('a');
    expect(ledger.rows.find((r) => r.errorKind === 'capacity')).toMatchObject({ profile: 'a' });
    // The slot is free again.
    expect((await m.chat('summarize', ask)).route.profile).toBe('a');
  });

  it('does not enforce the cap when the cache keeps no values, and warns once', async () => {
    const warned: string[] = [];
    const log = { debug: () => undefined, info: () => undefined, warn: (msg: string) => void warned.push(msg), error: () => undefined, child: () => log };
    const cap = new ConcurrencyCap({ incr: async () => null, del: async () => undefined }, { waitMs: 10, pollMs: 5, log });
    expect(await cap.acquire('p', 1, 1000)).not.toBeNull();
    expect(await cap.acquire('p', 1, 1000)).not.toBeNull();
    expect(warned).toHaveLength(1);
  });
});

describe('hold mode', () => {
  // Profile a has one slot, and the cache already holds it. The cap clock moves on each poll.
  async function full(hold: string[]) {
    const cache = new FakeCacheDriver();
    await cache.incr('llm:inflight:a:0', 1, 60_000);
    let t = 0;
    const cap = new ConcurrencyCap(cache, { waitMs: 50, pollMs: 10, now: () => t, sleep: async (ms) => void (t += ms) });
    return setup({ profiles: { a: { driver: 'scripted', defaultModel: 'x', maxInflight: 1 }, b: { driver: 'scripted', defaultModel: 'y' } }, tasks: { summarize: 'a|b', translate: 'a|b' }, hold }, { cap });
  }

  it('throws llm.capacity.held on a full profile and tries no next link', async () => {
    const { m, ledger, fakes } = await full(['translate']);
    const err = await failure(m.chat('translate', ask));
    expect(err.code).toBe('llm.capacity.held');
    expect(err.kind).toBe('capacity');
    expect(err.context['profile']).toBe('a');
    expect(fakes.b?.calls).toHaveLength(0);
    expect(ledger.rows.map((r) => [r.profile, r.status, r.errorKind])).toEqual([['a', 'error', 'capacity']]);
  });

  it('spills a task outside hold to the next link', async () => {
    const { m, ledger } = await full(['translate']);
    expect((await m.chat('summarize', ask)).route.profile).toBe('b');
    expect(ledger.rows.map((r) => [r.profile, r.status, r.errorKind])).toEqual([
      ['a', 'error', 'capacity'],
      ['b', 'ok', null],
    ]);
  });

  it('holds a stream the same way', async () => {
    const { m, fakes } = await full(['translate']);
    const streamed = (async () => {
      for await (const _ of m.stream('translate', ask)) void _;
    })();
    expect((await failure(streamed)).code).toBe('llm.capacity.held');
    expect(fakes.b?.calls).toHaveLength(0);
  });
});

describe('checkDrivers', () => {
  const boot = (cfg: Record<string, unknown>, deps: LlmDeps = {}) => {
    const m = new LlmManager(llmConfig.parse(cfg), deps);
    try {
      m.checkDrivers();
    } catch (err) {
      return err as BootError;
    }
    return undefined;
  };

  it('names the key of each config fault', () => {
    expect(boot({ profiles: { a: { driver: 'nope' } } })?.context['key']).toBe('llm.profiles.a.driver');
    expect(boot({ profiles: { local: { driver: 'openai-compatible', defaultModel: 'm' } } })?.context['key']).toBe('llm.profiles.local.baseUrl');
    expect(boot({ profiles: { a: { driver: 'fake', defaultModel: 'm', maxInflight: 2 } } })?.context['key']).toBe('llm.profiles.a.maxInflight');
    expect(boot({ profiles: { a: { driver: 'fake', defaultModel: 'm' } }, tasks: { summarize: 'a|ghost' } })?.context['key']).toBe('llm.tasks.summarize');
    expect(boot({ profiles: { a: { driver: 'fake' } }, tasks: { summarize: 'a' } })?.context['key']).toBe('llm.tasks.summarize');
    expect(boot({ profiles: { a: { driver: 'fake', defaultModel: 'm' } } }, { prompts: new PromptLibrary(PROMPTS) })?.context['key']).toBe('llm.prompts.dir');
  });

  it('refuses a hold name that no task, override or prompt file routes', () => {
    const profiles = { a: { driver: 'fake', defaultModel: 'm' } };
    expect(boot({ profiles, tasks: { summarize: 'a' }, hold: ['translate'] })?.context['key']).toBe('llm.hold');
    expect(boot({ profiles, tasks: { summarize: 'a' }, overrides: [{ when: { locale: 'hi' }, tasks: { translate: 'a' } }], hold: ['summarize', 'translate'] })).toBeUndefined();
    const dir = mkdtempSync(join(tmpdir(), 'lw-prompts-'));
    cpSync(join(PROMPTS, 'demo'), join(dir, 'demo'), { recursive: true });
    expect(boot({ profiles, hold: ['demo.answer'] }, { prompts: new PromptLibrary(dir) })).toBeUndefined();
  });

  it('passes a good config, and gives a known host its base URL', () => {
    const err = boot({ profiles: { deepseek: { driver: 'openai-compatible', defaultModel: 'deepseek-v4-flash' }, a: { driver: 'fake', defaultModel: 'm' } }, tasks: { summarize: 'deepseek|a:other' }, fallback: 'a' });
    expect(err).toBeUndefined();
    expect(new LlmManager(llmConfig.parse({ profiles: { deepseek: { driver: 'openai-compatible' } } })).profiles.get('deepseek')?.baseUrl).toBe('https://api.deepseek.com');
    expect(BootError).toBeDefined();
  });
});

describe('the answer check', () => {
  const rate = { driver: 'scripted', model: 'model-a', inputPerMTok: 2, outputPerMTok: 10 };
  const usage = { inputTokens: 1000, outputTokens: 100 };

  it('sends a rejected answer to the next link and records its tokens and cost', async () => {
    const { m, ledger, fakes } = setup({ prices: { rates: [rate] } });
    fakes.a?.push({ text: 'Too short.', usage });
    const seen: string[] = [];
    const accept = (result: { text: string }): string | undefined => {
      seen.push(result.text);
      return result.text === 'Too short.' ? 'the answer is too short' : undefined;
    };
    const r = await m.chat('summarize', { ...ask, accept });
    expect(r.route).toMatchObject({ profile: 'b', position: 1 });
    expect(seen).toEqual(['Too short.', r.text]);
    expect(fakes.a?.calls).toHaveLength(1);
    expect(ledger.rows[0]).toMatchObject({ profile: 'a', status: 'error', errorKind: 'rejected', inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: (usage.inputTokens * rate.inputPerMTok + usage.outputTokens * rate.outputPerMTok) / 1_000_000 });
    expect(ledger.rows[0]?.error).toBe('llm.answer.rejected: The answer check rejected the answer: the answer is too short');
  });

  it('sends a text answer to a required tool call to the next link', async () => {
    const { m, ledger, fakes } = setup();
    fakes.a?.push({ text: 'No tool needed.', usage });
    const tools = [{ name: 'lookup', description: 'Looks a city up.', parameters: { type: 'object', properties: { city: { type: 'string' } } } }];
    const r = await m.chat('summarize', { ...ask, tools, toolChoice: 'required' });
    expect(r.route).toMatchObject({ profile: 'b', position: 1 });
    expect(r.toolCalls.map((c) => c.name)).toEqual(['lookup']);
    expect(ledger.rows.map((row) => [row.profile, row.errorKind])).toEqual([
      ['a', 'rejected'],
      ['b', null],
    ]);
    expect(ledger.rows[0]).toMatchObject({ inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
  });

  it('gives the parsed JSON of a schema answer to the answer check', async () => {
    const { m, fakes } = setup();
    fakes.a?.push({ text: '{"answer":"Lyon"}' });
    fakes.b?.push({ text: '{"answer":"Paris"}' });
    const r = await m.chat('summarize', { ...ask, schema: { schema: { type: 'object' } }, accept: (_r, json) => ((json as { answer: string }).answer === 'Paris' ? undefined : '') });
    expect(r.json).toEqual({ answer: 'Paris' });
  });

  it('names the default reason and cuts a long reason in the chain error', async () => {
    const long = 'x'.repeat(300);
    const err = await failure(setup().m.chat('summarize', { ...ask, accept: () => '' }));
    expect(err.code).toBe('llm.chain.failed');
    expect(err.kind).toBe('rejected');
    expect(err.message).toContain('llm.answer.rejected The answer check rejected the answer: rejected by the answer check');
    const cut = await failure(setup().m.chat('summarize', { ...ask, accept: () => long }));
    expect(cut.message).toContain(`rejected the answer: ${'x'.repeat(200)}\n`);
  });

  it('ends the call with the error that the answer check throws', async () => {
    const { m, ledger, fakes } = setup();
    const boom = new Error('the check broke');
    const accept = (): string => {
      throw boom;
    };
    const err = await m.chat('summarize', { ...ask, accept }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBe(boom);
    expect(fakes.b?.calls).toHaveLength(0);
    expect(ledger.rows.map((row) => [row.profile, row.errorKind])).toEqual([['a', 'other']]);
  });

  it('records the tokens of a refused answer', async () => {
    const { m, ledger, fakes } = setup();
    fakes.a?.push({ text: 'I cannot help with that.', stopReason: 'refusal', usage });
    await m.chat('summarize', ask);
    expect(ledger.rows[0]).toMatchObject({ errorKind: 'refusal', inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
  });

  it('refuses a stream request with an answer check before the first link', async () => {
    const { m, ledger, fakes } = setup();
    const err = await failure(
      (async () => {
        for await (const e of m.stream('summarize', { ...ask, accept: () => undefined })) void e;
      })(),
    );
    expect(err.code).toBe('llm.request.invalid');
    expect(fakes.a?.calls).toHaveLength(0);
    expect(ledger.rows).toHaveLength(0);
  });
});

describe('onInvalid', () => {
  it('sends a 400 to the next link with onInvalid next and no retry', async () => {
    const { m, ledger, fakes } = setup({ limits: { summarize: { onInvalid: 'next' } } });
    fakes.a?.push(httpError(400));
    const r = await m.chat('summarize', ask);
    expect(r.route.profile).toBe('b');
    expect(fakes.a?.calls).toHaveLength(1);
    expect(ledger.rows.map((row) => [row.profile, row.httpStatus, row.errorKind])).toEqual([
      ['a', 400, 'invalid_request'],
      ['b', null, null],
    ]);
  });

  it('stops at a 400 with onInvalid stop', async () => {
    const { m, fakes } = setup({ limits: { summarize: { onInvalid: 'stop' } } });
    fakes.a?.push(httpError(400));
    expect((await failure(m.chat('summarize', ask))).code).toBe('llm.request.invalid');
    expect(fakes.b?.calls).toHaveLength(0);
  });

  it('still stops on a request chain that names an unknown profile', async () => {
    const { m, fakes } = setup({ limits: { summarize: { onInvalid: 'next' } } });
    expect((await failure(m.chat('summarize', ask, { chain: 'ghost|b' }))).code).toBe('llm.request.invalid');
    expect(fakes.b?.calls).toHaveLength(0);
  });
});

describe('cut-off answers', () => {
  const rate = { driver: 'scripted', model: 'model-a', inputPerMTok: 2, outputPerMTok: 10 };
  const usage = { inputTokens: 1000, outputTokens: 100 };

  it('sends a cut-off answer to the next link and records its tokens, cost and stop reason', async () => {
    const { m, ledger, sleeps, fakes } = setup({ prices: { rates: [rate] } });
    fakes.a?.push({ text: 'A cut answer', stopReason: 'max_tokens', usage });
    const r = await m.chat('summarize', ask);
    expect(r.route).toMatchObject({ profile: 'b', position: 1 });
    expect(sleeps).toEqual([]);
    expect(fakes.a?.calls).toHaveLength(1);
    expect(ledger.rows.map((row) => [row.profile, row.status, row.errorKind, row.stopReason])).toEqual([
      ['a', 'error', 'truncated', 'max_tokens'],
      ['b', 'ok', null, 'end'],
    ]);
    expect(ledger.rows[0]).toMatchObject({ inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: (usage.inputTokens * rate.inputPerMTok + usage.outputTokens * rate.outputPerMTok) / 1_000_000 });
    expect(ledger.rows[0]?.error).toBe('llm.truncated: The answer stopped at the max_tokens limit.');
  });

  it('fails an empty cut-off answer as truncated, not blank', async () => {
    const { m, ledger, fakes } = setup();
    fakes.a?.push({ text: '', stopReason: 'max_tokens' });
    fakes.b?.push({ text: '', stopReason: 'max_tokens' });
    const err = await failure(m.chat('summarize', ask));
    expect(err).toMatchObject({ code: 'llm.chain.failed', kind: 'truncated' });
    expect(ledger.rows.map((row) => row.errorKind)).toEqual(['truncated', 'truncated']);
  });

  it('returns a cut-off answer with onTruncated accept in the task limits', async () => {
    const { m, fakes } = setup({ limits: { summarize: { onTruncated: 'accept' } } });
    fakes.a?.push({ text: 'A cut answer', stopReason: 'max_tokens' });
    const r = await m.chat('summarize', ask);
    expect(r).toMatchObject({ text: 'A cut answer', stopReason: 'max_tokens', route: { profile: 'a' } });
  });

  it('still runs the answer check on a kept cut-off answer', async () => {
    const { m, ledger, fakes } = setup({ limits: { summarize: { onTruncated: 'accept' } } });
    fakes.a?.push({ text: '', stopReason: 'max_tokens' });
    expect((await m.chat('summarize', ask)).route.profile).toBe('b');
    expect(ledger.rows[0]?.errorKind).toBe('blank');
  });

  it('fails over from a cut-off stream with no text to the next link', async () => {
    const { m, ledger, fakes } = setup();
    fakes.a?.push({ text: '', stopReason: 'max_tokens' });
    const events: LlmEvent[] = [];
    for await (const e of m.stream('summarize', ask)) events.push(e);
    expect(events.at(-1)).toMatchObject({ type: 'finish', result: { route: { profile: 'b' } } });
    expect(ledger.rows.map((row) => [row.profile, row.errorKind, row.stopReason])).toEqual([
      ['a', 'truncated', 'max_tokens'],
      ['b', null, 'end'],
    ]);
  });

  it('ends a cut-off stream after its text with the truncated error', async () => {
    const { m, fakes } = setup();
    fakes.a?.push({ text: 'A cut answer', stopReason: 'max_tokens' });
    const seen: LlmEvent[] = [];
    const err = await failure(
      (async () => {
        for await (const e of m.stream('summarize', ask)) seen.push(e);
      })(),
    );
    expect(err).toMatchObject({ code: 'llm.truncated', kind: 'truncated' });
    expect(seen.some((e) => e.type === 'text')).toBe(true);
    expect(fakes.b?.calls).toHaveLength(0);
  });

  it('finishes a cut-off stream with onTruncated accept', async () => {
    const { m, fakes } = setup({ limits: { summarize: { onTruncated: 'accept' } } });
    fakes.a?.push({ text: 'A cut answer', stopReason: 'max_tokens' });
    const events: LlmEvent[] = [];
    for await (const e of m.stream('summarize', ask)) events.push(e);
    expect(events.at(-1)).toMatchObject({ type: 'finish', result: { stopReason: 'max_tokens', route: { profile: 'a' } } });
  });
});

describe('the effort map', () => {
  it('sends the effort of the task to every link when the request sets none', async () => {
    const { m, fakes } = setup({ effort: { summarize: 'high' } });
    fakes.a?.push({ text: '' });
    await m.chat('summarize', ask);
    expect([fakes.a?.calls[0]?.effort, fakes.b?.calls[0]?.effort]).toEqual(['high', 'high']);
  });

  it('sends the effort of the task on a stream', async () => {
    const { m, fakes } = setup({ effort: { summarize: 'xhigh' } });
    for await (const e of m.stream('summarize', ask)) void e;
    expect(fakes.a?.calls[0]?.effort).toBe('xhigh');
  });

  it('lets the effort of the request win over the task effort', async () => {
    const { m, fakes } = setup({ effort: { summarize: 'high' } });
    await m.chat('summarize', { ...ask, effort: 'low' });
    expect(fakes.a?.calls[0]?.effort).toBe('low');
  });

  it('sends no effort for a task without an entry', async () => {
    const { m, fakes } = setup({ effort: { translate: 'max' } });
    await m.chat('summarize', ask);
    expect(fakes.a?.calls[0]).not.toHaveProperty('effort');
  });
});

describe('profileOptions', () => {
  it('gives each profile of one chain its own profile options', async () => {
    const { m, fakes } = setup();
    fakes.a?.push({ text: '' });
    await m.chat('summarize', { ...ask, providerOptions: { scripted: { seed: 7 } }, profileOptions: { a: { top_k: 1, seed: OMIT }, b: { top_k: 2 } } });
    const bodies = Object.fromEntries(
      Object.entries(fakes).map(([name, fake]) => {
        const call = fake.calls[0] as ChatCall;
        return [name, withoutOmit(mergedOptions({ name, timeoutMs: 1, bindsSchema: true, alwaysThinks: false, noTemperature: false }, call, 'scripted'))];
      }),
    );
    expect(bodies).toEqual({ a: { top_k: 1 }, b: { seed: 7, top_k: 2 } });
  });
});

describe('requestChars', () => {
  it('counts only the text parts of a tool result', async () => {
    const { m, ledger } = setup();
    const parts = [
      { type: 'text' as const, text: 'Shot taken.' },
      { type: 'image' as const, mediaType: 'image/png', data: 'aGk=' },
      { type: 'text' as const, text: 'Done.' },
    ];
    await m.chat('summarize', { messages: [...ask.messages, { role: 'tool', toolCallId: 't1', name: 'screenshot', result: parts }] });
    expect(ledger.rows[0]?.requestChars).toBe('Summarize this.'.length + 'Shot taken.\n\nDone.'.length);
  });
});
