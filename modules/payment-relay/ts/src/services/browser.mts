import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

const actionPath = /^\/checkout\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[0-9a-f]{64}$/;

/** Pass a configured origin independently of the link. The server verifies the signature on POST. */
export function checkoutAttributes(action: string, origin: string) {
  const url = URL.canParse(action) ? new URL(action) : undefined;
  const local = url?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || (!local && url.protocol !== 'https:') || url.origin !== origin || action !== origin + url.pathname || !actionPath.test(url.pathname)) {
    throw new LaunchwrightError('payment-relay.action.invalid', 'Invalid checkout action.');
  }
  return { action, method: 'post', target: '_blank', rel: 'noopener noreferrer' } as const;
}
