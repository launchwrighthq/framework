import type { Driver } from '@launchwrighthq/kernel';
import type { CheckoutInput, Money, PaymentDriver, PaymentEvent, RedirectCheckout, WebhookHeaders } from '@launchwrighthq/payments';
import type { Billing } from '../storefront-product/contract.mts';

export const STOREFRONT_PAYMENT_SPEC_VERSION = '1';
export const STOREFRONT_PAYMENT_CAPABILITIES = ['card', 'subscriptions', 'refunds', 'cancelAtPeriodEnd', 'discounts'] as const;

export interface MerchantScope {
  account: string;
  environment: 'sandbox' | 'production';
  installation: string;
}

export interface ProviderOffer {
  title: string;
  amount: Money;
  billing: Billing;
  productKey: string;
  revision: string;
}

export interface ProviderBinding {
  productRef: string;
  planRef: string;
}

export interface StorefrontPaymentLimits {
  /** Omit currencies when the provider validates the currency for the merchant. */
  currencies?: readonly string[];
  /** Largest recurring interval for each supported unit. */
  intervals: Partial<Record<'day' | 'week' | 'month' | 'year', number>>;
  maximumMinor?: bigint;
}

export interface RelayEvent extends PaymentEvent {
  installation?: string;
  checkoutId?: string;
  planRef?: string;
  gross?: Money;
  tax?: Money;
  net?: Money;
}

export type Inspection = 'create' | 'keep' | 'rename' | 'blocked';

/** Each provider mutation has its own durable operation and independent readback. */
export type CatalogueWrite = (
  step: 'product' | 'plan' | 'rename_product' | 'rename_plan',
  send: (key: string) => Promise<string>,
  recover: () => Promise<string | null>,
) => Promise<string>;

export interface StorefrontPayment extends Driver {
  readonly payment: PaymentDriver;
  readonly limits: StorefrontPaymentLimits;
  checkAccount(): Promise<void>;
  inspectOffer(offer: ProviderOffer, binding?: ProviderBinding): Promise<Inspection>;
  lookupBinding(offer: ProviderOffer, candidate?: ProviderBinding): Promise<ProviderBinding | null>;
  ensureBinding(offer: ProviderOffer, execute: CatalogueWrite | string, existing?: ProviderBinding, productRef?: string): Promise<ProviderBinding>;
  checkout(input: CheckoutInput, billing?: Billing): Promise<RedirectCheckout>;
  fetchStatus(providerRef: string): Promise<RelayEvent>;
  verifyReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null>;
  resolveReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null>;
  /** Pass a saved redirect only to verify an already bound checkout during recovery. */
  lookupOperation(input: CheckoutInput, candidate?: string, billing?: Billing, saved?: RedirectCheckout): Promise<RedirectCheckout | null>;
}
