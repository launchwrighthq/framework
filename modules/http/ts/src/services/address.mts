/**
 * IP address parsing and range checks without `node:net`, so `clientIp` also runs on edge runtimes.
 * An address is 4 bytes (IPv4) or 16 bytes (IPv6).
 */
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

export interface IpAddress {
  readonly version: 4 | 6;
  readonly bytes: Uint8Array;
}

export interface Cidr {
  readonly version: 4 | 6;
  readonly bytes: Uint8Array;
  readonly bits: number;
}

function parseV4(s: string): Uint8Array | null {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    const p = parts[i]!;
    if (!/^(0|[1-9][0-9]{0,2})$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out[i] = n;
  }
  return out;
}

function parseV6(input: string): Uint8Array | null {
  const s = input.includes('%') ? input.slice(0, input.indexOf('%')) : input;
  if (!/^[0-9a-fA-F:.]+$/.test(s)) return null;
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const words = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    const items = part.split(':');
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      if (item.includes('.')) {
        if (i !== items.length - 1) return null;
        const v4 = parseV4(item);
        if (v4 === null) return null;
        out.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(item)) return null;
        out.push(parseInt(item, 16));
      }
    }
    return out;
  };
  const head = words(halves[0]!);
  const tail = halves.length === 2 ? words(halves[1]!) : [];
  if (head === null || tail === null) return null;
  const count = head.length + tail.length;
  if (halves.length === 1 ? count !== 8 : count > 7) return null;
  const all = [...head, ...new Array<number>(8 - count).fill(0), ...tail];
  const out = new Uint8Array(16);
  all.forEach((w, i) => {
    out[i * 2] = w >> 8;
    out[i * 2 + 1] = w & 0xff;
  });
  return out;
}

/** Parses an IPv4 or IPv6 address. Brackets and a zone id are allowed. Returns null for anything else. */
export function parseIp(text: string): IpAddress | null {
  const s = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1) : text;
  const v4 = parseV4(s);
  if (v4 !== null) return { version: 4, bytes: v4 };
  const v6 = s.includes(':') ? parseV6(s) : null;
  return v6 === null ? null : { version: 6, bytes: v6 };
}

/** Parses `10.0.0.0/8`, `fc00::/7` or a single address (a /32 or /128). Throws `http.cidr.invalid` for bad input. */
export function parseCidr(text: string): Cidr {
  const [addr = '', bitsText] = text.split('/');
  const ip = parseIp(addr.trim());
  if (ip === null) throw new LaunchwrightError('http.cidr.invalid', `"${text}" is not an IP address or CIDR range`, { context: { text } });
  const max = ip.version === 4 ? 32 : 128;
  const bits = bitsText === undefined ? max : Number(bitsText);
  if (!Number.isInteger(bits) || bits < 0 || bits > max) throw new LaunchwrightError('http.cidr.invalid', `"${text}" has a bad prefix length`, { context: { text } });
  return { version: ip.version, bytes: ip.bytes, bits };
}

/** True when the address is inside the range. An IPv4-mapped IPv6 address matches an IPv4 range. */
export function inCidr(ip: IpAddress, range: Cidr): boolean {
  const a = ip.version === range.version ? ip : ip.version === 6 && range.version === 4 ? mappedV4(ip) : null;
  if (a === null) return false;
  let bits = range.bits;
  for (let i = 0; bits > 0; i++, bits -= 8) {
    const mask = bits >= 8 ? 0xff : (0xff << (8 - bits)) & 0xff;
    if ((a.bytes[i]! & mask) !== (range.bytes[i]! & mask)) return false;
  }
  return true;
}

function prefixEquals(b: Uint8Array, prefix: number[]): boolean {
  return prefix.every((v, i) => b[i] === v);
}

/** The IPv4 address inside `::ffff:a.b.c.d`, `::a.b.c.d` or the NAT64 prefix `64:ff9b::/96`. */
function mappedV4(ip: IpAddress): IpAddress | null {
  if (ip.version !== 6) return null;
  const b = ip.bytes;
  const zeros10 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const mapped = prefixEquals(b, [...zeros10, 0xff, 0xff]);
  const compatible = prefixEquals(b, [...zeros10, 0, 0]) && (b[12]! | b[13]!) !== 0;
  const nat64 = prefixEquals(b, [0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0]);
  return mapped || compatible || nat64 ? { version: 4, bytes: b.slice(12) } : null;
}

/**
 * Ranges that `safeFetch` refuses: loopback, private, link-local, CGNAT, documentation, multicast
 * and reserved. `2002::/16` (6to4) carries an IPv4 address that can be private, so all of it is refused.
 */
export const BLOCKED_RANGES: readonly Cidr[] = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
  '::/128',
  '::1/128',
  '100::/64',
  '2001:db8::/32',
  '2002::/16',
  'fc00::/7',
  'fe80::/10',
  'fec0::/10',
  'ff00::/8',
].map(parseCidr);

/** True when the address is in a blocked range. An IPv4 address inside IPv6 is checked as IPv4. */
export function isBlockedAddress(ip: IpAddress): boolean {
  const v4 = mappedV4(ip);
  const check = v4 ?? ip;
  return BLOCKED_RANGES.some((r) => r.version === check.version && inCidr(check, r));
}

/** The IPv4 address of an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`), else the address as it is. */
export function unmapIp(ip: IpAddress): IpAddress {
  return ip.version === 6 && prefixEquals(ip.bytes, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff]) ? { version: 4, bytes: ip.bytes.slice(12) } : ip;
}

/** The text form of an address: dotted IPv4, or compressed lower-case IPv6. */
export function formatIp(ip: IpAddress): string {
  if (ip.version === 4) return [...ip.bytes].join('.');
  const words: number[] = [];
  for (let i = 0; i < 16; i += 2) words.push((ip.bytes[i]! << 8) | ip.bytes[i + 1]!);
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (words[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && words[j] === 0) j++;
    if (j - i > bestLen && j - i > 1) {
      bestStart = i;
      bestLen = j - i;
    }
    i = j;
  }
  const hex = words.map((w) => w.toString(16));
  if (bestStart === -1) return hex.join(':');
  return `${hex.slice(0, bestStart).join(':')}::${hex.slice(bestStart + bestLen).join(':')}`;
}
