// Fraud signals: a check at claim time. A claim with a signal that fires is `held`, and only an
// operator moves it on. The framework ships `fresh_account` (off by default) and `linked_account`.
import { devices, identities, type Place } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { and, eq, or } from 'drizzle-orm';
import type { ReferralsConfig } from '../config.mts';
import type { LinkRow } from './links.mts';
import type { Named } from './registry.mts';

/** What a signal reads. It reads through `tx`, the transaction of the claim, and writes nothing. */
export interface SignalContext {
  tx: Db;
  tenantId: string;
  inviterId: string;
  inviteeId: string;
  /** The visitor of the sign-up, when the request had one. */
  visitorId: string | null;
  /** The place of the sign-up request. */
  place: Place;
  link: LinkRow;
  now: Date;
}

export interface FraudSignal extends Named {
  fires(ctx: SignalContext): Promise<boolean>;
}

const DIGITS = /^[0-9]{1,20}$/;

/**
 * `fresh_account`: the invitee's identity of `provider` has a numeric subject above `idAbove`.
 * A provider such as Telegram gives growing ids, so a high id is a new account. 0 is off.
 */
export function freshAccountSignal(cfg: ReferralsConfig['signals']['freshAccount']): FraudSignal {
  return {
    name: 'fresh_account',
    async fires(ctx) {
      if (cfg.idAbove === 0) return false;
      const rows = await ctx.tx
        .select({ subject: identities.subject })
        .from(identities)
        .where(and(eq(identities.tenantId, ctx.tenantId), eq(identities.userId, ctx.inviteeId), eq(identities.provider, cfg.provider)));
      return rows.some((r) => DIGITS.test(r.subject) && BigInt(r.subject) > BigInt(cfg.idAbove));
    },
  };
}

/** The IP of a place, when it has one. */
const ipOf = (place: Place | null | undefined): string | undefined => (typeof place?.ip === 'string' && place.ip !== '' ? place.ip : undefined);

/**
 * `linked_account`: the invitee shares an IP or a device key with a device of the inviter. The
 * invitee's facts are the sign-up place and the devices of the invitee and of its visitor.
 */
export function linkedAccountSignal(cfg: Pick<ReferralsConfig['signals'], 'linkedAccount'>): FraudSignal {
  return {
    name: 'linked_account',
    async fires(ctx) {
      if (!cfg.linkedAccount) return false;
      const owner = ctx.visitorId === null ? eq(devices.userId, ctx.inviteeId) : or(eq(devices.userId, ctx.inviteeId), eq(devices.visitorId, ctx.visitorId));
      const own = await ctx.tx
        .select({ key: devices.deviceKey, first: devices.firstPlace, last: devices.lastPlace })
        .from(devices)
        .where(and(eq(devices.tenantId, ctx.tenantId), owner));
      const keys = new Set(own.map((d) => d.key));
      const ips = new Set([ipOf(ctx.place), ...own.flatMap((d) => [ipOf(d.first), ipOf(d.last)])].filter((ip): ip is string => ip !== undefined));
      const theirs = await ctx.tx
        .select({ key: devices.deviceKey, first: devices.firstPlace, last: devices.lastPlace })
        .from(devices)
        .where(and(eq(devices.tenantId, ctx.tenantId), eq(devices.userId, ctx.inviterId)));
      return theirs.some((d) => keys.has(d.key) || [ipOf(d.first), ipOf(d.last)].some((ip) => ip !== undefined && ips.has(ip)));
    },
  };
}
