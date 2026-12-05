import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkTimestamp, parseSignatureHeader } from '../../../src/services/crypto.mts';

const NOW_MS = 1_700_000_000_000;

/** The vectors that the Python kernel tests read too. */
interface SharedCases {
  signatureHeader: { header: string; entries: Record<string, string[]> }[];
  timestamp: { nowMs: number; toleranceSec: number; cases: { ts: string | number; seconds?: number; code?: string }[] };
}
const SHARED = JSON.parse(readFileSync(new URL('../../../../fixtures/shared-helpers.cases.json', import.meta.url), 'utf8')) as SharedCases;

describe('parseSignatureHeader', () => {
  it('reads a Stripe header with two v1 signatures', () => {
    const parsed = parseSignatureHeader('t=1700000000,v1=abc,v1=DEF,v0=old');
    expect(Object.fromEntries(parsed)).toEqual({ t: ['1700000000'], v1: ['abc', 'DEF'], v0: ['old'] });
  });

  it('reads a Standard Webhooks header with padded base64 values', () => {
    const parsed = parseSignatureHeader('v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4= v1a,hnO3f9T8Ytu9HwrXslvumlUpqtNVqkhqw/enGzPCXe5BdqzCInXqYXFymVJaA7AZdpXwVLPo3mNl8EM+m7TBAg==');
    expect(Object.fromEntries(parsed)).toEqual({
      v1: ['K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4='],
      v1a: ['hnO3f9T8Ytu9HwrXslvumlUpqtNVqkhqw/enGzPCXe5BdqzCInXqYXFymVJaA7AZdpXwVLPo3mNl8EM+m7TBAg=='],
    });
  });

  it('skips empty parts and spaces after commas', () => {
    expect(Object.fromEntries(parseSignatureHeader('t=1, v2=ab,,=x,v2='))).toEqual({ t: ['1'], v2: ['ab'] });
  });
});

describe('checkTimestamp', () => {
  it('returns the seconds of a timestamp inside the tolerance', () => {
    expect(checkTimestamp('1700000100', NOW_MS, 300)).toBe(1_700_000_100);
    expect(checkTimestamp(1_699_999_700, NOW_MS, 300)).toBe(1_699_999_700);
  });

  it('reads a value of 1e12 or more as milliseconds', () => {
    expect(checkTimestamp(String(NOW_MS - 2_000), NOW_MS, 300)).toBe(1_699_999_998);
  });

  it('throws kernel.timestamp.skew outside the tolerance', () => {
    expect(() => checkTimestamp('1700000301', NOW_MS, 300)).toThrowError(
      expect.objectContaining({ code: 'kernel.timestamp.skew', context: { skewSec: 301, toleranceSec: 300 } }),
    );
    expect(() => checkTimestamp('1699999699', NOW_MS, 300)).toThrowError(expect.objectContaining({ code: 'kernel.timestamp.skew' }));
  });

  it('throws kernel.timestamp.invalid for a value that is not a whole number', () => {
    for (const bad of ['', '17e8', '-5', '1.5']) {
      expect(() => checkTimestamp(bad, NOW_MS, 300)).toThrowError(expect.objectContaining({ code: 'kernel.timestamp.invalid' }));
    }
    expect(() => checkTimestamp(1.5, NOW_MS, 300)).toThrowError(expect.objectContaining({ code: 'kernel.timestamp.invalid' }));
  });
});

describe('shared vectors', () => {
  it('reads each header of the shared vectors', () => {
    for (const c of SHARED.signatureHeader) expect(Object.fromEntries(parseSignatureHeader(c.header))).toEqual(c.entries);
  });

  it('returns the seconds of each passing timestamp of the shared vectors', () => {
    const { nowMs, toleranceSec, cases } = SHARED.timestamp;
    const passing = cases.filter((c) => c.code === undefined);
    expect(passing.map((c) => checkTimestamp(c.ts, nowMs, toleranceSec))).toEqual(passing.map((c) => c.seconds));
  });

  it('throws the code of each failing timestamp of the shared vectors', () => {
    const { nowMs, toleranceSec, cases } = SHARED.timestamp;
    const failing = cases.filter((c) => c.code !== undefined);
    const codes = failing.map((c) => {
      try {
        checkTimestamp(c.ts, nowMs, toleranceSec);
        return 'no error';
      } catch (err) {
        return (err as { code?: string }).code;
      }
    });
    expect(codes).toEqual(failing.map((c) => c.code));
  });
});
