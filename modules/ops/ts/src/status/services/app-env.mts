// The `opsStatus` section of a status app from its env keys, for `launchwright.config.ts`. The
// project config passes `process.env`; this function reads only the object it gets.

/** The env keys of the status app that `apps/status/env.toml` declares. */
export const STATUS_APP_KEYS = { chatId: 'STATUS_HOME_CHAT_ID', owners: 'STATUS_OWNERS', appUrl: 'STATUS_APP_URL' } as const;

/**
 * `opsStatus` from `env`: the home chat, the owners (Telegram user ids, comma separated), the
 * public URL, and the bot token and the edge key as references into the secrets store. A missing
 * home chat stays empty, so the status app fails boot with the key named.
 */
export function statusAppConfig(env: Readonly<Record<string, string | undefined>>): Record<string, unknown> {
  const owners = (env[STATUS_APP_KEYS.owners] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map(Number);
  const appUrl = env[STATUS_APP_KEYS.appUrl];
  return {
    chatId: env[STATUS_APP_KEYS.chatId] ?? '',
    botToken: { secret: 'STATUS_BOT_TOKEN' },
    edge: { secret: { secret: 'STATUS_EDGE_SECRET' } },
    ...(owners.length > 0 ? { owners } : {}),
    ...(appUrl === undefined || appUrl === '' ? {} : { appUrl }),
  };
}
