// The first feature of the bot. The project owns this file after `lw add telegram`. It shows the
// UI router: /start opens the home screen with a Help button, and the button and /help open the
// help screen. Back and Home appear once the user is past the home screen.
import { defineRouter, link, route } from '@launchwrighthq/telegram';

export const startFeature = defineRouter({
  name: 'start',
  home: 'home',
  namespaces: ['bot'],
  routes: [
    route('home', {
      view: (ctx) => ({ text: ctx.t('bot.start.welcome'), rows: [[link(ctx.t('bot.start.help'), 'help')]] }),
    }),
    route('help', {
      view: (ctx) => ({ text: ctx.t('bot.help.start') }),
    }),
  ],
  commands: { start: 'home', help: 'help' },
  menu: [
    { command: 'start', description: 'bot.menu.start', priority: 10 },
    { command: 'help', description: 'bot.menu.help', priority: 20 },
  ],
});

export default startFeature;
