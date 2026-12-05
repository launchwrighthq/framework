// Shared parts of the AdPixel drivers: hashing, event checks and one POST with an outcome.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { isRedirect } from '@launchwrighthq/kernel/fetch';
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { PixelEvent, PixelRequest, PixelResult } from '../drivers/pixel/contract.mts';

/** The hex SHA-256 of a UTF-8 string. */
export { sha256 };

/** An email as the networks hash it: trimmed and lower case. Empty gives undefined. */
export function normalEmail(email: string | undefined): string | undefined {
  const v = email?.trim().toLowerCase();
  return v ? v : undefined;
}

/** A phone as digits only, with the country code (Meta). Empty gives undefined. */
export function phoneDigits(phone: string | undefined): string | undefined {
  const v = phone?.replace(/\D/g, '');
  return v ? v : undefined;
}

/** A phone in E.164 form, `+` then the digits (TikTok, Google). Empty gives undefined. */
export function phoneE164(phone: string | undefined): string | undefined {
  const digits = phoneDigits(phone);
  return digits ? `+${digits}` : undefined;
}

/** The hash of a value, or undefined. */
export function hashed(value: string | undefined): string | undefined {
  return value === undefined ? undefined : sha256(value);
}

function invalid(driver: string, field: string, reason: string): LaunchwrightError {
  return new LaunchwrightError('analytics.pixel.invalid', `The ${driver} pixel cannot send this event: "${field}" ${reason}.`, {
    context: { driver, field },
  });
}

/** Checks the fields that every driver needs. Throws `analytics.pixel.invalid`. */
export function checkEvent(driver: string, e: PixelEvent): void {
  if (typeof e.eventId !== 'string' || e.eventId.length < 1 || e.eventId.length > 100) {
    throw invalid(driver, 'eventId', 'must be 1 to 100 characters');
  }
  if (typeof e.name !== 'string' || e.name.length < 1 || e.name.length > 100) throw invalid(driver, 'name', 'must be 1 to 100 characters');
  if (!(e.at instanceof Date) || Number.isNaN(e.at.getTime())) throw invalid(driver, 'at', 'must be a valid Date');
  if (e.user === null || typeof e.user !== 'object') throw invalid(driver, 'user', 'must be an object');
  if (e.value !== undefined && (!Number.isFinite(e.value) || e.currency === undefined)) {
    throw invalid(driver, 'value', 'must be a finite number with a currency');
  }
  if (e.currency !== undefined && !/^[A-Z]{3}$/.test(e.currency)) throw invalid(driver, 'currency', 'must be an ISO 4217 code such as EUR');
}

/** Throws `analytics.pixel.invalid` for a missing field. */
export function requireField(driver: string, field: string, value: unknown): void {
  if (value === undefined || value === null || value === '') throw invalid(driver, field, 'is required by this driver');
}

/** The network name of an event: from the `names` map, or the name itself. */
export function networkName(names: Record<string, string>, name: string): string {
  return Object.hasOwn(names, name) ? (names[name] as string) : name;
}

/** Unix seconds of a date. */
export function unixSeconds(at: Date): number {
  return Math.floor(at.getTime() / 1000);
}

/** An object without its undefined values, so JSON has no empty keys. */
export function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Reads the answer body of a network, for a judge. Returns the text, or null when the body cannot be read. */
async function bodyOf(res: Response): Promise<string | null> {
  try {
    return await res.text();
  } catch {
    // A body that breaks off gives no verdict. The status alone decides the outcome.
    // eslint-disable-next-line no-restricted-syntax -- a body that breaks off gives no verdict; the status decides.
    return null;
  }
}

/** Decides the outcome of a 2xx answer from its body. Absent: every 2xx is ok. */
export type BodyJudge = (body: string | null) => { ok: boolean; retry: boolean; reason?: string };

/** The outcome of an HTTP status, without a body judge. */
export function statusOutcome(status: number): { ok: boolean; retry: boolean } {
  if (status >= 200 && status < 300) return { ok: true, retry: false };
  return { ok: false, retry: status === 408 || status === 429 || status >= 500 };
}

/**
 * Sends one prepared request and gives the outcome. No answer gives `retry: true`. A 3xx is never
 * followed, so a token in a header or the body reaches no other host. The error text holds the
 * status and a reason, never the request headers, the URL query or the body.
 */
export async function postPixel(
  fetcher: typeof fetch,
  driver: string,
  eventId: string,
  req: PixelRequest,
  judge?: BodyJudge,
): Promise<PixelResult> {
  const host = new URL(req.url).host;
  let res: Response;
  try {
    res = await fetcher(req.url, { method: req.method, headers: req.headers, body: req.body, redirect: 'manual' });
  } catch (cause) {
    const reason = messageOf(cause);
    return { driver, eventId, ok: false, retry: true, status: null, error: `no answer from ${host}: ${reason}` };
  }
  if (isRedirect(res)) {
    await res.body?.cancel();
    return { driver, eventId, ok: false, retry: false, status: res.status, error: `http ${res.status} from ${host}: a redirect, which is not followed` };
  }
  const text = await bodyOf(res);
  const base = statusOutcome(res.status);
  if (base.ok && judge) {
    const verdict = judge(text);
    return {
      driver,
      eventId,
      ok: verdict.ok,
      retry: verdict.retry,
      status: res.status,
      ...(verdict.ok ? {} : { error: `http ${res.status} from ${host}: ${verdict.reason ?? 'refused'}` }),
    };
  }
  return {
    driver,
    eventId,
    ...base,
    status: res.status,
    ...(base.ok ? {} : { error: `http ${res.status} from ${host}: ${reasonOf(text)}` }),
  };
}

/** A short reason from an error body: `error.message`, `message`, or the first 120 characters. */
export function reasonOf(text: string | null): string {
  if (text === null || text === '') return 'no body';
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // A body that is not JSON is its own reason.
    return text.slice(0, 120);
  }
  const o = parsed as { error?: { message?: unknown }; message?: unknown };
  const msg = o?.error?.message ?? o?.message;
  return typeof msg === 'string' ? msg.slice(0, 120) : text.slice(0, 120);
}
