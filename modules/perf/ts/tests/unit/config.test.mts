import { describe, expect, it } from 'vitest';
import { DEFAULT_RUNS, DEFAULT_SERVE_TIMEOUT_MS, perfConfig } from '../../src/index.mts';

describe('perfConfig', () => {
  it('defaults to the home page, three mobile runs and no budget', () => {
    expect(perfConfig.parse(undefined)).toEqual({ pages: ['/'], runs: DEFAULT_RUNS, form: 'mobile', budgets: {} });
  });

  it('gives perf.serve its default timeout', () => {
    expect(perfConfig.parse({ serve: { command: 'pnpm start', ready: 'http://127.0.0.1:4173/' } }).serve).toEqual({ command: 'pnpm start', ready: 'http://127.0.0.1:4173/', timeoutMs: DEFAULT_SERVE_TIMEOUT_MS });
  });

  it('refuses an unknown key, a page without a slash and a budget key it does not know', () => {
    expect(perfConfig.safeParse({ page: ['/'] }).success).toBe(false);
    expect(perfConfig.safeParse({ pages: ['pricing'] }).success).toBe(false);
    expect(perfConfig.safeParse({ budgets: { default: { inp: 200 } } }).success).toBe(false);
    expect(perfConfig.safeParse({ budgets: { pricing: { score: 90 } } }).success).toBe(false);
  });

  it('refuses a perf.url with a path, a query or a scheme other than http and https', () => {
    expect(perfConfig.safeParse({ url: 'https://staging.example.com/app' }).success).toBe(false);
    expect(perfConfig.safeParse({ url: 'https://staging.example.com/?x=1' }).success).toBe(false);
    expect(perfConfig.safeParse({ url: 'file:///etc' }).success).toBe(false);
    expect(perfConfig.parse({ url: 'https://staging.example.com/' }).url).toBe('https://staging.example.com/');
  });
});
