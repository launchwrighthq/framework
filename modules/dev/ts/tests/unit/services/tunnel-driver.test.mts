import { tunnelConfig } from '@launchwrighthq/tunnel';
import { describe, expect, it } from 'vitest';
import { checkNgrokLimit, consumerDriver, driverFactory, INSTANCE_DRIVER, runDrivers, tunnelDefault } from '../../../src/services/tunnel-driver.mts';

/** Every step of the rule names a driver, so each test removes the steps above the one it reads. */
const RULE = { flag: 'flag-driver', moduleDriver: 'module-driver', fallback: 'default-driver' };

describe('consumerDriver', () => {
  it('takes the tunnelDriver of the consumer before every other step', () => {
    expect(consumerDriver({ tunnelDriver: 'own', tunnelInstance: 'phone' }, RULE)).toEqual({ driver: 'own', source: 'consumer', instance: 'phone' });
  });

  it('opens a consumer with an instance and no driver on the tailnet', () => {
    expect(consumerDriver({ tunnelInstance: 'phone' }, RULE)).toEqual({ driver: INSTANCE_DRIVER, source: 'instance', instance: 'phone' });
  });

  it('takes the command line flag for a consumer with no driver and no instance', () => {
    expect(consumerDriver({}, RULE)).toEqual({ driver: RULE.flag, source: 'flag' });
  });

  it('takes the module table driver when no flag is given', () => {
    expect(consumerDriver({}, { ...RULE, flag: undefined })).toEqual({ driver: RULE.moduleDriver, source: 'module' });
  });

  it('falls back to the default driver of the tunnel section', () => {
    expect(consumerDriver({}, { fallback: RULE.fallback })).toEqual({ driver: RULE.fallback, source: 'default' });
  });

  it('gives no driver when no step names one', () => {
    expect(consumerDriver({}, {})).toBeUndefined();
  });
});

describe('runDrivers', () => {
  const surface = { name: 'web' };
  const broker = { name: 'gpu.broker', moduleDriver: 'cloudflared' };

  it('gives a surface the default and the broker its module table driver', () => {
    expect(runDrivers([surface, broker], { tunnel: { default: 'ngrok' } }, undefined)).toEqual({
      web: { driver: 'ngrok', source: 'default' },
      'gpu.broker': { driver: 'cloudflared', source: 'module' },
    });
  });

  it('puts a surface and the broker on their instances', () => {
    const choices = runDrivers([{ ...surface, tunnelInstance: 'phone' }, { ...broker, tunnelInstance: 'broker' }], { tunnel: {} }, 'ngrok');
    expect(choices).toEqual({
      web: { driver: INSTANCE_DRIVER, source: 'instance', instance: 'phone' },
      'gpu.broker': { driver: INSTANCE_DRIVER, source: 'instance', instance: 'broker' },
    });
  });

  it('lets the flag replace the module table driver of the broker', () => {
    expect(runDrivers([surface, broker], {}, 'ngrok')).toEqual({ web: { driver: 'ngrok', source: 'flag' }, 'gpu.broker': { driver: 'ngrok', source: 'flag' } });
  });

  it('leaves a surface out when the project has no tunnel section and no step names a driver', () => {
    expect(runDrivers([surface, broker], {}, undefined)).toEqual({ 'gpu.broker': { driver: 'cloudflared', source: 'module' } });
  });
});

describe('tunnelDefault', () => {
  it('reads the default of a tunnel section that names none', () => {
    expect(tunnelDefault({ tunnel: {} })).toBe(tunnelConfig.parse({}).default);
    expect(tunnelDefault({})).toBeUndefined();
  });
});

describe('driverFactory', () => {
  it('follows the driver key of a named entry', () => {
    const config = { tunnel: { drivers: { phone: { driver: INSTANCE_DRIVER } } } };
    expect(driverFactory(config, 'phone')).toBe(INSTANCE_DRIVER);
    expect(driverFactory(config, 'ngrok')).toBe('ngrok');
  });
});

describe('checkNgrokLimit', () => {
  const two = { web: { driver: 'ngrok', source: 'default' as const }, api: { driver: 'ngrok', source: 'default' as const } };

  it('refuses more ngrok tunnels than one account holds', () => {
    expect(() => checkNgrokLimit(two, { tunnel: { default: 'ngrok' } })).toThrow(expect.objectContaining({ code: 'tunnel.ngrok.limit', context: { consumers: ['web', 'api'], maxTunnels: 1 } }));
  });

  it('accepts as many ngrok tunnels as maxTunnels allows', () => {
    expect(() => checkNgrokLimit(two, { tunnel: { drivers: { ngrok: { maxTunnels: 2 } } } })).not.toThrow();
    expect(() => checkNgrokLimit({ web: two.web, api: { driver: 'cloudflared', source: 'default' } }, {})).not.toThrow();
  });
});
