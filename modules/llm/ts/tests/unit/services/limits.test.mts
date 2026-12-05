// The limits of a task: the attempt timeout, the retries of one link and the budget of the call.
import { describe, expect, it } from 'vitest';
import { ConcurrencyCap, type FakeChatReply, FakeChatDriver, type LlmEvent, LlmError, LlmManager, llmConfig, MemoryLedger } from '../../../src/index.mts';
import { CallBudget } from '../../../src/services/limits.mts';
import { handClock } from '../../support/clock.mts';

const ask = { messages: [{ role: 'user' as const, content: 'Classify this.' }] };

/** A slot cache where another call holds every slot. */
const fullCache = { incr: async () => 2, del: async () => undefined };

/** With `fullCap`, profile `a` has a cap of 1 call and every slot of it stays taken. */
function setup(limits: Record<string, number | string>, { fullCap = false } = {}) {
  const clock = handClock();
  const fakes: Record<string, FakeChatDriver> = { a: new FakeChatDriver({ name: 'scripted' }), b: new FakeChatDriver({ name: 'scripted' }) };
  const config = llmConfig.parse({
    profiles: { a: { driver: 'scripted', defaultModel: 'model-a', ...(fullCap ? { maxInflight: 1 } : {}) }, b: { driver: 'scripted', defaultModel: 'model-b' } },
    tasks: { classify: 'a|b' },
    limits: { classify: limits },
  });
  const ledger = new MemoryLedger();
  const sleeps: number[] = [];
  const cap = fullCap ? new ConcurrencyCap(fullCache, { waitMs: 30_000, pollMs: 100, now: () => clock.now(), sleep: (ms) => clock.sleep(ms) }) : undefined;
  const m = new LlmManager(config, { ledger, clock, now: () => clock.now(), sleep: async (ms) => void sleeps.push(ms), random: () => 1, ...(cap ? { cap } : {}) });
  m.extend('scripted', { chat: (p) => fakes[p.name] as FakeChatDriver });
  return { m, clock, ledger, sleeps, a: fakes.a as FakeChatDriver, b: fakes.b as FakeChatDriver };
}

/** A reply that never ends and ignores the abort signal. */
const hang = (): FakeChatReply => () => new Promise<never>(() => undefined);

async function failure(p: Promise<unknown>): Promise<LlmError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LlmError);
  return err as LlmError;
}

async function collect(events: AsyncIterable<LlmEvent>): Promise<LlmEvent[]> {
  const out: LlmEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}

describe('CallBudget', () => {
  it('gives the shorter of the task timeout and the budget left', () => {
    let now = 0;
    const budget = new CallBudget('classify', 1000, () => now);
    now = 700;
    expect(budget.attemptMs(500)).toBe(300);
    expect(budget.attemptMs(200)).toBe(200);
    expect(budget.attemptMs(undefined)).toBe(300);
  });

  it('has no end and no spent state without a budget', () => {
    const budget = new CallBudget('classify', undefined, () => 5000);
    expect(budget.attemptMs(500)).toBe(500);
    expect(budget.attemptMs(undefined)).toBeUndefined();
    expect(budget.spent()).toBe(false);
    expect(budget.outlasts(60_000)).toBe(false);
  });

  it('is spent when the time reaches its end', () => {
    let now = 0;
    const budget = new CallBudget('classify', 1000, () => now);
    expect(budget.spent()).toBe(false);
    now = 1000;
    expect(budget.spent()).toBe(true);
  });
});

describe('LlmManager task limits', () => {
  it('ends a hung attempt at the task timeout and retries the same link', async () => {
    const { m, clock, ledger, sleeps, a } = setup({ timeoutMs: 1000 });
    a.push(hang());
    const pending = m.chat('classify', ask);
    await clock.advance(1000);
    const r = await pending;
    expect(r.route).toMatchObject({ profile: 'a', attempt: 2 });
    expect(sleeps).toEqual([500]);
    expect(ledger.rows.map((row) => [row.profile, row.attempt, row.errorKind])).toEqual([
      ['a', 1, 'timeout'],
      ['a', 2, null],
    ]);
    expect(clock.pending()).toBe(0);
  });

  it('aborts the signal of the driver call at the task timeout', async () => {
    const { m, clock, a } = setup({ timeoutMs: 1000, attempts: 0 });
    let seen: AbortSignal | undefined;
    a.push((call) => {
      seen = call.signal;
      return new Promise<never>((_, reject) => call.signal?.addEventListener('abort', () => reject(call.signal?.reason)));
    });
    const pending = m.chat('classify', ask);
    await clock.advance(1000);
    const r = await pending;
    expect(seen?.aborted).toBe(true);
    expect(r.route.profile).toBe('b');
  });

  it('uses the attempts of the task in place of retry.attempts', async () => {
    const { m, sleeps, a } = setup({ attempts: 0 });
    a.push(new LlmError({ kind: 'server', status: 503, driver: 'scripted' }, 'HTTP 503'));
    const r = await m.chat('classify', ask);
    expect(sleeps).toEqual([]);
    expect(r.route).toMatchObject({ profile: 'b', attempt: 1 });
  });

  it('ends the whole chain with llm.budget.spent when the budget runs out', async () => {
    const { m, clock, a, b } = setup({ budgetMs: 1500 });
    a.push(hang());
    const pending = failure(m.chat('classify', ask));
    await clock.advance(1500);
    const err = await pending;
    expect(err.code).toBe('llm.budget.spent');
    expect(err.message).toContain('0: a:model-a llm.timeout');
    expect((err.cause as LlmError).code).toBe('llm.timeout');
    expect(b.calls).toHaveLength(0);
  });

  it('stops before a retry wait that outlasts the budget', async () => {
    const { m, sleeps, a, b } = setup({ budgetMs: 1000 });
    a.push(new LlmError({ kind: 'rate_limit', status: 429, retryAfterMs: 2000, driver: 'scripted' }, 'HTTP 429'));
    const err = await failure(m.chat('classify', ask));
    expect(err.code).toBe('llm.budget.spent');
    expect(err.message).toContain('0: a:model-a llm.rate_limit');
    expect(sleeps).toEqual([]);
    expect(b.calls).toHaveLength(0);
  });

  it('times out a stream attempt and fails over before the first delta', async () => {
    const { m, clock, a } = setup({ timeoutMs: 1000, attempts: 0 });
    a.push(hang());
    const pending = collect(m.stream('classify', ask));
    await clock.advance(1000);
    const events = await pending;
    const last = events.at(-1);
    expect(last?.type === 'finish' ? last.result.route.profile : undefined).toBe('b');
    expect(clock.pending()).toBe(0);
  });

  it('ends the wait for a full cap at the budget', async () => {
    const { m, clock, ledger, a, b } = setup({ budgetMs: 5000 }, { fullCap: true });
    let settled = false;
    const pending = failure(m.chat('classify', ask)).finally(() => (settled = true));
    // The cap waits 30 s; the budget of 5 s ends the call first.
    await clock.advance(5000);
    expect(settled).toBe(true);
    const err = await pending;
    expect(err.code).toBe('llm.budget.spent');
    expect(err.message).toContain('0: a:model-a llm.capacity');
    expect(ledger.rows.map((row) => [row.profile, row.errorKind])).toEqual([['a', 'capacity']]);
    expect(a.calls).toHaveLength(0);
    expect(b.calls).toHaveLength(0);
  });

  it('ends the wait of a stream for a full cap at the budget', async () => {
    const { m, clock, b } = setup({ budgetMs: 5000 }, { fullCap: true });
    let settled = false;
    const pending = failure(collect(m.stream('classify', ask))).finally(() => (settled = true));
    await clock.advance(5000);
    expect(settled).toBe(true);
    expect((await pending).code).toBe('llm.budget.spent');
    expect(b.calls).toHaveLength(0);
  });

  it('ends the cap wait at a budget between two polls', async () => {
    // The cap polls every 100 ms. A budget of 5050 ms ends between the polls at 5000 and 5100.
    const { m, clock, b } = setup({ budgetMs: 5050 }, { fullCap: true });
    let settled = false;
    const pending = failure(m.chat('classify', ask)).finally(() => (settled = true));
    await clock.advance(5000);
    expect(settled).toBe(false);
    await clock.advance(50);
    expect(settled).toBe(true);
    expect((await pending).code).toBe('llm.budget.spent');
    expect(b.calls).toHaveLength(0);
    expect(clock.pending()).toBe(0);
  });

  it('fails over after the cap wait when the budget is left', async () => {
    const { m, clock, ledger } = setup({ budgetMs: 60_000 }, { fullCap: true });
    const pending = m.chat('classify', ask);
    await clock.advance(30_000);
    expect((await pending).route.profile).toBe('b');
    expect(ledger.rows.map((row) => [row.profile, row.errorKind])).toEqual([
      ['a', 'capacity'],
      ['b', null],
    ]);
  });
});

describe('LlmManager call limits', () => {
  it('ends the call at the budget of the call when it is below the task budget', async () => {
    const { m, clock, a, b } = setup({ budgetMs: 60_000 });
    const call = { budgetMs: 1500 };
    a.push(hang());
    const pending = failure(m.chat('classify', ask, { limits: call }));
    await clock.advance(call.budgetMs);
    const err = await pending;
    expect(err.code).toBe('llm.budget.spent');
    expect(err.message).toContain(`spent its budget of ${call.budgetMs} ms`);
    expect(a.calls).toHaveLength(1);
    expect(b.calls).toHaveLength(0);
  });

  it('keeps the task value of each limit that the call leaves unset', async () => {
    const { m, sleeps, a } = setup({ attempts: 0 });
    a.push(new LlmError({ kind: 'server', status: 503, driver: 'scripted' }, 'HTTP 503'));
    const r = await m.chat('classify', ask, { limits: { budgetMs: 60_000 } });
    expect(sleeps).toEqual([]);
    expect(r.route).toMatchObject({ profile: 'b', attempt: 1 });
  });

  it('replaces the attempts of the task for one call', async () => {
    const { m, sleeps, a } = setup({ attempts: 0 });
    a.push(new LlmError({ kind: 'server', status: 503, driver: 'scripted' }, 'HTTP 503'));
    const r = await m.chat('classify', ask, { limits: { attempts: 1 } });
    expect(sleeps).toEqual([500]);
    expect(r.route).toMatchObject({ profile: 'a', attempt: 2 });
  });

  it('sends a 400 to the next link with onInvalid next on the call', async () => {
    const { m, a } = setup({ budgetMs: 60_000 });
    a.push(new LlmError({ kind: 'invalid_request', status: 400, driver: 'scripted' }, 'HTTP 400'));
    expect((await m.chat('classify', ask, { limits: { onInvalid: 'next' } })).route.profile).toBe('b');
  });

  it('keeps a cut-off answer with onTruncated accept on the call', async () => {
    const { m, a } = setup({ budgetMs: 60_000 });
    a.push({ text: 'A cut answer', stopReason: 'max_tokens' });
    const r = await m.chat('classify', ask, { limits: { onTruncated: 'accept' } });
    expect(r).toMatchObject({ text: 'A cut answer', stopReason: 'max_tokens', route: { profile: 'a' } });
  });

  it('fails a cut-off answer with onTruncated fail on the call over a task accept', async () => {
    const { m, a } = setup({ onTruncated: 'accept' });
    a.push({ text: 'A cut answer', stopReason: 'max_tokens' });
    expect((await m.chat('classify', ask, { limits: { onTruncated: 'fail' } })).route.profile).toBe('b');
  });

  it.each([{ attempts: -1 }, { attempts: 1.5 }, { timeoutMs: 0 }, { budgetMs: -5 }, { onInvalid: 'skip' }, { onTruncated: 'keep' }])('refuses the call limits %j before the first link', async (limits) => {
    const { m, ledger, a } = setup({ budgetMs: 60_000 });
    const err = await failure(m.chat('classify', ask, { limits: limits as never }));
    expect(err.code).toBe('llm.request.invalid');
    expect(a.calls).toHaveLength(0);
    expect(ledger.rows).toHaveLength(0);
  });
});
