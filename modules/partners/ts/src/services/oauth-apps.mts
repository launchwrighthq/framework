// The connected apps of a partner: the OAuth grants that its people gave through the partner issuer.
// A grant belongs to one person, and a person belongs to one partner, so the partner of a token is
// the live partner of its person. The scopes `partner.read` and `partner.write` mark a partner grant.
import type { OAuthGrant, OAuthService } from '@launchwrighthq/api';
import type { AuditLog } from '@launchwrighthq/audit';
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

/** The partner fields that an audit row names. */
type AuditedPartner = Pick<PartnerRow, 'id' | 'tenantId' | 'slug'>;

/** The decision of a person on the consent page. */
export interface ConsentDecision {
  requestId: string;
  decision: 'allow' | 'deny';
  /** The person who gives the grant: the token acts as this person. */
  personId: string;
  /** The actor of the audit: the person, or the operator who logged in as the person. */
  actor: Actor;
  issuer: string;
  scopes: string[];
}

export class PartnerOAuthApps {
  constructor(
    protected readonly db: Db,
    protected readonly oauth: () => OAuthService,
    protected readonly audit: () => AuditLog,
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
    await this.db.transaction(async (tx) => {
      const ended = await this.oauth().revokeGrant(partner.tenantId, app.personId, grantId, by.actor.userId === app.personId ? 'user' : 'partner', { tx });
      if (!ended) throw partnerError(404, 'partners.api.app.unknown', `No connected app ${grantId}.`, { app: grantId });
      const before = { clientId: app.clientId, clientName: app.clientName, access: app.access, personId: app.personId };
      await this.record(tx, by.actor, 'partners.oauth_app.revoke', partner, grantId, before, null);
    });
    return app;
  }

  /**
   * Decides a stored authorization request of a partner person, then writes the audit row. Gives
   * the redirect address. The errors of `OAuthService.decide` go up, with no audit row.
   */
  async decide(partner: AuditedPartner, d: ConsentDecision): Promise<string> {
    const stored = await this.oauth().storedRequest(d.requestId);
    const actor = { userId: d.personId, tenantId: partner.tenantId, via: 'session' as const };
    // No shared transaction: the grant rule of the issuer reads the partner outside one.
    const redirect = await this.oauth().decide(actor, d.requestId, d.decision, d.issuer, { scopes: d.scopes });
    const after = { clientId: stored?.client.client_id ?? null, clientName: stored?.client.name ?? null, decision: d.decision, access: d.decision === 'allow' ? accessOf(d.scopes) : null, personId: d.personId };
    await this.record(this.db, d.actor, `partners.oauth_app.${d.decision}`, partner, d.requestId, null, after);
    return redirect;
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

  /** One audit row of an OAuth action: the client and the person, never a token. */
  private async record(tx: Db, actor: Actor, action: string, partner: AuditedPartner, entityId: string, before: unknown, after: unknown): Promise<void> {
    await this.audit().record({ actor, action, entity: 'partners.oauth_app', entityId, before, after, tenantId: partner.tenantId, meta: { partnerId: partner.id, slug: partner.slug } }, { tx });
  }
}
