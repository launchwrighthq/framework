import { describe, expect, it } from 'vitest';
import { ProofSigner } from '../../../src/index.mts';

const NOW = Date.UTC(2026, 10, 13);
const DAY = 86_400_000;
const signer = new ProofSigner('a-secret-of-thirty-two-characters!!', 7 * DAY);

describe('ProofSigner', () => {
  it('verifies its own proof for the same test, subject and group until it expires', () => {
    const proof = signer.sign('home.hero', 'v1', 'bold', NOW);
    expect(proof).toMatch(/^\d+\.[A-Za-z0-9_-]{22}$/);
    expect(signer.verify('home.hero', 'v1', 'bold', proof, NOW + 6 * DAY)).toBe(true);
    expect(signer.verify('home.hero', 'v1', 'bold', proof, NOW + 8 * DAY)).toBe(false);
  });

  it('refuses another group, subject, test, secret or a malformed proof', () => {
    const proof = signer.sign('home.hero', 'v1', 'bold', NOW);
    expect(signer.verify('home.hero', 'v1', 'plain', proof, NOW)).toBe(false);
    expect(signer.verify('home.hero', 'v2', 'bold', proof, NOW)).toBe(false);
    expect(signer.verify('pricing.page', 'v1', 'bold', proof, NOW)).toBe(false);
    expect(new ProofSigner('another-secret-of-thirty-two-chars!!', 7 * DAY).verify('home.hero', 'v1', 'bold', proof, NOW)).toBe(false);
    for (const bad of [undefined, '', 'x', `${proof}.x`, `nan.${proof.split('.')[1]}`]) expect(signer.verify('home.hero', 'v1', 'bold', bad, NOW)).toBe(false);
  });
});
