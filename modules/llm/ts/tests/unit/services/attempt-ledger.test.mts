// The ledger row of one attempt: the stop reason of the answer, with and without a failed check.
import { describe, expect, it } from 'vitest';
import { llmConfig, LlmError, MemoryLedger } from '../../../src/index.mts';
import { AttemptLedger } from '../../../src/services/attempt-ledger.mts';
import type { AttemptPlace, Outcome, RowBase } from '../../../src/services/attempt-types.mts';
import { buildProfile } from '../../../src/services/profiles.mts';

const config = llmConfig.parse({ profiles: { a: { driver: 'fake', defaultModel: 'fake-small' } }, tasks: { summarize: 'a' } });
const base: RowBase = { task: 'summarize', requestChars: 12, opts: {} };
const place: AttemptPlace = { profile: buildProfile('a', { driver: 'fake', defaultModel: 'fake-small', timeoutMs: 60_000, alwaysThinks: false, noTemperature: false }), model: 'fake-small', position: 0, attempt: 1 };

function outcome(over: Partial<Outcome<unknown>> = {}): Outcome<unknown> {
  return { value: {}, usage: { inputTokens: 10, outputTokens: 5 }, model: 'fake-small', responseChars: 5, stopReason: 'end', ...over };
}

function setup() {
  const ledger = new MemoryLedger();
  return { ledger, attempts: new AttemptLedger(config, { ledger, now: () => 1_000 }) };
}

describe('AttemptLedger stop reason', () => {
  it('records max_tokens for an answer that stops at the token limit', async () => {
    const { ledger, attempts } = setup();
    await attempts.record(base, place, 900, outcome({ stopReason: 'max_tokens' }), undefined);
    expect(ledger.rows[0]).toMatchObject({ status: 'ok', stopReason: 'max_tokens' });
  });

  it('keeps the stop reason of an answer that fails its check', async () => {
    const { ledger, attempts } = setup();
    const err = new LlmError({ kind: 'refusal', driver: 'fake' }, 'The model refused the request.');
    await attempts.record(base, place, 900, outcome({ stopReason: 'refusal' }), err);
    expect(ledger.rows[0]).toMatchObject({ status: 'error', errorKind: 'refusal', stopReason: 'refusal' });
  });

  it('records a null stop reason for an attempt without an answer', async () => {
    const { ledger, attempts } = setup();
    const err = new LlmError({ kind: 'server', status: 500, driver: 'fake' }, 'HTTP 500');
    await attempts.record(base, place, 900, undefined, err);
    expect(ledger.rows[0]).toMatchObject({ status: 'error', httpStatus: 500, stopReason: null });
  });

  it('records a null stop reason for an outcome that carries none', async () => {
    const { ledger, attempts } = setup();
    const bare: Outcome<unknown> = { value: {}, usage: {}, model: 'fake-small', responseChars: 0 };
    await attempts.record(base, place, 900, bare, undefined);
    expect(ledger.rows[0]?.stopReason).toBeNull();
  });
});
