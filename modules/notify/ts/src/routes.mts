// The end-user routes of `notify`. The project turns off routes by id through
// config `notify.routes.disable` and mounts `notifyRoutes(app)`.
import { applyRouteConfig, moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { type App, CONFIG } from '@launchwrighthq/kernel';
import type { NotifyConfig } from './config.mts';
import * as n from './http/notifications.mts';
import * as pp from './http/push-prompts.mts';
import * as u from './http/unsubscribe.mts';

/** The route table of `notify`, before the project config. */
export const notifyRouteTable: ModuleRouteTable = moduleRoutes('notify', (r) => {
  r.group({ name: 'notifications', prefix: '/v1/notifications', locales: 'none' }, (g) => {
    // The beacon carries a random mark and changes only the open time of that delivery.
    g.post('/opened', n.openedBeacon, { id: 'notifications.opened', csrf: false });
    g.post('/push-subscriptions/visitor', n.addVisitorPushSubscription, { id: 'notifications.push.visitor' });
    // It stands before the session route `/push-subscriptions/:id`, which would match it too.
    g.delete('/push-subscriptions/visitor', n.removeVisitorPushSubscription, { id: 'notifications.push.visitor.remove' });
    g.post('/push-prompt/visitor', pp.reportVisitorPushPrompt, { id: 'notifications.push.prompt.visitor' });
    g.group({ auth: 'session' }, (s) => {
      s.get('/inbox', n.listInbox, { id: 'notifications.inbox.list' });
      s.get('/inbox/unread-count', n.unreadCount, { id: 'notifications.inbox.unread' });
      s.get('/inbox/stream', n.streamInbox, { id: 'notifications.stream' });
      s.post('/inbox/read', n.readInbox, { id: 'notifications.inbox.read' });
      s.delete('/inbox/:id', n.deleteInboxItem, { id: 'notifications.inbox.delete' });
      s.get('/preferences', n.getPreferences, { id: 'notifications.preferences.get' });
      s.put('/preferences', n.putPreference, { id: 'notifications.preferences.put' });
      s.get('/quiet', n.getQuiet, { id: 'notifications.quiet.get' });
      s.put('/quiet', n.putQuiet, { id: 'notifications.quiet.put' });
      s.delete('/quiet', n.deleteQuiet, { id: 'notifications.quiet.delete' });
      s.post('/push-subscriptions', n.addPushSubscription, { id: 'notifications.push.add' });
      s.delete('/push-subscriptions', n.removePushSubscription, { id: 'notifications.push.remove' });
      s.delete('/push-subscriptions/:id', n.deletePushSubscription, { id: 'notifications.push.delete' });
      s.post('/push-prompt', pp.reportPushPrompt, { id: 'notifications.push.prompt' });
      s.get('/devices', n.listDevices, { id: 'notifications.devices.list' });
      s.get('/mutes', n.listMutes, { id: 'notifications.mutes.list' });
      s.post('/mutes', n.addMute, { id: 'notifications.mutes.add' });
      s.delete('/mutes/:id', n.deleteMute, { id: 'notifications.mutes.delete' });
    });
  });
  // A mail client posts the one-click form with no cookie and no CSRF token: the signed token is the check.
  r.group({ name: 'unsubscribe', prefix: '/v1/unsubscribe', locales: 'none', csrf: false }, (g) => {
    g.get('/:token', u.showUnsubscribe, { id: 'unsubscribe.show' });
    g.post('/:token', u.confirmUnsubscribe, { id: 'unsubscribe.confirm' });
  });
});

/** The route table of `notify` with config `notify.routes` applied. Mount it with `buildHonoApp(app, [..., notifyRoutes(app)])`. */
export function notifyRoutes(app: App): ModuleRouteTable {
  const { routes } = app.get(CONFIG).section<NotifyConfig>('notify');
  return applyRouteConfig(notifyRouteTable, { disable: routes.disable });
}

export default notifyRouteTable;
