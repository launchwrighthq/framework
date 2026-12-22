// The owner accounts of a project: the Telegram accounts that own its bots. One account is three
// operator keys, `TELEGRAM_ACCOUNT_<LABEL>_SESSION`, `_APP` and `_USER_ID`. A session gives full
// access to the account, so no message holds a value of these keys.
import { LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import { ACCOUNT_LABEL } from '../../../config.mts';
import { type ConnectLink, readSelf, type TelegramApp, telegramApps, type TelegramLink } from '../../../mtproto/index.mts';

/** The write order of a new account: the session comes last, so a half-written account has none. */
export const ACCOUNT_FIELDS = ['APP', 'USER_ID', 'SESSION'] as const;
export type AccountField = (typeof ACCOUNT_FIELDS)[number];

export type EnvValues = Readonly<Record<string, string | undefined>>;

const ACCOUNT_KEY = /^TELEGRAM_ACCOUNT_([A-Z][A-Z0-9]{1,15})_(?:APP|USER_ID|SESSION)$/;

export const accountKey = (label: string, field: AccountField): string => `TELEGRAM_ACCOUNT_${label.toUpperCase()}_${field}`;

export function checkLabel(label: string): string {
  if (!ACCOUNT_LABEL.test(label)) {
    throw new LaunchwrightError('telegram.account.label', `"${label}" is not an account label. Use 2 to 16 lower case letters and digits, a letter first.`, { context: { label } });
  }
  return label;
}

/** The label of each account with one key or more in `values`, sorted. */
export function accountLabels(values: EnvValues): string[] {
  const labels = Object.entries(values).flatMap(([key, value]) => (value ? (ACCOUNT_KEY.exec(key)?.[1] ?? []) : []));
  return [...new Set(labels)].map((l) => l.toLowerCase()).sort();
}

export interface OwnerAccount {
  label: string;
  appName: string;
  app: TelegramApp;
  userId: string;
  /** A secret. */
  session: string;
}

function accountValue(label: string, field: AccountField, values: EnvValues): string {
  const key = accountKey(label, field);
  const value = values[key];
  if (value) return value;
  throw new LaunchwrightError('telegram.account.incomplete', `Owner account ${label} is incomplete: ${key} is not set. Remove it with lw tg account rm ${label}, then add it again.`, { context: { label, key } });
}

/** The app that the account `label` signed in under. A missing key or pair throws an error that names it. */
export function accountApp(label: string, values: EnvValues): { appName: string; app: TelegramApp } {
  const appName = accountValue(label, 'APP', values);
  const app = telegramApps(values)[appName];
  if (app !== undefined) return { appName, app };
  const n = appName.replace(/^app/, '');
  throw new LaunchwrightError('telegram.account.app', `Owner account ${label} signed in under ${appName}, and TELEGRAM_APP${n}_ID and TELEGRAM_APP${n}_HASH are not set.`, { context: { label, app: appName } });
}

/** The account `label` with its app pair. A missing key throws an error that names the key. */
export function ownerAccount(label: string, values: EnvValues): OwnerAccount {
  checkLabel(label);
  if (!accountLabels(values).includes(label)) {
    throw new LaunchwrightError('telegram.account.unknown', `No owner account is named ${label}. Add it with lw tg account add ${label}.`, { context: { label } });
  }
  const userId = accountValue(label, 'USER_ID', values);
  const session = accountValue(label, 'SESSION', values);
  return { label, ...accountApp(label, values), userId, session };
}

/** Connects the account and proves that its session is the account of its `_USER_ID` key. */
export async function openOwner(account: OwnerAccount, connect: ConnectLink, logger?: Logger): Promise<TelegramLink> {
  const link = await connect(account.app, account.session, logger ? { logger } : {});
  try {
    const me = await readSelf(link);
    if (me.id === account.userId) return link;
  } catch (cause) {
    await link.close();
    throw new LaunchwrightError('telegram.account.session', `The session of ${account.label} does not work: ${messageOf(cause)}`, { cause, context: { label: account.label } });
  }
  await link.close();
  throw new LaunchwrightError('telegram.account.other', `The session of ${account.label} belongs to another account than ${accountKey(account.label, 'USER_ID')} names.`, { context: { label: account.label } });
}
