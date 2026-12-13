import { describe, expect, it } from 'vitest';
import { mintToken, TOKEN_BODY_LENGTH, tokenPattern } from '../../../src/index.mts';

describe('mintToken', () => {
  it('gives the prefix and ten base62 characters', () => {
    expect(mintToken('r_')).toMatch(new RegExp(`^r_[0-9A-Za-z]{${TOKEN_BODY_LENGTH}}$`));
  });

  it('gives a new token on each call', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => mintToken('r_')));
    expect(tokens.size).toBe(200);
  });
});

describe('tokenPattern', () => {
  it('matches only a token of its own prefix', () => {
    const pattern = tokenPattern('r_');
    expect([pattern.test('r_abcDEF1234'), pattern.test('x_abcDEF1234'), pattern.test('r_abcDEF123'), pattern.test('r_abcDEF12-4')]).toEqual([true, false, false, false]);
  });
});
