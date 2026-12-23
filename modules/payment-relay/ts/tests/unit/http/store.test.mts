import { buildHonoApp, createLocaleResolver, HTTP_GUARDS, type HttpGuard, httpProvider, LOCALE_RESOLVER, RATE_STORE, type RateStore } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsumerProductDriver } from '../../../src/drivers/storefront-product/consumer.mts';
import { CatalogueProductDriver } from '../../../src/drivers/storefront-product/catalogue.mts';
import type { ProductSelection } from '../../../src/drivers/storefront-product/contract.mts';
import { paymentRelayRoutes } from '../../../src/routes.mts';
import { relayCheckouts } from '../../../src/schema.mts';
import { PAYMENT_RELAY } from '../../../src/tokens.mts';
import { kit } from '../../support/kit.mts';

const origin = 'https://shop.example.test';
const offer = origin + '/checkout?product=x&plan=once';
let app: App;
let fixture: Awaited<ReturnType<typeof kit>>;

async function setup() {
  fixture = await kit();
  app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {}, logger: jsonLogger({ write: () => undefined }) });
  await app.boot();
  app.instance(PAYMENT_RELAY, fixture.relay);
  return app;
}

afterEach(async () => {
  await app?.shutdown();
  await fixture?.close();
});

const testSession: HttpGuard = (route) => {
  if (!route.auth?.includes('session')) return undefined;
  return {
    enforces: ['auth'],
    async middleware(ctx, next) {
      const userId = ctx.req.headers.get('x-test-user');
      if (!userId) return new Response(null, { status: 401 });
      ctx.actor = { id: userId, userId, tenantId: fixture.actor.tenantId, via: 'session' };
      return next();
    },
  };
};

describe('paymentRelayRoutes', () => {
  it('limits each route before opening an order or reading a receipt', async () => {
    const host = await setup();
    const store: RateStore = {
      async hit(_key, windowMs, now) {
        return { count: Number.MAX_SAFE_INTEGER, resetAt: now + windowMs };
      },
    };
    host.instance(RATE_STORE, store);
    const api = buildHonoApp(host, [paymentRelayRoutes]);
    for (const route of paymentRelayRoutes.routes) {
      const path = route.path.replace(/:[a-z]+/g, 'sample');
      const response = await api.request(origin + path, { method: route.method });
      expect(response.status).toBe(429);
      expect(response.headers.get('retry-after')).toBe('60');
    }
    expect(fixture.fake.checkouts.size).toBe(0);
  });

  it('checks the original buyer on launch, status and return', async () => {
    const host = await setup();
    const quote = vi.spyOn(fixture.rt.products('shop'), 'quote');
    host.instance(HTTP_GUARDS, [testSession]);
    const api = buildHonoApp(host, [paymentRelayRoutes]);
    const buyer = { 'x-test-user': fixture.actor.userId };
    const other = { 'x-test-user': 'other' };
    const listing = await api.request(origin + '/');
    expect(await listing.text()).toContain(fixture.product.title);
    expect((await api.request(offer)).status).toBe(401);
    const review = await api.request(offer, { headers: buyer });
    expect(review.status).toBe(200);
    const html = await review.text();
    expect(html).toContain('Return to store');
    expect(quote).toHaveBeenCalledOnce();
    const identity = { buyer: fixture.actor.userId, tenantId: fixture.actor.tenantId, returnUrl: origin + '/', attempt: expect.any(String) };
    expect(quote.mock.calls[0]?.[0]).toMatchObject({ ...identity, consent: { phase: 'review', terms: fixture.product.plans[0] } });
    const action = /<form action="([^"]+)"/.exec(html)![1]!;
    const status = /data-status="([^"]+)"/.exec(html)![1]!;
    const post = (headers: Record<string, string>) => api.request(action, { method: 'POST', headers });
    expect((await post({ origin })).status).toBe(401);
    expect((await post({ ...other, origin })).status).toBe(403);
    expect((await post({ ...buyer, origin: 'https://another.test' })).status).toBe(403);
    expect((await post({ ...buyer, origin: 'null', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })).status).toBe(403);
    expect(fixture.fake.checkouts.size).toBe(0);
    const first = await post({ ...buyer, origin: 'null', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' });
    expect(first.status).toBe(303);
    expect(quote.mock.calls[1]?.[0]).toMatchObject({
      ...identity, attempt: quote.mock.calls[0]?.[0].attempt, consent: { phase: 'accepted', terms: fixture.product.plans[0] },
    });
    expect(first.headers.get('location')).toMatch(/^https:\/\/pay\.fake\.test\/checkout\//);
    const again = await post({ ...buyer, origin });
    expect(again.headers.get('location')).toBe(first.headers.get('location'));
    expect(fixture.fake.checkouts.size).toBe(1);
    expect((await api.request(status, { headers: other })).status).toBe(403);
    expect(await (await api.request(status, { headers: buyer })).json()).toEqual({ status: 'pending' });
    const [saved] = [...fixture.fake.checkouts.values()];
    const receipt = saved!.input.returnUrls!.success;
    expect((await api.request(receipt)).status).toBe(401);
    expect((await api.request(receipt, { headers: other })).status).toBe(403);
    expect(await (await api.request(receipt, { headers: buyer })).text()).toContain('Checking payment');
  });

  it('checks product eligibility before issuing a signed quote', async () => {
    const host = await setup();
    host.instance(HTTP_GUARDS, [testSession]);
    class EligibleProduct extends CatalogueProductDriver {
      override async quote(input: ProductSelection) {
        if (input.buyer !== fixture.actor.userId || input.tenantId !== fixture.actor.tenantId) {
          throw new LaunchwrightError('store.denied', 'This buyer cannot purchase the offer.', { context: { status: 403 } });
        }
        return super.quote(input);
      }
    }
    const driver = new EligibleProduct({ catalogue: [fixture.product] });
    fixture.rt.products = () => driver;
    const api = buildHonoApp(host, [paymentRelayRoutes]);
    const denied = await api.request(offer, { headers: { 'x-test-user': 'another' } });
    expect(denied.status).toBe(403);
    expect(await fixture.rt.db.select().from(relayCheckouts)).toHaveLength(0);
    const accepted = await api.request(offer, { headers: { 'x-test-user': fixture.actor.userId } });
    expect(await accepted.text()).toContain('<form action=');
    expect(fixture.fake.checkouts.size).toBe(0);
  });

  it('accepts a remote signed intent without a local session guard', async () => {
    const host = await setup();
    host.instance(LOCALE_RESOLVER, createLocaleResolver({ supported: ['en', 'fr'] }));
    const api = buildHonoApp(host, [paymentRelayRoutes]);
    expect((await api.request(offer)).status).toBe(401);
    const client = fixture.rt.cfg.consumers.app!;
    client.returnLabel = 'Retour au site';
    fixture.rt.cfg.stores.shop!.copy = { fr: { review: 'Vérifiez votre offre', once: 'Paiement unique', submit: 'Continuer' } };
    const consumer = new ConsumerProductDriver({ consumers: ['app'] });
    fixture.rt.products = () => consumer;
    const home = await api.request(origin + '/');
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('Open your app');
    const intent = await api.request(origin + '/v1/payment-relay/intents', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + client.token, 'content-type': 'application/json' },
      body: JSON.stringify({
        consumer: 'app', product: fixture.product.key, plan: fixture.product.plans[0],
        buyer: 'external', attempt: 'order', paymentId: 'external-order', returnUrl: client.returnUrls[0],
      }),
    });
    expect(intent.status).toBe(200);
    const { reviewUrl, action } = await intent.json() as { reviewUrl: string; action: string };
    const html = await (await api.request(reviewUrl, { headers: { 'accept-language': 'fr' } })).text();
    expect(html).toContain('lang="fr"');
    expect(html).toContain('Vérifiez votre offre');
    expect(html).toContain('Paiement unique');
    expect(html).toContain('Retour au site');
    expect(html).toContain(action);
    const status = /data-status="([^"]+)"/.exec(html)![1]!;
    expect((await api.request(action, { method: 'POST', headers: { origin: 'null', 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await api.request(action, { method: 'POST', headers: { origin: 'https://app.example.test' } })).status).toBe(303);
    expect(await (await api.request(status)).json()).toEqual({ status: 'pending' });
    const invalid = await api.request(reviewUrl + '?extra=true');
    expect(invalid.status).toBe(404);
    expect(await invalid.text()).not.toContain(fixture.product.title);
    await fixture.clock.advance(300_001);
    const expired = await api.request(reviewUrl);
    expect(expired.status).toBe(404);
    expect(await expired.text()).toContain('Link unavailable');
  });
});
