import { LaunchwrightError } from '@launchwrighthq/kernel';
import { payments, orders } from '@launchwrighthq/payments';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { ConsumerProductDriver } from '../../../src/drivers/storefront-product/consumer.mts';
import { relayOperations, relayBindings, relayDeliveries, relayReceipts, relayCheckouts } from '../../../src/schema.mts';
import { registerOffers, offerRevision } from '../../../src/services/catalogue.mts';
import { access, launch, link, prepare } from '../../../src/services/checkout.mts';
import { applyEvidence } from '../../../src/services/effects.mts';
import { ingest, processRelay } from '../../../src/services/worker.mts';
import { kit } from '../../support/kit.mts';

describe('payment relay', () => {
  let world: Awaited<ReturnType<typeof kit>>;
  beforeEach(async () => {
    world = await kit();
  });
  afterEach(async () => {
    await world.close();
  });
  function request() {
    return { consumer: 'shop', product: 'x', plan: world.product.plans[0]!, method: 'card', buyer: 'alice', attempt: 'attempt-1', returnUrl: 'https://shop.example.test/' };
  }
  async function opened() {
    const row = await prepare(world.rt, request());
    const url = await launch(world.rt, row);
    return { row, url, providerRef: url.split('/').at(-1)! };
  }
  it('pins one destination but only submits on a signed action', async () => {
    const { rt, fake } = world;
    const row = await prepare(rt, request());
    expect(await prepare(rt, request())).toMatchObject({ id: row.id });
    expect(await rt.db.select().from(orders)).toHaveLength(0);
    const token = link(rt, row, 'checkout').split('/').at(-1)!;
    expect(await access(rt, 'shop', token, 'checkout')).toMatchObject({ buyer: 'alice' });
    await expect(access(rt, 'shop', token, 'return')).rejects.toMatchObject({ code: 'payment-relay.link' });
    await expect(prepare(rt, { ...request(), buyer: 'bob', returnUrl: 'https://other.example.test/' })).rejects.toMatchObject({ code: 'payment-relay.return' });
    const url = await launch(rt, row);
    expect(await launch(rt, row)).toBe(url);
    expect(fake.checkouts.size).toBe(1);
    expect(await rt.db.select().from(payments)).toMatchObject([{ state: 'pending' }]);
  });
  it('recovers a lost checkout response through verified readback', async () => {
    const { adapter, rt, fake } = world;
    const row = await prepare(rt, request());
    const checkout = adapter.checkout.bind(adapter);
    vi.spyOn(adapter, 'checkout').mockImplementationOnce(async (input) => {
      await checkout(input);
      throw new LaunchwrightError('provider.timeout', 'Lost response');
    });
    await expect(launch(rt, row)).rejects.toMatchObject({ code: 'provider.timeout' });
    expect(await launch(rt, row)).toContain('pay.fake.test');
    expect(fake.checkouts.size).toBe(1);
    expect(adapter.checkout).toHaveBeenCalledTimes(1);
  });
  it('applies one charge across webhook replay and polling and reserves a refund', async () => {
    const { rt, fake, actor } = world;
    const { providerRef, row } = await opened();
    const event = { id: 'event', type: 'payment.updated' as const, providerRef, chargeRef: 'charge', amount: { minor: '1200', currency: 'USD' }, status: 'succeeded' as const };
    const { raw, headers } = fake.sign(event);
    const receive = () => ingest(rt, 'shop', 'merchant', raw, new Headers(headers));
    expect(await receive()).toBe('stored');
    expect(await receive()).toBe('duplicate');
    await processRelay(rt);
    expect(await rt.db.select().from(relayReceipts)).toMatchObject([{ state: 'done', raw: null }]);
    expect(await rt.db.select().from(relayDeliveries)).toMatchObject([{ state: 'done', checkoutId: row.id }]);
    fake.setStatus(providerRef, 'succeeded', 'charge');
    expect(await applyEvidence(rt, 'merchant', await fake.fetchStatus(providerRef))).toBe('duplicate');
    const [payment] = await rt.db.select().from(payments);
    expect(payment?.state).toBe('succeeded');
    await rt.payments.refund(actor, payment!.id, 500, 'returned', 'first');
    await rt.payments.refund(actor, payment!.id, 500, 'returned', 'first');
    expect(fake.refunds).toHaveLength(1);
    expect(await rt.db.select().from(payments)).toMatchObject([{ refunded: 500n }]);
    await expect(rt.payments.refund(actor, payment!.id, 701, 'returned')).rejects.toMatchObject({ code: 'payments.refund.amount' });
    expect(fake.refunds).toHaveLength(1);
  });
  it('releases a refused refund and retries with the original key', async () => {
    const { rt, fake, actor, clock } = world;
    const { providerRef } = await opened();
    fake.setStatus(providerRef, 'succeeded', 'charge');
    await applyEvidence(rt, 'merchant', await fake.fetchStatus(providerRef));
    const [payment] = await rt.db.select().from(payments);
    const send = vi.spyOn(fake, 'refund').mockRejectedValueOnce(new LaunchwrightError('payments.provider.status', 'Rate limited', { context: { status: 429 } }));
    const refund = () => rt.payments.refund(actor, payment!.id, 100, 'Partial return', 'first');
    await expect(refund()).rejects.toMatchObject({ code: 'payments.provider.status' });
    await clock.advance(61_000);
    expect(await refund()).toMatchObject({ status: 'succeeded' });
    expect(send.mock.calls[0]![0].idempotencyKey).toBe(send.mock.calls[1]![0].idempotencyKey);
    expect(fake.refunds).toHaveLength(1);
  });
  it('releases the relay reservation after a failed provider refund', async () => {
    const { rt, fake, actor, clock } = world;
    const { providerRef } = await opened();
    fake.setStatus(providerRef, 'succeeded', 'charge');
    await applyEvidence(rt, 'merchant', await fake.fetchStatus(providerRef));
    const [payment] = await rt.db.select().from(payments);
    vi.spyOn(fake, 'refund').mockResolvedValueOnce({ status: 'pending', ref: 're_1' });
    const refund = (id: string) => rt.payments.refund(actor, payment!.id, 100, 'Partial return', id);
    expect(await refund('first')).toMatchObject({ status: 'pending' });
    await applyEvidence(rt, 'merchant', {
      status: 'refund_failed', chargeRef: 'charge', raw: {}, occurredAt: clock.date(),
      refund: { ref: 're_1', amount: { currency: 'USD', minor: 100n } },
    });
    await expect(refund('first')).rejects.toThrow();
    expect(await rt.db.select().from(payments)).toMatchObject([{ refunded: 0n }]);
    expect(await refund('second')).toMatchObject({ status: 'succeeded' });
  });
  it('quarantines incorrect totals and refuses reassignment', async () => {
    const { rt, fake } = world;
    const { providerRef } = await opened();
    const { raw, headers } = fake.sign({ type: 'payment.updated', id: 'evt', providerRef, chargeRef: 'ch', status: 'succeeded', amount: { minor: '1300', currency: 'USD' } });
    await ingest(rt, 'shop', 'merchant', raw, new Headers(headers));
    await processRelay(rt);
    expect(await rt.db.select().from(relayReceipts)).toMatchObject([{ state: 'review', error: 'payment-relay.amount_mismatch' }]);
    expect(await rt.db.select().from(relayCheckouts)).toMatchObject([{ state: 'pending' }]);
    rt.cfg.connections.merchant!.account = 'other';
    await expect(prepare(rt, { ...request(), attempt: 'new' })).rejects.toMatchObject({ code: 'payment-relay.identity_conflict' });
  });
  it('preserves old offers, denies operators without a grant and stops ties before contacting merchants', async () => {
    const { rt, actor, relay, product, adapter } = world;
    await expect(relay.command({ ...actor, via: 'session' }, { action: 'status', store: 'shop' })).rejects.toMatchObject({ code: 'payment-relay.denied' });
    const before = await prepare(rt, request());
    const changed = { consumer: 'shop', product: { ...product, plans: [{ ...product.plans[0]!, minor: '1500' }] } };
    const { preview } = await registerOffers(rt, changed);
    expect(await rt.db.select().from(relayBindings)).toHaveLength(2);
    await registerOffers(rt, { ...changed, expected: preview });
    expect(await rt.db.select().from(relayBindings)).toHaveLength(3);
    await expect(launch(rt, before)).rejects.toMatchObject({ code: 'payment-relay.price_changed' });
    rt.cfg.policy.active.push(rt.cfg.policy.active[0]!);
    const check = vi.spyOn(adapter, 'checkAccount');
    await expect(prepare(rt, { ...request(), attempt: 'tie' })).rejects.toMatchObject({ code: 'payment-relay.route_ambiguous' });
    expect(check).not.toHaveBeenCalled();
  });

  it('pins a promoted policy and rejects a replica with old routes before checking a provider', async () => {
    const { rt, relay, actor, adapter } = world;
    const stale = { ...rt, cfg: structuredClone(rt.cfg) };
    rt.cfg.policy.version++;
    const req = { action: 'routes' as const, store: 'shop' };
    const preview = await relay.command(actor, req);
    if (!('preview' in preview)) throw new LaunchwrightError('test.preview', 'Expected route preview');
    await relay.command(actor, { ...req, expected: preview.preview, apply: true, reason: 'Promote' });
    const check = vi.spyOn(adapter, 'checkAccount');
    await expect(prepare(stale, request())).rejects.toMatchObject({ code: 'payment-relay.stale_policy' });
    expect(check).not.toHaveBeenCalled();
    await expect(prepare(rt, request())).resolves.toMatchObject({ version: 2 });
  });
  it('checks a deal against its authorized base and exact renewal policy', async () => {
    const { rt, product } = world;
    const base = product.plans[0]!;
    const deal = { baseRevision: offerRevision('app', product.key, base), reference: 'sale', renewal: 'none' as const };
    const plan = { ...base, key: 'discount', minor: '900', deal };
    const input = { consumer: 'app', product: { ...product, plans: [plan] } };
    await expect(registerOffers(rt, input)).rejects.toMatchObject({ code: 'payment-relay.denied' });
    rt.cfg.consumers.app!.deals = true;
    const { preview } = await registerOffers(rt, input);
    expect((await registerOffers(rt, { ...input, expected: preview })).applied).toBe(true);
    plan.minor = '1250';
    await expect(registerOffers(rt, input)).rejects.toMatchObject({ code: 'payment-relay.deal_terms' });
  });
  it('delivers the original event again after a callback outage without reopening checkout', async () => {
    const { rt, clock, fake } = world;
    const row = await prepare(rt, { ...request(), consumer: 'app', paymentId: 'remote', returnUrl: 'https://app.example.test/' });
    const url = await launch(rt, row);
    const ref = url.split('/').at(-1)!;
    fake.setStatus(ref, 'succeeded', 'charge');
    await applyEvidence(rt, 'merchant', await fake.fetchStatus(ref));
    rt.cfg.connections.merchant!.mode = 'recovery';
    const attempts: string[] = [];
    rt.fetch = async (_url, init) => {
      const { id } = JSON.parse(String(init?.body)) as { id: string };
      attempts.push(id);
      return attempts.length === 1 ? new Response(null, { status: 503 }) : Response.json({ ok: true, eventId: id, outcome: 'duplicate' });
    };
    await processRelay(rt);
    await clock.advance(61_000);
    await processRelay(rt);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toBe(attempts[0]);
    expect(await rt.db.select().from(relayDeliveries)).toMatchObject([{ state: 'done', attempts: 2 }]);
    expect(fake.checkouts.size).toBe(1);
  });
  it('rejects stale previews and restores an earlier title through a new write', async () => {
    const { rt, product } = world;
    const change = (title: string) => ({ consumer: 'shop', product: { ...product, title } });
    const preview = await registerOffers(rt, change('Stale title'));
    for (const title of ['Alternate', product.title, 'Alternate', product.title]) {
      const next = await registerOffers(rt, change(title));
      await registerOffers(rt, { ...change(title), expected: next.preview });
      expect((await registerOffers(rt, change(title))).report[0]?.action).toBe('keep');
    }
    await expect(registerOffers(rt, { ...change('Stale title'), expected: preview.preview })).rejects.toMatchObject({ code: 'payment-relay.preview_changed' });
  });
  it('never sends a pending delivery to a replacement callback', async () => {
    const { rt, fake } = world;
    const row = await prepare(rt, { ...request(), consumer: 'app', paymentId: 'pay', returnUrl: 'https://app.example.test/' });
    const ref = (await launch(rt, row)).split('/').at(-1)!;
    fake.setStatus(ref, 'succeeded', 'charge');
    await applyEvidence(rt, 'merchant', await fake.fetchStatus(ref));
    rt.cfg.consumers.app!.callbackUrl = 'https://other.example.test/receive';
    const send = vi.fn(rt.fetch);
    rt.fetch = send;
    await processRelay(rt);
    expect(send).not.toHaveBeenCalled();
    expect(await rt.db.select().from(relayDeliveries)).toMatchObject([{ state: 'review', error: 'payment-relay.identity_conflict' }]);
  });
  it('previews registered consumer offers without exposing other tenants', async () => {
    const { rt, actor, relay } = world;
    rt.products = () => new ConsumerProductDriver({ consumers: ['app'] });
    const result = await relay.command(actor, { store: 'shop', action: 'plans', consumer: 'app', product: 'x' });
    expect(result).toMatchObject({ report: [{ action: 'keep', connection: 'merchant' }] });
    rt.cfg.stores.other = { ...rt.cfg.stores.shop!, tenantId: '0190f0f0-0000-7000-8000-0000000000cc', host: 'other.example.test', consumers: [] };
    rt.cfg.policy.active.push({ ...rt.cfg.policy.active[0]!, store: 'other', consumer: 'other', connection: 'other' });
    rt.cfg.policy.version++;
    const req = { action: 'routes' as const, store: 'shop' };
    const preview = await relay.command(actor, req);
    expect(preview).toMatchObject({ ready: true });
    if (!('preview' in preview)) throw new LaunchwrightError('test.preview', 'Expected route preview');
    await expect(relay.command(actor, { ...req, apply: true, reason: 'Enable', expected: preview.preview })).resolves.toMatchObject({ applied: true });
  });
  it('restores a verified operation link twice without opening another checkout', async () => {
    const { rt, relay, actor, fake } = world;
    const { row, providerRef } = await opened();
    const [saved] = await rt.db.delete(relayOperations).where(eq(relayOperations.kind, 'checkout')).returning();
    const req = { action: 'recover' as const, store: 'shop', id: row.id, candidate: providerRef, requestKey: saved!.id };
    await expect(relay.command(actor, { ...req, requestKey: 'other' })).rejects.toMatchObject({ code: 'payment-relay.evidence' });
    const preview = await relay.command(actor, req);
    expect(preview).toMatchObject({ matched: true });
    if ('preview' in preview) {
      const apply = { ...req, apply: true, expected: preview.preview, reason: 'Restore' };
      await relay.command(actor, apply);
      await relay.command(actor, apply);
    }
    expect(fake.checkouts.size).toBe(1);
    expect(await rt.db.select().from(relayOperations).where(eq(relayOperations.kind, 'checkout'))).toMatchObject([{ id: saved!.id, state: 'done' }]);
  });
  it('shares one failed account check across lost checkout responses in one poll', async () => {
    const { rt, adapter, clock } = world;
    vi.spyOn(adapter, 'checkout').mockRejectedValue(new LaunchwrightError('provider.timeout', 'Lost response'));
    for (const attempt of ['one', 'two']) {
      const row = await prepare(rt, { ...request(), attempt });
      await expect(launch(rt, row)).rejects.toMatchObject({ code: 'provider.timeout' });
    }
    const check = vi.spyOn(adapter, 'checkAccount').mockRejectedValue(new LaunchwrightError('provider.timeout', 'Account offline'));
    await clock.advance(120001);
    expect(await processRelay(rt)).toMatchObject({ polled: 2 });
    expect(check).toHaveBeenCalledTimes(1);
    await clock.advance(300001);
    await processRelay(rt);
    expect(check).toHaveBeenCalledTimes(2);
  });
  it('delivers a new settlement while another merchant is still checking its account', async () => {
    const { rt, fake, clock, adapter } = world;
    const row = await prepare(rt, { ...request(), consumer: 'app', paymentId: 'remote', returnUrl: 'https://app.example.test/' });
    const ref = (await launch(rt, row)).split('/').at(-1)!;
    fake.setStatus(ref, 'succeeded', 'charge');
    await clock.advance(120001);
    rt.cfg.connections.offline = { ...rt.cfg.connections.merchant!, endpoint: 'offline' };
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const other = Object.create(adapter) as typeof adapter;
    other.checkAccount = async () => {
      await wait;
      throw new LaunchwrightError('provider.timeout', 'Account offline');
    };
    rt.adapter = (name) => name === 'offline' ? other : adapter;
    const notice = fake.sign({ id: 'offline', type: 'payment.updated', providerRef: 'other', status: 'pending' });
    await ingest(rt, 'shop', 'offline', notice.raw, new Headers(notice.headers));
    const sent = vi.fn<typeof rt.fetch>(async (_url, init) => {
      const { id } = JSON.parse(String(init?.body)) as { id: string };
      return Response.json({ ok: true, eventId: id, outcome: 'applied' });
    });
    rt.fetch = sent;
    const processing = processRelay(rt);
    try {
      await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce());
    } finally {
      release();
      await processing;
    }
    expect(await rt.db.select().from(relayDeliveries)).toMatchObject([{ state: 'done' }]);
  });
  it('recovers a lost provider response after automatic polling ends', async () => {
    const { rt, adapter, clock, relay, actor, fake } = world;
    const row = await prepare(rt, request());
    const send = adapter.checkout.bind(adapter);
    vi.spyOn(adapter, 'checkout').mockImplementationOnce(async (input) => {
      await send(input);
      throw new LaunchwrightError('provider.timeout', 'Lost response');
    });
    await expect(launch(rt, row)).rejects.toMatchObject({ code: 'provider.timeout' });
    await clock.advance(86_400_001);
    await processRelay(rt);
    const req = { action: 'recover' as const, store: 'shop', id: row.id, candidate: [...fake.checkouts.keys()][0]! };
    const preview = await relay.command(actor, req);
    if ('preview' in preview) await relay.command(actor, { ...req, expected: preview.preview, apply: true, reason: 'Resolve' });
    expect(await rt.db.select().from(relayCheckouts)).toMatchObject([{ state: 'pending', providerRef: req.candidate }]);
    expect(fake.checkouts.size).toBe(1);
  });
  it('expires only the action and keeps the separate status grant', async () => {
    const { rt, clock } = world;
    const row = await prepare(rt, request());
    const token = (purpose: 'checkout' | 'status') => link(rt, row, purpose).split('/').at(-1)!;
    await clock.advance(300001);
    await expect(access(rt, 'shop', token('checkout'), 'checkout')).rejects.toMatchObject({ code: 'payment-relay.expired' });
    expect(await access(rt, 'shop', token('status'), 'status')).toMatchObject({ state: 'prepared' });
  });
});
