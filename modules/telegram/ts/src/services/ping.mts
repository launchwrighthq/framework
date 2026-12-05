// The `telegram-ping` feature: `/ping` replies `pong` and the round-trip time
// of one send, measured with the kernel clock. Open, so anyone can probe that the bot answers.
import { type Clock as KernelClock, systemClock } from '@launchwrighthq/kernel';
import type { AccessRule } from '../engine/services/access.mts';
import { defineFeature, type FeatureDef } from '../engine/services/feature.mts';

export interface PingFeatureOptions {
  /** A rule that gates `/ping`. Default: open. */
  access?: AccessRule;
  /** The clock that times the round trip. Default: the system clock. */
  clock?: Pick<KernelClock, 'now'>;
}

export function pingFeature(opts: PingFeatureOptions = {}): FeatureDef {
  const clock = opts.clock ?? systemClock;
  return defineFeature({
    name: 'telegram-ping',
    ...(opts.access !== undefined ? { access: opts.access } : {}),
    commands: {
      async ping(ctx) {
        const start = clock.now();
        const sent = await ctx.reply('pong');
        const ms = clock.now() - start;
        await ctx.edit(`pong ${ms} ms`, { messageId: sent.message_id });
      },
    },
    menu: [{ command: 'ping', description: 'telegram.menu.ping', priority: 920 }],
  });
}
