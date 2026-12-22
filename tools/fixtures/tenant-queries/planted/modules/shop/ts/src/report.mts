import { notes as demoNotes } from '@launchwrighthq/demo';

export const report = (db) => db.select().from(demoNotes);
