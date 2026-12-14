// The saved drafts of a partner: the composer loads one into a new broadcast. The name is unique per
// partner in any case.
import type { Db } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import { and, asc, eq } from 'drizzle-orm';
import { type BroadcastDraft, partnerBroadcastTemplates, type PartnerBroadcastTemplateRow, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';

/** The templates of a partner at most. */
export const BROADCAST_TEMPLATES_MAX = 50;

const keyOf = (name: string): string => name.trim().toLowerCase();

/** The broadcast templates of each partner (token `PARTNER_BROADCAST_TEMPLATES`). */
export class BroadcastTemplates {
  constructor(private readonly db: Db) {}

  list(partner: Pick<PartnerRow, 'id'>): Promise<PartnerBroadcastTemplateRow[]> {
    return this.db.select().from(partnerBroadcastTemplates).where(eq(partnerBroadcastTemplates.partnerId, partner.id)).orderBy(asc(partnerBroadcastTemplates.nameKey));
  }

  /**
   * Saves a checked draft under a name. A name that the partner uses gives 409
   * `partners.broadcast.template_exists`; more than `BROADCAST_TEMPLATES_MAX` gives 409
   * `partners.broadcast.templates_max`.
   */
  async save(partner: PartnerRow, name: string, draft: BroadcastDraft, actor: Actor): Promise<PartnerBroadcastTemplateRow> {
    if ((await this.list(partner)).length >= BROADCAST_TEMPLATES_MAX) throw partnerError(409, 'partners.broadcast.templates_max', `A partner keeps ${BROADCAST_TEMPLATES_MAX} templates at most.`);
    const [row] = await this.db
      .insert(partnerBroadcastTemplates)
      .values({ tenantId: partner.tenantId, partnerId: partner.id, name: name.trim(), nameKey: keyOf(name), draft, createdBy: actor.userId })
      .onConflictDoNothing()
      .returning();
    if (row === undefined) throw partnerError(409, 'partners.broadcast.template_exists', `The partner has a template named "${name}" already.`, { name });
    return row;
  }

  /** Deletes a template of the partner. 404 `partners.broadcast.template_unknown` for another partner. */
  async remove(partner: Pick<PartnerRow, 'id'>, id: string): Promise<void> {
    const gone = await this.db
      .delete(partnerBroadcastTemplates)
      .where(and(eq(partnerBroadcastTemplates.id, id), eq(partnerBroadcastTemplates.partnerId, partner.id)))
      .returning({ id: partnerBroadcastTemplates.id });
    if (gone.length === 0) throw partnerError(404, 'partners.broadcast.template_unknown', `No template ${id}.`, { id });
  }
}
