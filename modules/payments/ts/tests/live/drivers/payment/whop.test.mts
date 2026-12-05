// Live check for the `whop` driver in the Whop sandbox. The test makes a real order and a hosted
// checkout, then waits up to 10 minutes for a buyer to pay the printed checkout URL with the
// sandbox card 4242 4242 4242 4242. Whop cannot reach a webhook route on the test host, so the
// test reads the `payment.succeeded` delivery of the account's webhooks through
// `GET /webhooks/:id/deliveries` and applies that body with the delivery id as the event id. The
// delivery API keeps no request headers, so the signature check of `verifyWebhook` does not run here.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContainer } from '@launchwrighthq/kernel';
import { inbound } from '@launchwrighthq/queue';
import { live, liveEnv } from '@launchwrighthq/testing';
import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { EntitlementService, PaymentManager, PaymentService, type Subject, WhopPaymentDriver, WHOP_API_URLS } from '../../../../src/index.mts';
import { createPaymentsTestDb } from '../../../../src/testing/index.mts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', '..');
const EVIDENCE = join(ROOT, '.lw', 'live-evidence', 'whop.json');
const BUYER: Subject = { tenantId: '0190f0f0-0000-7000-8000-0000000002b0', type: 'user', id: 'lw-live' };

type Json = Record<string, any>;

function save(evidence: Json): void {
  mkdirSync(join(ROOT, '.lw', 'live-evidence'), { recursive: true });
  writeFileSync(EVIDENCE, `${JSON.stringify(evidence, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`);
}

async function until<T>(what: string, ms: number, read: () => Promise<T | undefined>): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 5_000))) {
    const found = await read();
    if (found !== undefined) return found;
  }
  throw new Error(`${what}: nothing after ${ms / 1000} s`);
}

live('whop')('whop driver in the sandbox', () => {
  it('settles one sandbox payment through its webhook', { timeout: 900_000 }, async () => {
    const env = liveEnv(['WHOP_API_KEY', 'WHOP_ACCOUNT_ID', 'WHOP_WEBHOOK_SECRET', 'WHOP_ENV'], ['WHOP_API_VERSION_DATE']);
    expect(env.WHOP_ENV, 'WHOP_ENV').toBe('sandbox');
    const api = async (path: string): Promise<Json> => {
      const res = await fetch(`${WHOP_API_URLS.sandbox}${path}`, { headers: { authorization: `Bearer ${env.WHOP_API_KEY}` } });
      expect(res.status, `GET ${path.split('?')[0]}`).toBe(200);
      return (await res.json()) as Json;
    };
    const db = await createPaymentsTestDb();
    try {
      const drivers = new PaymentManager(
        {
          default: 'whop',
          drivers: {
            whop: {
              apiKey: env.WHOP_API_KEY,
              webhookSecret: env.WHOP_WEBHOOK_SECRET,
              accountId: env.WHOP_ACCOUNT_ID,
              environment: 'sandbox',
              ...(env.WHOP_API_VERSION_DATE ? { apiVersionDate: env.WHOP_API_VERSION_DATE } : {}),
            },
          },
        },
        createContainer(),
      );
      const driver = drivers.driver('whop') as WhopPaymentDriver;
      const entitlements = new EntitlementService({ db });
      const service = new PaymentService({ db, drivers, entitlements }, { reconcile: { maxAgeMs: 3_600_000, batch: 100 }, orderTtlMs: 3_600_000 });
      const started = await service.checkout({ subject: BUYER, price: { currency: 'USD', minor: 100 }, title: 'Launchwright live check', features: [{ feature: 'lw-live', days: 1 }] });
      expect(started.checkout.kind).toBe('redirect');
      if (started.checkout.kind !== 'redirect') return;
      const ref = started.checkout.providerRef;
      save({ provider: 'whop', step: 'waiting for the buyer', url: started.checkout.url, order: started.order.id, payment: started.payment.id, checkout: ref });
      console.log(`whop live: pay ${started.checkout.url} with the sandbox card 4242 4242 4242 4242 within 10 minutes`);

      const paid = await until('a paid Whop payment', 600_000, async () => {
        const status = await driver.fetchStatus(ref);
        return status.status === 'succeeded' ? status : undefined;
      });
      const hooks = ((await api(`/webhooks?company_id=${env.WHOP_ACCOUNT_ID}`)).data ?? []) as Json[];
      const delivery = await until<Json>('the payment.succeeded webhook delivery', 180_000, async () => {
        for (const hook of hooks) {
          const page = ((await api(`/webhooks/${hook.id}/deliveries?first=25`)).data ?? []) as Json[];
          const found = page.find((d) => d.event === 'payment.succeeded' && d.resource_id === paid.chargeRef);
          if (found) return { ...found, webhook: hook.id as string };
        }
        return undefined;
      });
      const event = driver.mapEvent(delivery.request_body as Json, delivery.id as string);
      expect(event).not.toBeNull();
      const outcome = await service.apply('whop', event!, { eventId: delivery.id as string });
      const replay = await service.apply('whop', event!, { eventId: delivery.id as string });
      expect(outcome).toBe('settled');
      expect(replay).toBe('duplicate');

      const order = await service.getOrder(BUYER.tenantId, started.order.id);
      const payment = await service.getPayment(BUYER.tenantId, started.payment.id);
      const receipts = await db
        .select()
        .from(inbound)
        .where(and(eq(inbound.source, 'payments.whop'), eq(inbound.externalId, delivery.id as string)));
      expect(order?.state).toBe('paid');
      expect(payment?.state).toBe('succeeded');
      expect(receipts).toHaveLength(1);
      expect(await entitlements.has(BUYER, 'lw-live')).toBe(true);
      save({
        provider: 'whop',
        at: new Date().toISOString(),
        order: { id: order?.id, state: order?.state, amount: order?.amount, currency: order?.currency },
        payment: { id: payment?.id, state: payment?.state, providerRef: payment?.providerRef, chargeRef: payment?.chargeRef, received: payment?.received, currency: payment?.currency },
        webhook: { hook: delivery.webhook, delivery: delivery.id, event: delivery.event, resource: delivery.resource_id, responseCode: delivery.response_code, sentAt: delivery.sent_at },
        apply: { first: outcome, replay },
        receipt: receipts.map((r) => ({ source: r.source, externalId: r.externalId })),
      });
    } finally {
      await db.close();
    }
  });
});
