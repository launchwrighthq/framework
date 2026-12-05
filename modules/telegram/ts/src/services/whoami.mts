// The `telegram-whoami` feature: `/whoami` tells the caller the user id an
// admin whitelists, the chat and the roles. Open by default, the whitelist bootstrap.
import type { AccessRule } from '../engine/services/access.mts';
import { defineFeature, type FeatureDef } from '../engine/services/feature.mts';
import type { ChatType } from '../engine/services/types.mts';

export interface WhoamiFeatureOptions {
  /** A rule that gates `/whoami`. Default: open, so an unregistered user can read the id. */
  access?: AccessRule;
}

/** The fields `/whoami` reports about the caller. */
export interface WhoamiInfo {
  userId: number | undefined;
  username: string | undefined;
  chatId: number | undefined;
  chatType: ChatType | undefined;
  roles: readonly string[];
}

/** The answer of `/whoami`: the user line, the chat line and the roles, plain text in English. */
export function whoamiText(info: WhoamiInfo): string {
  const user = info.username ? `${info.userId ?? 'unknown'} (@${info.username})` : `${info.userId ?? 'unknown'}`;
  return [`User: ${user}`, `Chat: ${info.chatId ?? 'unknown'} (${info.chatType ?? 'unknown'})`, `Roles: ${info.roles.length > 0 ? info.roles.join(', ') : 'none'}`].join('\n');
}

export function whoamiFeature(opts: WhoamiFeatureOptions = {}): FeatureDef {
  return defineFeature({
    name: 'telegram-whoami',
    ...(opts.access !== undefined ? { access: opts.access } : {}),
    commands: {
      async whoami(ctx) {
        await ctx.reply(whoamiText({ userId: ctx.userId, username: ctx.from?.username, chatId: ctx.chatId, chatType: ctx.chat?.type, roles: ctx.actor.roles }));
      },
    },
    menu: [{ command: 'whoami', description: 'telegram.menu.whoami', priority: 910 }],
  });
}
