// The `telegram-cancel` feature: `/cancel` clears the running wizard and the
// router navigation stack of the chat, then confirms. Open, so a stuck user can always escape.
import type { AccessRule } from '../engine/services/access.mts';
import { defineFeature, type FeatureDef } from '../engine/services/feature.mts';

// The session kinds that hold the flow state of a chat. They must match WIZARD_SESSION in router.mts
// and NAV_SESSION in navigator.mts, which store these values under the same session keys.
const WIZARD_SESSION = 'wizard';
const NAV_SESSION = 'nav';

export interface CancelFeatureOptions {
  /** A rule that gates `/cancel`. Default: open. */
  access?: AccessRule;
}

export function cancelFeature(opts: CancelFeatureOptions = {}): FeatureDef {
  return defineFeature({
    name: 'telegram-cancel',
    ...(opts.access !== undefined ? { access: opts.access } : {}),
    commands: {
      async cancel(ctx) {
        await ctx.session(WIZARD_SESSION).clear();
        await ctx.session(NAV_SESSION).clear();
        await ctx.reply(ctx.t('telegram.cancel.done'));
      },
    },
    menu: [{ command: 'cancel', description: 'telegram.menu.cancel', priority: 930 }],
  });
}
