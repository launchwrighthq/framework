// The feature of a manager bot: each `managed_bot` update adopts the bot it names.
import { defineFeature, type FeatureDef } from '../../engine/services/feature.mts';
import type { BotRegistry } from './registry.mts';

export function managedBotsFeature(registry: () => BotRegistry, managers: readonly string[]): FeatureDef {
  return defineFeature({
    name: 'telegram-managed-bots',
    bots: managers,
    updates: {
      async managed_bot(ctx) {
        const managed = ctx.update.managed_bot;
        if (!managed) return;
        await registry().adopt(ctx.bot.id, managed, ctx.bot.tenantId ? { tenantId: ctx.bot.tenantId } : {});
      },
    },
  });
}
