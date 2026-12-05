// `POST /payments/webhooks/:driver`: the raw body goes to the driver's own check before any parse.
import { type HandlerArgs, HttpError } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { PAYMENTS } from '../tokens.mts';

/** The status of each refusal. A provider retries a 5xx, so a bad signature is never a 5xx. */
const STATUS: Record<string, number> = {
  'payments.driver.unknown': 404,
  'payments.webhook.signature': 401,
  'payments.webhook.invalid': 400,
  // The event came before its settlement. The provider delivers it again later.
  'payments.not_settled': 409,
};

/**
 * Reads the raw bytes of the body (the `http` module reads its input from a clone, so the body
 * is still unread), lets the driver check them, and applies the event. The answer is
 * `200 { ok: true, outcome }`, also for a replay, so the provider stops its retries.
 */
export async function receiveWebhook({ ctx }: HandlerArgs): Promise<{ ok: true; outcome: string }> {
  const driver = ctx.params.driver ?? '';
  const raw = new Uint8Array(await ctx.req.arrayBuffer());
  try {
    const outcome = await ctx.get(PAYMENTS).handleWebhook(driver, raw, ctx.req.headers);
    return { ok: true, outcome };
  } catch (error) {
    const status = error instanceof LaunchwrightError ? STATUS[error.code] : undefined;
    if (status === undefined || !(error instanceof LaunchwrightError)) throw error;
    throw new HttpError(status, error.code, error.message, { cause: error });
  }
}
