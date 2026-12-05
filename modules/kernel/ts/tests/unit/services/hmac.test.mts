import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hmacBase64, hmacHex } from '../../../src/services/crypto.mts';

const KEY = 'whsec-test-key';

/** The vectors that the Python kernel tests read too. */
interface SharedCases {
  hmacHex: { key: string; parts: string[]; hex: string }[];
  hmacBase64: { keyBase64: string; parts: string[]; base64: string }[];
}
const SHARED = JSON.parse(readFileSync(new URL('../../../../fixtures/shared-helpers.cases.json', import.meta.url), 'utf8')) as SharedCases;

describe('hmacHex', () => {
  it('gives the HMAC-SHA256 hex of one part', () => {
    expect(hmacHex(KEY, 'body')).toBe(createHmac('sha256', KEY).update('body').digest('hex'));
  });

  it('signs the parts in order as one message', () => {
    const bytes = new TextEncoder().encode('{"a":1}');
    expect(hmacHex(KEY, ['1700000000.', bytes])).toBe(createHmac('sha256', KEY).update('1700000000.{"a":1}').digest('hex'));
  });
});

describe('hmacBase64', () => {
  it('gives the HMAC-SHA256 base64 with a byte key', () => {
    const key = Buffer.from('c2VjcmV0LWJ5dGVz', 'base64');
    expect(hmacBase64(key, ['msg_1.1700000000.', 'body'])).toBe(createHmac('sha256', key).update('msg_1.1700000000.body').digest('base64'));
  });
});

describe('shared vectors', () => {
  it('gives the digests of the shared vectors', () => {
    for (const v of SHARED.hmacHex) expect(hmacHex(v.key, v.parts)).toBe(v.hex);
    for (const v of SHARED.hmacBase64) expect(hmacBase64(Buffer.from(v.keyBase64, 'base64'), v.parts)).toBe(v.base64);
  });
});
