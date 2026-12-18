// @launchwrighthq/notify/console: the console endpoints of `notify`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { getPreferences, listDefinitions, listDeliveries, listInbox, listRates, notificationFigures, putPreference, readInboxItem } from './http/notifications.mts';

export {
  type DefinitionView,
  definitionSchema,
  type DeliveryView,
  deliverySchema,
  figuresSchema,
  type InboxItemView,
  inboxItemSchema,
  type NotificationFiguresView,
  type PreferenceCellView,
  preferenceCellSchema,
  type PreferencesView,
  preferencesSchema,
  typeRatesSchema,
  type TypeRatesView,
} from './http/notifications.mts';

/**
 * `GET /v1/console/notifications/definitions`, `GET` and `PUT /notifications/preferences`,
 * `GET /notifications/inbox`, `POST /notifications/inbox/:id/read`, `GET /notifications/deliveries`,
 * `GET /notifications/rates` and `GET /notifications/figures`.
 * Pass it to `consoleRoutes(app, { extensions: [notifyConsole] })`.
 */
export const notifyConsole: ConsoleExtension = {
  module: 'notify',
  endpoints(a) {
    a.get('/notifications/definitions', listDefinitions, { id: 'console.notify.definitions.list' });
    a.get('/notifications/preferences', getPreferences, { id: 'console.notify.preferences.get' });
    a.put('/notifications/preferences', putPreference, { id: 'console.notify.preferences.put' });
    a.get('/notifications/inbox', listInbox, { id: 'console.notify.inbox.list' });
    a.post('/notifications/inbox/:id/read', readInboxItem, { id: 'console.notify.inbox.read' });
    a.get('/notifications/deliveries', listDeliveries, { id: 'console.notify.deliveries.list' });
    a.get('/notifications/rates', listRates, { id: 'console.notify.rates.list' });
    a.get('/notifications/figures', notificationFigures, { id: 'console.notify.figures' });
  },
};
