import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { safeEqual } from '@launchwrighthq/kernel/crypto';
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { Actor } from '@launchwrighthq/rbac';
import { and, asc, eq, or } from 'drizzle-orm';
import { merchantPins, merchantQuarantine, orders, payments } from '../schema.mts';
import type { PaymentLookups } from './payment-lookups.mts';
import type { MerchantIdentity } from './payment-types.mts';

export interface MerchantMigration {
  digest: string;
  payments: number;
  applied: boolean;
  conflicts: { paymentId: string; reason: string }[];
  quarantined: { paymentId: string; reason: string }[];
}

interface ProviderReads {
  merchantIdentity(): Promise<MerchantIdentity>;
  readResource(kind: string, id: string): Promise<Record<string, unknown>>;
}

function history(db: Db, alias: string) {
  return db.select({
    paymentId: payments.id, orderId: orders.id, tenantId: orders.tenantId, driver: orders.driver,
    checkout: payments.providerRef, charge: payments.chargeRef, subscription: orders.subscriptionRef,
    state: payments.state, plan: orders.planRef,
  }).from(payments)
    .innerJoin(orders, and(eq(orders.tenantId, payments.tenantId), eq(orders.id, payments.orderId)))
    .where(eq(payments.driver, alias)).orderBy(asc(payments.id));
}

type Link = Awaited<ReturnType<typeof history>>[number];

function conflictingLinks(rows: Link[]): Set<string> {
  const links = new Map<string, Link>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    for (const kind of ['checkout', 'charge', 'subscription'] as const) {
      if (!row[kind]) continue;
      const key = `${kind}:${row[kind]}`;
      const first = links.get(key);
      if (first && (kind !== 'subscription' || first.orderId !== row.orderId)) {
        conflicts.add(first.paymentId);
        conflicts.add(row.paymentId);
      }
      links.set(key, row);
    }
  }
  return conflicts;
}

function reference(value: unknown): unknown {
  return typeof value === 'object' && value !== null && 'id' in value ? value.id : value;
}

async function verifyLink(driver: ProviderReads, provider: string, row: Link): Promise<string | undefined> {
  if (!row.checkout && !row.charge) return 'missing_reference';
  const kinds = provider === 'stripe'
    ? { checkout: 'checkout/sessions', charge: 'payment_intents', subscription: 'subscriptions' }
    : { checkout: 'checkout_configurations', charge: 'payments', subscription: 'memberships' };
  for (const kind of ['checkout', 'charge', 'subscription'] as const) {
    const ref = row[kind];
    if (!ref) continue;
    try {
      const data = await driver.readResource(kinds[kind], ref);
      const metadata = data.metadata as Record<string, unknown> | undefined;
      const order = metadata?.order_id ?? data.client_reference_id;
      if (data.id !== ref || (order && order !== row.orderId)) return 'order_mismatch';
      if (kind === 'checkout' && order !== row.orderId) return 'missing_owner';
      const checkout = data.checkout_configuration_id ?? reference(data.checkout_configuration);
      const subscription = data.membership_id ?? reference(data.membership) ?? reference(data.subscription);
      if (kind === 'charge' && row.checkout && checkout && checkout !== row.checkout) return 'checkout_mismatch';
      if (kind === 'checkout' && row.charge && data.payment_intent && reference(data.payment_intent) !== row.charge) return 'charge_mismatch';
      if (row.subscription && subscription && subscription !== row.subscription) return 'subscription_mismatch';
    } catch (cause) {
      if (cause instanceof LaunchwrightError && cause.context.status === 404) return 'missing_resource';
      throw new LaunchwrightError('payments.merchant.read', 'The provider could not verify a historical reference.', { cause });
    }
  }
  return undefined;
}

/** Preview historical direct ownership. Only a matching preview can assign an alias. */
export async function migrateMerchant(
  base: PaymentLookups,
  actor: Actor,
  alias: string,
  identity: MerchantIdentity,
  opts: { expected?: string; reason?: string },
): Promise<MerchantMigration> {
  if (actor.via !== 'system') throw new LaunchwrightError('payments.denied', 'Merchant migration requires a system actor.');
  const driver = base.driver(alias) as unknown as ProviderReads;
  const provider = base.deps.drivers.factoryName(alias);
  if (base.relays.has(alias) || !['stripe', 'whop'].includes(provider) || !driver.merchantIdentity || !driver.readResource) {
    throw new LaunchwrightError('payments.merchant.unsupported', 'Only a direct Stripe or Whop connection can adopt historical payments.');
  }
  const { account, environment } = identity;
  await base.requireMerchantEnvironment(base.deps.db, environment);
  const verified = await driver.merchantIdentity();
  const [pin] = await base.deps.db.select().from(merchantPins).where(or(
    eq(merchantPins.driver, alias),
    and(eq(merchantPins.provider, provider), eq(merchantPins.environment, environment), eq(merchantPins.account, account)),
  ));
  if (account !== verified.account || environment !== verified.environment ||
      (pin && (pin.driver !== alias || pin.usage !== 'direct' || pin.provider !== provider || pin.environment !== environment || pin.account !== account))) {
    throw new LaunchwrightError('payments.merchant.conflict', 'The selected merchant does not match the saved or verified connection.');
  }
  const rows = await history(base.deps.db, alias);
  const fingerprint = (links: Link[]) => sha256(JSON.stringify([alias, provider, account, environment, links]));
  const digest = fingerprint(rows);
  const duplicates = conflictingLinks(rows);
  const conflicts: MerchantMigration['conflicts'] = [];
  const quarantined: MerchantMigration['quarantined'] = [];
  for (const row of rows) {
    const reason = row.driver !== alias || duplicates.has(row.paymentId) ? 'ownership_conflict' : await verifyLink(driver, provider, row);
    if (reason === 'missing_reference' && (row.state === 'failed' || row.state === 'created')) quarantined.push({ paymentId: row.paymentId, reason });
    else if (reason) conflicts.push({ paymentId: row.paymentId, reason });
  }
  const preview = { digest, payments: rows.length, conflicts, quarantined };
  if (opts.expected === undefined) return { ...preview, applied: false };
  if (conflicts.length) throw new LaunchwrightError('payments.merchant.conflict', 'Resolve the conflicting historical payment references first.');
  if (!opts.reason?.trim()) throw new LaunchwrightError('payments.merchant.reason', 'The migration needs an audit reason.');
  await base.deps.db.transaction(async (tx) => {
    if (!safeEqual(opts.expected ?? '', digest) || !safeEqual(fingerprint(await history(tx, alias).for('update')), digest)) {
      throw new LaunchwrightError('payments.merchant.stale', 'Preview the current merchant assignments again.');
    }
    const inserted = await base.pinMerchant(alias, identity, { tx, migration: 'verified' });
    if (quarantined.length) await tx.insert(merchantQuarantine).values(quarantined).onConflictDoNothing();
    if (inserted) await base.recordAudit(actor, 'payments.merchant.adopt', 'payments.merchant', alias, actor.tenantId,
      null, { provider, environment, digest, payments: rows.length, quarantined: quarantined.length }, { reasonDigest: sha256(opts.reason ?? '') }, { db: tx });
  });
  return { ...preview, applied: true };
}
