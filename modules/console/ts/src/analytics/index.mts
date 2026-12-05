// @launchwrighthq/console/analytics: the console endpoints of the `analytics` module.
import type { ConsoleExtension } from '../routes.mts';
import { onlineUsers } from './http/analytics.mts';

export { presenceSchema, type PresenceView } from './http/analytics.mts';

/** `GET /v1/console/online`. It needs `console.analytics.read`. A/B tests have their console in the `abtests` module. */
export const analyticsConsole: ConsoleExtension = {
  module: 'analytics',
  endpoints(a) {
    a.get('/online', onlineUsers, { id: 'console.analytics.online' });
  },
};
