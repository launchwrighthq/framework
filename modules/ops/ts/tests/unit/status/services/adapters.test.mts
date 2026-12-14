import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { defineStatusProbe, defineStatusRule, defineStatusSource, ProjectStatusProbe } from '../../../../src/status/services/adapters.mts';

describe('defineStatusProbe', () => {
  it('runs the probe with its parsed config and the fetch of the options', async () => {
    const def = defineStatusProbe({
      name: 'acme',
      capabilities: ['auth'],
      config: z.object({ floor: z.number().default(5) }),
      probe: async (cfg, ctx) => ({ ok: (await ctx.fetch('https://acme.test', { method: 'GET', headers: {} })).ok, detail: `floor ${cfg.floor}` }),
    });
    const probe = new ProjectStatusProbe(def, {}, { fetch: async () => new Response(null, { status: 204 }) });
    expect(probe.name).toBe('acme');
    expect(await probe.probe()).toEqual({ ok: true, detail: 'floor 5' });
  });

  it('refuses a probe without the auth capability and a bad name', () => {
    const probe = async () => ({ ok: true });
    expect(() => defineStatusProbe({ name: 'acme', capabilities: ['balance'], config: z.object({}), probe })).toThrow(LaunchwrightError);
    expect(() => defineStatusProbe({ name: 'Acme', capabilities: ['auth'], config: z.object({}), probe })).toThrow(LaunchwrightError);
    expect(() => defineStatusSource({ name: 'bad name', schedule: '* * * * *', run: async () => [] })).toThrow(LaunchwrightError);
  });
});

describe('defineStatusRule', () => {
  it('gives the shape of a config rule and refuses a rule that does nothing', () => {
    expect(defineStatusRule({ source: 'mail', subject: 'critical', severity: 'critical' })).toEqual({ source: 'mail', subject: /critical/, severity: 'critical' });
    expect(() => defineStatusRule({ source: 'mail' })).toThrow(LaunchwrightError);
  });
});
