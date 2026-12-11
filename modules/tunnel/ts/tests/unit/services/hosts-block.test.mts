import { describe, expect, it } from 'vitest';
import { HOSTS_BEGIN, HOSTS_END, hostsBlock, hostsPath, renderHostsBlock, replaceHostsBlock } from '../../../src/services/local-access-api.mts';

const SAMPLE = ['127.0.0.1 localhost', '# a comment of the developer', '::1 ip6-localhost', '', '192.0.2.50 printer.example.test', ''].join('\n');
const BLOCK = [HOSTS_BEGIN, '127.0.0.2 api-bench.tailnet.test', '127.0.0.2 shop-bench.tailnet.test', HOSTS_END].join('\n');

/** The lines of a hosts text outside the launchwright block. */
function outside(hosts: string): string[] {
  const lines = hosts.split('\n');
  const begin = lines.indexOf(HOSTS_BEGIN);
  return begin < 0 ? lines : [...lines.slice(0, begin), ...lines.slice(lines.indexOf(HOSTS_END) + 1)];
}

describe('renderHostsBlock', () => {
  it('gives one address and name line per instance between the two marker lines', () => {
    expect(renderHostsBlock('127.0.0.2', ['shop-bench.tailnet.test.', 'api-bench.tailnet.test'])).toBe(BLOCK);
  });

  it('gives no block for no name', () => {
    expect(renderHostsBlock('127.0.0.2', [])).toBeUndefined();
  });

  it.each(['shop_bench.tailnet.test', 'Shop.tailnet.test', 'shop.tailnet.test evil', 'shop\n127.0.0.1 bank.example.test', ''])('refuses the name %j', (name) => {
    expect(() => renderHostsBlock('127.0.0.2', [name])).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.hosts.name' }));
  });

  it('refuses an address that is not IPv4', () => {
    expect(() => renderHostsBlock('localhost', ['shop.tailnet.test'])).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.hosts.address' }));
  });
});

describe('replaceHostsBlock', () => {
  it('adds the block and changes no line outside it', () => {
    const next = replaceHostsBlock(SAMPLE, BLOCK);
    expect(hostsBlock(next)).toBe(BLOCK);
    expect(outside(next)).toEqual(outside(SAMPLE));
  });

  it('replaces an old block in the middle and keeps each other line', () => {
    const old = [HOSTS_BEGIN, '127.0.0.2 old-bench.tailnet.test', HOSTS_END].join('\n');
    const withOld = `127.0.0.1 localhost\n${old}\n192.0.2.50 printer.example.test\n`;
    expect(replaceHostsBlock(withOld, BLOCK)).toBe(`127.0.0.1 localhost\n192.0.2.50 printer.example.test\n${BLOCK}\n`);
  });

  it('removes the block for an undefined block and gives the first text back', () => {
    expect(replaceHostsBlock(replaceHostsBlock(SAMPLE, BLOCK), undefined)).toBe(SAMPLE);
  });

  it('gives the same text when the block is already there', () => {
    const once = replaceHostsBlock(SAMPLE, BLOCK);
    expect(replaceHostsBlock(once, BLOCK)).toBe(once);
  });

  it('keeps the line ends of a Windows hosts file', () => {
    expect(replaceHostsBlock('127.0.0.1 localhost\r\n', BLOCK)).toBe(`127.0.0.1 localhost\r\n${BLOCK.split('\n').join('\r\n')}\r\n`);
  });

  it('refuses a begin line with no end line after it', () => {
    expect(() => replaceHostsBlock(`${HOSTS_BEGIN}\n127.0.0.1 localhost\n`, BLOCK)).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.hosts.block' }));
  });
});

describe('hostsPath', () => {
  it.each(['linux', 'darwin'] as const)('gives /etc/hosts on %s', (platform) => {
    expect(hostsPath(platform)).toBe('/etc/hosts');
  });

  it('gives the hosts file under the system root on win32', () => {
    expect(hostsPath('win32', { SystemRoot: 'D:\\Windows' })).toBe('D:\\Windows\\System32\\drivers\\etc\\hosts');
    expect(hostsPath('win32')).toBe('C:\\Windows\\System32\\drivers\\etc\\hosts');
  });
});
