// Sign-in to the partner console: one-time links of five kinds. `/partner_login` and the app mint
// a 5 min link for an owner or a live member; a new partner and a new member get a 4 h link; an
// operator mints a 4 h sign-in link for the owner, or a 60 s Log in as link that opens the console
// as the owner. An operator link is audited, and its token never reaches the audit row.
import type { AuditLog } from '@launchwrighthq/audit';
import type { ConsoleLinkKind, MintedConsoleLink, NewConsoleLink } from '@launchwrighthq/auth';
import type { Db, WriteOptions } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import type { PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import type { PartnerService } from './partners.mts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The link kinds of the partner console, by use. */
export const PARTNER_LINKS = {
  login: 'partner_login',
  welcome: 'partner_welcome',
  invite: 'partner_member_invite',
  operator: 'partner_operator_link',
  loginAs: 'partner_login_as',
} as const;

/** How long a Log in as session lives without a request. */
export const LOGIN_AS_IDLE_MS = HOUR;

/** The link kinds that the partner console kind registers in `auth`, with their lives. */
export const PARTNER_LINK_KINDS: Record<string, ConsoleLinkKind> = {
  [PARTNER_LINKS.login]: { lifeMs: 5 * MINUTE },
  [PARTNER_LINKS.welcome]: { lifeMs: 4 * HOUR },
  [PARTNER_LINKS.invite]: { lifeMs: 4 * HOUR },
  [PARTNER_LINKS.operator]: { lifeMs: 4 * HOUR },
  [PARTNER_LINKS.loginAs]: { lifeMs: MINUTE, loginAs: { idleMs: LOGIN_AS_IDLE_MS } },
};

/** A minted link: its address, or null when the partner console has no host, and its end. */
export interface SignInLink {
  url: string | null;
  expiresAt: Date;
}

/** Mints a console link. `auth` gives it (`ConsoleLinkService.mint`). */
export interface LinkMinter {
  mint(input: NewConsoleLink, opts?: WriteOptions): Promise<MintedConsoleLink>;
}

export interface SignInDeps {
  db: Db;
  links: () => LinkMinter;
  partners: PartnerService;
  audit: () => AuditLog;
}

const linkOf = (minted: MintedConsoleLink): SignInLink => ({ url: minted.url ?? null, expiresAt: minted.row.expiresAt });

export class PartnerSignIn {
  constructor(private readonly deps: SignInDeps) {}

  private mint(partner: PartnerRow, kind: string, userId: string, extra: Partial<NewConsoleLink> = {}, opts: WriteOptions = {}): Promise<MintedConsoleLink> {
    return this.deps.links().mint({ tenantId: partner.tenantId, kind, userId, principalId: partner.id, ...extra }, opts);
  }

  /**
   * A 5 min link for an owner or a live member of an active partner, for `/partner_login` and the
   * app. A user of no partner throws 404 `partners.partner.none`. `rateKey` counts the mint in the
   * `mint` rate of the console kind.
   */
  async forUser(tenantId: string, userId: string, opts: { rateKey?: string } = {}): Promise<SignInLink & { partner: PartnerRow; role: 'owner' | 'member' }> {
    const found = await this.deps.partners.ofUser(tenantId, userId);
    if (found === null) throw partnerError(404, 'partners.partner.none', 'This account belongs to no active partner.');
    const minted = await this.mint(found.partner, PARTNER_LINKS.login, userId, opts.rateKey !== undefined ? { rateKey: opts.rateKey } : {});
    return { ...linkOf(minted), partner: found.partner, role: found.role };
  }

  /** The 4 h link of the owner of a new partner. `mintedBy` names the operator who created it. */
  async welcome(partner: PartnerRow, mintedBy: string, opts: WriteOptions = {}): Promise<SignInLink> {
    return linkOf(await this.mint(partner, PARTNER_LINKS.welcome, partner.ownerId, { mintedBy }, opts));
  }

  /** The 4 h link of a new member. */
  async invite(partner: PartnerRow, userId: string, mintedBy: string | undefined, opts: WriteOptions = {}): Promise<SignInLink> {
    return linkOf(await this.mint(partner, PARTNER_LINKS.invite, userId, mintedBy !== undefined ? { mintedBy } : {}, opts));
  }

  private active(partner: PartnerRow): void {
    if (partner.status !== 'active') throw partnerError(409, 'partners.partner.inactive', `The partner ${partner.slug} is off. Turn it on first.`, { slug: partner.slug });
  }

  /** Mints an operator link and writes its audit row in one transaction. */
  private async operatorMint(partner: PartnerRow, operator: Actor, kind: string, action: string, opts: WriteOptions): Promise<SignInLink> {
    this.active(partner);
    const run = async (tx: Db): Promise<SignInLink> => {
      const link = linkOf(await this.mint(partner, kind, partner.ownerId, { mintedBy: operator.userId }, { tx }));
      await this.audit(tx, partner, operator, action, link, kind);
      return link;
    };
    return opts.tx ? run(opts.tx) : this.deps.db.transaction(run);
  }

  private async audit(tx: Db, partner: PartnerRow, operator: Actor, action: string, link: SignInLink, kind: string): Promise<void> {
    await this.deps.audit().record({
      actor: operator,
      action,
      entity: 'partners.partner',
      entityId: partner.id,
      before: null,
      after: { link: kind, userId: partner.ownerId, expiresAt: link.expiresAt.toISOString() },
      tenantId: partner.tenantId,
      meta: { slug: partner.slug },
    }, { tx });
  }

  /** The operator's 4 h sign-in link for the owner. An inactive partner throws 409. Writes `partners.sign-in-link`. */
  operatorLink(partner: PartnerRow, operator: Actor, opts: WriteOptions = {}): Promise<SignInLink> {
    return this.operatorMint(partner, operator, PARTNER_LINKS.operator, 'partners.sign-in-link', opts);
  }

  /**
   * The operator's 60 s Log in as link: it opens the partner console as the owner, with the
   * operator as the actor of each write. An inactive partner throws 409. Writes `partners.login-as`.
   */
  loginAs(partner: PartnerRow, operator: Actor, opts: WriteOptions = {}): Promise<SignInLink> {
    return this.operatorMint(partner, operator, PARTNER_LINKS.loginAs, 'partners.login-as', opts);
  }
}
