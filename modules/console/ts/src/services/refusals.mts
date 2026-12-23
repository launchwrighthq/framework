// Turns the refusals of other modules into HTTP answers, so the console shows a sentence and not a 500.
import { HttpError } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The HTTP status of a refusal code by its last part. A code with no match stays a server fault. */
const BY_SUFFIX: ReadonlyArray<[RegExp, number]> = [
  [/^(payments\.refund\.rejected|payment-relay\.(operation_failed|write_pending))$/, 409],
  [/\.(denied|not-held|forbidden|self)$/, 403],
  [/\.(not-found|missing)$/, 404],
  [/\.(exists|conflict|taken|assigned|pending|inactive|state|capability)$/, 409],
  [/\.(invalid|malformed|slug|reserved|default|amount|key|size|scope|tenant|unknown|limit|secret|decision|cursor|offset|shares|no_cards)$/, 400],
];

/** The HTTP status of a `LaunchwrightError` code, or undefined for a server fault. */
export function refusalStatus(code: string): number | undefined {
  for (const [pattern, status] of BY_SUFFIX) if (pattern.test(code)) return status;
  return undefined;
}

/**
 * Runs `fn`. A `LaunchwrightError` whose code is a refusal (`rbac.denied`, `rbac.role.exists`,
 * `config.secret` and more) becomes an `HttpError` with the same code and message. So does the
 * refusal of a config guard, whose context holds `guard`, with status 400 when its code has no
 * match. Any other error passes through, and `http` answers 500 with one log line.
 */
export async function refusing<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LaunchwrightError && !(err instanceof HttpError)) {
      const status = refusalStatus(err.code) ?? (err.context.guard === undefined ? undefined : 400);
      if (status !== undefined) throw new HttpError(status, err.code, err.message, { cause: err });
    }
    throw err;
  }
}
