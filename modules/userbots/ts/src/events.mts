// The events of `userbots`. contracts/events/userbots.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';

export interface AccountLostPayload {
  accountId: string;
  label: string;
  state: 'signed_out' | 'banned';
  /** The error name of Telegram, such as `SESSION_REVOKED`. */
  reason: string;
}

/** Telegram ended the session of an account, or the account itself. One event per loss, in the transaction of the state change. */
export const accountLost = defineEvent<AccountLostPayload>('userbots.account_lost');
