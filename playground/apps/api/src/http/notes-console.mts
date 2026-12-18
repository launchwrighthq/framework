// The console endpoints of the notes under `/v1/console/notes`. The console client reaches only
// `/v1/console`, so the Notes page of the console reads and writes the notes here.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { createNote, listNotes } from './notes.mts';

/** `GET /notes` (`notes.read`) and `POST /notes` (`notes.write`, body `{ title }`). */
export const notesConsole: ConsoleExtension = {
  module: 'notes',
  endpoints(a) {
    a.get('/notes', listNotes, { id: 'console.notes.list' });
    a.post('/notes', createNote, { id: 'console.notes.create' });
  },
};
