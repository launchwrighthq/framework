import type { Db } from '@launchwrighthq/db';
import { type Driver, z } from '@launchwrighthq/kernel';

export const STOREFRONT_PRODUCT_SPEC_VERSION = '1';
export const STOREFRONT_PRODUCT_CAPABILITIES = ['catalogue', 'consumer'] as const;
const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const title = z.string().trim().min(1).max(240);
const localPath = z.string().regex(/^\/(?:[A-Za-z0-9_~-]+\/)*[A-Za-z0-9_~-]*$/);
const artwork = z.string().regex(/^\/?(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:png|webp|svg|jpe?g|avif)$/i);

export const billingSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('one_time') }),
  z.strictObject({ kind: z.literal('recurring'), unit: z.enum(['day', 'week', 'month', 'year']), count: z.number().int().positive() }),
]);
export type Billing = z.infer<typeof billingSchema>;

export const storefrontPlanSchema = z.strictObject({
  deal: z.strictObject({ reference: key, baseRevision: z.string().regex(/^[a-f0-9]{64}$/), renewal: z.enum(['none', 'same_price']) }).optional(),
  key,
  title,
  currency: z.string().regex(/^[A-Z]{3}$/),
  minor: z.string().regex(/^[1-9][0-9]{0,18}$/),
  billing: billingSchema,
});
export type StorefrontPlan = z.infer<typeof storefrontPlanSchema>;

export const storefrontProductSchema = z.strictObject({
  features: z.array(key).optional(),
  key,
  title,
  description: z.string().trim().max(2000).optional(),
  artwork: artwork.optional(),
  returnPath: localPath.optional(),
  plans: z.array(storefrontPlanSchema).min(1).refine(distinctKeys, 'Plan keys must be unique.'),
});
export type StorefrontProduct = z.infer<typeof storefrontProductSchema>;

function distinctKeys(rows: { key: string }[]): boolean {
  return new Set(rows.map((r) => r.key)).size === rows.length;
}

export const catalogueSchema = z.array(storefrontProductSchema).refine(distinctKeys, 'Product keys must be unique.');

export interface OfferScope {
  consumer: string;
  /** Only the relay supplies these offers after it verifies their owner. */
  registered?: readonly StorefrontProduct[];
}
export interface ProductSelection extends OfferScope {
  product: string;
  plan: string;
  buyer: string;
  tenantId: string;
  returnUrl: string;
  /** The relay scopes the attempt to the buyer and owner. */
  attempt: string;
  /** A review presents these terms. The signed checkout action accepts them. */
  consent: { phase: 'review' | 'accepted'; terms: StorefrontPlan };
}
export interface ProductClaim extends ProductSelection {
  checkoutId: string;
  consent: { phase: 'accepted'; terms: StorefrontPlan };
}
export interface ProductDelivery {
  consumer: string;
  checkoutId: string;
  eventId: string;
  effect: unknown;
}
export interface StorefrontProductDriver extends Driver {
  describe(): { mode: 'catalogue' | 'consumer' };
  offers(scope: OfferScope): Promise<readonly StorefrontProduct[]>;
  quote(input: ProductSelection): Promise<{ product: StorefrontProduct; plan: StorefrontPlan }>;
  /** Custom stores can persist extra state alongside the relay reservation. */
  claim(input: ProductClaim, opts: { tx: Db }): Promise<void>;
  /** The relay owns settlement and deduplication. Use this hook for product-specific effects only. */
  deliver(input: ProductDelivery, opts: { tx: Db }): Promise<void>;
}
