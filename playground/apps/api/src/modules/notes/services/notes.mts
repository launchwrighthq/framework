// The notes service: write and read the notes of one tenant. The endpoints, the QA world seeds and
// the `app.notes_welcome` job write notes through it, never with raw SQL.
import { type Db, scopedQuery, type TenantScope, tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { notes } from '@playground/db/schema/notes';

export interface Note {
  id: string;
  title: string;
}

/** The notes of the tenant of `scope`. */
export async function notesOf(db: Db, scope: TenantScope): Promise<Note[]> {
  const rows = (await scopedQuery(db, notes, scope).select()) as Note[];
  return rows.map((r) => ({ id: r.id, title: r.title }));
}

/** Writes one note in the tenant of `scope` and gives it back. */
export async function writeNote(db: Db, scope: TenantScope, title: string): Promise<Note> {
  const [row] = (await scopedQuery(db, notes, scope).insert({ title })) as Note[];
  if (row === undefined) throw new LaunchwrightError('app.notes.insert', `notes.insert returned no row for tenant ${scope.tenantId}`);
  return { id: row.id, title: row.title };
}

/** Writes one note in the tenant and gives it back. */
export function addNote(db: Db, tenantId: string, title: string): Promise<Note> {
  return writeNote(db, tenantScope(tenantId), title);
}

/** The titles of the notes of the tenant. */
export async function noteTitles(db: Db, tenantId: string): Promise<string[]> {
  return (await notesOf(db, tenantScope(tenantId))).map((n) => n.title);
}
