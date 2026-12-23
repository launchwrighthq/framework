// The Google Data Manager API: one Google Ads conversion per fact. Every partner sends through the
// one service account of the project, so the partner grants that account access to its Ads
// customer. The access token rides in `Authorization`. A test send sets `validateOnly`, which
// checks the event and writes nothing to the reports of the partner.
import { createSign } from 'node:crypto';
import { BaseDriver, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { providerRequest, readProviderBody } from '@launchwrighthq/kernel/fetch';
import { type AnswerJudge, jsonOf, type PixelCall, type PixelDeps, type PixelDriver, type PixelEvent, type PixelOutcome, postEvent, statusKind, unsent, PIXEL_SPEC_VERSION } from './contract.mts';

export const DATA_MANAGER_ORIGIN = 'https://datamanager.googleapis.com';
export const DATA_MANAGER_VERSION = 'v1';
export const DATA_MANAGER_SCOPE = 'https://www.googleapis.com/auth/datamanager';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

/** The ids of a Google integration. The Ads driver reads the customer ids, the GA4 driver the measurement id. */
export const googleSettings = z.strictObject({
  customerId: z.string().regex(/^\d{10}$/).nullable().default(null),
  loginId: z.string().regex(/^\d{10}$/).nullable().default(null),
  tagId: z.string().regex(/^AW-\d{6,15}$/).nullable().default(null),
  measurementId: z.string().regex(/^G-[A-Z0-9]{6,12}$/).nullable().default(null),
});
export type GoogleSettings = z.infer<typeof googleSettings>;

/** The click ids that the Ads API takes. */
export const GOOGLE_CLICKS = ['gclid', 'gbraid', 'wbraid'] as const;

/** The two fields of the key file of a Google service account that the token request needs. */
export const serviceAccountKey = z.strictObject({ client_email: z.string().min(1), private_key: z.string().min(1) });
export type ServiceAccountKey = z.infer<typeof serviceAccountKey>;

const tokenAnswer = z.object({ access_token: z.string().min(1), expires_in: z.number().int().positive() });

/**
 * The access tokens of a service account by the JWT bearer grant, kept until one minute before
 * they end. Each replica keeps its own copy, which it can make again at any time.
 */
export function serviceAccountTokens(deps: PixelDeps, key: ServiceAccountKey, scope = DATA_MANAGER_SCOPE): () => Promise<string> {
  const clock: Clock = deps.clock ?? systemClock;
  let held: { token: string; until: number } | null = null;
  return async () => {
    if (held !== null && held.until > clock.now()) return held.token;
    const iat = Math.floor(clock.now() / 1000);
    const part = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url');
    const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: key.client_email, scope, aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');
    const form = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }).toString();
    const res = await providerRequest(deps.fetch, {
      area: 'partners.pixel',
      supplier: 'Google',
      what: 'get an access token',
      req: { method: 'POST', url: TOKEN_URL, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form },
      timeoutMs: 10_000,
    });
    const answer = readProviderBody(tokenAnswer, res.body, { area: 'partners.pixel', supplier: 'Google', what: 'token' });
    held = { token: answer.access_token, until: clock.now() + (answer.expires_in - 60) * 1000 };
    return held.token;
  };
}

/** Reads the HTTP status, and names the `google.rpc` status of an error beside it. */
export const judgeDataManager: AnswerJudge = (status, body) => {
  const answer = jsonOf(body) as { error?: { status?: unknown } } | null;
  const rpc = typeof answer?.error?.status === 'string' ? answer.error.status : 'none';
  return { kind: statusKind(status), error: `HTTP ${status} ${rpc} from ${new URL(DATA_MANAGER_ORIGIN).host}` };
};

/** An email as Google hashes it: lower case, no space, and for a Gmail address no dot and no `+` suffix before the `@`. */
export function googleEmail(email: string): string {
  const text = email.toLowerCase().replace(/\s+/g, '');
  const at = text.lastIndexOf('@');
  const domain = text.slice(at + 1);
  if (at < 0 || (domain !== 'gmail.com' && domain !== 'googlemail.com')) return text;
  return `${text.slice(0, at).replace(/\+.*$/, '').replaceAll('.', '')}@${domain}`;
}

/** The email hash that Google takes, or the plain one of an identity that has no other. */
const emailOf = (id: PixelEvent['identity']): string | undefined => id.googleEmailHash ?? id.emailHash;

/** The request body: one destination, consent granted, one event, hashes in hex. Never the token. */
export function dataManagerBody(settings: GoogleSettings & { customerId: string }, actionId: string, e: PixelEvent): Record<string, unknown> {
  const id = e.identity;
  const click = GOOGLE_CLICKS.find((c) => id.clickIds[c] !== undefined);
  const email = emailOf(id);
  const device = { ...(id.userAgent !== undefined ? { userAgent: id.userAgent } : {}), ...(id.ip !== undefined ? { ipAddress: id.ip } : {}) };
  return {
    destinations: [
      {
        operatingAccount: { accountType: 'GOOGLE_ADS', accountId: settings.customerId },
        ...(settings.loginId !== null ? { loginAccount: { accountType: 'GOOGLE_ADS', accountId: settings.loginId } } : {}),
        productDestinationId: actionId,
      },
    ],
    consent: { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_GRANTED' },
    encoding: 'HEX',
    validateOnly: e.test,
    events: [
      {
        ...(click !== undefined ? { adIdentifiers: { [click]: id.clickIds[click] } } : {}),
        ...(email !== undefined ? { userData: { userIdentifiers: [{ emailAddress: email }] } } : {}),
        ...(Object.keys(device).length > 0 ? { eventDeviceInfo: device } : {}),
        userId: id.externalId,
        eventTimestamp: e.at.toISOString(),
        transactionId: e.eventId,
        ...(e.value !== undefined ? { conversionValue: e.value.amount, currency: e.value.currency } : {}),
        eventSource: 'WEB',
      },
    ],
  };
}

export class GoogleDataManagerPixel extends BaseDriver implements PixelDriver {
  readonly host = new URL(DATA_MANAGER_ORIGIN).host;
  readonly field = 'actionId';

  /** `accessToken` gives a token of the service account of the project, or null when the project has none. */
  constructor(
    private readonly deps: PixelDeps & { accessToken: (() => Promise<string>) | null },
    private readonly opts: { version?: string } = {},
  ) {
    super('google-data-manager', PIXEL_SPEC_VERSION, ['test']);
  }

  async send(call: PixelCall): Promise<PixelOutcome> {
    const settings = googleSettings.parse(call.settings);
    if (settings.customerId === null) return unsent('no google ads account');
    if (this.deps.accessToken === null) return unsent('google not configured');
    const id = call.event.identity;
    if (!GOOGLE_CLICKS.some((c) => id.clickIds[c] !== undefined) && emailOf(id) === undefined) return unsent('no google identifier');
    let token: string;
    try {
      token = await this.deps.accessToken();
    } catch (cause) {
      const error = cause instanceof LaunchwrightError ? cause.code : 'partners.pixel.token';
      return { kind: 'retry', status: null, error: `${error}: no access token from Google`, tookMs: 0, request: {} };
    }
    const body = dataManagerBody({ ...settings, customerId: settings.customerId }, call.vendorEvent, call.event);
    return postEvent(this.deps, {
      supplier: 'Google',
      url: `${DATA_MANAGER_ORIGIN}/${this.opts.version ?? DATA_MANAGER_VERSION}/events:ingest`,
      headers: { authorization: `Bearer ${token}` },
      json: body,
      shown: body,
      judge: judgeDataManager,
    });
  }
}
