// The notes side of a transcript: the Python module `chat` writes `chat.transcribed` after its
// job, and the relay gives the event here after the commit.
import type { Db } from '@launchwrighthq/db';
import { PermanentJobError, type EventEnvelope } from '@launchwrighthq/queue';
import type { Transcribed } from '../../../domain/chat/events.mts';
import { type Note, writeNote } from './notes.mts';

/** The title of the note of one transcript. */
export function transcriptTitle(text: string): string {
  return `Transcript: ${text}`;
}

/** Writes the note of one transcript. The relay calls it in the tenant of the event. */
export async function noteTranscript(db: Db, event: EventEnvelope<Transcribed>): Promise<Note> {
  if (event.tenant_id === null) {
    throw new PermanentJobError(`Event ${event.id} chat.transcribed has no tenant, so no note is written.`, { context: { eventId: event.id } });
  }
  return writeNote(db, transcriptTitle(event.payload.text));
}
