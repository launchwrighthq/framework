// Recipients: who gets a notification, in which locale, and at which addresses.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { StoredRecipient } from '../events.mts';

/** What the sender knows of one user. Every field but `userId` is optional. */
export interface RecipientProfile {
  userId: string;
  /** A BCP 47 locale. Default: config `notify.defaultLocale`. */
  locale?: string;
  /** An IANA time zone, for the daily digest hour. Default: the quiet window zone, then `notify.defaultTimezone`. */
  timezone?: string;
  /** Channel to addresses, for example `{ telegram: ['123456'], email: ['ada@example.com'] }`. */
  addresses?: Record<string, string[]>;
}

/** A recipient of `notify()`: a user id, or a profile with inline data (for example an ops webhook). */
export type RecipientInput = string | RecipientProfile;

/**
 * Finds profiles for user ids. `auth` gives email addresses, `telegram` gives chat ids. A
 * resolver gives at most one profile per id and leaves out an id that it does not know.
 * Subscriptions (webpush, expo) and the in-app address come from the notify module itself.
 */
export interface RecipientResolver {
  resolve(userIds: string[], ctx: { tenantId: string | null; channels: string[] }): Promise<RecipientProfile[]>;
}

/** The default resolver: it knows no addresses. */
export const noAddresses: RecipientResolver = {
  async resolve() {
    return [];
  },
};

/**
 * Joins profiles of one user. The first locale and time zone win. Addresses are joined per
 * channel without repeats.
 */
export function mergeProfiles(userId: string, profiles: Array<RecipientProfile | undefined>): RecipientProfile {
  const out: RecipientProfile & { addresses: Record<string, string[]> } = { userId, addresses: {} };
  for (const p of profiles) {
    if (!p) continue;
    if (out.locale === undefined && p.locale) out.locale = p.locale;
    if (out.timezone === undefined && p.timezone) out.timezone = p.timezone;
    for (const [channel, list] of Object.entries(p.addresses ?? {})) {
      const known = out.addresses[channel] ?? [];
      for (const a of list) if (!known.includes(a)) known.push(a);
      out.addresses[channel] = known;
    }
  }
  return out;
}

/** A resolver that asks each resolver in order and joins the profiles of each user. */
export function combineResolvers(...resolvers: RecipientResolver[]): RecipientResolver {
  return {
    async resolve(userIds, ctx) {
      const answers = await Promise.all(resolvers.map((r) => r.resolve(userIds, ctx)));
      const out: RecipientProfile[] = [];
      for (const id of userIds) {
        const found = answers.map((list) => list.find((p) => p.userId === id));
        if (found.some((p) => p !== undefined)) out.push(mergeProfiles(id, found));
      }
      return out;
    },
  };
}

/** Checks and normalizes the recipients of `notify()`. Throws `notify.recipient.invalid`. */
export function normalizeRecipients(inputs: RecipientInput[]): StoredRecipient[] {
  const byId = new Map<string, RecipientProfile[]>();
  for (const input of inputs) {
    const p = typeof input === 'string' ? { userId: input } : input;
    if (typeof p.userId !== 'string' || p.userId === '') {
      throw new LaunchwrightError('notify.recipient.invalid', 'A recipient needs a user id.', {});
    }
    for (const [channel, list] of Object.entries(p.addresses ?? {})) {
      if (!Array.isArray(list) || list.some((a) => typeof a !== 'string' || a === '')) {
        throw new LaunchwrightError('notify.recipient.invalid', `The ${channel} addresses of a recipient must be strings.`, { context: { channel } });
      }
    }
    byId.set(p.userId, [...(byId.get(p.userId) ?? []), p]);
  }
  return [...byId.entries()].map(([userId, list]) => {
    const merged = mergeProfiles(userId, list);
    return {
      userId,
      ...(merged.locale ? { locale: merged.locale } : {}),
      ...(merged.timezone ? { timezone: merged.timezone } : {}),
      ...(merged.addresses && Object.keys(merged.addresses).length > 0 ? { addresses: merged.addresses } : {}),
    };
  });
}
