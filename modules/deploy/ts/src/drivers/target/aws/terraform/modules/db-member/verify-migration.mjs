// Self-contained migration verifier: raw `pg` and no other import, because the task that runs it
// has only this file. It snapshots count(*) of each table and last_value of each sequence from the
// OLD and NEW DATABASE_URLs, and refuses any drift.
import pg from 'pg';

// Pure, unit-tested: given two snapshots, return a list of human-readable differences.
export function diffSnapshots(oldSnap, newSnap) {
  const diffs = [];
  for (const [t, n] of Object.entries(oldSnap.tables)) {
    const m = newSnap.tables[t];
    if (m === undefined) diffs.push(`table ${t}: old=${n} new=absent`);
    else if (m !== n) diffs.push(`table ${t}: old=${n} new=${m}`);
  }
  for (const [s, v] of Object.entries(oldSnap.sequences)) {
    const m = newSnap.sequences[s];
    if (m === undefined) diffs.push(`sequence ${s}: old=${v} new=absent`);
    else if (m < v) diffs.push(`sequence ${s}: old=${v} new=${m}`); // new must be >= old
  }
  return diffs;
}

// Keep these connection options as they are - do not "harden" them: RDS's CA isn't in Node's trust store and newer pg treats sslmode=require as
// verify-full ("self-signed certificate in certificate chain"), so the established convention
// is to STRIP sslmode from the URL and pass explicit ssl. Diverging here just breaks the connect.
function pgConnOpts(url) {
  const opts = { connectionString: url };
  if (!URL.canParse(url)) return opts; // not a URL: pass it through as given
  const u = new URL(url);
  const sm = u.searchParams.get('sslmode');
  if (sm && sm !== 'disable') { u.searchParams.delete('sslmode'); opts.connectionString = u.toString(); opts.ssl = { rejectUnauthorized: false }; }
  return opts;
}

async function snapshot(url) {
  const client = new pg.Client(pgConnOpts(url));
  await client.connect();
  try {
    const tblRows = (await client.query(
      `select table_name from information_schema.tables
       where table_schema='public' and table_type='BASE TABLE' order by table_name`)).rows;
    const tables = {};
    for (const { table_name } of tblRows) {
      const { rows } = await client.query(`select count(*)::bigint n from "${table_name}"`);
      tables[table_name] = Number(rows[0].n);
    }
    const seqRows = (await client.query(
      `select sequence_name from information_schema.sequences where sequence_schema='public'`)).rows;
    const sequences = {};
    for (const { sequence_name } of seqRows) {
      const { rows } = await client.query(`select last_value from "${sequence_name}"`);
      sequences[sequence_name] = Number(rows[0].last_value);
    }
    return { tables, sequences };
  } finally { await client.end(); }
}

// Only run the DB path when invoked directly (so the test can import diffSnapshots cleanly).
if (process.argv[1] && process.argv[1].endsWith('verify-migration.mjs')) {
  const oldUrl = process.env.OLD_DATABASE_URL, newUrl = process.env.NEW_DATABASE_URL;
  if (!oldUrl || !newUrl) { console.error('OLD_DATABASE_URL and NEW_DATABASE_URL required'); process.exit(2); }
  const [oldSnap, newSnap] = await Promise.all([snapshot(oldUrl), snapshot(newUrl)]);
  const diffs = diffSnapshots(oldSnap, newSnap);
  const tableCount = Object.keys(oldSnap.tables).length;
  if (diffs.length) { console.error(`VERIFY FAILED (${diffs.length} diffs):\n  ${diffs.join('\n  ')}`); process.exit(1); }
  console.log(`VERIFY OK - ${tableCount} tables and ${Object.keys(oldSnap.sequences).length} sequences match.`);
}
