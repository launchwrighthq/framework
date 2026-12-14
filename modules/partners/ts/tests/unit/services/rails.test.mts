// The rail contract on the address fixtures of each network: a rail takes the addresses and the
// transaction hashes of its own network and refuses those of every other network.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { frameworkRails, manualRail, RailRegistry, STABLECOIN_RAILS } from '../../../src/services/rails.mts';
import { eip55, keccak256 } from '../../../src/services/rails-codec.mts';

interface Network {
  rails: string[];
  addresses: string[];
  malformed: string[];
  tx: string;
  badTx: string;
}

const networks = JSON.parse(readFileSync(new URL('../../../../fixtures/rails/networks.json', import.meta.url), 'utf8')) as Record<string, Network>;
const rails = frameworkRails();

describe('the stablecoin rails', () => {
  for (const rail of STABLECOIN_RAILS) {
    const [own, net] = Object.entries(networks).find(([, n]) => n.rails.includes(rail.name)) ?? [];
    if (net === undefined) throw new Error(`no fixture network names the rail ${rail.name}`);

    it(`${rail.name} takes each address of its network`, () => {
      expect(net.addresses.filter((a) => !rail.validAddress(a))).toEqual([]);
    });

    it(`${rail.name} refuses malformed addresses and every address of another network`, () => {
      const foreign = Object.entries(networks)
        .filter(([name]) => name !== own)
        .flatMap(([, n]) => n.addresses);
      expect([...net.malformed, ...foreign].filter((a) => rail.validAddress(a))).toEqual([]);
    });

    it(`${rail.name} takes its own transaction hash and links it to its explorer`, () => {
      expect(rail.validTx(net.tx)).toBe(true);
      expect(rail.validTx(net.badTx)).toBe(false);
      expect(rail.explorer(net.tx)).toMatch(new RegExp(`^https://[a-z.]+/.*${net.tx}$`));
      expect(rail.explorer(net.badTx)).toBeNull();
    });
  }
});

describe('manualRail', () => {
  it('takes any short address and reference and needs no hash', () => {
    expect([manualRail.validAddress('IBAN DE02 1203 0000 0000 2020 51'), manualRail.validAddress(' '), manualRail.validAddress('x'.repeat(201))]).toEqual([true, false, false]);
    expect([manualRail.txRequired, manualRail.validTx('wire 42'), manualRail.explorer('wire 42')]).toEqual([false, true, null]);
  });
});

describe('RailRegistry', () => {
  it('holds manual and the six stablecoin rails and refuses a second rail of one name', () => {
    expect(rails.list().map((r) => r.name)).toEqual(['manual', 'usdt_trc20', 'usdt_erc20', 'usdt_arbitrum', 'usdc_solana', 'usdc_erc20', 'usdc_arbitrum']);
    expect(() => rails.register(manualRail)).toThrow(expect.objectContaining({ code: 'partners.rail.duplicate' }));
    expect(() => new RailRegistry().get('usdt_trc20')).toThrow(expect.objectContaining({ code: 'partners.rail.unknown' }));
  });
});

describe('keccak256', () => {
  it('gives the Ethereum hash of the empty input', () => {
    // The Keccak-256 of no bytes, as Ethereum tools print it.
    expect(Buffer.from(keccak256(new Uint8Array())).toString('hex')).toBe('c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  });

  it('gives the EIP-55 form of a lower case address', () => {
    expect(eip55('5aaeb6053f3e94c9b9a09f33669435e7ef1beaed')).toBe('5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed');
  });
});
