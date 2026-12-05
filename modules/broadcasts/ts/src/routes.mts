// The API routes of `broadcasts`. A caller with a session or an
// API key reaches them; the leaves `broadcasts.read`, `.write` and `.send` are the scopes of a key.
// The project moves the prefix, turns off routes or replaces handlers by id through config
// `broadcasts.routes`, and mounts `broadcastsRoutes(app)`.
import { applyRouteConfig, moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { type App, CONFIG } from '@launchwrighthq/kernel';
import type { BroadcastsConfig } from './config.mts';
import * as c from './http/campaigns.mts';

export const broadcastsRouteTable: ModuleRouteTable = moduleRoutes('broadcasts', (r) => {
  r.api({ version: 'v1', name: 'broadcasts', locales: 'none', auth: ['session', 'api-key'] }, (a) => {
    a.get('/broadcasts', c.listCampaigns, { id: 'broadcasts.list' });
    a.post('/broadcasts', c.createCampaign, { id: 'broadcasts.create' });
    a.get('/broadcasts/:id', c.getCampaign, { id: 'broadcasts.get' });
    a.patch('/broadcasts/:id', c.updateCampaign, { id: 'broadcasts.update' });
    a.delete('/broadcasts/:id', c.deleteCampaign, { id: 'broadcasts.delete' });
    a.post('/broadcasts/:id/send', c.sendCampaign, { id: 'broadcasts.send' });
    a.post('/broadcasts/:id/pause', c.pauseCampaign, { id: 'broadcasts.pause' });
    a.post('/broadcasts/:id/resume', c.resumeCampaign, { id: 'broadcasts.resume' });
    a.post('/broadcasts/:id/cancel', c.cancelCampaign, { id: 'broadcasts.cancel' });
    a.get('/broadcasts/:id/stats', c.campaignStats, { id: 'broadcasts.stats' });
  });
});

/** The route table with config `broadcasts.routes` applied. Mount it with `buildHonoApp(app, [..., broadcastsRoutes(app)])`. */
export function broadcastsRoutes(app: App): ModuleRouteTable {
  const { routes } = app.get(CONFIG).section<BroadcastsConfig>('broadcasts');
  return applyRouteConfig(broadcastsRouteTable, {
    ...(routes.prefix !== undefined ? { prefix: routes.prefix } : {}),
    disable: routes.disable,
    replace: routes.replace,
  });
}

export default broadcastsRouteTable;
