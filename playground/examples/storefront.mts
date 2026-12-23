// Run on loopback only. The fake payment driver simulates the provider and holds its checkouts in memory.
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { safeEqual } from '@launchwrighthq/kernel';
import { hmacHex } from '@launchwrighthq/kernel/crypto';
import { CatalogueProductDriver, FakeStorefrontPayment, storefrontResponse, type StorefrontPayment, type StorefrontProduct } from '@launchwrighthq/payment-relay';
import { money, sameMoney } from '@launchwrighthq/payments';

export const productX: StorefrontProduct = {
  key: 'product-x',
  title: 'Product X',
  description: 'A sample product for your storefront.',
  artwork: 'sample-x.svg',
  returnPath: '/',
  plans: [{
    key: 'standard', title: 'Standard', currency: 'USD', minor: '1200',
    billing: { kind: 'recurring', unit: 'day', count: 30 },
  }],
};

const consumer = 'sample';
const signedPath = /^\/(checkout|status|return)\/([a-f0-9-]{36})\.([a-f0-9]{64})$/;

/** A recording contains one checkout with a fixed identity and a provider return URL. */
interface Recording {
  adapter: StorefrontPayment;
  id: string;
  receipt: string;
}

async function checkout(adapter: StorefrontPayment, product: StorefrontProduct, id: string, receipt: string): Promise<'pending' | 'paid'> {
  const plan = product.plans[0]!;
  const amount = money(plan.currency, BigInt(plan.minor));
  const offer = { title: product.title, productKey: product.key, amount, billing: plan.billing, revision: plan.key };
  const binding = await adapter.ensureBinding(offer, id);
  const { providerRef } = await adapter.checkout({
    orderId: id, idempotencyKey: id, customer: {}, title: product.title, planRef: binding.planRef, amount,
    returnUrls: { success: receipt, cancel: receipt },
    metadata: { relay_installation_id: 'fake', relay_checkout_id: id },
  }, plan.billing);
  if (adapter instanceof FakeStorefrontPayment) adapter.payment.setStatus(providerRef, 'succeeded');
  const event = await adapter.fetchStatus(providerRef);
  return event.status === 'succeeded' && event.amount && sameMoney(event.amount, amount) ? 'paid' : 'pending';
}

async function preview(catalogue: CatalogueProductDriver, adapter: StorefrontPayment, recording?: Recording) {
  let recordedStatus: 'pending' | 'paid' = 'pending';
  const [product] = await catalogue.offers({ consumer });
  const key = randomBytes(32);
  const image = product?.artwork?.replace(/^\//, '');
  const sign = (path: string, id: string) => hmacHex(key, [path, '/', id]);
  return async (url: URL, method: string) => {
    const { pathname, searchParams, origin } = url;
    const store = { displayName: 'Sample Store', origin };
    const invalid = () => storefrontResponse({ ...store, state: 'invalid' });
    if (!product) return storefrontResponse({ ...store, state: 'unavailable' });
    const details = { ...store, product, returnUrl: origin + (product.returnPath ?? '/'), labels: { back: 'Return to store' } };
    if (method === 'GET' && image && pathname === '/' + image) {
      const extension = image.split('.').pop()?.toLowerCase();
      const type = extension === 'svg' ? 'svg+xml' : extension === 'jpg' ? 'jpeg' : extension;
      const bytes = await readFile(new URL('./' + image, import.meta.url));
      return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/' + type } });
    }
    if (method === 'GET' && ['/', '/storefront', product.returnPath].includes(pathname)) {
      return storefrontResponse({ ...details, state: 'listing' });
    }
    const link = (path: string, id: string) => origin + '/' + path + '/' + id + '.' + sign(path, id);
    if (method === 'GET' && pathname === '/checkout') {
      const selection = { consumer, product: searchParams.get('product'), plan: searchParams.get('plan') };
      if (selection.product !== product.key || selection.plan !== product.plans[0]?.key) return invalid();
      const id = recording?.id ?? randomUUID();
      const quote = await catalogue.quote({
        consumer, product: selection.product, plan: selection.plan, attempt: id, buyer: 'sample', tenantId: 'sample',
        returnUrl: details.returnUrl, consent: { phase: 'review', terms: product.plans[0]! },
      });
      return storefrontResponse({
        ...details, ...quote, state: 'review', action: link('checkout', id), statusUrl: link('status', id),
      });
    }
    const [, path, id, mac] = signedPath.exec(pathname) ?? [];
    if (!path || !id || !mac || !safeEqual(sign(path, id), mac) || url.search) return invalid();
    if (path === 'checkout' && method === 'POST') {
      const receipt = link('return', id);
      const result = await checkout(adapter, product, id, recording?.receipt ?? receipt);
      if (recording) recordedStatus = result;
      return Response.redirect(receipt, 303);
    }
    if (method !== 'GET' || path === 'checkout') return invalid();
    const status = recording ? recordedStatus : (await adapter.fetchStatus('fake_' + id)).status === 'succeeded' ? 'paid' : 'pending';
    if (path === 'status') return Response.json({ status }, { headers: { 'cache-control': 'no-store' } });
    return storefrontResponse({ ...details, state: status, statusUrl: link('status', id) });
  };
}

export async function sampleStore(product = productX, recording?: Recording) {
  const adapter = recording?.adapter ?? new FakeStorefrontPayment();
  const respond = await preview(new CatalogueProductDriver({ catalogue: [product] }), adapter, recording);
  const server = createServer(async (req, res) => {
    try {
      const path = req.url ?? '/';
      const url = new URL(path, origin);
      if (req.headers.host !== url.host || url.origin !== origin || path !== url.pathname + url.search) {
        res.writeHead(400).end();
        return;
      }
      const response = await respond(url, req.method ?? '');
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(new Uint8Array(await response.arrayBuffer()));
    } catch {
      res.writeHead(500).end('The store could not complete this request.');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  return { origin, server, payment: adapter instanceof FakeStorefrontPayment ? adapter.payment : undefined };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { origin } = await sampleStore();
  console.log('Sample Store with simulated payments at ' + origin + '/storefront');
}
