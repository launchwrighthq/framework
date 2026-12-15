import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type ServiceAccountKey, serviceAccountKey } from './drivers/pixel/google-data-manager.mts';
import { botsConfig } from './services/bots-setup.mts';
import { BROADCASTS_PER_DAY } from './services/broadcasts-rules.mts';
import { domainsConfig } from './services/domains-setup.mts';
import { landingsConfig } from './services/landings-config.mts';
import { moneyConfig } from './services/payouts-setup.mts';

const DAY_MS = 86_400_000;
const RATE = /^\d+\/\d+(ms|s|m|h|d)$/;

/** The switches that a new partner gets. An operator changes them per partner later. */
export const switchesConfig = z.strictObject({
  broadcasts: z.boolean().default(false),
  paymentsVisible: z.boolean().default(false),
  api: z.boolean().default(false),
  landingBuilder: z.boolean().default(false),
  bots: z.boolean().default(false),
  campaigns: z.boolean().default(true),
});

/**
 * Config section `partners`.
 * - `host`: the host of the partner console, such as `partners.example.com`. Set: the partner
 *   routes answer only there, and a sign-in link is `https://<host>/enter#t=<token>`. Unset: no
 *   sign-in link has an address.
 * - `session`: the cookie and the lifetimes of a partner console session.
 * - `rates`: `enter` per address, `mint` per rate key of a sign-in link, such as a chat id.
 * - `defaults`: the switches of a new partner.
 * - `money`: the smallest payout request, the usual wait and the ledger job (`moneyConfig`).
 * - `bots`: the bot cap of a partner whose terms name none, and the life of an art upload URL (`botsConfig`).
 * - `broadcasts.perDay`: the broadcast requests of a partner per UTC day when its row names no cap.
 * - `googleServiceAccount`: the key file of the Google service account that sends Ads conversions.
 *   Unset: a Google integration sends to GA4 only, and its Ads half closes each delivery.
 * - `domains`: the domains driver and its sync job (`domainsConfig`). Unset: no link domain and no
 *   Domains page.
 * - `landings.builder`: the limits of the landing builder (`landingsConfig`).
 */
export const partnersConfig = z.strictObject({
  host: z.string().min(1).regex(/^[^/\s]+$/, 'A host name such as partners.example.com, with no scheme and no path').optional(),
  session: z
    .strictObject({
      cookie: z.string().min(1).default('__Host-lw_partner'),
      idleMs: z.number().int().min(60_000).default(7 * DAY_MS),
      absoluteMs: z.number().int().min(60_000).default(30 * DAY_MS),
    })
    .default({ cookie: '__Host-lw_partner', idleMs: 7 * DAY_MS, absoluteMs: 30 * DAY_MS }),
  rates: z
    .strictObject({ enter: z.string().regex(RATE).default('20/15m'), mint: z.string().regex(RATE).default('5/15m') })
    .default({ enter: '20/15m', mint: '5/15m' }),
  defaults: z
    .strictObject({ switches: switchesConfig.default({ broadcasts: false, paymentsVisible: false, api: false, landingBuilder: false, bots: false, campaigns: true }) })
    .default({ switches: { broadcasts: false, paymentsVisible: false, api: false, landingBuilder: false, bots: false, campaigns: true } }),
  money: moneyConfig.prefault({}),
  bots: botsConfig.prefault({}),
  broadcasts: z.strictObject({ perDay: z.number().int().min(0).max(100).default(BROADCASTS_PER_DAY) }).prefault({}),
  googleServiceAccount: serviceAccountKey.optional(),
  domains: domainsConfig.optional(),
  landings: landingsConfig.prefault({}),
});
export type PartnersConfig = z.infer<typeof partnersConfig>;
export type PartnerSwitches = z.infer<typeof switchesConfig>;

const badKeyFile = (message: string, cause: unknown): LaunchwrightError =>
  new LaunchwrightError('partners.config.google_service_account', `PARTNERS_GOOGLE_SERVICE_ACCOUNT: ${message}`, { cause, context: { key: 'googleServiceAccount' } });

/**
 * The value of `partners.googleServiceAccount` from the text of a Google service account key file,
 * such as the env key `PARTNERS_GOOGLE_SERVICE_ACCOUNT`: its `client_email` and `private_key` only.
 * An empty or missing text gives undefined. Text that is not JSON, or a file without the two fields,
 * throws `partners.config.google_service_account`. The message never holds the key.
 */
export function googleServiceAccountOf(text: string | undefined): ServiceAccountKey | undefined {
  if (text === undefined || text.trim() === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw badKeyFile('the value is not JSON. Give the whole key file of the service account.', err);
  }
  const file = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const picked = serviceAccountKey.safeParse({ client_email: file.client_email, private_key: file.private_key });
  if (!picked.success) throw badKeyFile('the key file has no client_email or no private_key.', picked.error);
  return picked.data;
}
