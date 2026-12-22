// The notes service: write and read the notes of the ambient tenant. The endpoints, the QA world
// seeds and the `app.notes_welcome` job write notes through it, never with raw SQL.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { notes } from '@playground/db/schema/notes';

export interface Note {
  id: string;
  title: string;
}

const NOTE = { id: notes.id, title: notes.title };

/** The notes of the tenant. */
export async function notesOf(db: Db): Promise<Note[]> {
  return db.select(NOTE).from(notes);
}

/** Writes one note and gives it back. */
export async function writeNote(db: Db, title: string): Promise<Note> {
  const [row] = await db.insert(notes).values({ title }).returning(NOTE);
  if (row === undefined) throw new LaunchwrightError('app.notes.insert', 'notes.insert returned no row');
  return row;
}

/** The titles of the notes of the tenant. */
export async function noteTitles(db: Db): Promise<string[]> {
  return (await notesOf(db)).map((n) => n.title);
}
