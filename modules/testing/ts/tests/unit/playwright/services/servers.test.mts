import { describe, expect, it } from 'vitest';
import { baseUrlFor } from '../../../../src/playwright/services/servers.mts';

describe('baseUrlFor', () => {
  it('gives each worker the server of its parallel index', () => {
    const env = { LW_E2E_BASE_URLS: 'http://127.0.0.1:4400,http://127.0.0.1:4401' };
    expect(baseUrlFor(0, env, undefined)).toBe('http://127.0.0.1:4400');
    expect(baseUrlFor(1, env, undefined)).toBe('http://127.0.0.1:4401');
  });

  it('keeps the configured baseURL without started servers', () => {
    expect(baseUrlFor(0, {}, 'http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
  });

  it('refuses a worker index without a server', () => {
    expect(() => baseUrlFor(2, { LW_E2E_BASE_URLS: 'http://127.0.0.1:4400' }, undefined)).toThrow(expect.objectContaining({ code: 'testing.e2e' }));
  });
});
