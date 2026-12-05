// Columns that the project adds to a framework table.
import { col, extend } from '../../../../src/index.mts';
import { users } from '../../auth-schema.mts';

export const appUsers = extend(users, {
  proUntil: col.timestamp().nullable(),
  credits: col.integer().default(0),
});
