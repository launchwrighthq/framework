// Turns the refusals of `telegram` into HTTP answers. A code that this map does not know goes to
// `refusing` of the console, which maps the codes of the other modules by their last part.
import { refusing } from '@launchwrighthq/console';
import { HttpError } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { TelegramApiError } from '../../engine/services/errors.mts';

const STATUS: Readonly<Record<string, number>> = {
  'telegram.bots.unknown': 404,
  'telegram.bots.token': 409,
  'telegram.bots.no_db': 409,
  'telegram.vault.read_only': 409,
  'telegram.webhook.secret': 409,
  'telegram.webhook.base_url': 409,
};

/** The HTTP status of a telegram error: a Bot API 401 is a bad token (400), any other Bot API failure 502. */
export function telegramStatus(err: LaunchwrightError): number | undefined {
  if (err instanceof TelegramApiError) return err.classification.reason === 'unauthorized' ? 400 : 502;
  return STATUS[err.code];
}

/** Runs `fn` and turns a telegram refusal into an `HttpError` with the same code and message. */
export function refused<T>(fn: () => Promise<T>): Promise<T> {
  return refusing(async () => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof LaunchwrightError && !(err instanceof HttpError)) {
        const status = telegramStatus(err);
        if (status !== undefined) throw new HttpError(status, err.code, err.message, { cause: err });
      }
      throw err;
    }
  });
}
