import { scopedQuery, tenantScope } from '@launchwrighthq/db';
import { and, eq, exists, inArray, sql } from 'drizzle-orm';
import { locked, notes, pages, words } from '../schema.mts';

const ofTenant = (tenantId) => eq(notes.tenantId, tenantId);

export async function filtered(db, tenantId, id) {
  const conditions = [eq(notes.id, id)];
  conditions.push(eq(notes.tenantId, tenantId));
  await db.select().from(notes).where(and(...conditions));
  await db.delete(notes).where(ofTenant(tenantId));
  await db.$count(notes, tenantScope(tenantId).of(notes));
  await db.select().from(pages).innerJoin(notes, and(eq(pages.noteId, notes.id), eq(notes.tenantId, tenantId)));
  await db.select().from(notes).where(scopedQuery(db, notes, tenantScope(tenantId)).where(eq(notes.id, id)));
  await db.update(pages).set({ noteId: null }).where(inArray(pages.noteId, db.select({ id: notes.id }).from(notes).where(ofTenant(tenantId))));
  await db.select().from(notes).where(and(ofTenant(tenantId), exists(db.select().from(pages).where(eq(pages.noteId, notes.id)))));
  await db.execute(sql`select count(*) from ${notes} where ${notes.tenantId} = ${tenantId}`);
}

export async function otherTables(db, id) {
  await db.select().from(words).where(eq(words.id, id));
  await db.select().from(locked).where(eq(locked.id, id));
}
