import { describe, expect, it } from 'vitest';
import { tailscaleConfig } from '../../../../src/index.mts';

describe('tailscaleConfig', () => {
  it('gives the handler connect a budget of 1000 ms that the config can raise', () => {
    expect(tailscaleConfig.parse({}).handlerConnectMs).toBe(1000);
    expect(tailscaleConfig.parse({ handlerConnectMs: 5000 }).handlerConnectMs).toBe(5000);
    expect(() => tailscaleConfig.parse({ handlerConnectMs: 0 })).toThrow();
  });
});
