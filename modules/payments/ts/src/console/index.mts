// @launchwrighthq/payments/console: the console endpoints of the `payments` module.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { listEntitlements } from './http/entitlements.mts';
import { getOrder, listOrders } from './http/orders.mts';
import { listPayments, refundPayment } from './http/payments.mts';

export { entitlementSchema, type EntitlementView } from './http/entitlements.mts';
export { orderDetailSchema, type OrderDetailView, orderSchema, type OrderView } from './http/orders.mts';
export { paymentSchema, type PaymentView, refundResultSchema, type RefundResultView } from './http/payments.mts';

/**
 * `GET /v1/console/payments/orders`, `/payments/orders/:id`, `/payments`, `/payments/entitlements`
 * and `POST /payments/:id/refund`. Pass it to `consoleRoutes(app, { extensions: [paymentsConsole] })`.
 * The leaves are `payments.read` and `payments.refund` of `paymentsProvider`.
 */
export const paymentsConsole: ConsoleExtension = {
  module: 'payments',
  endpoints(a) {
    a.get('/payments/orders', listOrders, { id: 'console.payments.orders.list' });
    a.get('/payments/orders/:id', getOrder, { id: 'console.payments.orders.get' });
    a.get('/payments/entitlements', listEntitlements, { id: 'console.payments.entitlements.list' });
    a.get('/payments', listPayments, { id: 'console.payments.list' });
    a.post('/payments/:id/refund', refundPayment, { id: 'console.payments.refund' });
  },
};
