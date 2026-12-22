// Fraud signals: a check at claim time. A claim with a signal that fires is `held`, and only an
// operator moves it on. The framework ships `fresh_account` (off by default) and `linked_account`.
import { identities, type Place } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { and, eq } from 'drizzle-orm';
import type { ReferralsConfig } from '../config.mts';
import type { LinkRow } from './links.mts';
import { linkedUsers, placeIp } from './network-linked.mts';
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

/**
 * `linked_account`: the invitee shares a device key with the inviter, or an IP that at most
 * `linkedIpMaxAccounts` accounts use. The invitee's facts are the sign-up place and the devices of
 * the invitee and of its visitor.
 */
export function linkedAccountSignal(cfg: Pick<ReferralsConfig['signals'], 'linkedAccount' | 'linkedIpMaxAccounts'>): FraudSignal {
  return {
    name: 'linked_account',
    async fires(ctx) {
      if (!cfg.linkedAccount) return false;
      const invitee = { userId: ctx.inviteeId, visitorId: ctx.visitorId, ip: placeIp(ctx.place) };
      return (await linkedUsers(ctx.tx, ctx.tenantId, invitee, [ctx.inviterId], cfg.linkedIpMaxAccounts)).size > 0;
    },
  };
}
