import { runContract } from '@launchwrighthq/kernel/testing';
import { EvmRpcChainReader, FakeChainReader } from '../../src/index.mts';
import { CHAIN_ID, CHAIN_TX, chainContract, seedChain } from '../../src/testing/index.mts';
import { fixture } from '../support/http.mts';

const RPC = 'https://base.rpc.test/';

const RECEIPTS: Record<string, string> = {
  [CHAIN_TX.paid]: 'evm/receipt.paid.json',
  [CHAIN_TX.reverted]: 'evm/receipt.reverted.json',
  [CHAIN_TX.missing]: 'evm/receipt.missing.json',
};

/** Answers eth_getTransactionReceipt with the recorded receipt of each hash of the contract world. */
async function rpcFetch(input: string, init?: RequestInit): Promise<Response> {
  if (input !== RPC) throw new Error(`no recorded RPC at ${input}`);
  const call = JSON.parse(String(init?.body ?? '{}')) as { method?: string; params?: string[] };
  if (call.method !== 'eth_getTransactionReceipt') throw new Error(`no recorded answer for ${String(call.method)}`);
  return Response.json(fixture(RECEIPTS[call.params?.[0] ?? ''] ?? 'evm/receipt.missing.json'));
}

runContract(chainContract, () => seedChain(new FakeChainReader()));
runContract(chainContract, () => new EvmRpcChainReader({ rpcUrls: { [String(CHAIN_ID)]: RPC } }, { fetch: rpcFetch }));
