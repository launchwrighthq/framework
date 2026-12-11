import { describe, expect, it } from 'vitest';
import { formatIp, parseIp, unmapIp } from '../../../src/services/ip.mts';

const bytesOf = (text: string): number[] => [...(parseIp(text)?.bytes ?? [])];

describe('parseIp', () => {
  it('parses a dotted IPv4 address into 4 bytes', () => {
    expect(parseIp('203.0.113.7')).toEqual({ version: 4, bytes: new Uint8Array([203, 0, 113, 7]) });
  });

  it('parses a compressed IPv6 address into 16 bytes', () => {
    expect(bytesOf('2001:db8::1')).toEqual([0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it('accepts brackets and drops a zone id', () => {
    expect(parseIp('[fe80::1%eth0]')).toEqual(parseIp('fe80::1'));
  });

  it('parses an IPv6 address with an IPv4 tail', () => {
    expect(bytesOf('::ffff:10.1.2.3').slice(10)).toEqual([0xff, 0xff, 10, 1, 2, 3]);
  });

  it.each(['', 'example.com', '256.1.1.1', '01.2.3.4', '1.2.3', '1::2::3', '1:2:3:4:5:6:7:8:9', '::1.2.3.4:5'])('gives null for the text %j', (text) => {
    expect(parseIp(text)).toBeNull();
  });
});

describe('unmapIp', () => {
  it('gives the IPv4 address inside an IPv4-mapped IPv6 address', () => {
    expect(unmapIp(parseIp('::ffff:198.51.100.9')!)).toEqual(parseIp('198.51.100.9'));
  });

  it('keeps an IPv6 address that maps no IPv4 address', () => {
    const ip = parseIp('2001:db8::ffff:1.2.3.4')!;
    expect(unmapIp(ip)).toBe(ip);
  });
});

describe('formatIp', () => {
  it('writes IPv4 as dotted decimal', () => {
    expect(formatIp(parseIp('192.0.2.10')!)).toBe('192.0.2.10');
  });

  it('compresses the longest run of zero words in IPv6', () => {
    expect(formatIp(parseIp('2001:0db8:0:0:1:0:0:1')!)).toBe('2001:db8::1:0:0:1');
  });

  it('keeps a single zero word without compression', () => {
    expect(formatIp(parseIp('2001:db8:0:1:1:1:1:1')!)).toBe('2001:db8:0:1:1:1:1:1');
  });

  it('writes the unspecified IPv6 address as two colons', () => {
    expect(formatIp(parseIp('0:0:0:0:0:0:0:0')!)).toBe('::');
  });
});
