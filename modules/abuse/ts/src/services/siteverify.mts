// The siteverify call that Turnstile and hCaptcha share: a form POST that answers with JSON.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { type ProviderFetch, type ProviderResponse, providerRequest } from '@launchwrighthq/kernel/fetch';
import type { CaptchaReason, CaptchaResult } from '../drivers/captcha/contract.mts';
import { MAX_TOKEN_LENGTH } from '../drivers/captcha/contract.mts';

/** The JSON answer of a siteverify API. Both providers use these field names. */
export interface SiteverifyAnswer {
  success?: unknown;
  hostname?: unknown;
  action?: unknown;
  'error-codes'?: unknown;
}

export interface SiteverifyRequest {
  fetch: ProviderFetch;
  url: string;
  form: Record<string, string | undefined>;
  timeoutMs: number;
}

/** The checks of a token before the network call. Undefined when the token can go to the provider. */
export function precheck(token: string): CaptchaResult | undefined {
  if (typeof token !== 'string' || token.trim() === '') return { ok: false, reason: 'missing-token' };
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'invalid-token' };
  return undefined;
}

/** Every 4xx status: a siteverify API answers a refused request with a JSON body that holds error codes. */
const CLIENT_ERRORS: readonly number[] = Array.from({ length: 100 }, (_, i) => 400 + i);

/** The `unavailable` result of a failed call, with one code that names the status or the cause. */
function unavailable(err: LaunchwrightError): CaptchaResult {
  const status = err.context.status;
  const causeName = err.cause instanceof Error ? err.cause.name : 'error';
  if (typeof status !== 'number') return { ok: false, reason: 'unavailable', codes: [`fetch: ${causeName}`] };
  if (err.code.endsWith('.redirect')) return { ok: false, reason: 'unavailable', codes: [`http ${status}: redirect not followed`] };
  if (err.code.endsWith('.read')) return { ok: false, reason: 'unavailable', codes: [`http ${status}: ${causeName} in body`] };
  return { ok: false, reason: 'unavailable', codes: [`http ${status}`] };
}

/**
 * Posts the form and reads the JSON answer. Gives `unavailable` for no answer, a timeout, a 3xx, a
 * 5xx, or a body that is not a JSON object. A 3xx is never followed, so the secret in the form
 * reaches no other host. A 4xx with a JSON body is an answer: its error codes count.
 */
export async function siteverify(req: SiteverifyRequest): Promise<SiteverifyAnswer | CaptchaResult> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(req.form)) if (v !== undefined && v !== '') body.set(k, v);
  let res: ProviderResponse;
  try {
    res = await providerRequest(req.fetch, {
      area: 'abuse.captcha',
      supplier: 'siteverify',
      what: 'siteverify',
      req: { method: 'POST', url: req.url, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() },
      allow: CLIENT_ERRORS,
      timeoutMs: req.timeoutMs,
    });
  } catch (err) {
    if (err instanceof LaunchwrightError) return unavailable(err);
    throw err;
  }
  const parsed = res.body;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: 'unavailable', codes: [`http ${res.status}: body is not an object`] };
  }
  return parsed as SiteverifyAnswer;
}

/** True when `siteverify` gave a final result instead of an answer. */
export function isResult(v: SiteverifyAnswer | CaptchaResult): v is CaptchaResult {
  return typeof (v as CaptchaResult).ok === 'boolean';
}

/** The error codes of an answer, as strings. */
export function codesOf(a: SiteverifyAnswer): string[] {
  return Array.isArray(a['error-codes']) ? a['error-codes'].filter((c): c is string => typeof c === 'string') : [];
}

/**
 * Turns an answer into a result. `reasons` maps the provider codes. The first code with a mapping
 * wins. A refusal without a known code is `invalid-token`. A pass for a hostname outside
 * `hostnames` (when set) is `hostname-mismatch`; for another `action` (when set) `action-mismatch`.
 */
export function judge(a: SiteverifyAnswer, reasons: Record<string, CaptchaReason>, check: { hostnames: string[]; action?: string | undefined }): CaptchaResult {
  const codes = codesOf(a);
  const hostname = typeof a.hostname === 'string' && a.hostname !== '' ? a.hostname : undefined;
  if (a.success !== true) {
    const reason = codes.map((c) => (Object.hasOwn(reasons, c) ? reasons[c] : undefined)).find((r) => r !== undefined) ?? 'invalid-token';
    return { ok: false, reason, codes, ...(hostname ? { hostname } : {}) };
  }
  if (check.hostnames.length > 0 && (hostname === undefined || !check.hostnames.includes(hostname.toLowerCase()))) {
    return { ok: false, reason: 'hostname-mismatch', codes, ...(hostname ? { hostname } : {}) };
  }
  if (check.action !== undefined && a.action !== check.action) {
    return { ok: false, reason: 'action-mismatch', codes, ...(hostname ? { hostname } : {}) };
  }
  return { ok: true, ...(codes.length > 0 ? { codes } : {}), ...(hostname ? { hostname } : {}) };
}
