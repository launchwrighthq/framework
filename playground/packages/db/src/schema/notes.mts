import { col, table } from '@launchwrighthq/db';

/** Product table `notes` (module `app`): one short note per row, of one tenant. */
export const notes = table(
  'app',
  'notes',
  {
    id: col.id(),
    title: col.text(),
    createdAt: col.createdAt(),
  },
  { tenant: true },
);
