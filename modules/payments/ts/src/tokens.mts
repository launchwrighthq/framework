import { token } from '@launchwrighthq/kernel';
import type { ChainReader } from './drivers/chain/contract.mts';
import type { PaymentManager } from './services/managers.mts';
import type { EntitlementService } from './services/entitlements.mts';
import type { PaymentService } from './services/payments.mts';

/** Orders, checkouts, webhooks, settlement, refunds and the reconcile pass. */
export const PAYMENTS = token<PaymentService>('payments');
/** The payment drivers. */
export const PAYMENT_DRIVERS = token<PaymentManager>('payments.drivers');
/** `grant`, `revoke`, `has`, `list`. */
export const ENTITLEMENTS = token<EntitlementService>('payments.entitlements');
/**
 * The on-chain reader of the `relay` driver. Optional: without a binding, the driver reads the
 * chain over `payments.drivers.relay.rpcUrls`.
 */
export const CHAIN_READER = token<ChainReader>('payments.chain');
