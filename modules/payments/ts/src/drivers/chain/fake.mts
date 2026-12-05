import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { CHAIN_SPEC_VERSION, type ChainReader, type Erc20Transfer } from './contract.mts';

/** A chain reader for tests. `set()` puts the transfers of a transaction; an unknown one has no receipt. */
export class FakeChainReader extends BaseDriver implements ChainReader {
  private readonly receipts = new Map<string, Erc20Transfer[]>();
  private readonly failing = new Set<string>();
  /** The `<chainId>:<hash>` pairs that `readTransfers` was called with. */
  readonly reads: string[] = [];

  constructor() {
    super('fake', CHAIN_SPEC_VERSION, []);
  }

  /** Sets the transfers of a transaction. [] is a reverted transaction. */
  set(chainId: number, txHash: string, transfers: Erc20Transfer[]): void {
    this.receipts.set(`${chainId}:${txHash.toLowerCase()}`, transfers.map((t) => ({ ...t, token: t.token.toLowerCase(), from: t.from.toLowerCase(), to: t.to.toLowerCase() })));
  }

  /** Makes each read of the transaction fail. */
  fail(chainId: number, txHash: string): void {
    this.failing.add(`${chainId}:${txHash.toLowerCase()}`);
  }

  async readTransfers(chainId: number, txHash: string): Promise<Erc20Transfer[] | null> {
    const key = `${chainId}:${txHash.toLowerCase()}`;
    this.reads.push(key);
    if (this.failing.has(key)) {
      throw new LaunchwrightError('payments.chain.read', `The read of ${txHash} on chain ${chainId} failed (fake failure).`, { context: { chainId, txHash } });
    }
    const found = this.receipts.get(key);
    return found === undefined ? null : found.map((t) => ({ ...t }));
  }
}
