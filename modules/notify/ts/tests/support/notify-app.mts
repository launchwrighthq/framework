// An app with notify on PGlite and the postgres queue, its tables made, and the given types and
// telegram channel registered.
import { DB, type Db, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { PERMISSIONS, type PermissionSet, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { type AnyNotification, NOTIFY, type NotifyService, notifyProvider, RECIPIENTS, type RecipientResolver } from '../../src/index.mts';
import { createNotifyTables, FakeChannel } from '../../src/testing/index.mts';

export interface NotifyApp {
  app: App;
  db: Db;
  notify: NotifyService;
  tg: FakeChannel;
}

export interface NotifyAppOptions {
  types: AnyNotification[];
  resolver: RecipientResolver;
  /** Config section `notify`. Digests stay off. */
  notify?: Record<string, unknown>;
  /** The permission leaves that the types name. */
  permissions?: PermissionSet[];
}

/** Boots the app. The caller shuts it down. */
export async function notifyApp(opts: NotifyAppOptions): Promise<NotifyApp> {
  const tg = new FakeChannel({}, 'telegram');
  const app = createApp({
    providers: [
      dbProvider,
      queueProvider,
      rbacProvider,
      notifyProvider,
      provider({
        name: 'shop',
        requires: ['notify'],
        register(a) {
          for (const set of opts.permissions ?? []) a.get(PERMISSIONS).register(set);
          a.get(NOTIFY).channels.extend('telegram', () => tg);
          a.get(NOTIFY).register(...opts.types);
          a.singleton(RECIPIENTS, () => opts.resolver);
        },
      }),
    ],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      notify: { digest: { enabled: false }, ...opts.notify },
    },
  });
  await app.boot();
  const db = app.get(DB);
  await createQueueTables(db);
  await createTables(db, [roles, rolePermissions, userRoles]);
  await createNotifyTables(db);
  return { app, db, notify: app.get(NOTIFY), tg };
}
