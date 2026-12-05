// The routes of `telegram`. Mount them with `buildHonoApp(app, [telegramRoutes])`.
// Config `telegram.webhook.path` and `bodyLimit` shape `webhookRoutes(...)`.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { receiveUpdate } from './http/webhook.mts';

/** `POST <path>/:botId`, route id `telegram.webhook`. Telegram sends no cookie: the secret header is the check. */
export function webhookRoutes(path = '/tg/bots', bodyLimit: number | string = '1mb'): ModuleRouteTable {
  return moduleRoutes('telegram', (r) => {
    r.group({ name: 'telegram', prefix: path, locales: 'none', csrf: false, bodyLimit }, (g) => {
      g.post('/:botId', receiveUpdate, { id: 'telegram.webhook' });
    });
  });
}

export const telegramRoutes = webhookRoutes();

export default telegramRoutes;
