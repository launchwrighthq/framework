// The realtime part of `partnersProvider`. `registerRealtime` binds the Content now registry (unless
// an earlier provider bound one) and the realtime service. The service reads `REALTIME_PRESENCE`
// when a request comes, so the app binds it after: `app.instance(REALTIME_PRESENCE, app.get(ANALYTICS).presence)`.
import { CACHE } from '@launchwrighthq/cache';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, token } from '@launchwrighthq/kernel';
import { CONTENT_NOW, type ContentNowProvider } from './content-now.mts';
import { type RealtimePresence, RealtimeService } from './realtime.mts';
import { partnersRegistry } from './registries.mts';

/** The presence of the online users. Without it, the Realtime page says that realtime is off. */
export const REALTIME_PRESENCE = token<RealtimePresence>('partners.realtime-presence');
export const PARTNER_REALTIME = token<RealtimeService>('partners.realtime');

export function registerRealtime(app: App): void {
  if (!app.has(CONTENT_NOW)) app.instance(CONTENT_NOW, partnersRegistry<ContentNowProvider>('content_now'));
  app.singleton(
    PARTNER_REALTIME,
    (c) =>
      new RealtimeService(c.get(DB), {
        presence: () => (c.has(REALTIME_PRESENCE) ? c.get(REALTIME_PRESENCE) : null),
        cache: c.get(CACHE),
        contentNow: c.get(CONTENT_NOW),
        clock: c.get(CLOCK),
      }),
  );
}
