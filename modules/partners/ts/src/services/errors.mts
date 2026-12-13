// The refusals of `partners`. Each is an `HttpError`, so a route answers its status and code.
import { HttpError } from '@launchwrighthq/http';

export function partnerError(status: number, code: string, message: string, context: Record<string, unknown> = {}, cause?: unknown): HttpError {
  return new HttpError(status, code, message, { context: { module: 'partners', ...context }, ...(cause !== undefined ? { cause } : {}) });
}

/** The refusal of a missing, removed or foreign partner. */
export const partnerMissing = (key: string): HttpError => partnerError(404, 'partners.partner.unknown', `No partner ${key}.`, { partner: key });
