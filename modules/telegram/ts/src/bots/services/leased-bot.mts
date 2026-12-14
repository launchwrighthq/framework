// What a reader meets in a managed bot. In the bot of an active lease, `/start <payload>` records
// the start through the owner hook and sends the welcome card; each registered command answers a
// line and a button into its Mini App route; any other message sends the card again; a block is
// recorded. A free bot answers every message with the moved card.
import type { TgContext } from '../../engine/services/context.mts';
import { defineFeature, type FeatureDef, type Handler } from '../../engine/services/feature.mts';
import { button } from '../../engine/services/keyboard.mts';
import { parseCommand } from '../../engine/services/router.mts';
import type { TgUser } from '../../engine/services/types.mts';
import type { Lease } from './leases.mts';
import type { CardInput, LeasedCommand, WelcomeCard } from './managed-hooks.mts';
import type { ManagedBotManager } from './manager.mts';

export const LEASED_FEATURE = 'telegram-leased-bots';
/** The key of the active lease in `ctx.state`, for a command handler. */
export const LEASE_STATE = 'telegram.lease';

/** The default card: a line and a button into the Mini App, or the moved line. */
export function defaultCard(input: CardInput): WelcomeCard {
  if (input.kind === 'moved') return { text: input.t('telegram.managed.moved') };
  return { text: input.t('telegram.managed.welcome'), keyboard: [[button.webApp(input.t('telegram.managed.open'), input.launchUrl)]] };
}

async function sendCard(ctx: TgContext, card: WelcomeCard): Promise<void> {
  const extra = { ...(card.keyboard ? { keyboard: card.keyboard } : {}), ...(card.parseMode ? { parse_mode: card.parseMode } : {}) };
  if (card.photo !== undefined) await ctx.send('sendPhoto', { photo: card.photo, caption: card.text, ...extra });
  else await ctx.reply(card.text, extra);
}

async function card(manager: ManagedBotManager, ctx: TgContext, reader: TgUser, lease: Lease | undefined, payload: string): Promise<void> {
  const input: CardInput = {
    kind: lease ? 'welcome' : 'moved',
    bot: ctx.bot,
    ...(lease ? { lease } : {}),
    reader,
    locale: ctx.locale,
    payload,
    launchUrl: lease ? manager.launchUrl(ctx.bot.id, undefined, payload ? { startapp: payload } : {}) : '',
    t: (key, values) => ctx.t(key, values),
  };
  const provider = manager.hooks.hooks().card;
  await sendCard(ctx, provider ? await provider(input) : defaultCard(input));
}

function commandHandler(manager: () => ManagedBotManager, entry: LeasedCommand): Handler {
  return async (ctx) => {
    if (!ctx.state[LEASE_STATE]) return;
    const url = manager().launchUrl(ctx.bot.id, entry.route);
    await ctx.reply(ctx.t(entry.text), { keyboard: [[button.webApp(ctx.t(entry.button), url)]] });
  };
}

/** The feature of every managed bot (`managed:*`). `commands` come from `ManagedBotRegistry.seal()`. */
export function leasedBotsFeature(manager: () => ManagedBotManager, commands: readonly LeasedCommand[]): FeatureDef {
  const names = new Set(commands.map((c) => c.command));
  return defineFeature({
    name: LEASED_FEATURE,
    bots: ['managed:*'],
    commands: Object.fromEntries(commands.map((c) => [c.command, commandHandler(manager, c)])),
    menu: commands.map((c, i) => ({ command: c.command, description: c.description, priority: c.priority ?? i })),
    middlewares: [
      async (ctx, next) => {
        const reader = ctx.from;
        if (ctx.kind !== 'message' || ctx.chat?.type !== 'private' || !reader) return next();
        const lease = await manager().activeLease(ctx.bot.id);
        if (!lease) return card(manager(), ctx, reader, undefined, '');
        ctx.state[LEASE_STATE] = lease;
        const command = parseCommand(ctx.text);
        if (command?.name === 'start') {
          await manager()
            .hooks.owner(lease.ownerKind)
            ?.started?.(lease, {
              userId: reader.id,
              chatId: ctx.chatId ?? reader.id,
              payload: command.args,
              locale: ctx.locale,
              ...(reader.username ? { username: reader.username } : {}),
              ...(reader.first_name ? { firstName: reader.first_name } : {}),
            });
          return card(manager(), ctx, reader, lease, command.args);
        }
        if (command && names.has(command.name)) return next();
        return card(manager(), ctx, reader, lease, '');
      },
    ],
    updates: {
      async my_chat_member(ctx) {
        const change = ctx.update.my_chat_member;
        if (!change || change.chat.type !== 'private') return;
        const status = change.new_chat_member.status;
        if (status !== 'kicked' && status !== 'member') return;
        const lease = await manager().activeLease(ctx.bot.id);
        if (lease) await manager().hooks.owner(lease.ownerKind)?.membership?.(lease, { userId: change.from.id, status });
      },
    },
  });
}
