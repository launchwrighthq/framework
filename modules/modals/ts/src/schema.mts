// The table of `modals` : one row per modal show, keyed by the show id
// that the client makes. The raise opens the row and the close fills it, in either order.
import { users, visitors } from '@launchwrighthq/auth/schema';
import { col, table } from '@launchwrighthq/db';
import { boolean, index, uuid } from 'drizzle-orm/pg-core';

export const modalsEvents = table(
  'modals',
  'events',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    showId: uuid().notNull().unique(),
    /** The user who saw the modal. NULL for a visitor. Exactly one of `userId` and `visitorId` is set. */
    userId: col.ref(() => users.id, { onDelete: 'cascade' }).nullable(),
    /** The `auth_visitors` row of a person before sign-in. Sign-in moves the row to the user. */
    visitorId: col.ref(() => visitors.id, { onDelete: 'cascade' }).nullable(),
    modal: col.text(),
    /** The A/B test that chose the face of the modal. */
    abtest: col.text().nullable(),
    /** The group in `abtest`, kept only when its proof checked out. */
    variant: col.text().nullable(),
    /** A free reference of the product, for example the item that the modal showed. */
    subjectRef: col.text().nullable(),
    face: col.text().nullable(),
    /** `primary`, `secondary`, `close`, `left` or `replaced`. NULL: open, or gone with its component. */
    outcome: col.text().nullable(),
    /** `web`, `telegram`, `pwa` or `native`. */
    surface: col.text(),
    /** True once the `shown` event arrived. A `closed` event that came first opens the row with false. */
    shownSeen: boolean().notNull().default(false),
    shownAt: col.timestamp(),
    closedAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.modal, t.shownAt), index().on(t.tenantId, t.abtest, t.shownAt), index().on(t.userId, t.shownAt), index().on(t.visitorId), index().on(t.shownAt)],
);

export const modalsTables = [modalsEvents];
