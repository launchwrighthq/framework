import { type HandlerArgs, HttpError, moduleRoutes } from '@launchwrighthq/http';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { ServerAction } from './http/server.mts';
import type { StoreAction } from './http/store.mts';
import { PAYMENT_RELAY } from './tokens.mts';

function handle(action: StoreAction | ServerAction) {
  return async (args: HandlerArgs) => {
    try {
      return await args.ctx.get(PAYMENT_RELAY).handle(action, args);
    } catch (cause) {
      if (cause instanceof z.ZodError) throw new HttpError(400, 'payment-relay.input', 'Invalid request.');
      if (!(cause instanceof LaunchwrightError)) throw cause;
      const status = cause.context.status;
      const code = typeof status === 'number' ? status : cause.code === 'payments.webhook.signature' ? 401 : 503;
      throw new HttpError(code, cause.code, 'Payment request unavailable.', { cause });
    }
  };
}

export const paymentRelayRoutes = moduleRoutes('payment-relay', (r) => {
  r.group({ name: 'payment-relay', locales: 'none', csrf: false, bodyLimit: '256kb', rateLimit: '60/min' }, (g) => {
    g.get('/', handle('listing'), { id: 'payment-relay.listing' });
    g.get('/checkout', handle('offer'), { id: 'payment-relay.offer', rateLimit: '20/min' });
    g.post('/checkout/:token', handle('checkout'), { id: 'payment-relay.checkout', rateLimit: '20/min' });
    g.get('/review/:token', handle('review'), { id: 'payment-relay.review' });
    g.get('/return/:token', handle('return'), { id: 'payment-relay.return' });
    g.get('/status/:token', handle('status'), { id: 'payment-relay.status', rateLimit: '120/min' });
    g.post('/payment-relay/webhooks/:endpoint', handle('webhook'), { id: 'payment-relay.webhook', body: 'raw', rateLimit: '600/min' });
  });
  r.group({ name: 'payment-relay-api', prefix: '/v1/payment-relay', locales: 'none', csrf: false, bodyLimit: '64kb', rateLimit: '60/min' }, (g) => {
    g.post('/intents', handle('intents'), { id: 'payment-relay.intents' });
    g.post('/checkouts', handle('checkouts'), { id: 'payment-relay.checkouts' });
    g.get('/checkouts/:id', handle('read'), { id: 'payment-relay.read', rateLimit: '120/min' });
    g.post('/products/register', handle('register'), { id: 'payment-relay.register' });
    g.post('/subscriptions/cancel', handle('cancel'), { id: 'payment-relay.cancel' });
    g.post('/refunds', handle('refunds'), { id: 'payment-relay.refunds' });
  });
});
export default paymentRelayRoutes;
