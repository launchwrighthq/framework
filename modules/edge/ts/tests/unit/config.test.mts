import { describe, expect, it } from 'vitest';
import { edgeConfig } from '../../src/index.mts';
import { PROBE_TIMEOUT_MS } from '../../src/services/probe.mts';

describe('edgeConfig', () => {
  it('fills the asset and retention defaults of an empty section', () => {
    const config = edgeConfig.parse({});
    expect(config.assets).toEqual({ prefix: '/assets/', probe: [], probeTimeoutMs: PROBE_TIMEOUT_MS });
    expect(config.retention).toEqual({ required: false, prefix: 'chunk-archive', dir: 'assets', days: 14, deploys: 10 });
    expect(config.retention.enabled).toBeUndefined();
  });

  it('keeps the asset and retention values a project sets', () => {
    const config = edgeConfig.parse({
      assets: { prefix: '/static/', probe: ['https://app.example.test'] },
      retention: { enabled: false, required: true, prefix: 'archive/chunks', dir: 'static', days: 30, deploys: 5 },
    });
    expect(config.assets).toEqual({
      prefix: '/static/',
      probe: ['https://app.example.test'],
      probeTimeoutMs: PROBE_TIMEOUT_MS,
    });
    expect(config.retention).toEqual({ enabled: false, required: true, prefix: 'archive/chunks', dir: 'static', days: 30, deploys: 5 });
  });

  it.each([
    { assets: { prefix: 'assets/' } },
    { assets: { prefix: '/' } },
    { assets: { probe: ['not a url'] } },
    { retention: { prefix: '' } },
    { retention: { prefix: '/chunk-archive' } },
    { retention: { prefix: 'a/../b' } },
    { retention: { dir: '/abs' } },
    { retention: { days: 0 } },
    { retention: { deploys: 2.5 } },
  ])('refuses the bad section %j', (section) => {
    expect(edgeConfig.safeParse(section).success).toBe(false);
  });
});
