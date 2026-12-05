// A child process for the advisory lock test: builds one template database and prints "build"
// each time its build function runs. Arguments: the server URL, the schema hash, the checkout path.
import { sql } from 'drizzle-orm';
import { createDb } from '../../src/services/client.mts';
import { templateDatabase } from '../../src/testing/template.mts';

const [url, schema, checkout] = process.argv.slice(2);
await templateDatabase(url!, schema!, {
  checkout: checkout!,
  build: async (templateUrl) => {
    process.stdout.write('build\n');
    const db = await createDb({ driver: 'pg', url: templateUrl });
    // Hold the lock long enough that the second process must wait for it.
    await db.execute(sql`select pg_sleep(0.5)`);
    await db.execute(sql`create table "built" ("id" serial primary key)`);
    await db.close();
  },
});
process.stdout.write('done\n');
