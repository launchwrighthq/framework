// The tags of a partner on its links, integrations and campaigns: one vocabulary for every kind,
// set by name per row, counted per kind and deleted as a whole.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db, WriteOptions } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm';
import { campaigns, integrations, links, type PartnerRow, TAG_KINDS, type TagKind, tagRows, tags } from '../schema.mts';
import { partnerError } from './errors.mts';
import { lockPartner } from './links-rules.mts';

/** The most tags of one partner, the most tags on one row, and the longest name after folding. */
export const TAGS_MAX = 200;
export const TAGS_PER_ROW_MAX = 20;
export const TAG_NAME_MAX = 32;

/** The kinds that a write may tag. */
export const WRITABLE_TAG_KINDS: readonly TagKind[] = ['links', 'integrations', 'campaigns'];

export interface TagRef {
  id: string;
  name: string;
}

export type TagCounts = Record<TagKind, number>;

export interface TagView extends TagRef {
  counts: TagCounts;
}

export interface TagDeps {
  audit: () => AuditLog;
}

/** Trimmed, with each run of inner spaces folded to one. */
export const foldTagName = (raw: string): string => raw.trim().replace(/\s+/g, ' ');

const byKey = tags.nameKey;
const noCounts = (): TagCounts => ({ links: 0, integrations: 0, campaigns: 0 });

/** The folded names, each once whatever its case; the first spelling stays. */
function foldedNames(raw: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const r of raw) {
    const name = foldTagName(r);
    if (name.length === 0 || name.length > TAG_NAME_MAX) throw partnerError(400, 'partners.tag.name', `A tag name has 1 to ${TAG_NAME_MAX} characters.`, { name: r });
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  if (seen.size > TAGS_PER_ROW_MAX) throw partnerError(400, 'partners.tag.row_limit', `A row has ${TAGS_PER_ROW_MAX} tags at most.`, { max: TAGS_PER_ROW_MAX });
  return [...seen.values()];
}

export class TagService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: TagDeps,
  ) {}

  /** Every tag of the partner by name, with the rows of each kind that carry it. */
  async list(partnerId: string): Promise<TagView[]> {
    const [all, counted] = await Promise.all([
      this.db.select({ id: tags.id, name: tags.name }).from(tags).where(eq(tags.partnerId, partnerId)).orderBy(asc(byKey), asc(tags.id)),
      this.db
        .select({ id: tagRows.tagId, kind: tagRows.kind, n: count() })
        .from(tagRows)
        .innerJoin(tags, eq(tags.id, tagRows.tagId))
        .where(eq(tags.partnerId, partnerId))
        .groupBy(tagRows.tagId, tagRows.kind),
    ]);
    return all.map((t) => {
      const counts = noCounts();
      for (const c of counted) if (c.id === t.id) counts[c.kind as TagKind] = c.n;
      return { ...t, counts };
    });
  }

  /** The tags of each row of a kind by row id, by name. A row without a tag is absent. */
  async ofRows(kind: TagKind, rowIds: readonly string[], db: Db = this.db): Promise<Map<string, TagRef[]>> {
    const out = new Map<string, TagRef[]>();
    if (rowIds.length === 0) return out;
    const rows = await db
      .select({ rowId: tagRows.rowId, id: tags.id, name: tags.name })
      .from(tagRows)
      .innerJoin(tags, eq(tags.id, tagRows.tagId))
      .where(and(eq(tagRows.kind, kind), inArray(tagRows.rowId, [...rowIds])))
      .orderBy(asc(byKey), asc(tags.id));
    for (const r of rows) out.set(r.rowId, [...(out.get(r.rowId) ?? []), { id: r.id, name: r.name }]);
    return out;
  }

  /** The ids of the rows of a kind that carry a tag of the partner with this name, for a filter. */
  async rowsNamed(partnerId: string, kind: TagKind, name: string): Promise<string[]> {
    const rows = await this.db
      .select({ rowId: tagRows.rowId })
      .from(tagRows)
      .innerJoin(tags, eq(tags.id, tagRows.tagId))
      .where(and(eq(tags.partnerId, partnerId), eq(tagRows.kind, kind), eq(byKey, foldTagName(name).toLowerCase())));
    return rows.map((r) => r.rowId);
  }

  /** Adds one tag on no row. A name that the partner holds gives that tag. */
  async create(partner: PartnerRow, name: string, actor: Actor): Promise<TagRef> {
    const wanted = foldedNames([name]);
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const [tag] = await this.ensure(tx, partner, wanted);
      if (tag === undefined) throw partnerError(404, 'partners.tag.unknown', `No tag ${name}.`);
      await this.audit(tx, actor, partner, 'partners.tag.create', null, { tagId: tag.id, name: tag.name });
      return tag;
    });
  }

  /**
   * Sets the tags of one row to `names`, under the lock of the partner, so two writes cannot both
   * pass the cap. A name that the partner lacks makes the tag. Pass `tx` to write with the row.
   */
  async setRow(partner: PartnerRow, kind: TagKind, rowId: string, names: readonly string[], actor: Actor, opts: WriteOptions = {}): Promise<TagRef[]> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.setRow(partner, kind, rowId, names, actor, { tx }));
    const tx = opts.tx;
    if (!WRITABLE_TAG_KINDS.includes(kind)) throw partnerError(400, 'partners.tag.kind', `Rows of kind ${kind} take no tags in this release.`, { kind });
    const wanted = foldedNames(names);
    await lockPartner(tx, partner.id);
    if (!(await this.owns(tx, partner.id, kind, rowId))) throw partnerError(404, 'partners.tag.row', `No ${kind} row ${rowId} of the partner.`, { kind, rowId });
    const refs = wanted.length > 0 ? await this.ensure(tx, partner, wanted) : [];
    await tx.delete(tagRows).where(and(eq(tagRows.kind, kind), eq(tagRows.rowId, rowId)));
    if (refs.length > 0) await tx.insert(tagRows).values(refs.map((t) => ({ tenantId: partner.tenantId, tagId: t.id, kind, rowId })));
    await this.audit(tx, actor, partner, 'partners.tag.set', null, { kind, rowId, names: refs.map((t) => t.name) });
    return refs;
  }

  /**
   * Deletes a tag from every row of every kind. `writable` names the kinds that the caller may
   * write; a tag on another kind is refused with 409 `partners.tag.in_use` and those kinds.
   */
  async remove(partner: PartnerRow, tagId: string, writable: ReadonlySet<TagKind>, actor: Actor): Promise<TagCounts> {
    return this.db.transaction(async (tx) => {
      const [tag] = await tx.select().from(tags).where(and(eq(tags.partnerId, partner.id), eq(tags.id, tagId))).for('update');
      if (tag === undefined) throw partnerError(404, 'partners.tag.unknown', `No tag ${tagId}.`, { tagId });
      const removed = noCounts();
      const counted = await tx.select({ kind: tagRows.kind, n: count() }).from(tagRows).where(eq(tagRows.tagId, tagId)).groupBy(tagRows.kind);
      for (const c of counted) removed[c.kind as TagKind] = c.n;
      const blocked = TAG_KINDS.filter((k) => removed[k] > 0 && !writable.has(k));
      if (blocked.length > 0) throw partnerError(409, 'partners.tag.in_use', `The tag is on ${blocked.join(', ')} that you cannot change.`, { kinds: blocked });
      await tx.delete(tagRows).where(eq(tagRows.tagId, tagId));
      await tx.delete(tags).where(eq(tags.id, tagId));
      await this.audit(tx, actor, partner, 'partners.tag.delete', { tagId, name: tag.name, removed }, null);
      return removed;
    });
  }

  /** Deletes the tag rows of one row, such as a removed integration. */
  async clearRow(tx: Db, kind: TagKind, rowId: string): Promise<void> {
    await tx.delete(tagRows).where(and(eq(tagRows.kind, kind), eq(tagRows.rowId, rowId)));
  }

  /** The tags of the partner named `wanted`, made when missing; past `TAGS_MAX` refused. The caller holds the lock of the partner. */
  private async ensure(tx: Db, partner: PartnerRow, wanted: readonly string[]): Promise<TagRef[]> {
    const made = await tx
      .insert(tags)
      .values(wanted.map((name) => ({ tenantId: partner.tenantId, partnerId: partner.id, name, nameKey: name.toLowerCase() })))
      .onConflictDoNothing()
      .returning({ id: tags.id });
    if (made.length > 0) {
      const [held] = await tx.select({ n: count() }).from(tags).where(eq(tags.partnerId, partner.id));
      if ((held?.n ?? 0) > TAGS_MAX) throw partnerError(409, 'partners.tag.limit', `A partner has ${TAGS_MAX} tags at most.`, { max: TAGS_MAX });
    }
    return tx
      .select({ id: tags.id, name: tags.name })
      .from(tags)
      .where(and(eq(tags.partnerId, partner.id), inArray(byKey, wanted.map((n) => n.toLowerCase()))))
      .orderBy(asc(byKey), asc(tags.id));
  }

  /** True when the row of the kind belongs to the partner, archived or not; a removed integration is not. */
  private async owns(tx: Db, partnerId: string, kind: TagKind, rowId: string): Promise<boolean> {
    if (kind === 'links') {
      const [row] = await tx.select({ id: links.id }).from(links).where(and(eq(links.partnerId, partnerId), eq(links.id, rowId)));
      return row !== undefined;
    }
    if (kind === 'campaigns') {
      const [row] = await tx.select({ id: campaigns.id }).from(campaigns).where(and(eq(campaigns.partnerId, partnerId), eq(campaigns.id, rowId)));
      return row !== undefined;
    }
    const [row] = await tx
      .select({ id: integrations.id })
      .from(integrations)
      .where(and(eq(integrations.partnerId, partnerId), eq(integrations.id, rowId), isNull(integrations.removedAt)));
    return row !== undefined;
  }

  private async audit(tx: Db, actor: Actor, partner: PartnerRow, action: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.partner', entityId: partner.id, before, after, tenantId: partner.tenantId }, { tx });
  }
}
