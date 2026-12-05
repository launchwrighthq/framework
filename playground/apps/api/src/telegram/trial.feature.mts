// A demo offer: /trial offers a Pro trial that expires in one hour and is claimed once. It shows
// the state store and the offer API. The project owns this file.
import { defineFeature, offerButton } from '@launchwrighthq/telegram';

export const trialFeature = defineFeature({
  name: 'trial',
  namespaces: ['bot'],
  commands: {
    async trial(ctx) {
      const id = await ctx.offer({ data: { plan: 'pro' }, action: 'trial:claim', ttlMs: 60 * 60_000, uses: 1 });
      await ctx.reply(ctx.t('bot.trial.offer'), { keyboard: [[offerButton(ctx.t('bot.trial.claim'), id)]] });
    },
  },
  actions: {
    async 'trial:claim'(ctx) {
      const data = ctx.offerData as { plan: string };
      await ctx.reply(ctx.t('bot.trial.claimed', { plan: data.plan }));
    },
  },
  menu: [{ command: 'trial', description: 'bot.menu.trial', priority: 30 }],
});

export default trialFeature;
