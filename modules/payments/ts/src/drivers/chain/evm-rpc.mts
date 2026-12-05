// Reads ERC-20 transfers with `eth_getTransactionReceipt` over JSON-RPC, one RPC URL per chain.
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchFn, requestJson } from '../../services/provider-http.mts';
import { CHAIN_SPEC_VERSION, type ChainReader, type Erc20Transfer, TX_HASH } from './contract.mts';

/** The topic of `Transfer(address,address,uint256)`. */
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

export const evmRpcConfig = z.object({
  /** The JSON-RPC URL of each chain, by chain id: `{ "8453": "https://..." }`. */
  rpcUrls: z.record(z.string().regex(/^\d+$/), z.url()),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type EvmRpcConfig = z.infer<typeof evmRpcConfig>;

type Json = Record<string, any>;

const WORD = /^0x[0-9a-fA-F]{64}$/;

function readError(chainId: number, txHash: string, reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('payments.chain.read', `The receipt read of ${txHash} on chain ${chainId} failed: ${reason}.`, { cause, context: { chainId, txHash } });
}

/** One log as a transfer, or null for a log that is not an ERC-20 `Transfer`. */
function transferOf(log: Json): Erc20Transfer | null {
  const topics = Array.isArray(log.topics) ? (log.topics as unknown[]) : [];
  if (topics.length !== 3 || String(topics[0]).toLowerCase() !== TRANSFER_TOPIC) return null;
  const [, from, to] = topics.map(String);
  if (!from || !to || !WORD.test(from) || !WORD.test(to) || typeof log.data !== 'string' || !WORD.test(log.data)) return null;
  return {
    token: String(log.address).toLowerCase(),
    from: `0x${from.slice(26)}`.toLowerCase(),
    to: `0x${to.slice(26)}`.toLowerCase(),
    value: BigInt(log.data),
    logIndex: typeof log.logIndex === 'string' ? Number(BigInt(log.logIndex)) : Number(log.logIndex ?? 0),
  };
}

export class EvmRpcChainReader extends BaseDriver implements ChainReader {
  private readonly cfg: EvmRpcConfig;
  private readonly fetchFn: FetchFn;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: FetchFn } = {}) {
    super('evm-rpc', CHAIN_SPEC_VERSION, []);
    this.cfg = evmRpcConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? ((input, init) => fetch(input, init));
  }

  /** True when the config has an RPC URL for the chain. */
  knows(chainId: number): boolean {
    return this.cfg.rpcUrls[String(chainId)] !== undefined;
  }

  async readTransfers(chainId: number, txHash: string): Promise<Erc20Transfer[] | null> {
    if (!TX_HASH.test(txHash)) throw readError(chainId, txHash, 'not a transaction hash');
    const url = this.cfg.rpcUrls[String(chainId)];
    if (!url) throw readError(chainId, txHash, 'no RPC URL is configured for the chain');
    let answer: Json;
    try {
      answer = await requestJson<Json>(this.fetchFn, {
        driver: 'chain.evm-rpc',
        operation: 'eth_getTransactionReceipt',
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [txHash] }),
        timeoutMs: this.cfg.timeoutMs,
      });
    } catch (cause) {
      throw readError(chainId, txHash, 'the RPC call failed', cause);
    }
    if (answer.error) throw readError(chainId, txHash, `RPC error ${String(answer.error.code ?? '')}`.trim());
    const receipt = answer.result;
    if (receipt === null || receipt === undefined) return null;
    if (typeof receipt !== 'object' || !Array.isArray(receipt.logs)) throw readError(chainId, txHash, 'the answer is not a receipt');
    if (receipt.status !== '0x1') return [];
    return (receipt.logs as Json[]).map(transferOf).filter((t): t is Erc20Transfer => t !== null);
  }
}
