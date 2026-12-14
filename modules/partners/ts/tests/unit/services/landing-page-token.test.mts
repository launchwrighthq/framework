// The preview token holds no state: its mac signs the landing, the generation, the variant and the expiry.
import { describe, expect, it } from 'vitest';
import { PREVIEW_TTL_MS, signPreview, verifyPreview } from '../../../src/services/landing-page-token.mts';

const KEY = 'a-test-secret-that-is-long-enough-1234';
const TARGET = { landingId: '0193a5f4-7c1e-7b2a-9d3e-5f6a7b8c9d40', generation: 3, variant: 'b' };
const NOW = Date.parse('2026-03-02T10:00:00Z');

describe('signPreview', () => {
  it('gives a token that names its target until it expires', () => {
    const { token, expiresAt } = signPreview(KEY, TARGET, NOW);
    expect(expiresAt.getTime()).toBe(NOW + PREVIEW_TTL_MS);
    expect(verifyPreview(KEY, token, NOW + PREVIEW_TTL_MS - 1_000)).toEqual(TARGET);
  });
});

describe('verifyPreview', () => {
  it('refuses a token at its expiry', () => {
    const { token } = signPreview(KEY, TARGET, NOW);
    expect(verifyPreview(KEY, token, NOW + PREVIEW_TTL_MS)).toBeNull();
  });

  it('refuses a changed field, a changed mac and another key', () => {
    const { token } = signPreview(KEY, TARGET, NOW);
    expect(verifyPreview(KEY, token.replace('.3.b.', '.3.a.'), NOW)).toBeNull();
    expect(verifyPreview(KEY, token.replace(/.$/, (c) => (c === '0' ? '1' : '0')), NOW)).toBeNull();
    expect(verifyPreview(`${KEY}-other`, token, NOW)).toBeNull();
    expect(verifyPreview(KEY, 'not-a-token', NOW)).toBeNull();
  });
});
