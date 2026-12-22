// The landings gallery of a partner: its own landings and every public live landing, each as a card
// with its item, its pill, its live variants and the links of the partner that show it. The same
// card feeds the Landings tab, the landing pick of the link dialog and the Landings group of the API.
import { asTenant, type Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { type LandingRow, landings, links, type PartnerRow } from '../schema.mts';
import type { LandingService } from './landings.mts';
import { liveVariants, type PlacementService } from './placements.mts';
import type { ContentTarget } from './registries.mts';

/** The pill of a card. `review` waits for an operator; `public` is open to every partner. */
export const LANDING_PILLS = ['draft', 'review', 'live', 'public', 'rejected', 'retired'] as const;
export type LandingPill = (typeof LANDING_PILLS)[number];

/** The most cards of one read. */
export const GALLERY_MAX = 500;

export interface LandingCard {
  id: string;
  subject: { kind: string; key: string; title: string; art: string | null };
  template: string;
  pill: LandingPill;
  /** `own`: the partner's; `house`: the product's; `partner`: a public landing of another partner. */
  owner: 'own' | 'house' | 'partner';
  public: boolean;
  generation: number;
  liveGeneration: number | null;
  /** The variants that a link may show. */
  variants: string[];
  /** The reason of the last refusal, on the partner's own landing. */
  reason: string | null;
  askedFor: string | null;
  /** The links of the partner that show the landing. */
  usedBy: Array<{ linkId: string; code: number; name: string }>;
  createdAt: string;
}

export interface GalleryFilter {
  q?: string | undefined;
  pill?: LandingPill | undefined;
  template?: string | undefined;
  owner?: 'own' | 'public' | undefined;
}

export function pillOf(row: Pick<LandingRow, 'state' | 'public' | 'askedFor'>): LandingPill {
  if (row.askedFor !== null) return 'review';
  if (row.state === 'live') return row.public ? 'public' : 'live';
  return row.state as LandingPill;
}

export class LandingGallery {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { landings: LandingService; placements: PlacementService; targets: NamedRegistry<ContentTarget> },
  ) {}

  /** The cards that the partner sees, newest first, with the filters. */
  async cards(partner: PartnerRow, filter: GalleryFilter = {}): Promise<LandingCard[]> {
    const mine = and(eq(landings.partnerId, partner.id), ne(landings.state, 'retired'));
    const open = and(eq(landings.public, true), eq(landings.state, 'live'));
    const where = filter.owner === 'own' ? mine : filter.owner === 'public' ? open : or(mine, open);
    const rows = await this.db
      .select()
      .from(landings)
      .where(and(eq(landings.tenantId, partner.tenantId), where, filter.template === undefined ? undefined : eq(landings.template, filter.template)))
      .orderBy(desc(landings.createdAt))
      .limit(GALLERY_MAX);
    const cards = await this.toCards(partner, rows);
    const q = filter.q?.trim().toLowerCase() ?? '';
    return cards.filter((c) => (filter.pill === undefined || c.pill === filter.pill) && (q === '' || c.subject.title.toLowerCase().includes(q) || c.id === q));
  }

  /** The public live landings of the tenant, for the API entry `landings_offered`. */
  offered(partner: PartnerRow): Promise<LandingCard[]> {
    return this.cards(partner, { owner: 'public' });
  }

  /** One card of a landing that the partner may open, or 404. */
  async card(partner: PartnerRow, id: string): Promise<LandingCard> {
    const row = await this.deps.landings.ofPartner(partner.tenantId, partner.id, id);
    const [card] = await this.toCards(partner, [row]);
    return card as LandingCard;
  }

  private async toCards(partner: PartnerRow, rows: readonly LandingRow[]): Promise<LandingCard[]> {
    const ids = rows.map((r) => r.id);
    const [uses, subjects] = await Promise.all([this.deps.placements.usesOf(ids), this.subjectsOf(partner.tenantId, rows)]);
    const linkIds = [...new Set([...uses.values()].flat().filter((u) => u.partnerId === partner.id).map((u) => u.linkId))];
    const named = linkIds.length === 0 ? [] : await this.db.select({ id: links.id, code: links.code, name: links.name }).from(links).where(inArray(links.id, linkIds));
    const linkOf = new Map(named.map((l) => [l.id, l]));
    return rows.map((r) => {
      const own = r.partnerId === partner.id;
      const usedBy = (uses.get(r.id) ?? []).flatMap((u) => {
        const l = linkOf.get(u.linkId);
        return l === undefined ? [] : [{ linkId: l.id, code: l.code, name: l.name }];
      });
      return {
        id: r.id,
        subject: { kind: r.subject.kind, key: r.subject.key, ...(subjects.get(r.subjectKey) ?? { title: r.subject.key, art: null }) },
        template: r.template,
        pill: pillOf(r),
        owner: own ? 'own' : r.partnerId === null ? 'house' : 'partner',
        public: r.public,
        generation: r.generation,
        liveGeneration: r.liveGeneration,
        variants: liveVariants(this.deps.landings, r),
        reason: own ? r.reason : null,
        askedFor: own ? r.askedFor : null,
        usedBy,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }

  /** The title and the art of each item, by `<kind>:<key>`. An item that the product no longer has keeps its key as title. */
  private async subjectsOf(tenantId: string, rows: readonly LandingRow[]): Promise<Map<string, { title: string; art: string | null }>> {
    const out = new Map<string, { title: string; art: string | null }>();
    for (const r of rows) {
      if (out.has(r.subjectKey)) continue;
      const view = await asTenant(tenantId, () => this.deps.targets.find(r.subject.kind)?.describe({ db: this.db, tenantId }, r.subject.key));
      out.set(r.subjectKey, { title: view?.title ?? r.subject.key, art: view?.art ?? null });
    }
    return out;
  }
}
