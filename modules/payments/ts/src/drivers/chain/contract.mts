// The `chain` driver kind: reads on-chain evidence for `verifySettlement` of a crypto payment
// driver. A provider's word alone never pays an order.
import type { Driver } from '@launchwrighthq/kernel';

/** The version of the `chain` driver kind's interface. A breaking change bumps it. */
export const CHAIN_SPEC_VERSION = '1';

/** One ERC-20 `Transfer` log. Addresses are lower case. */
export interface Erc20Transfer {
  /** The token contract that emitted the log. */
  token: string;
  from: string;
  to: string;
  value: bigint;
  logIndex: number;
}

export interface ChainReader extends Driver {
  /**
   * The ERC-20 transfers of one transaction on `chainId`.
   * Gives null when the transaction has no receipt yet, and [] for a reverted transaction.
   * Rejects with `payments.chain.read` when the read fails.
   */
  readTransfers(chainId: number, txHash: string): Promise<Erc20Transfer[] | null>;
}

/** A transaction hash: 0x and 64 hex digits. */
export const TX_HASH = /^0x[0-9a-fA-F]{64}$/;
/** An EVM address: 0x and 40 hex digits. */
export const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
