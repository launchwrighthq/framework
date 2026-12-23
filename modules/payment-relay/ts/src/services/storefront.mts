import { randomBytes } from 'node:crypto';
import { escapeHtml as html, LaunchwrightError } from '@launchwrighthq/kernel';
import { currencyDecimals, toMajor } from '@launchwrighthq/payments';
import type { Billing, StorefrontPlan, StorefrontProduct } from '../drivers/storefront-product/contract.mts';
import { checkoutAttributes } from './browser.mts';
import { checkoutScript } from './browser/checkout.mts';
import { storefrontCss } from './browser/storefront-css.mts';

const english = {
  loading: 'Loading offer', unavailable: 'Offer unavailable', retry: 'Try again', invalid: 'Link unavailable',
  invalidHint: 'Open the store again to check your latest order.', unavailableHint: 'We could not load this offer. Try again in a moment.',
  review: 'Review your plan', reviewPlan: 'Review plan', price: 'Plan price', once: 'One-time payment',
  renewal: 'Your plan renews {period}. Cancel before the next charge.', submit: 'Continue to payment',
  opens: 'Checkout opens in a new tab.', pending: 'Checking payment', pendingHint: 'Finish checkout in the other tab.',
  reopen: 'Reopen checkout', waiting: 'Still waiting', waitingHint: 'Check the original payment before trying again.',
  check: 'Check payment status', paid: 'Payment confirmed', paidHint: 'You can close this tab.', back: 'Return to app',
  failed: 'Payment failed', failedHint: 'Review your plan before trying again.',
};

export interface StorefrontView {
  displayName: string;
  origin: string;
  state: 'listing' | 'loading' | 'unavailable' | 'review' | 'pending' | 'paid' | 'failed' | 'invalid';
  locale?: string;
  labels?: Partial<typeof english>;
  period?: (billing: Extract<Billing, { kind: 'recurring' }>) => string;
  product?: StorefrontProduct;
  plan?: StorefrontPlan;
  action?: string;
  statusUrl?: string;
  /** A destination the server checked against this consumer's allowlist. */
  returnUrl?: string;
  /** A remote buyer needs a fresh grant from the app after a failed payment. */
  recovery?: 'app' | 'store';
  reviewUrl?: string;
}

function destination(value: string, origin: string, scope: 'store' | 'app'): string {
  const url = URL.canParse(value, origin) ? new URL(value, origin) : undefined;
  const local = url?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || (!local && url.protocol !== 'https:') || url.username || url.password || url.hash || (scope === 'store' && url.origin !== origin)) {
    throw new LaunchwrightError('payment-relay.destination.invalid', 'Invalid storefront destination.');
  }
  return html(url.href);
}

function cadence(plan: StorefrontPlan, view: StorefrontView, words: typeof english): string {
  if (plan.billing.kind === 'one_time') return words.once;
  if (view.period) return view.period(plan.billing);
  const { count, unit } = plan.billing;
  return count === 1 ? 'every ' + unit : 'every ' + count + ' ' + unit + 's';
}

function price(plan: StorefrontPlan): string {
  return html(plan.currency + ' ' + toMajor(BigInt(plan.minor), currencyDecimals(plan.currency)));
}

function renderPrice(view: StorefrontView, product: StorefrontProduct, plan: StorefrontPlan, words: typeof english): string {
  const interval = cadence(plan, view, words);
  return `<section class="lw-card"><h2>${html(product.title)}</h2>
    <p>${html(plan.title)}, ${html(interval)}</p><div class="price">${html(words.price)}<strong>${price(plan)}</strong></div></section>`;
}

function button(label: string, url?: string): string {
  return url ? `<a class="lw-button" href="${url}" rel="noreferrer">${html(label)}</a>` : '';
}

function submit(view: StorefrontView, words: typeof english): string {
  if (!view.action) return '';
  const { action, method, target, rel } = checkoutAttributes(view.action, view.origin);
  return `<form action="${html(action)}" method="${method}" target="${target}" rel="${rel}">
    <button class="lw-button" type="submit">${html(view.state === 'pending' ? words.reopen : words.submit)}</button>
    <small>${html(words.opens)}</small></form>`;
}

function watch(view: StorefrontView, words: typeof english, review: string, back: string, nonce: string): string {
  const status = view.statusUrl ? destination(view.statusUrl, view.origin, 'store') : '';
  const states = ['pending', 'waiting', 'failed', 'paid', 'invalid'] as const;
  const data = states.map((state) => `data-${state}="${html(words[state])}" data-${state}-hint="${html(words[`${state}Hint`])}"`).join(' ');
  return `<div data-status="${status}" data-initial="${view.state}" data-reopen="${html(words.reopen)}" ${data}>
    <progress hidden aria-label="${html(words.pending)}"></progress>
    ${submit(view, words)}
    <button class="lw-button" id="check" hidden>${html(words.check)}</button>
    <div id="review" hidden>${review}</div><div id="return" hidden>${back}</div>
    </div><script nonce="${nonce}">${checkoutScript}</script>`;
}

function listing(view: StorefrontView, product: StorefrontProduct, plan: StorefrontPlan, words: typeof english, review: string) {
  const art = product.artwork ? `<img alt="" src="${destination('/' + product.artwork.replace(/^\//, ''), view.origin, 'store')}">` : '';
  return `${art}<h1>${html(product.title)}</h1><p>${html(product.description ?? '')}</p>
    <div class="price"><strong>${html(plan.title)}</strong><strong>${price(plan)}</strong></div>
    <p>${html(cadence(plan, view, words))}</p>${review}`;
}

function storefrontContent(view: StorefrontView, nonce: string) {
  const { state, product, origin } = view;
  const words = { ...english, ...view.labels };
  if (state === 'invalid') return `<h1>${html(words.invalid)}</h1><p>${html(words.invalidHint)}</p>`;
  if (state === 'loading') return `<h1 aria-busy="true">${html(words.loading)}</h1><progress aria-label="${html(words.loading)}"></progress>`;
  const plan = view.plan ?? product?.plans[0];
  if (state === 'unavailable' || !product || !plan) {
    const retry = destination(view.reviewUrl ?? '/', origin, 'store');
    return `<h1>${html(words.unavailable)}</h1><p>${html(words.unavailableHint)}</p>${button(words.retry, retry)}`;
  }
  const route = '/checkout?' + new URLSearchParams({ product: product.key, plan: plan.key }).toString();
  const review = button(words.reviewPlan, destination(view.reviewUrl ?? route, origin, 'store'));
  if (state === 'listing') return listing(view, product, plan, words, review);
  const back = button(words.back, view.returnUrl && destination(view.returnUrl, origin, 'app'));
  const consent = plan.billing.kind === 'one_time' ? words.once : words.renewal.replace('{period}', cadence(plan, view, words));
  const hint = state === 'review' ? consent : words[`${state}Hint`];
  const retry = view.recovery === 'app' ? back : review;
  const action = state === 'paid' ? back : state === 'failed' ? retry : watch(view, words, retry, back, nonce);
  return `<div role="status"><h1>${html(words[state])}</h1><p id="hint">${html(hint)}</p></div>
    ${renderPrice(view, product, plan, words)}${action}`;
}

export function storefrontResponse(view: StorefrontView): Response {
  const nonce = randomBytes(18).toString('base64');
  const body = storefrontContent(view, nonce);
  const title = html(view.displayName);
  return new Response(`<!doctype html><html lang="${html(view.locale ?? 'en')}"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title><style nonce="${nonce}">${storefrontCss}</style></head>
    <body><main><header>${title}</header>${body}</main></body></html>`, {
    status: view.state === 'invalid' ? 404 : 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}
