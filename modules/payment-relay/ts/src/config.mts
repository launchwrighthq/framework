import { safeEqual, z } from '@launchwrighthq/kernel';
import { billingSchema, storefrontProductSchema } from './drivers/storefront-product/contract.mts';
import { storefrontCopySchema } from './services/storefront-copy.mts';

export const key = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,62}$/)
  .refine((v) => v !== 'constructor' && v !== 'prototype');
const secret = z.string().min(32);
const destination = z.url().refine((value) => {
  const u = new URL(value);
  return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && u.href === value;
});
const store = z.strictObject({
  tenantId: z.uuid(),
  host: z.string().regex(/^[a-z0-9][a-z0-9.-]*(?::[0-9]+)?$/),
  displayName: z.string().min(1),
  copy: storefrontCopySchema.optional(),
  productDriver: key,
  catalogue: z.array(storefrontProductSchema).default([]),
  consumers: z.array(key).default([]),
  linkSecret: secret,
  previous: z.strictObject({ secret, expires: z.iso.datetime() }).optional(),
});
const consumer = z.strictObject({
  tenantId: z.uuid(),
  token: secret,
  planToken: secret,
  callbackSecret: secret,
  callbackUrl: destination,
  products: z.array(key).min(1),
  returnUrls: z.array(destination).min(1),
  returnLabel: z.string().trim().min(1).max(120).optional(),
  refunds: z.boolean().default(false),
  deals: z.boolean().default(false),
});
const connection = z.strictObject({
  driver: key,
  store: key,
  account: z.string().min(1),
  endpoint: key,
  mode: z.enum(['active', 'recovery']),
});
const route = z.strictObject({
  store: key,
  consumer: key,
  connection: key,
  product: key,
  plan: key.optional(),
  billing: billingSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  method: key.default('card'),
});
export const paymentRelayConfig = z
  .strictObject({
    operators: z.record(z.string(), z.uuid()).default({}),
    installation: key,
    environment: z.enum(['sandbox', 'production']),
    stores: z.record(key, store),
    consumers: z.record(key, consumer).default({}),
    connections: z.record(key, connection),
    policy: z.strictObject({ version: z.number().int().positive(), active: z.array(route), staged: z.array(route).default([]) }),
    cron: z.string().default('* * * * *'),
  })
  .superRefine((cfg, ctx) => {
    const invalid = (message: string) => ctx.addIssue({ code: 'custom', message });
    const all = Object.values(cfg.stores);
    const connections = Object.values(cfg.connections);
    for (const ids of [all.map((s) => s.host), connections.map((c) => c.endpoint), connections.map((c) => c.driver + '/' + c.account)]) {
      if (new Set(ids).size !== ids.length) invalid('Duplicate relay identity');
    }
    const secrets = [
      ...all.flatMap((s) => (s.previous ? [s.linkSecret, s.previous.secret] : [s.linkSecret])),
      ...Object.values(cfg.consumers).flatMap((c) => [c.token, c.planToken, c.callbackSecret]),
    ];
    if (secrets.some((a, i) => secrets.slice(i + 1).some((b) => safeEqual(a, b)))) invalid('Duplicate relay credential');
    for (const [id, s] of Object.entries(cfg.stores)) {
      if (cfg.consumers[id] || s.consumers.some((c) => cfg.consumers[c]?.tenantId !== s.tenantId)) invalid('Invalid consumer scope');
    }
    for (const c of connections) if (!cfg.stores[c.store] || (cfg.environment === 'production' && c.driver === 'fake')) invalid('Invalid relay connection');
    for (const r of [...cfg.policy.active, ...cfg.policy.staged]) {
      const s = cfg.stores[r.store],
        c = cfg.connections[r.connection];
      if (!s || !c || c.mode !== 'active' || c.store !== r.store) invalid('Invalid relay route');
      else if (r.consumer !== r.store && (!s.consumers.includes(r.consumer) || !cfg.consumers[r.consumer]?.products.includes(r.product))) invalid('Invalid consumer route');
    }
  });
export type RelayConfig = z.infer<typeof paymentRelayConfig>;
export type RelayRoute = z.infer<typeof route>;
export type RelayStore = z.infer<typeof store>;
export type RelayConnection = z.infer<typeof connection>;
export type RelayConsumer = z.infer<typeof consumer>;
