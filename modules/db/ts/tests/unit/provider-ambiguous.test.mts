// A file of its own: `table()` registers each table in the process, so the pair below fails every
// boot of this file.
import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { col, dbProvider, table } from '../../src/index.mts';

table('app', 'telegram_users', { id: col.id() });
table('telegram', 'users', { id: col.id() });

describe('dbProvider', () => {
  it.each([
    ['no map', {}],
    ['a map that renames one of them', { telegram: { users: 'telegram_module_users' } }],
  ])('fails at boot on two tables with one default name under %s', async (_, tables) => {
    const app = createApp({ providers: [dbProvider], config: { db: { driver: 'pglite', tables } } });
    const error = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({
      code: 'db.table.ambiguous',
      message: 'Boot failed in module "db": Tables app.telegram_users and telegram.users share the default name telegram_users. Rename the key of one table.',
      context: { module: 'db', key: 'db.tables', name: 'telegram_users', tables: ['app.telegram_users', 'telegram.users'] },
    });
  });
});
