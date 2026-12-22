// The isolation check of a project: two tenants with equal unique values, and the proof that tenant A
// reads and changes no row of tenant B, in the tables and through the GET routes.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { type AnyLwTable, asTenant, DB, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type App, CLOCK, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { domains, type TenantRow } from '../schema.mts';
import { TENANT_RESOLUTION, TENANTS } from '../tokens.mts';
import { type CallHeaders, getPaths, hasParams, type IsolationCall, type IsolationRoutes, RouteProbe, type Secrets, serverOf } from './isolation-routes.mts';
import { idsOf, IsolationRows, type IsolationValues, labelOf, plainValues, type Row, type SeededRow, SHARED_TEXT } from './isolation-rows.mts';

export interface TenantIsolationOptions {
  /** A booted app with the tenancy provider, on a test database. The rows of the check stay in it. */
  app: App;
  /** The tables of the project, usually `registeredTables()`. The check takes each one with `tenant: true`. */
  tables: readonly AnyLwTable[];
  /** The route tables that the project gives to `buildHonoApp`. */
  routes?: readonly IsolationRoutes[];
  /** The request headers of a user of `tenant`, such as a session cookie. Without it, each request is anonymous. */
  headers?: (tenant: TenantRow) => Promise<CallHeaders> | CallHeaders;
  /** Column values for a table with a check constraint, or with a type that the check does not know. */
  values?: IsolationValues;
}

/** What the check did, so that a test can assert that it reached a table and a route. */
export interface TenantIsolationResult {
  /** `<module>.<key>` of each checked table. */
  tables: string[];
  calls: IsolationCall[];
}

interface Pair {
  a: TenantRow;
  b: TenantRow;
  /** The origin of tenant A. */
  origin: string;
}

const ACTOR: Actor = { userId: 'tenant-isolation', tenantId: DEFAULT_TENANT_ID, via: 'system' };

/** Two new tenants, and a verified domain for tenant A. */
async function makePair(app: App): Promise<Pair> {
  const run = randomUUID().slice(0, 8);
  const a = await app.get(TENANTS).create(ACTOR, { slug: `isolation-a-${run}`, name: 'Isolation A' });
  const b = await app.get(TENANTS).create(ACTOR, { slug: `isolation-b-${run}`, name: 'Isolation B' });
  const hostname = `a-${run}.isolation.test`;
  await app.get(DB).insert(domains).values({ tenantId: a.id, hostname, verificationToken: run, state: 'verified', verifiedAt: app.get(CLOCK).date() });
  return { a, b, origin: `https://${hostname}` };
}

function rowsOf(db: Db, t: AnyLwTable, tenant: TenantRow): Promise<Row[]> {
  return asTenant(tenant.id, async () => (await db.select().from(t)) as Row[]);
}

const isForeign = (pair: Pair) => (row: Row) => row['tenantId'] !== pair.a.id;

async function readLeaks(db: Db, own: SeededRow[], pair: Pair): Promise<string[]> {
  const leaks: string[] = [];
  for (const { table } of own) {
    const rows = await rowsOf(db, table, pair.a);
    if (rows.length === 0) leaks.push(`the read of ${labelOf(table)} as tenant A does not give the row of tenant A`);
    if (rows.some(isForeign(pair))) leaks.push(`the read of ${labelOf(table)} as tenant A gives a row of another tenant`);
  }
  return leaks;
}

/** Runs `change` as tenant A with no condition of its own, and compares the rows of tenant B before and after. */
async function changeLeaks(db: Db, t: AnyLwTable, pair: Pair, what: string, change: () => PromiseLike<unknown>): Promise<string[]> {
  const before = await rowsOf(db, t, pair.b);
  const reached = (await asTenant(pair.a.id, change)) as Row[];
  const leaks: string[] = [];
  if (reached.some(isForeign(pair))) leaks.push(`the ${what} of ${labelOf(t)} as tenant A reaches a row of another tenant`);
  if (!isDeepStrictEqual(await rowsOf(db, t, pair.b), before)) leaks.push(`the ${what} of ${labelOf(t)} as tenant A changes the row of tenant B`);
  return leaks;
}

/** The updates, then the deletes, a child row before its parent. */
async function writeLeaks(db: Db, own: SeededRow[], pair: Pair): Promise<string[]> {
  const leaks: string[] = [];
  for (const { table, row } of own) {
    const set = plainValues(table, row);
    if (Object.keys(set).length > 0) leaks.push(...(await changeLeaks(db, table, pair, 'update', () => db.update(table).set(set).returning())));
  }
  for (const { table } of own.toReversed()) leaks.push(...(await changeLeaks(db, table, pair, 'delete', () => db.delete(table).returning())));
  return leaks;
}

/** Throws when the host of tenant A does not name tenant A: each route would then answer 404 and prove nothing. */
async function checkHost(app: App, pair: Pair): Promise<void> {
  const found = await app.get(TENANT_RESOLUTION).resolve({ req: new Request(pair.origin), trusted: false });
  if (found.kind === 'found' && found.tenant.id === pair.a.id) return;
  throw new LaunchwrightError(
    'tenancy.isolation.host',
    `The verified domain ${pair.origin} does not name its tenant. The route check needs the resolver "host" with customDomains, before "single", in config tenancy.resolve.order.`,
    { context: { origin: pair.origin } },
  );
}

/** The ids and the marker texts of the rows of tenant B, each with its table. */
function secretsOf(rows: IsolationRows, tenant: TenantRow): { ids: string[]; secrets: Secrets } {
  const ids = rows.seeded.filter((s) => s.tenant.id === tenant.id).flatMap(({ table, row }) => idsOf(table, row).map((id): [string, string] => [id, labelOf(table)]));
  const tables = new Set(rows.tenantTables().map(labelOf));
  const texts = [...rows.markers].filter(([, m]) => m.tenantId === tenant.id && tables.has(m.table)).map(([text, m]): [string, string] => [text, m.table]);
  return { ids: ids.map(([id]) => id), secrets: new Map([...ids, ...texts]) };
}

async function routeLeaks(opts: TenantIsolationOptions, rows: IsolationRows, pair: Pair): Promise<{ leaks: string[]; calls: IsolationCall[] }> {
  if (opts.routes === undefined) return { leaks: [], calls: [] };
  await checkHost(opts.app, pair);
  const server = await serverOf(opts.app, opts.routes);
  const { ids, secrets } = secretsOf(rows, pair.b);
  const probe = new RouteProbe(server, pair.origin, (await opts.headers?.(pair.a)) ?? {}, secrets);
  const leaks: string[] = [];
  for (const route of getPaths(server)) {
    const tables = new Set<string>();
    for (const param of hasParams(route) ? [...ids, SHARED_TEXT] : ['']) for (const table of await probe.leaksOf(route, param)) tables.add(table);
    for (const table of tables) leaks.push(`GET ${route} as tenant A gives the row of tenant B in ${table}`);
  }
  return { leaks, calls: probe.calls };
}

/**
 * Proves that the tenants of a project stay apart. It makes tenants A and B, and gives each one a
 * row in every table with `tenant: true`, with equal values in the unique keys. As tenant A, it
 * reads each table, calls each GET route on the host of A with the ids of B in the path, then
 * updates and deletes every row that it reaches. Throws `tenancy.isolation.leak` with one line per
 * leak, and `tenancy.isolation.key` for a unique key that two tenants cannot share.
 */
export async function tenantIsolation(opts: TenantIsolationOptions): Promise<TenantIsolationResult> {
  const db = opts.app.get(DB);
  const rows = new IsolationRows(db, opts.tables, opts.values ?? {});
  const tables = rows.tenantTables();
  if (tables.length === 0) {
    throw new LaunchwrightError('tenancy.isolation.empty', 'tenantIsolation got no table with tenant: true. Import the schema files of the project before the call of registeredTables().');
  }
  const pair = await makePair(opts.app);
  for (const tenant of [pair.a, pair.b]) for (const t of tables) await rows.rowOf(t, tenant);
  const own = rows.seeded.filter((s) => s.tenant.id === pair.a.id);
  const inTables = await readLeaks(db, own, pair);
  const { leaks: inRoutes, calls } = await routeLeaks(opts, rows, pair);
  const leaks = [...inTables, ...inRoutes, ...(await writeLeaks(db, own, pair))];
  if (leaks.length > 0) throw new LaunchwrightError('tenancy.isolation.leak', `The tenants do not stay apart:\n${leaks.map((l) => `- ${l}`).join('\n')}`, { context: { leaks } });
  return { tables: tables.map(labelOf), calls };
}
