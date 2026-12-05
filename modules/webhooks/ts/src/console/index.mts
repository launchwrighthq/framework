// @launchwrighthq/webhooks/console: the console endpoints of the `webhooks` module.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { listDeliveries, resendDelivery } from './http/deliveries.mts';
import { createEndpoint, deleteEndpoint, getEndpoint, listEndpoints, rotateSecret, updateEndpoint } from './http/endpoints.mts';

export { deliveryPageSchema, type DeliveryPageView, deliverySchema, type DeliveryView } from './http/deliveries.mts';
export {
  createdEndpointSchema,
  type CreatedEndpointView,
  endpointPageSchema,
  type EndpointPageView,
  endpointSchema,
  type EndpointView,
  rotatedSecretSchema,
  type RotatedSecretView,
} from './http/endpoints.mts';

/**
 * The endpoints and the delivery log under `/v1/console/webhooks`, gated by `webhooks.read` and
 * `webhooks.write`. Pass it to `consoleRoutes(app, { extensions: [webhooksConsole] })`.
 */
export const webhooksConsole: ConsoleExtension = {
  module: 'webhooks',
  endpoints(a) {
    a.get('/webhooks', listEndpoints, { id: 'console.webhooks.endpoints.list' });
    a.post('/webhooks', createEndpoint, { id: 'console.webhooks.endpoints.create' });
    a.post('/webhooks/deliveries/:id/resend', resendDelivery, { id: 'console.webhooks.deliveries.resend' });
    a.get('/webhooks/:id', getEndpoint, { id: 'console.webhooks.endpoints.get' });
    a.post('/webhooks/:id', updateEndpoint, { id: 'console.webhooks.endpoints.update' });
    a.post('/webhooks/:id/delete', deleteEndpoint, { id: 'console.webhooks.endpoints.delete' });
    a.post('/webhooks/:id/rotate', rotateSecret, { id: 'console.webhooks.endpoints.rotate' });
    a.get('/webhooks/:id/deliveries', listDeliveries, { id: 'console.webhooks.deliveries.list' });
  },
};
