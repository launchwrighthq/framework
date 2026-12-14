// The payout rails: where a payout goes. A rail checks a wallet address and a transaction hash of
// its network, and gives the explorer link of a transaction. The framework ships `manual` and the
// six stablecoin rails. A product adds a rail with `register`. No rail calls a network: an operator
// pays outside the app and records the transaction hash.
import { type Named, NamedRegistry } from '@launchwrighthq/referrals';
import { validEvm, validSolana, validTron } from './rails-codec.mts';

export interface PayoutRail extends Named {
  /** The words that the console shows, such as "USDT on TRC-20 (Tron)". */
  readonly label: string;
  /** The asset that the rail pays, such as `USDT`. Null for `manual`. */
  readonly asset: string | null;
  /** True when the address is well formed on the network of the rail, checksum included. */
  validAddress(address: string): boolean;
  /** True when the transaction reference is well formed on the network of the rail. */
  validTx(txHash: string): boolean;
  /** The explorer page of a transaction, or null. */
  explorer(txHash: string): string | null;
  /** True when an approval must carry a transaction hash. */
  readonly txRequired: boolean;
}

const EVM_TX = /^0x[0-9a-fA-F]{64}$/;
const TRON_TX = /^[0-9a-fA-F]{64}$/;
const SOLANA_TX = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

interface ChainRail {
  name: string;
  label: string;
  asset: string;
  address: (a: string) => boolean;
  tx: RegExp;
  explorer: string;
}

function chainRail(r: ChainRail): PayoutRail {
  return {
    name: r.name,
    label: r.label,
    asset: r.asset,
    txRequired: true,
    validAddress: r.address,
    validTx: (tx) => r.tx.test(tx),
    explorer: (tx) => (r.tx.test(tx) ? `${r.explorer}${tx}` : null),
  };
}

/** A rail of a person who pays by hand: any address and reference of 1 to 200 characters. */
export const manualRail: PayoutRail = {
  name: 'manual',
  label: 'Manual',
  asset: null,
  txRequired: false,
  validAddress: (a) => a.trim().length > 0 && a.length <= 200,
  validTx: (tx) => tx.trim().length > 0 && tx.length <= 200,
  explorer: () => null,
};

/** The six stablecoin rails: USDT on TRC-20, ERC-20 and Arbitrum, and USDC on Solana, ERC-20 and Arbitrum. */
export const STABLECOIN_RAILS: readonly PayoutRail[] = [
  chainRail({ name: 'usdt_trc20', label: 'USDT on TRC-20 (Tron)', asset: 'USDT', address: validTron, tx: TRON_TX, explorer: 'https://tronscan.org/#/transaction/' }),
  chainRail({ name: 'usdt_erc20', label: 'USDT on ERC-20 (Ethereum)', asset: 'USDT', address: validEvm, tx: EVM_TX, explorer: 'https://etherscan.io/tx/' }),
  chainRail({ name: 'usdt_arbitrum', label: 'USDT on Arbitrum', asset: 'USDT', address: validEvm, tx: EVM_TX, explorer: 'https://arbiscan.io/tx/' }),
  chainRail({ name: 'usdc_solana', label: 'USDC on Solana', asset: 'USDC', address: validSolana, tx: SOLANA_TX, explorer: 'https://solscan.io/tx/' }),
  chainRail({ name: 'usdc_erc20', label: 'USDC on ERC-20 (Ethereum)', asset: 'USDC', address: validEvm, tx: EVM_TX, explorer: 'https://etherscan.io/tx/' }),
  chainRail({ name: 'usdc_arbitrum', label: 'USDC on Arbitrum', asset: 'USDC', address: validEvm, tx: EVM_TX, explorer: 'https://arbiscan.io/tx/' }),
];

/** The rails of an app. A second rail of one name throws `partners.rail.duplicate`; an unknown one `partners.rail.unknown`. */
export class RailRegistry extends NamedRegistry<PayoutRail> {
  constructor() {
    super('rail', 'partners');
  }
}

/** A registry with `manual` and the six stablecoin rails. */
export function frameworkRails(): RailRegistry {
  const rails = new RailRegistry();
  for (const rail of [manualRail, ...STABLECOIN_RAILS]) rails.register(rail);
  return rails;
}
