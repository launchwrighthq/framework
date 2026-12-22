// Turns the refusals of `userbots` into HTTP answers. A code that this map does not know goes to
// `refusing` of the console.
import { refusing } from '@launchwrighthq/console';
import { HttpError } from '@launchwrighthq/http';
import { UserbotsError } from '../../services/errors.mts';

const STATUS: Readonly<Record<string, number>> = {
  'userbots.phone.invalid': 400,
  'userbots.sign_in.code_invalid': 400,
  'userbots.sign_in.password_invalid': 400,
  'userbots.sign_in.sign_up_required': 400,
  'userbots.account.unknown': 404,
  'userbots.sign_in.unknown': 404,
  'userbots.account.busy': 409,
  'userbots.account.limit': 409,
  'userbots.account.lost': 409,
  'userbots.account.sealed': 409,
  'userbots.account.session': 409,
  'userbots.account.state': 409,
  'userbots.app_missing': 409,
  'userbots.apps.none': 409,
  'userbots.exit.none': 409,
  'userbots.label.taken': 409,
  'userbots.sign_in.busy': 409,
  'userbots.sign_in.flood_wait': 409,
  'userbots.sign_in.other_account': 409,
  'userbots.telegram.flood_wait': 409,
  'userbots.sign_in.code_expired': 410,
  'userbots.sign_in.expired': 410,
  'userbots.lease.over': 502,
  'userbots.sign_in.telegram_error': 502,
  'userbots.sign_out.unconfirmed': 502,
  'userbots.telegram.no_answer': 502,
  'userbots.telegram.refused': 502,
};

/**
 * Runs `fn` and turns a refusal into an `HttpError` with the same code and message. Its fields are
 * `readyAt` (when to try again), `seconds` (the wait of Telegram) and `telegram` (its error name).
 */
export function refused<T>(fn: () => Promise<T>): Promise<T> {
  return refusing(async () => {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof UserbotsError)) throw err;
      const status = STATUS[err.code];
      if (status === undefined) throw err;
      const { code, message, readyAt, seconds, telegram } = err;
      throw new HttpError(status, code, message, { cause: err, fields: { readyAt: readyAt?.toISOString() ?? null, seconds, telegram } });
    }
  });
}
