// The Telegram apps of a project: one id and hash pair per app of my.telegram.org, from the env key
// families TELEGRAM_APP<N>_ID and TELEGRAM_APP<N>_HASH.
import { BootError } from '@launchwrighthq/kernel';

/** One app of my.telegram.org. */
export interface TelegramApp {
  apiId: number;
  /** A secret. */
  apiHash: string;
}

/** The apps by name: `app<N>`. */
export type TelegramApps = Readonly<Record<string, TelegramApp>>;

const APP_KEY = /^TELEGRAM_APP(\d+)_(?:ID|HASH)$/;

function appOf(env: Readonly<Record<string, string | undefined>>, n: string): TelegramApp {
  const idKey = `TELEGRAM_APP${n}_ID`;
  const hashKey = `TELEGRAM_APP${n}_HASH`;
  const id = env[idKey];
  const apiHash = env[hashKey];
  if (!id || !apiHash) {
    const [missing, present] = id ? [hashKey, idKey] : [idKey, hashKey];
    throw new BootError('telegram.apps.half', `${missing} is missing: ${present} is set, and a Telegram app needs both keys.`, { context: { key: missing } });
  }
  const apiId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(apiId) || apiId <= 0) {
    throw new BootError('telegram.apps.id', `${idKey} is not a number. Copy the api_id of the app from my.telegram.org.`, { context: { key: idKey } });
  }
  return { apiId, apiHash };
}

/**
 * Every Telegram app of `env`. An empty value counts as not set. A half pair throws
 * `telegram.apps.half`, which names the missing key. With no pair, the result is empty.
 */
export function telegramApps(env: Readonly<Record<string, string | undefined>>): TelegramApps {
  const numbers = new Set<string>();
  for (const [key, value] of Object.entries(env)) {
    const n = APP_KEY.exec(key)?.[1];
    if (n !== undefined && value) numbers.add(n);
  }
  return Object.fromEntries([...numbers].sort((a, b) => Number(a) - Number(b)).map((n) => [`app${n}`, appOf(env, n)]));
}

/** The name of a random app of `apps`, for a new account. Undefined when `apps` is empty. */
export function pickApp(apps: TelegramApps, random: () => number = Math.random): string | undefined {
  const names = Object.keys(apps);
  return names[Math.floor(random() * names.length)];
}
