// The connected apps of a partner: the OAuth grants that its people gave through the partner issuer.
// A grant belongs to one person, and a person belongs to one partner, so the partner of a token is
// the live partner of its person. The scopes `partner.read` and `partner.write` mark a partner grant.
import type { OAuthGrant, OAuthService } from '@launchwrighthq/api';
import { type Db, withTx } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import { and, eq, isNull } from 'drizzle-orm';
import { members, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';

/** The scopes of the partner issuer, from the weaker to the stronger. */
export const PARTNER_SCOPES = ['partner.read', 'partner.write'] as const;
export type PartnerScopeName = (typeof PARTNER_SCOPES)[number];

/** One connected app with the person who connected it. */
export interface ConnectedApp extends OAuthGrant {
  personId: string;
  access: 'read' | 'write';
}

const partnerGrant = (g: OAuthGrant): boolean => (g.scopes ?? []).some((s) => (PARTNER_SCOPES as readonly string[]).includes(s));
const accessOf = (scopes: readonly string[] | null): 'read' | 'write' => ((scopes ?? []).includes('partner.write') ? 'write' : 'read');

export class PartnerOAuthApps {
  constructor(
    protected readonly db: Db,
    protected readonly oauth: () => OAuthService,
  ) {}

  /** The owner and the live members of a partner. */
  async people(partner: PartnerRow, tx: Db = this.db): Promise<string[]> {
    const rows = await tx
      .select({ userId: members.userId })
      .from(members)
      .where(and(eq(members.partnerId, partner.id), isNull(members.removedAt)));
    return [...new Set([partner.ownerId, ...rows.map((r) => r.userId)])];
  }

  /** The live partner grants of the people of a partner, the newest first. */
  async list(partner: PartnerRow): Promise<ConnectedApp[]> {
    const out: ConnectedApp[] = [];
    for (const personId of await this.people(partner)) {
      const grants = await this.oauth().grants(partner.tenantId, personId);
      out.push(...grants.filter(partnerGrant).map((g) => ({ ...g, personId, access: accessOf(g.scopes) })));
    }
    return out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /** Ends one app and its tokens. A person ends its own app; `any` ends every app of the partner. */
  async revoke(partner: PartnerRow, grantId: string, by: { actor: Actor; personId: string; any: boolean }): Promise<ConnectedApp> {
    const app = (await this.list(partner)).find((a) => a.id === grantId);
    if (app === undefined) throw partnerError(404, 'partners.api.app.unknown', `No connected app ${grantId}.`, { app: grantId });
    if (!by.any && app.personId !== by.personId) throw partnerError(403, 'partners.api.app.not_yours', 'Only the person who connected an app ends it.', { app: grantId });
    await this.oauth().revokeGrant(partner.tenantId, app.personId, grantId, by.actor.userId === app.personId ? 'user' : 'partner');
    return app;
  }

  /**
   * Ends the partner grants of `userId`, or of every person of the partner when `userId` is null.
   * It runs in the transaction of an access loss. Gives the count.
   */
  async revokeOf(tx: Db, partner: PartnerRow, userId: string | null, reason: string): Promise<number> {
    let ended = 0;
    const oauth = withTx(this.oauth(), tx);
    for (const personId of userId === null ? await this.people(partner, tx) : [userId]) {
      for (const grant of (await oauth.grants(partner.tenantId, personId)).filter(partnerGrant)) {
        if (await oauth.revokeGrant(partner.tenantId, personId, grant.id, reason)) ended += 1;
      }
    }
    return ended;
  }
}
