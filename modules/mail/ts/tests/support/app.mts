// A booted app with `mail` on the fake transport and PGlite with the mail tables.
import { dbProvider } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { type FakeTransport, MAIL, mailProvider, mailTables } from '../../src/index.mts';

export interface MailTestApp {
  app: App;
  fake: FakeTransport;
  close(): Promise<void>;
}

export async function mailTestApp(mail: Record<string, unknown> = {}): Promise<MailTestApp> {
  const db = await snapshotDb({ tables: mailTables });
  const app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), mailProvider],
    config: { db: { driver: 'pglite' }, mail: { default: 'fake', from: 'App <noreply@example.com>', ...mail } },
  });
  await app.boot();
  return { app, fake: app.get(MAIL).driver('fake') as FakeTransport, close: () => app.shutdown() };
}
