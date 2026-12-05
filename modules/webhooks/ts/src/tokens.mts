import { token } from '@launchwrighthq/kernel';
import type { WebhookIo, WebhookService } from './services/webhooks.mts';

/** The webhook service: endpoints, `send`, `publish`, `resend` and the delivery log. */
export const WEBHOOKS = token<WebhookService>('webhooks');

/**
 * The outside world of the service: `fetch` (the `safeFetch` of `http`), the DNS lookup of the URL
 * check, the clock and the backoff jitter. Tests bind their own. A binding must never turn the
 * address guard off.
 */
export const WEBHOOKS_IO = token<WebhookIo>('webhooks.io');
