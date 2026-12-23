// The feature of a manager bot: each `managed_bot` update goes to `handle`. Without `handle`, the
// registry adopts the bot it names, with the transport of the manager bot.
import { defineFeature, type FeatureDef } from '../../engine/services/feature.mts';
import type { BotRef } from '../../engine/services/context.mts';
import type { TgManagedBotUpdated } from '../../engine/services/types.mts';
import type { BotRegistry } from './registry.mts';

export type ManagedBotHandler = (manager: BotRef, update: TgManagedBotUpdated) => Promise<unknown>;

export function managedBotsFeature(registry: () => BotRegistry, managers: readonly string[], handle?: ManagedBotHandler): FeatureDef {
  return defineFeature({
    name: 'telegram-managed-bots',
    bots: managers,
    updates: {
      async managed_bot(ctx) {
        const managed = ctx.update.managed_bot;
        if (!managed) return;
        if (handle) {
          await handle(ctx.bot, managed);
          return;
        }
        await registry().adopt(ctx.bot.id, managed, { transport: ctx.bot.transport, ...(ctx.bot.tenantId ? { tenantId: ctx.bot.tenantId } : {}) });
      },
    },
  });
}
