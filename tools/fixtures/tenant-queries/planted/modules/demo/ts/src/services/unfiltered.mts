import { and, eq, inArray, sql } from 'drizzle-orm';
import { notes, pages } from '../schema.mts';

export async function readsById(db, id) {
  return db.select({ tenantId: notes.tenantId }).from(notes).where(eq(notes.id, id));
}

export class Notes {
  async rename(tenantId, id, title) {
    const row = await this.get(tenantId, id);
    await this.db.update(notes).set({ title }).where(eq(notes.id, row.id));
    await this.db.update(notes).set({ title, tenantId }).where(eq(notes.id, row.id));
  }

  async drop(ids) {
    const conditions = [inArray(notes.id, ids)];
    conditions.push(eq(notes.title, ''));
    await this.db.delete(notes).where(and(...conditions));
  }

  all = () => this.db.$count(notes);

  get(tenantId, id) {
    return this.db.select().from(notes).where(and(eq(notes.tenantId, tenantId), eq(notes.id, id)));
  }
}

export const joined = (db) => {
  const n = notes;
  return db.select().from(n).innerJoin(pages, eq(pages.noteId, n.id));
};

export const grouped = (db) => db.execute(sql`select tenant_id, count(*) from ${notes} where title = '' group by tenant_id`);
