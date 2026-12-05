// The routes of `payments`. A project mounts them with `buildHonoApp(app, [..., paymentsRoutes])`,
// and moves or turns them off with `applyRouteConfig(paymentsRoutes, { prefix, disable, replace })`.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { receiveWebhook } from './http/webhooks.mts';

/** The routes with a body limit of their own. Config `payments.webhookBodyLimit` sets it. */
export function webhookRoutes(bodyLimit: number | string = '256kb'): ModuleRouteTable {
  return moduleRoutes('payments', (r) => {
    // A provider sends no cookie and no CSRF token: its check is the signature.
    r.group({ name: 'payments', prefix: '/payments', locales: 'none', csrf: false, bodyLimit }, (g) => {
      g.post('/webhooks/:driver', receiveWebhook, { id: 'payments.webhook' });
    });
  });
}

/** `POST /payments/webhooks/:driver`, route id `payments.webhook`. */
export const paymentsRoutes = webhookRoutes();

export default paymentsRoutes;
