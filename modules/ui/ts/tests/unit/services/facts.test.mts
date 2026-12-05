import { describe, expect, it } from 'vitest';
import { FACT_COOKIES, factCookie, viewportOf } from '../../../src/services/facts.mts';

describe('viewportOf', () => {
  it('takes the viewport of the lw_vp cookie first', () => {
    expect(viewportOf('tablet', '?1')).toBe('tablet');
  });

  it('takes phone from the mobile client hint when the cookie is absent', () => {
    expect(viewportOf(undefined, '?1')).toBe('phone');
  });

  it('ignores a cookie that names no viewport', () => {
    expect(viewportOf('wide', '?1')).toBe('phone');
  });

  it('falls back to desktop with no cookie and no mobile hint', () => {
    expect(viewportOf(undefined, null)).toBe('desktop');
    expect(viewportOf(undefined, '?0')).toBe('desktop');
  });
});

describe('factCookie', () => {
  it('stores an encoded fact for one year on every path', () => {
    expect(factCookie(FACT_COOKIES.timeZone, 'America/Sao_Paulo')).toBe('lw_tz=America%2FSao_Paulo; path=/; max-age=31536000; samesite=lax');
  });
});
