import { users } from '@launchwrighthq/auth/schema';
import { col, extend } from '@launchwrighthq/db';

/** Columns that the playground adds to `auth_users`. */
export const appUsers = extend(users, { nickname: col.text().nullable() });
