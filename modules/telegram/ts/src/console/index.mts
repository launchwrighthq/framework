// @launchwrighthq/telegram/console: the console endpoints of the bots of `telegram`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { addBot, disableBot, getBot, listBots, setBotWebhook, syncBotMenu } from './http/bots.mts';

export { type BotDetailView, botDetailSchema, botSchema, type BotView, checklistItemSchema, syncResultSchema } from './http/bots.mts';

/**
 * `GET /v1/console/bots`, `/bots/:id`, `POST /bots`, `/bots/:id/disable`, `/bots/:id/menu-sync`,
 * `/bots/:id/webhook`. Pass it to `consoleRoutes(app, { extensions: [telegramConsole] })`. The
 * campaigns are `broadcastsConsole` of `@launchwrighthq/broadcasts/console`.
 */
export const telegramConsole: ConsoleExtension = {
  module: 'telegram',
  endpoints(a) {
    a.get('/bots', listBots, { id: 'console.telegram.bots.list' });
    a.post('/bots', addBot, { id: 'console.telegram.bots.add' });
    a.get('/bots/:id', getBot, { id: 'console.telegram.bots.get' });
    a.post('/bots/:id/disable', disableBot, { id: 'console.telegram.bots.disable' });
    a.post('/bots/:id/menu-sync', syncBotMenu, { id: 'console.telegram.bots.menu-sync' });
    a.post('/bots/:id/webhook', setBotWebhook, { id: 'console.telegram.bots.webhook' });
  },
};
