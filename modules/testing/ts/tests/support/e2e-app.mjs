// A minimal app server for the e2e globalSetup test. It answers every request with its port, the
// database name of DATABASE_URL and the visits row count of that database.
import { createServer } from 'node:http';
import pg from 'pg';

const port = Number(process.env.PORT);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const server = createServer(async (req, res) => {
  await client.query('insert into visits (path) values ($1)', [req.url]);
  const { rows } = await client.query('select count(*)::int as n from visits');
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ port, database: new URL(process.env.DATABASE_URL).pathname.slice(1), visits: rows[0].n }));
});
server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => {
  server.close();
  void client.end();
});
