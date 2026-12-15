import { describe, expect, it } from 'vitest';
import type { EarlierStep } from '../../../src/drivers/step/contract.mts';
import { computedEnv } from '../../../src/services/computed-env.mts';

const ROUTES = '198.51.100.1=gw1,198.51.100.3=gw2';
const compute = (name: string, outputs: Record<string, unknown>): EarlierStep => ({ name, kind: 'compute', state: 'changed', outputs });

describe('computedEnv', () => {
  it('reads the env keys of compute steps in both output shapes', () => {
    const earlier = [compute('mail-routes', { 'env.MAIL_IP_ROUTES': ROUTES, files: [] }), compute('counts', { env: { GATEWAY_COUNT: 2, TLS: true } })];
    expect(computedEnv(earlier)).toEqual({ MAIL_IP_ROUTES: ROUTES, GATEWAY_COUNT: '2', TLS: 'true' });
  });

  it('ignores the env outputs of a step of another kind', () => {
    expect(computedEnv([{ name: 'cmd', kind: 'command', state: 'changed', outputs: { 'env.MAIL_IP_ROUTES': ROUTES } }])).toEqual({});
  });

  it('refuses two compute steps that give one key two values', () => {
    expect(() => computedEnv([compute('a', { 'env.K': 'one' }), compute('b', { env: { K: 'two' } })])).toThrow(expect.objectContaining({ code: 'deploy.env.computed' }));
  });

  it('refuses a bad key name and a value that is not a scalar', () => {
    expect(() => computedEnv([compute('a', { env: { 'BAD KEY': 'x' } })])).toThrow(expect.objectContaining({ code: 'deploy.env.computed' }));
    expect(() => computedEnv([compute('a', { 'env.LIST': ['x'] })])).toThrow(expect.objectContaining({ code: 'deploy.env.computed' }));
  });
});
