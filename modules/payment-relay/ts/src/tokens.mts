import { token } from '@launchwrighthq/kernel';
import type { StorefrontProductManager } from './services/storefront-products.mts';
import type { StorefrontPaymentManager } from './services/registry.mts';
import type { PaymentRelay } from './services/relay.mts';
export const PAYMENT_RELAY = token<PaymentRelay>('payment-relay');
export const STOREFRONT_PRODUCTS = token<StorefrontProductManager>('payment-relay.products');
export const STOREFRONT_PAYMENTS = token<StorefrontPaymentManager>('payment-relay.payments');
