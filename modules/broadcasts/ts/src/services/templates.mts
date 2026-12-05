// Saved templates. A template holds channels and words that the composer
// copies into a new campaign. The name is unique per tenant, case folded.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { and, asc, eq } from 'drizzle-orm';
import { type TemplateRow, templates } from '../schema.mts';
import type { Words } from './words.mts';

export interface TemplateInput {
  name: string;
  channels: string[];
  words: Words;
  createdBy?: string | null;
}

const keyOf = (name: string): string => name.trim().toLowerCase();

/** The templates of each tenant (token `BROADCAST_TEMPLATES`). */
export class Templates {
  constructor(private readonly db: () => Db) {}

  async list(tenantId: string): Promise<TemplateRow[]> {
    return this.db().select().from(templates).where(eq(templates.tenantId, tenantId)).orderBy(asc(templates.nameKey));
  }

  async get(tenantId: string, id: string): Promise<TemplateRow> {
    const [row] = await this.db()
      .select()
      .from(templates)
      .where(and(eq(templates.tenantId, tenantId), eq(templates.id, id)));
    if (!row) throw new HttpError(404, 'broadcasts.template.unknown', `No template has id ${id}.`, { context: { id } });
    return row;
  }

  /** Saves a new template. A name that the tenant uses (any case) throws `broadcasts.template.exists`. */
  async create(tenantId: string, input: TemplateInput, opts: WriteOptions = {}): Promise<TemplateRow> {
    if (opts.tx) return withTx(this, opts.tx).create(tenantId, input);
    const [row] = await this.db()
      .insert(templates)
      .values({ tenantId, name: input.name.trim(), nameKey: keyOf(input.name), channels: input.channels, words: input.words, createdBy: input.createdBy ?? null })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new HttpError(409, 'broadcasts.template.exists', `The tenant has a template named "${input.name}" already.`, { context: { name: input.name } });
    return row;
  }

  /** Changes a template. Throws `broadcasts.template.unknown` and `broadcasts.template.exists`. */
  async update(tenantId: string, id: string, patch: Partial<Omit<TemplateInput, 'createdBy'>>, opts: WriteOptions = {}): Promise<TemplateRow> {
    if (opts.tx) return withTx(this, opts.tx).update(tenantId, id, patch);
    await this.get(tenantId, id);
    if (patch.name !== undefined) {
      const [taken] = await this.db()
        .select({ id: templates.id })
        .from(templates)
        .where(and(eq(templates.tenantId, tenantId), eq(templates.nameKey, keyOf(patch.name))));
      if (taken !== undefined && taken.id !== id) throw new HttpError(409, 'broadcasts.template.exists', `The tenant has a template named "${patch.name}" already.`, { context: { name: patch.name } });
    }
    const [row] = await this.db()
      .update(templates)
      .set({
        ...(patch.name !== undefined ? { name: patch.name.trim(), nameKey: keyOf(patch.name) } : {}),
        ...(patch.channels !== undefined ? { channels: patch.channels } : {}),
        ...(patch.words !== undefined ? { words: patch.words } : {}),
      })
      .where(and(eq(templates.tenantId, tenantId), eq(templates.id, id)))
      .returning();
    return row as TemplateRow;
  }

  async remove(tenantId: string, id: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).remove(tenantId, id);
    await this.get(tenantId, id);
    await this.db()
      .delete(templates)
      .where(and(eq(templates.tenantId, tenantId), eq(templates.id, id)));
  }
}
