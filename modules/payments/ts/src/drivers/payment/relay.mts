// Relay Protocol (api.relay.link): a strict EXACT_OUTPUT deposit address per payment, quoted
// through `POST /quote/v3`. The payer sends the exact amount of the chosen asset, and Relay fills
// the settlement token to the treasury.
// The webhook is a hint only: `X-Signature-SHA256` is the hex HMAC-SHA256 of `<timestamp>.<raw body>`
// keyed with the API key, and the driver tries each active key. The service then reads
// `fetchStatus` (`GET /requests/v3`), and `verifySettlement` reads the fill on chain, so Relay's
// word alone never pays an order.
import { BaseDriver, LaunchwrightError, type Logger, systemClock, z } from '@launchwrighthq/kernel';
import { currencyDecimals, type Money, money } from '../../services/money.mts';
import { type DriverDeps, type FetchFn, requestJson } from '../../services/provider-http.mts';
import { bodyDigest, hexMatches, requireFresh } from '../../services/signatures.mts';
import { ADDRESS, type ChainReader } from '../chain/contract.mts';
import { EvmRpcChainReader } from '../chain/evm-rpc.mts';
import {
  type CheckoutInput,
  type DepositCheckout,
  header,
  type PayMethod,
  PAYMENT_SPEC_VERSION,
  type PaymentDriver,
  type PaymentEvent,
  type PaymentEventStatus,
  type PaymentLimits,
  parseJsonBody,
  type SettlementProof,
  signatureError,
  type WebhookHeaders,
} from './contract.mts';

const address = z
  .string()
  .regex(ADDRESS, 'is not an EVM address')
  .transform((v) => v.toLowerCase());

export const relayPaymentConfig = z.strictObject({
  /** The active API keys. The first one signs requests. A webhook passes when any key matches. */
  apiKeys: z.array(z.string().min(1)).min(1),
  apiUrl: z.url().default('https://api.relay.link'),
  /** Receives every fill, and recovers what Relay cannot refund. */
  treasury: address,
  /** The token that the treasury receives. Its value is pegged 1:1 to `currency`. */
  settlement: z.strictObject({
    chainId: z.number().int().positive(),
    token: address,
    decimals: z.number().int().min(0).max(36),
    currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  }),
  /** The assets that a payer can send: one method per chain and token (zero address: native coin). */
  methods: z
    .array(z.strictObject({ chainId: z.number().int().positive(), asset: address, label: z.string().min(1) }))
    .min(1),
  /** JSON-RPC URLs by chain id, for the on-chain proof when the app binds no `CHAIN_READER`. */
  rpcUrls: z.record(z.string().regex(/^\d+$/), z.url()).optional(),
  /** How long a deposit address is shown. */
  quoteTtlMs: z.number().int().positive().default(30 * 60_000),
  toleranceSec: z.number().int().positive().default(300),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type RelayPaymentConfig = z.infer<typeof relayPaymentConfig>;

type Json = Record<string, any>;

/** The origin currency of a native coin. Relay refunds the depositor itself there. */
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/** Relay retries or refunds a `failure`, so only `refund` ends one deposit. */
const STATUSES: Record<string, PaymentEventStatus> = {
  waiting: 'pending',
  depositing: 'confirming',
  pending: 'confirming',
  submitted: 'confirming',
  success: 'succeeded',
  failure: 'confirming',
  refund: 'failed',
};

const MAX_REQUEST_ID = 120;

/**
 * The paths that already got the warning `payments.relay.deprecated` in this process. Each replica
 * keeps its own set: a replica that logs the line again changes no answer.
 */
const deprecationWarned = new Set<string>();

function quoteError(reason: string): LaunchwrightError {
  return new LaunchwrightError('payments.provider.answer', `relay quote: ${reason}.`, { context: { driver: 'relay', operation: 'quote' } });
}

/**
 * The deposit address of a quote answer. Only a `strict` address is taken: the address is the key
 * of the payment, and an `open` address can serve other deposits.
 */
function strictDepositOf(answer: Json, treasury: string): string {
  const steps = Array.isArray(answer.steps) ? (answer.steps as Json[]) : [];
  const deposit = steps
    .map((s) => s?.depositAddress as Json | undefined)
    .find((d) => typeof d === 'object' && d !== null && typeof d.address === 'string' && ADDRESS.test(d.address) && d.type === 'strict');
  if (!deposit) throw quoteError('the answer has no strict deposit address');
  if (String(deposit.recoveryAddress).toLowerCase() !== treasury) throw quoteError('the answer names another recovery address than the treasury');
  return String(deposit.address).toLowerCase();
}

export interface RelayDeps extends DriverDeps {
  /** The reader of the on-chain proof. Absent: an `evm-rpc` reader over `rpcUrls`. */
  chain?: ChainReader;
  /** Takes the warning `payments.relay.deprecated`. `PaymentManager` binds `LOGGER`. */
  log?: Logger;
}

export class RelayPaymentDriver extends BaseDriver implements PaymentDriver {
  readonly limits: PaymentLimits;
  private readonly cfg: RelayPaymentConfig;
  private readonly fetchFn: FetchFn;
  private readonly now: () => Date;
  private readonly chain: ChainReader;
  private readonly log: Logger | undefined;
  /** 10^(token decimals - currency decimals): token base units per minor unit. */
  private readonly unitsPerMinor: bigint;

  constructor(cfg: Record<string, unknown>, deps: RelayDeps = {}) {
    super('relay', PAYMENT_SPEC_VERSION, ['depositAddress', 'webhooks', 'needsPolling']);
    this.cfg = relayPaymentConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
    const clock = deps.clock ?? systemClock;
    this.now = () => clock.date();
    this.log = deps.log;
    const shift = this.cfg.settlement.decimals - currencyDecimals(this.cfg.settlement.currency);
    if (shift < 0) {
      throw new LaunchwrightError('payments.config', `The settlement token has fewer decimals than ${this.cfg.settlement.currency}.`, { context: { key: 'settlement.decimals' } });
    }
    this.unitsPerMinor = 10n ** BigInt(shift);
    this.limits = { currencies: [this.cfg.settlement.currency] };
    const reader = deps.chain ?? (this.cfg.rpcUrls ? new EvmRpcChainReader({ rpcUrls: this.cfg.rpcUrls }, deps.fetch ? { fetch: deps.fetch } : {}) : undefined);
    if (!reader || (reader instanceof EvmRpcChainReader && !reader.knows(this.cfg.settlement.chainId))) {
      throw new LaunchwrightError('payments.config', `Relay needs an on-chain reader for chain ${this.cfg.settlement.chainId}: set rpcUrls."${this.cfg.settlement.chainId}" or bind CHAIN_READER.`, {
        context: { key: 'rpcUrls' },
      });
    }
    this.chain = reader;
  }

  async listMethods(): Promise<PayMethod[]> {
    return this.cfg.methods.map((m) => ({ id: `${m.chainId}:${m.asset}`, label: m.label, kind: 'crypto' as const, chainId: m.chainId, asset: m.asset }));
  }

  async createCheckout(input: CheckoutInput): Promise<DepositCheckout> {
    const method = input.method === undefined ? this.cfg.methods[0] : this.cfg.methods.find((m) => `${m.chainId}:${m.asset}` === input.method?.toLowerCase());
    if (!method) {
      throw new LaunchwrightError('payments.method.unknown', `Relay offers no method "${input.method}".`, { context: { driver: this.name, method: input.method } });
    }
    const units = input.amount.minor * this.unitsPerMinor;
    const { settlement, treasury } = this.cfg;
    const answer = await this.call('POST', '/quote/v3', 'quote', {
      user: treasury,
      originChainId: method.chainId,
      originCurrency: method.asset,
      destinationChainId: settlement.chainId,
      destinationCurrency: settlement.token,
      tradeType: 'EXACT_OUTPUT',
      amount: units.toString(),
      recipient: treasury,
      useDepositAddress: true,
      strict: true,
      refundTo: ZERO_ADDRESS,
      recoveryAddress: treasury,
    });
    const depositAddress = strictDepositOf(answer, treasury);
    const inside = answer.details?.currencyIn as Json | undefined;
    const outside = answer.details?.currencyOut as Json | undefined;
    const same =
      inside?.currency?.chainId === method.chainId &&
      String(inside?.currency?.address).toLowerCase() === method.asset &&
      outside?.currency?.chainId === settlement.chainId &&
      // eslint-disable-next-line no-restricted-syntax -- an ERC-20 token address is public, not a secret
      String(outside?.currency?.address).toLowerCase() === settlement.token &&
      /^\d{1,78}$/.test(String(outside?.amount)) &&
      BigInt(outside?.amount) === units &&
      /^\d{1,78}$/.test(String(inside?.amount));
    if (!same) throw quoteError('the answer quotes another order than the one asked for');
    const exactAmount = String(inside?.amount);
    const paymentUri =
      method.asset === ZERO_ADDRESS
        ? `ethereum:${depositAddress}@${method.chainId}?value=${exactAmount}`
        : `ethereum:${method.asset}@${method.chainId}/transfer?address=${depositAddress}&uint256=${exactAmount}`;
    return {
      kind: 'deposit',
      providerRef: depositAddress,
      address: depositAddress,
      chainId: method.chainId,
      asset: method.asset,
      exactAmount,
      paymentUri,
      expiresAt: new Date(this.now().getTime() + this.cfg.quoteTtlMs),
      ...(typeof answer.requestId === 'string' && answer.requestId !== '' && answer.requestId.length <= MAX_REQUEST_ID ? { quoteRequestId: answer.requestId } : {}),
    };
  }

  async verifyWebhook(raw: Uint8Array, headers: WebhookHeaders): Promise<PaymentEvent | null> {
    const timestamp = header(headers, 'x-signature-timestamp');
    const signature = header(headers, 'x-signature-sha256');
    if (!timestamp || !signature) throw signatureError(this.name, 'header X-Signature-Timestamp or X-Signature-SHA256 is missing');
    if (!this.cfg.apiKeys.some((key) => hexMatches(key, [`${timestamp}.`, raw], signature))) throw signatureError(this.name, 'no active API key matches the signature');
    requireFresh(this.name, timestamp, this.now(), this.cfg.toleranceSec, 'X-Signature-Timestamp is outside the tolerance');
    const body = parseJsonBody(this.name, raw);
    if (body.event !== 'request.status.updated') return null;
    const deposit = body.data?.depositAddress?.address;
    if (typeof deposit !== 'string' || !ADDRESS.test(deposit)) return null;
    // Only the deposit address is trusted. The service reads the status from Relay and the chain.
    return { eventId: `relay:${bodyDigest(raw)}`, providerRef: deposit.toLowerCase(), hint: true, occurredAt: this.now(), raw: body };
  }

  async fetchStatus(providerRef: string): Promise<PaymentEvent> {
    const deposit = providerRef.toLowerCase();
    const query = new URLSearchParams({ depositAddress: deposit, sortBy: 'updatedAt', sortDirection: 'desc', limit: '20' });
    const answer = await this.call('GET', `/requests/v3?${query.toString()}`, 'requests');
    // A request that does not name this very address is dropped, so a fill of another deposit never counts.
    const requests = (Array.isArray(answer.requests) ? (answer.requests as Json[]) : []).filter((r) => String(r.depositAddress?.address ?? '').toLowerCase() === deposit);
    const request = requests.find((r) => r.status === 'success') ?? requests[0];
    if (!request) return { providerRef: deposit, status: 'pending', occurredAt: this.now(), raw: answer };
    const outTxs = Array.isArray(request.data?.outTxs) ? (request.data.outTxs as Json[]) : [];
    const txHashes = outTxs
      .filter((t) => t.chainId === this.cfg.settlement.chainId && (t.status === undefined || t.status === 'success') && typeof t.txHash === 'string')
      .map((t) => String(t.txHash).toLowerCase());
    let status = STATUSES[String(request.status)] ?? 'confirming';
    // Success without a fill on the settlement chain waits for the next poll.
    if (status === 'succeeded' && txHashes.length === 0) status = 'confirming';
    return {
      providerRef: deposit,
      ...(typeof request.id === 'string' ? { chargeRef: request.id } : {}),
      status,
      ...(txHashes.length > 0 ? { chain: { chainId: this.cfg.settlement.chainId, txHashes } } : {}),
      occurredAt: this.now(),
      raw: request,
    };
  }

  /**
   * Sums the ERC-20 transfers of the settlement token to the treasury in the fill transactions.
   * Null while a fill has no receipt. The amount is in minor units of the settlement currency,
   * rounded down. Each transaction is one part (`<chain id>:<hash>`), so the service takes credit
   * per transaction.
   */
  async verifySettlement(event: PaymentEvent): Promise<SettlementProof | null> {
    const chainId = this.cfg.settlement.chainId;
    const hashes = [...new Set(event.chain?.chainId === chainId ? event.chain.txHashes.map((h) => h.toLowerCase()) : [])].sort();
    if (hashes.length === 0) return null;
    let units = 0n;
    const parts: Array<{ ref: string; received: Money }> = [];
    for (const hash of hashes) {
      const transfers = await this.chain.readTransfers(chainId, hash);
      if (transfers === null) return null;
      let txUnits = 0n;
      // eslint-disable-next-line no-restricted-syntax -- an ERC-20 token address is public, not a secret
      for (const t of transfers) if (t.token === this.cfg.settlement.token && t.to === this.cfg.treasury) txUnits += t.value;
      units += txUnits;
      parts.push({ ref: `${chainId}:${hash}`, received: money(this.cfg.settlement.currency, txUnits / this.unitsPerMinor) });
    }
    const received: Money = money(this.cfg.settlement.currency, units / this.unitsPerMinor);
    return { received, proof: `${chainId}:${hashes.join(',')}`, parts };
  }

  /**
   * One call to Relay. An error answer of Relay (`{ message, errorCode, requestId }`) throws
   * `payments.provider.answer` with `status`, `errorCode` and `requestId` in the context.
   */
  private async call(method: 'GET' | 'POST', path: string, operation: string, body?: Json): Promise<Json> {
    try {
      return await requestJson<Json>(this.fetchFn, {
        driver: this.name,
        operation,
        method,
        url: `${this.cfg.apiUrl}${path}`,
        headers: { 'x-api-key': this.cfg.apiKeys[0] as string, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        timeoutMs: this.cfg.timeoutMs,
        onHeaders: (headers) => this.warnDeprecated(path, headers),
      });
    } catch (cause) {
      if (cause instanceof LaunchwrightError && cause.code === 'payments.provider.status' && typeof cause.context.errorCode === 'string') {
        throw new LaunchwrightError('payments.provider.answer', cause.message, { cause, context: { ...cause.context } });
      }
      throw cause;
    }
  }

  /** Logs `payments.relay.deprecated` at most once per process and path. */
  private warnDeprecated(path: string, headers: Headers): void {
    const deprecation = headers.get('deprecation');
    const route = path.split('?')[0] as string;
    if (deprecation === null || !this.log || deprecationWarned.has(route)) return;
    deprecationWarned.add(route);
    this.log.warn('payments.relay.deprecated', { driver: this.name, path: route, deprecation, sunset: headers.get('sunset') });
  }
}
