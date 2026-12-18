// The notes of the showcase: the rows of the Notes page of the console, written through the
// notes service of the app.
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { addNote } from '../../apps/api/src/modules/notes/index.mts';

const TITLES = ['Release checklist', 'Support macros', 'Pricing questions', 'Onboarding script', 'Weekly metrics', 'Refund policy', 'Holiday schedule', 'Partner terms', 'Launch plan', 'Style guide', 'Incident review', 'Roadmap ideas'];

/** Writes the notes of the default tenant, in the order of `TITLES`. */
export async function seedNotes(app: App): Promise<void> {
  for (const title of TITLES) await addNote(app.get(DB), DEFAULT_TENANT_ID, title);
}
