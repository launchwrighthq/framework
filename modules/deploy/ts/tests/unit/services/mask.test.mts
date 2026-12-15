import { describe, expect, it } from 'vitest';
import { maskDeep, masker } from '../../../src/index.mts';
import { growingMasker } from '../../../src/services/mask.mts';

describe('masker', () => {
  it('replaces each value in a line with three stars', () => {
    expect(masker(['ghp_token123', 'tskey-auth-1'])('login ghp_token123 then tskey-auth-1')).toBe('login *** then ***');
  });

  it('masks each line of a value with several lines', () => {
    const key = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----';
    expect(masker([key])('read b3BlbnNzaC1rZXktdjEAAAAA from stdin')).toBe('read *** from stdin');
  });

  it('keeps a value shorter than four characters', () => {
    // A value such as `1` or `on` would hide every such word.
    expect(masker(['on'])('turned on')).toBe('turned on');
  });

  it('masks a longer value before a value that it contains', () => {
    expect(masker(['abcd', 'abcdefgh'])('x abcdefgh y')).toBe('x *** y');
  });
});

describe('growingMasker', () => {
  it('masks a value added after it was made', () => {
    const mask = growingMasker(['ghp_token123']);
    const before = mask('ghp_token123 wg-secret-1');
    mask.add(['wg-secret-1']);
    expect([before, mask('ghp_token123 wg-secret-1')]).toEqual(['*** wg-secret-1', '*** ***']);
  });
});

describe('maskDeep', () => {
  it('masks every string of a nested value', () => {
    expect(maskDeep({ a: ['s3cret-v', 1], b: { c: 'x s3cret-v' } }, masker(['s3cret-v']))).toEqual({ a: ['***', 1], b: { c: 'x ***' } });
  });
});
