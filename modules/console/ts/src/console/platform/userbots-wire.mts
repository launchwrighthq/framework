// The wire shapes of `@launchwrighthq/userbots/console` and the words for its refusals. The shapes
// are local copies: the console package does not depend on `userbots`.
import { ConsoleApiError, type ConsoleClient, errorText } from '../../react/services/client.mts';
import type { Translate } from '../../react/services/i18n.mts';

export interface Quota {
  used: number;
  limit: number;
  left: number;
}

/** The own limits of an account. Null takes the default. */
export interface Limits {
  lookupsPerDay: number | null;
  callsPerDay: number | null;
  gapSeconds: number | null;
}

export interface AccountRow {
  id: string;
  label: string;
  username: string | null;
  phoneHint: string;
  state: 'active' | 'resting' | 'signed_out' | 'banned' | 'disabled';
  restUntil: string | null;
  appConfigured: boolean;
  lookups: Quota;
  calls: Quota;
  limits: Limits;
  lastOkAt: string | null;
  /** The error name of Telegram, or `no_answer`, `no_exit` or `app_missing`. */
  lastError: string | null;
}

export interface AccountList {
  rows: AccountRow[];
  total: number;
  figures: { total: number; ready: number; lookups: Omit<Quota, 'used'>; calls: Omit<Quota, 'used'>; attention: number };
  /** The env keys to set before an account can sign in. */
  missingEnv: string[];
  defaults: { [K in keyof Limits]: number };
}

export type SignInAnswer =
  | { next: 'code'; loginId: string; phoneHint: string }
  | { next: 'password'; loginId: string; passwordHint: string | null }
  | { next: 'done'; loginId: string; account: AccountRow };

/** The largest page of a list endpoint. */
const PAGE_SIZE = 200;

/** Every account, with the figures of the first page. */
export async function readAccounts(client: ConsoleClient, signal: AbortSignal): Promise<AccountList> {
  const read = (page: number): Promise<AccountList> => client.get<AccountList>('/userbots', { page, pageSize: PAGE_SIZE }, signal);
  const list = await read(1);
  const rows = [...list.rows];
  for (let page = 2; rows.length < list.total; page += 1) {
    const next = await read(page);
    if (next.rows.length === 0) break;
    rows.push(...next.rows);
  }
  return { ...list, rows };
}

/** The error code of a refused call, or null for another error. */
export const codeOf = (err: unknown): string | null => (err instanceof ConsoleApiError ? err.code : null);

const MINUTE = 60;
const HOUR = 3600;

/** A wait in words, rounded up to a whole unit: "45 seconds", "12 minutes", "3 hours". */
export function waitText(seconds: number, locale?: string): string {
  const [size, unit] = seconds < MINUTE ? ([1, 'second'] as const) : seconds < HOUR ? ([MINUTE, 'minute'] as const) : ([HOUR, 'hour'] as const);
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(Math.ceil(seconds / size));
}

/** What a refused call says to the operator. A code with no label shows the message of the API. */
export function refusalText(err: unknown, t: Translate, locale?: string): string {
  if (!(err instanceof ConsoleApiError)) return errorText(err);
  const { seconds } = err.facts;
  if (err.code.endsWith('.flood_wait') && typeof seconds === 'number') return t('console.userbots.refusal.flood_for', { wait: waitText(seconds, locale) });
  const key = `console.userbots.refusal.${err.code}`;
  const text = t(key);
  return text === key ? err.message : text;
}
