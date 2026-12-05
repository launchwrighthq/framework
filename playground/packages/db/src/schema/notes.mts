import { col, table } from '@launchwrighthq/db';

/** Product table `notes` (module `app`): one short note per row, scoped to a tenant. */
export const notes = table('app', 'notes', {
  id: col.id(),
  tenantId: col.tenantId(),
  title: col.text(),
  createdAt: col.createdAt(),
});
