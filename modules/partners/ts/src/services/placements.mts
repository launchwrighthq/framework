// The placements of landing links: one address, its doors, the delay of its offer, its language and
// the variants that it shows with their weights. A link of kind `landing` has one placement. The
// variant of a visitor comes from a stable hash of the placement and the visitor, so a visitor sees
// one variant on every visit and on every replica. A door that a write names is one of the doors
// of the landing access of the partner.
import { createHash, randomBytes } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { LANDING_DOORS, type LandingDoor, type LandingPlacementRow, type LandingRow, landingPlacements, landingPlacementVariants, landings, type LinkRow, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { landingAccessOf, refuseDoor } from './landing-access.mts';
import type { LandingService } from './landings.mts';

/** The most variants of one placement. */
export const PLACEMENT_VARIANTS_MAX = 4;
const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;
const SLUG_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const SLUG_LENGTH = 8;

export interface VariantInput {
  landingId: string;
  variant: string;
  /** Percent of the traffic. The weights of a placement add up to 100. */
  weight: number;
}

/** The fields of a placement write. A field that the write leaves out keeps its value. */
export const placementInputSchema = z.object({
  door: z.enum(LANDING_DOORS).optional(),
  secondaryDoor: z.enum(LANDING_DOORS).nullable().optional(),
  opensIn: z.enum(['same', 'new']).optional(),
  offerDelayS: z.number().int().optional(),
  offerHours: z.number().int().nullable().optional(),
  language: z.string().max(10).nullable().optional(),
  status: z.enum(['live', 'paused']).optional(),
  variants: z
    .array(z.object({ landingId: z.uuid(), variant: z.string().regex(/^[a-z]$/), weight: z.number().int() }))
    .max(8)
    .optional(),
});
export type PlacementInput = z.output<typeof placementInputSchema>;

/** A variant that a placement serves: its live landing and the weight. */
export interface ServedVariant {
  landing: LandingRow;
  variant: string;
  weight: number;
}

export interface PlacementDeps {
  landings: LandingService;
  audit: () => AuditLog;
  stamp?: (partnerId: string) => Promise<void>;
  clock?: Clock;
}

const refuse = (code: string, message: string, context: Record<string, unknown> = {}): never => {
  throw partnerError(400, `partners.placement.${code}`, message, context);
};

/** A new slug: 8 lower case letters and digits. */
export function newSlug(): string {
  return [...randomBytes(SLUG_LENGTH)].map((b) => SLUG_ALPHABET[b % SLUG_ALPHABET.length]).join('');
}

/**
 * The item that `key` falls on when the items split the buckets by weight: the first 4 bytes of
 * SHA-256 of the key, mod the sum of the weights. The same key gives the same item on every replica.
 */
export function stickyPick<T extends { weight: number }>(items: readonly T[], key: string): T | null {
  const total = items.reduce((sum, v) => sum + Math.max(0, v.weight), 0);
  if (items.length === 0) return null;
  if (total === 0) return items[0] ?? null;
  let bucket = createHash('sha256').update(key, 'utf8').digest().readUInt32BE(0) % total;
  for (const v of items) {
    bucket -= Math.max(0, v.weight);
    if (bucket < 0) return v;
  }
  return items[items.length - 1] ?? null;
}

/** The variant that a visitor sees on a placement. */
export const variantFor = <T extends { weight: number }>(served: readonly T[], placementId: string, visitor: string): T | null => stickyPick(served, `${placementId}:${visitor}`);

/** The live variant ids of a landing: the variants of its live page that are not retired. */
export function liveVariants(service: LandingService, row: LandingRow): string[] {
  if (row.state !== 'live' || row.livePage === null) return [];
  const template = service.deps.templates.find(row.template);
  if (template === undefined) return [];
  const page = template.page.safeParse(row.livePage);
  return page.success ? template.variants(page.data).flatMap((v) => (v.retired ? [] : [v.id])) : [];
}

export class PlacementService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: PlacementDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The placement of a link with its variants, or null. */
  async ofLink(linkId: string, tx: Db = this.db): Promise<{ placement: LandingPlacementRow; variants: Array<{ landingId: string; variant: string; weight: number }> } | null> {
    const [placement] = await tx.select().from(landingPlacements).where(eq(landingPlacements.linkId, linkId)).limit(1);
    if (placement === undefined) return null;
    const variants = await tx
      .select({ landingId: landingPlacementVariants.landingId, variant: landingPlacementVariants.variant, weight: landingPlacementVariants.weight })
      .from(landingPlacementVariants)
      .where(eq(landingPlacementVariants.placementId, placement.id))
      .orderBy(asc(landingPlacementVariants.landingId), asc(landingPlacementVariants.variant));
    return { placement, variants };
  }

  /** The placement of a slug in a tenant, or null. */
  async bySlug(tenantId: string, slug: string): Promise<LandingPlacementRow | null> {
    const [row] = await this.db
      .select()
      .from(landingPlacements)
      .where(and(eq(landingPlacements.tenantId, tenantId), eq(landingPlacements.slug, slug)))
      .limit(1);
    return row ?? null;
  }

  /** The variants that a placement serves, in a stable order: each live landing with a live variant of that id. */
  async served(placementId: string): Promise<ServedVariant[]> {
    const rows = await this.db
      .select({ landing: landings, variant: landingPlacementVariants.variant, weight: landingPlacementVariants.weight })
      .from(landingPlacementVariants)
      .innerJoin(landings, eq(landings.id, landingPlacementVariants.landingId))
      .where(eq(landingPlacementVariants.placementId, placementId))
      .orderBy(asc(landingPlacementVariants.landingId), asc(landingPlacementVariants.variant));
    return rows.filter((r) => liveVariants(this.deps.landings, r.landing).includes(r.variant));
  }

  /** The live placements whose variants name a landing. A retire of the landing waits until none does. */
  async inUse(tx: Db, landingId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(landingPlacementVariants)
      .innerJoin(landingPlacements, eq(landingPlacements.id, landingPlacementVariants.placementId))
      .where(and(eq(landingPlacementVariants.landingId, landingId), eq(landingPlacements.status, 'live')));
    return row?.n ?? 0;
  }

  /** The links that show each landing, by landing id. */
  async usesOf(landingIds: readonly string[]): Promise<Map<string, Array<{ placementId: string; linkId: string; partnerId: string }>>> {
    const out = new Map<string, Array<{ placementId: string; linkId: string; partnerId: string }>>();
    if (landingIds.length === 0) return out;
    const rows = await this.db
      .selectDistinct({ landingId: landingPlacementVariants.landingId, placementId: landingPlacements.id, linkId: landingPlacements.linkId, partnerId: landingPlacements.partnerId })
      .from(landingPlacementVariants)
      .innerJoin(landingPlacements, eq(landingPlacements.id, landingPlacementVariants.placementId))
      .where(inArray(landingPlacementVariants.landingId, [...landingIds]));
    for (const r of rows) out.set(r.landingId, [...(out.get(r.landingId) ?? []), { placementId: r.placementId, linkId: r.linkId, partnerId: r.partnerId }]);
    return out;
  }

  /**
   * Writes the placement of a landing link: a new one with a new slug, or the changed fields of the
   * one it has. A new placement needs its variants; a write of variants replaces them all.
   */
  async save(partner: PartnerRow, link: LinkRow, input: PlacementInput, actor: Actor, opts: WriteOptions = {}): Promise<LandingPlacementRow> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.save(partner, link, input, actor, { tx }));
    const tx = opts.tx;
    if (link.kind !== 'landing' || link.partnerId !== partner.id) refuse('link_kind', 'Only a landing link of this partner has a landing.');
    const fields = checkFields(input);
    const variants = input.variants === undefined ? undefined : await this.checkVariants(partner, input.variants, tx);
    const found = await this.ofLink(link.id, tx);
    const before = found?.placement;
    if (before === undefined && variants === undefined) refuse('variants', 'A landing link needs one variant at least.');
    const subject = variants?.subject ?? before?.subject;
    const door = fields.door ?? before?.door ?? 'web';
    const second = fields.secondaryDoor === undefined ? (before?.secondaryDoor ?? null) : fields.secondaryDoor;
    if (second === door) refuse('same_door', 'The second button opens another door.');
    const access = await landingAccessOf(tx, partner.id);
    if (before === undefined || fields.door !== undefined) refuseDoor(access, door as LandingDoor);
    if (fields.secondaryDoor !== undefined) refuseDoor(access, second as LandingDoor | null);
    const set = { ...fields, door, secondaryDoor: second, ...(subject !== undefined ? { subject } : {}), updatedAt: this.now() };
    const row =
      before === undefined
        ? await this.insert(tx, partner, link, { ...set, subject: subject as NonNullable<typeof subject> }, actor)
        : ((await tx.update(landingPlacements).set(set).where(eq(landingPlacements.id, before.id)).returning())[0] as LandingPlacementRow);
    if (variants !== undefined) {
      await tx.delete(landingPlacementVariants).where(eq(landingPlacementVariants.placementId, row.id));
      await tx.insert(landingPlacementVariants).values(variants.rows.map((v) => ({ tenantId: partner.tenantId, placementId: row.id, ...v })));
    }
    await this.deps.audit().record(
      { actor, action: 'partners.placement.save', entity: 'partners.landing_placement', entityId: row.id, before: before ?? null, after: { ...row, variants: variants?.rows ?? found?.variants }, tenantId: partner.tenantId },
      { tx },
    );
    await this.deps.stamp?.(partner.id);
    return row;
  }

  /**
   * Runs the write of a landing link and saves its placement in one transaction. A refused
   * placement takes the link write back too, so no landing link stays without its page.
   */
  async withLink(partner: PartnerRow, write: (tx: Db) => Promise<LinkRow>, input: PlacementInput, actor: Actor): Promise<LinkRow> {
    return this.db.transaction(async (tx) => {
      const link = await write(tx);
      await this.save(partner, link, input, actor, { tx });
      return link;
    });
  }

  private async insert(tx: Db, partner: PartnerRow, link: LinkRow, set: Partial<LandingPlacementRow> & { subject: LandingPlacementRow['subject'] }, actor: Actor): Promise<LandingPlacementRow> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const slug = newSlug();
      const [made] = await tx
        .insert(landingPlacements)
        .values({ ...set, tenantId: partner.tenantId, partnerId: partner.id, linkId: link.id, slug, createdBy: actor.userId })
        .onConflictDoNothing({ target: [landingPlacements.tenantId, landingPlacements.slug] })
        .returning();
      if (made !== undefined) return made;
    }
    throw partnerError(503, 'partners.placement.slug', 'No free slug after 5 tries.');
  }

  /**
   * The variants of a write: 1 to 4 distinct pairs whose weights add up to 100, each a live variant
   * of a landing that the partner may pick, all of one content item.
   */
  async checkVariants(partner: PartnerRow, input: readonly VariantInput[], tx: Db = this.db): Promise<{ rows: VariantInput[]; subject: LandingRow['subject'] }> {
    if (input.length === 0 || input.length > PLACEMENT_VARIANTS_MAX) refuse('variants', `A landing link shows 1 to ${PLACEMENT_VARIANTS_MAX} variants.`);
    const sum = input.reduce((n, v) => n + v.weight, 0);
    if (input.some((v) => !Number.isInteger(v.weight) || v.weight < 1) || sum !== 100) refuse('weights', `The weights add up to ${sum}%, not 100%.`, { sum });
    if (new Set(input.map((v) => `${v.landingId}:${v.variant}`)).size !== input.length) refuse('variant_twice', 'A variant is named twice.');
    const seen = new Map<string, LandingRow>();
    for (const v of input) {
      const row = seen.get(v.landingId) ?? (await this.deps.landings.ofPartner(partner.tenantId, partner.id, v.landingId, tx));
      seen.set(row.id, row);
      if (!liveVariants(this.deps.landings, row).includes(v.variant)) refuse('variant', `The landing has no live variant ${v.variant}.`, { landing: v.landingId, variant: v.variant });
    }
    const subjects = new Set([...seen.values()].map((l) => l.subjectKey));
    if (subjects.size > 1) refuse('subject', 'Every variant of a link shows one item.');
    const first = [...seen.values()][0] as LandingRow;
    return { rows: input.map((v) => ({ landingId: v.landingId, variant: v.variant, weight: v.weight })), subject: first.subject };
  }
}

/** The fields of a write without the ones that the input left out. */
function checkFields(input: PlacementInput): Partial<Pick<LandingPlacementRow, 'door' | 'secondaryDoor' | 'opensIn' | 'offerDelayS' | 'offerHours' | 'language' | 'status'>> {
  if (input.offerDelayS !== undefined && (!Number.isInteger(input.offerDelayS) || input.offerDelayS < 0 || input.offerDelayS > 600)) refuse('offer_delay', 'The offer rises after 0 to 600 seconds.');
  if (input.offerHours != null && (!Number.isInteger(input.offerHours) || input.offerHours < 1 || input.offerHours > 720)) refuse('offer_hours', 'A held offer waits 1 to 720 hours.');
  if (input.language != null && !LOCALE.test(input.language)) refuse('language', 'The language is a locale such as en or pt-BR.');
  const out: ReturnType<typeof checkFields> = {};
  if (input.door !== undefined) out.door = input.door;
  if (input.secondaryDoor !== undefined) out.secondaryDoor = input.secondaryDoor;
  if (input.opensIn !== undefined) out.opensIn = input.opensIn;
  if (input.offerDelayS !== undefined) out.offerDelayS = input.offerDelayS;
  if (input.offerHours !== undefined) out.offerHours = input.offerHours;
  if (input.language !== undefined) out.language = input.language;
  if (input.status !== undefined) out.status = input.status;
  return out;
}
