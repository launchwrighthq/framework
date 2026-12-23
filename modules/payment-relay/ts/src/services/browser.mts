import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

const actionPath = /^\/checkout\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[0-9a-f]{64}$/;

/** Pass the configured store origin, plus the page origin during server rendering. */
export function checkoutAttributes(action: string, origin: string, pageOrigin = (globalThis as { location?: { origin: string } }).location?.origin ?? origin) {
  const url = URL.canParse(action) ? new URL(action) : undefined;
  const local = url?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || (!local && url.protocol !== 'https:') || url.origin !== origin || action !== origin + url.pathname || !actionPath.test(url.pathname)) {
    throw new LaunchwrightError('payment-relay.action.invalid', 'Invalid checkout action.');
  }
  // Browsers replace Origin with null on a noreferrer POST. The store checks Origin on requests from an app.
  const rel = pageOrigin === origin ? 'noopener noreferrer' : 'noopener';
  return { action, method: 'post', target: '_blank', rel } as const;
}
