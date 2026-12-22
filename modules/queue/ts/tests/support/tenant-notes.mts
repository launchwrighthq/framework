// A tenant table for the tests of the tenant of a job: each handler run writes one note.
import { col, table } from '@launchwrighthq/db';

export const A = '0190f0f0-0000-7000-8000-00000000000a';
export const B = '0190f0f0-0000-7000-8000-00000000000b';

export const notes = table('queue_test', 'notes', { id: col.id(), text: col.text(), pid: col.integer() }, { tenant: true });

/** The kind that `ts-tenant-worker.mts` handles. */
export const NOTE_KIND = 'queue_test.note';
