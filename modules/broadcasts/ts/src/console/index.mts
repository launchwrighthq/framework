// @launchwrighthq/broadcasts/console: the console endpoints of `broadcasts`. The pages are in
// `@launchwrighthq/broadcasts/console/react`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import * as c from '../http/campaigns.mts';
import * as b from './http/broadcasts.mts';

export { composerOptions, countAudience, templateSchema, type TemplateView, translateMessage } from './http/broadcasts.mts';

/**
 * The campaign endpoints under `/v1/console/broadcasts` (list, create, read, change, delete, send,
 * pause, resume, cancel, stats) and the composer endpoints (options, live count, translation draft,
 * templates). Pass it to `consoleRoutes(app, { extensions: [broadcastsConsole] })`. Each write
 * writes an `audit` row.
 */
export const broadcastsConsole: ConsoleExtension = {
  module: 'broadcasts',
  endpoints(a) {
    a.get('/broadcasts/options', b.composerOptions, { id: 'console.broadcasts.options' });
    a.post('/broadcasts/audience/count', b.countAudience, { id: 'console.broadcasts.count' });
    a.post('/broadcasts/translate', b.translateMessage, { id: 'console.broadcasts.translate' });
    a.get('/broadcasts/templates', b.listTemplates, { id: 'console.broadcasts.templates.list' });
    a.post('/broadcasts/templates', b.createTemplate, { id: 'console.broadcasts.templates.create' });
    a.patch('/broadcasts/templates/:id', b.updateTemplate, { id: 'console.broadcasts.templates.update' });
    a.delete('/broadcasts/templates/:id', b.deleteTemplate, { id: 'console.broadcasts.templates.delete' });
    a.get('/broadcasts', c.listCampaigns, { id: 'console.broadcasts.list' });
    a.post('/broadcasts', c.createCampaign, { id: 'console.broadcasts.create' });
    a.get('/broadcasts/:id', c.getCampaign, { id: 'console.broadcasts.get' });
    a.patch('/broadcasts/:id', c.updateCampaign, { id: 'console.broadcasts.update' });
    a.delete('/broadcasts/:id', c.deleteCampaign, { id: 'console.broadcasts.delete' });
    a.post('/broadcasts/:id/send', c.sendCampaign, { id: 'console.broadcasts.send' });
    a.post('/broadcasts/:id/pause', c.pauseCampaign, { id: 'console.broadcasts.pause' });
    a.post('/broadcasts/:id/resume', c.resumeCampaign, { id: 'console.broadcasts.resume' });
    a.post('/broadcasts/:id/cancel', c.cancelCampaign, { id: 'console.broadcasts.cancel' });
    a.get('/broadcasts/:id/stats', c.campaignStats, { id: 'console.broadcasts.stats' });
  },
};
