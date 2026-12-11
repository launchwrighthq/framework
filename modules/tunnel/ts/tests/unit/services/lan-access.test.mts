import { UsageError } from '@launchwrighthq/kernel/args';
import { describe, expect, it } from 'vitest';
import { checkLanAccess, dnsHookArgs, dnsRecords, runDnsHook } from '../../../src/services/local-access-api.mts';

const INSTANCES = [
  { name: 'shop', dnsName: 'shop-bench.tailnet.test.' },
  { name: 'api', dnsName: 'api-bench.tailnet.test' },
];

describe('checkLanAccess', () => {
  it('gives the address and the allowed entries of valid values', () => {
    expect(checkLanAccess('192.0.2.10', ['192.0.2.20', '198.51.100.0/24'])).toEqual({ address: '192.0.2.10', allow: ['192.0.2.20', '198.51.100.0/24'] });
  });

  it.each([
    ['192.0.2.300', ['192.0.2.20']],
    ['192.0.2.0/24', ['192.0.2.20']],
    ['192.0.2.10', ['192.0.2.20', 'phone.example.test']],
    ['192.0.2.10', ['192.0.2.0/33']],
    ['192.0.2.10', ['192.0.2.20/']],
    ['192.0.2.10', []],
  ])('refuses the address %s with the allowed entries %j as a usage error', (address, allow) => {
    expect(() => checkLanAccess(address, allow)).toThrow(UsageError);
  });
});

describe('dnsRecords', () => {
  it('gives one A record line per instance for the LAN address', () => {
    expect(dnsRecords(INSTANCES, '192.0.2.10')).toEqual(['shop-bench.tailnet.test A 192.0.2.10', 'api-bench.tailnet.test A 192.0.2.10']);
  });
});

describe('dnsHookArgs', () => {
  it('gives add with the name and the address, and remove with the name', () => {
    expect(dnsHookArgs({ verb: 'add', dnsName: 'shop-bench.tailnet.test.', address: '192.0.2.10' })).toEqual(['add', 'shop-bench.tailnet.test', '192.0.2.10']);
    expect(dnsHookArgs({ verb: 'remove', dnsName: 'shop-bench.tailnet.test' })).toEqual(['remove', 'shop-bench.tailnet.test']);
  });
});

describe('runDnsHook', () => {
  it('calls the hook with its arguments and gives no line when it passes', async () => {
    const calls: string[] = [];
    const result = await runDnsHook('/hooks/dns', { verb: 'add', dnsName: 'shop-bench.tailnet.test', address: '192.0.2.10' }, async (file, args) => {
      calls.push([file, ...args].join(' '));
      return { code: 0, output: 'done\n' };
    });
    expect(calls).toEqual(['/hooks/dns add shop-bench.tailnet.test 192.0.2.10']);
    expect(result).toEqual({ ok: true, lines: [] });
  });

  it('gives the output and the record of a hook that exits with a code, and does not throw', async () => {
    const result = await runDnsHook('/hooks/dns', { verb: 'add', dnsName: 'shop-bench.tailnet.test', address: '192.0.2.10' }, async () => ({ code: 1, output: 'gateway refused\n\n' }));
    expect(result).toEqual({ ok: false, lines: ['The DNS hook /hooks/dns failed with code 1.', 'gateway refused', 'Add the record by hand: shop-bench.tailnet.test A 192.0.2.10'] });
  });

  it('gives the record of a removal when the hook does not start', async () => {
    const result = await runDnsHook('/hooks/dns', { verb: 'remove', dnsName: 'shop-bench.tailnet.test' }, async () => {
      throw new Error('spawn /hooks/dns ENOENT');
    });
    expect(result).toEqual({ ok: false, lines: ['The DNS hook /hooks/dns did not start: spawn /hooks/dns ENOENT', 'Remove the record by hand: shop-bench.tailnet.test'] });
  });
});
