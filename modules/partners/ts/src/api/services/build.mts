// The partner API from its catalogue: one `endpoint()` of `api` per entry, mounted under
// `/v1/partner` behind the door, and the proxy tools of the operator under
// `/v1/console/partner-api/:slug`. `buildCatalogue` of `api` reads the first table, so each entry
// is also an MCP tool, a docs section and an OpenAPI operation.
import { buildCatalogue, type Catalogue, type Endpoint, type EndpointErrorDoc, endpoint, rbacActor } from '@launchwrighthq/api';
import { CACHE } from '@launchwrighthq/cache';
import { consoleSettings, dropMarked, stampTwinScope } from '@launchwrighthq/console';
import { type ApiBuilder, HttpError, type Method, moduleRoutes, type ModuleRouteTable, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, CONFIG, type Container, z } from '@launchwrighthq/kernel';
import type { PartnersConfig } from '../../config.mts';
import { orgOf, type PartnerScope } from '../../partner/services/kind.mts';
import { PARTNER_BOTS } from '../../services/bots-setup.mts';
import { PARTNER_BROADCASTS } from '../../services/broadcasts-setup.mts';
import { PARTNER_DOMAINS } from '../../services/domains-tokens.mts';
import { seesFigure } from '../../services/figure-marks.mts';
import { PARTNER_REALTIME } from '../../services/realtime-provider.mts';
import { PARTNER_KIND } from '../../services/partners.mts';
import { PARTNER_LEAVES, PARTNERS } from '../../tokens.mts';
import { PARTNER_API_ENTRIES } from '../tokens.mts';
import { ACCOUNT_ENTRIES } from './entries-account.mts';
import { BOT_ENTRIES } from './entries-bots.mts';
import { BROADCAST_ENTRIES } from './entries-broadcasts.mts';
import { CAMPAIGN_ENTRIES } from './entries-campaigns.mts';
import { DOMAIN_ENTRIES } from './entries-domains.mts';
import { GROWTH_ENTRIES } from './entries-growth.mts';
import { LANDING_ENTRIES } from './entries-landings.mts';
import { PEOPLE_ENTRIES } from './entries-people.mts';
import { REALTIME_ENTRIES } from './entries-realtime.mts';
import { SETUP_ENTRIES } from './entries-setup.mts';
import { API_GROUPS, API_KEY_LENGTH, isWrite, PARTNER_API_PREFIX, type PartnerApiEntry } from './catalogue.mts';
import { callerOf, entryGate, PARTNER_API_AUTH, scopeOf } from './door.mts';
import { partnersTotalsTool, TOTALS_PATH } from './admin-totals.mts';
import { examplesOf } from './examples.mts';

/** The path of the proxy tools of the operator under the version. */
export const ADMIN_PREFIX = '/console/partner-api/:slug';

/** The built partner API. */
export interface PartnerApi {
  readonly entries: readonly PartnerApiEntry[];
  /** The routes under `/v1/partner`. */
  readonly table: ModuleRouteTable;
  /** The tools of the operator: `partner_<tool>` per entry that is not `partnerOnly`, and `partners_totals`. */
  readonly admin: ModuleRouteTable;
  /** The catalogue of `table`: the tools, the docs and the OpenAPI document. */
  readonly catalogue: Catalogue;
  /** The partner console host of `/mcp` and the OAuth issuer, from config `partners.host`. */
  readonly host?: string;
  entryOf(tool: string): PartnerApiEntry | undefined;
}

const DOOR_ERRORS: EndpointErrorDoc[] = [
  { status: 401, code: 'partners.api.key.invalid', description: 'The key or token is unknown, revoked, or its person left the partner.' },
  { status: 403, code: 'partners.api.inactive', description: 'The partner is switched off.' },
  { status: 404, code: 'http.not_found', description: 'The caller may not see this route: its leaf, its switch, or a read key on a write.' },
  { status: 429, code: 'partners.api.rate_limited', description: 'Over the hourly limit of the cost class, with Retry-After.' },
];

const leafText = (leaf: PartnerApiEntry['leaf']): string => (leaf === null ? 'none' : [leaf].flat().map((l) => `\`${l}\``).join(' or '));

/** The facts line of an entry: the leaf, the cost class and the write traits. */
function describe(entry: PartnerApiEntry): string {
  const facts = [`Leaf: ${leafText(entry.leaf)}.`, `Cost: ${entry.cost}.`];
  if (isWrite(entry)) facts.push(`Write: needs a read and write key. Idempotency-Key: ${API_KEY_LENGTH.minLength} to ${API_KEY_LENGTH.maxLength} characters.`);
  if (entry.twoStep === 'prepare') facts.push('Two steps: this step gives a one-time code for 10 minutes.');
  if (entry.twoStep === 'confirm') facts.push('Two steps: this step spends the code of the first.');
  return [facts.join(' '), entry.description].filter(Boolean).join('\n\n');
}

/** Marks a write to the partner, so the next console read of it misses the cache. */
async function stamp(ctx: RequestContext, partnerId: string): Promise<void> {
  if (ctx.container.has(CACHE)) await stampTwinScope(ctx.get(CACHE), PARTNER_KIND, partnerId, ctx.get(CLOCK).now());
}

/** The answer of an entry without the figures that the scope does not see. An answer that is hidden as a whole gives 404. */
function visible(entry: PartnerApiEntry, scope: PartnerScope, out: unknown): unknown {
  if (entry.output === undefined || out === undefined || out instanceof Response) return out;
  const kept = dropMarked(entry.output, out, (mark) => seesFigure(scope, mark));
  if (kept === undefined) throw new HttpError(404, 'http.not_found', 'Not found');
  return kept;
}

function partnerEndpoint(entry: PartnerApiEntry): Endpoint {
  const write = isWrite(entry);
  return endpoint({
    summary: entry.summary,
    description: describe(entry),
    tags: [API_GROUPS[entry.group]],
    ...(entry.input !== undefined ? { input: entry.input } : {}),
    ...(entry.output !== undefined ? { output: entry.output } : {}),
    permission: 'partner.read',
    authorize: 'scopes',
    mcp: { name: entry.tool, ...(entry.confirm === true ? { confirm: true } : {}) },
    ...(write ? { idempotency: API_KEY_LENGTH } : {}),
    examples: examplesOf(entry),
    errors: [...(entry.errors ?? []), ...DOOR_ERRORS],
    meta: { partnerApi: { group: entry.group, leaf: entry.leaf, cost: entry.cost, twoStep: entry.twoStep ?? null } },
    gate: entryGate(entry),
    async handle({ input, ctx }) {
      const caller = callerOf(ctx);
      const scope = scopeOf(caller);
      const out = await entry.handle({ input, ctx, scope, caller });
      if (write) await stamp(ctx, caller.partner.id);
      return visible(entry, scope, out) as never;
    },
  });
}

const SCOPE_VAR = 'partners.api.admin.scope';

/** The proxy tool of the operator: the entry in the operator view of the partner of `slug`. */
function adminEndpoint(app: Container, entry: PartnerApiEntry): Endpoint {
  const write = isWrite(entry);
  const input = (entry.input ?? z.object({})).extend({ slug: z.string().min(1) });
  return endpoint({
    summary: `${entry.summary} (one partner, as its operator)`,
    tags: ['Partner API for operators'],
    input,
    ...(entry.output !== undefined ? { output: entry.output } : {}),
    permission: entry.operatorLeaf ?? (write ? 'partners.write' : 'partners.read'),
    mcp: { name: `partner_${entry.tool}`, ...(entry.confirm === true ? { confirm: true } : {}) },
    meta: { partnerApi: { tool: entry.tool, admin: true } },
    async gate(ctx) {
      const row = await ctx.get(PARTNERS).bySlug(rbacActor(ctx).tenantId, ctx.params.slug ?? '');
      if (row === null) throw new HttpError(404, 'http.not_found', 'Not found');
      const actor = rbacActor(ctx);
      const operator = actor.userId;
      const scope: PartnerScope = { kind: PARTNER_KIND, org: orgOf(row), actorId: operator, accountId: operator, operatorView: true, permissions: new Set(app.get(PARTNER_LEAVES).all()), ...(actor.via !== undefined ? { via: actor.via } : {}) };
      ctx.vars.set(SCOPE_VAR, scope);
    },
    async handle({ input, ctx }) {
      const scope = ctx.vars.get(SCOPE_VAR) as PartnerScope;
      const own: Record<string, unknown> = { ...(input as Record<string, unknown>) };
      delete own.slug;
      const out = await entry.handle({ input: own, ctx, scope, caller: null });
      if (write) await stamp(ctx, scope.org.id);
      return visible(entry, scope, out) as never;
    },
  });
}

function add(g: ApiBuilder, method: Method): ApiBuilder['get'] {
  const by: Record<Method, ApiBuilder['get']> = { GET: g.get, POST: g.post, PUT: g.put, PATCH: g.patch, DELETE: g.delete };
  return by[method];
}

/** Every entry: the framework groups (Domains, Bots, Broadcasts and Realtime only when their service is bound), then the entries of the product. */
export function partnerApiEntries(app: Container): PartnerApiEntry[] {
  const bots = app.has(PARTNER_BOTS) ? BOT_ENTRIES : [];
  const broadcasts = app.has(PARTNER_BROADCASTS) ? BROADCAST_ENTRIES : [];
  const realtime = app.has(PARTNER_REALTIME) ? REALTIME_ENTRIES : [];
  const domains = app.has(PARTNER_DOMAINS) ? DOMAIN_ENTRIES : [];
  return [...ACCOUNT_ENTRIES, ...GROWTH_ENTRIES, ...CAMPAIGN_ENTRIES, ...LANDING_ENTRIES, ...PEOPLE_ENTRIES, ...SETUP_ENTRIES, ...broadcasts, ...realtime, ...bots, ...domains, ...app.get(PARTNER_API_ENTRIES).list()];
}

/** Builds the partner API of the app. Call it after boot, so the entries of the product count. */
export function buildPartnerApi(app: Container): PartnerApi {
  const entries = partnerApiEntries(app);
  const table = moduleRoutes('partners', (r) => {
    r.api({ version: 'v1', name: 'partners.api' }, (v) => {
      v.group({ prefix: PARTNER_API_PREFIX, auth: [PARTNER_API_AUTH], csrf: false }, (g) => {
        for (const entry of entries) add(g, entry.method)(entry.path, partnerEndpoint(entry), { id: `partners.api.${entry.tool}` });
      });
    });
  });
  const operatorAuth = consoleSettings(app).routes.auth;
  const admin = moduleRoutes('partners', (r) => {
    r.api({ version: 'v1', name: 'partners.api.admin' }, (v) => {
      v.group({ ...(operatorAuth !== undefined ? { auth: operatorAuth } : {}) }, (g) => {
        g.get(TOTALS_PATH, partnersTotalsTool, { id: 'partners.api.admin.totals' });
      });
      v.group({ prefix: ADMIN_PREFIX, ...(operatorAuth !== undefined ? { auth: operatorAuth } : {}) }, (g) => {
        for (const entry of entries.filter((e) => e.partnerOnly !== true)) add(g, entry.method)(entry.path, adminEndpoint(app, entry), { id: `partners.api.admin.${entry.tool}` });
      });
    });
  });
  const byTool = new Map(entries.map((e) => [e.tool, e]));
  const host = app.get(CONFIG).section<PartnersConfig>('partners').host;
  return { entries, table, admin, catalogue: buildCatalogue([table]), ...(host !== undefined ? { host } : {}), entryOf: (tool) => byTool.get(tool) };
}
