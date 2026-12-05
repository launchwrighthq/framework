import { sql } from 'drizzle-orm';
import type { Db } from '../../src/index.mts';
import { runChild } from '../../src/services/child.mts';

/** The major version in the output of `pg_dump --version`, such as `pg_dump (PostgreSQL) 17.2`. */
function pgDumpMajor(versionText: string): number | undefined {
  const found = /\(PostgreSQL\)\s+(\d+)/.exec(versionText);
  return found ? Number(found[1]) : undefined;
}

async function hostMajor(): Promise<number | undefined> {
  try {
    return pgDumpMajor(await runChild('pg_dump', ['--version'], { code: 'test.pg-dump' }));
  } catch (cause) {
    if ((cause as { cause?: { code?: string } }).cause?.code === 'ENOENT') return undefined;
    throw cause;
  }
}

/**
 * The pg_dump for the test server of `db`. The host pg_dump when its major version is at least
 * the server's, else the one in the `postgres:<major>` image through Docker on the host network.
 */
export async function pgDumpProgram(db: Db): Promise<string> {
  const result = (await db.execute(sql`select current_setting('server_version_num')::int / 10000 as major`)) as unknown as { rows: Array<{ major: number }> };
  const major = result.rows[0]?.major;
  if (major === undefined) throw new Error('the test server gave no server_version_num');
  const host = await hostMajor();
  if (host !== undefined && host >= major) return 'pg_dump';
  return `docker run --rm --network host -e PGPASSWORD postgres:${major} pg_dump`;
}
