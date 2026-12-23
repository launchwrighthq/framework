// A reader who came through a partner link starts a checkout, pays and gets a part back. A member
// without the payments right then reads every page of the partner console, every read of the partner
// API and every read tool of its MCP server. The owner reads the same answers, and its figures prove
// that each search looks where a figure stands.
import { facts, PARTNER_LEAF_NAMES, partners } from '@launchwrighthq/partners';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playgroundTables } from '../../apps/api/src/main.mts';
import { type Journey, type Person, startJourney } from '../support/journey.mts';

const PRICE = 43_210;
const REFUNDED = 11_110;
const SHARE_BP = 2_000;
const PAGES = '/v1/partner-console';
const API = '/v1/partner';
const HIDDEN_LEAVES = ['payments.read', 'settlements.read', 'settlements.write'];
/** The answers that need a hidden leaf themselves, below the prefix of the console and of the API. */
const REFUSED = ['/payments', '/settlements', '/settlements/quote', '/payouts'];
/** The Overview answers one section per request. */
const OVERVIEW_SECTIONS = ['tiles', 'active', 'daily', 'funnels', 'geo', 'payments', 'links', 'campaigns', 'campaign'];
/** The answers and the tools that describe the API itself, so they name each field and each fact kind. */
const DESCRIPTIONS = /openapi|docs|reference|markdown/;
/** The integration wizard offers the fixed fact kinds of the app to every member. A goal kind is not one of them. */
const CATALOGUE = /^\.(kinds\[|pixel\.).*=(user|checkout)\./;
/** A field about payments or about what the partner earns from them. */
const FIGURE = /^(payments|paid|paying|payers|revenue|earned|earnings|refund|refunded|ltv|roi|roas|profit)/;

let j: Journey;
let owner: Person;
let member: Person;
let secret: string[];
let paths: Map<string, string>;
/** The queries of a route that needs one, by path. */
let queries: Map<string, string[]>;
beforeAll(async () => {
  j = await startJourney();
  const account = await j.signUp('limited-owner');
  owner = await j.openPartner(account, 'limited', { model: 'share', shareBp: SHARE_BP, payoutDays: 7, currency: 'USD', campaigns: true, broadcasts: true });
  // The switches come on in the database, because the payments switch has no route.
  await j.db.update(partners).set({ paymentsVisible: true, botsEnabled: true, landingBuilder: true }).where(eq(partners.slug, 'limited'));
  await j.partner('/goals', owner, { json: { name: 'Paid reader', condition: { kind: 'paid' } } });
  const link = await j.partnerLink(owner, 'Video');
  const reader = await j.signUp('limited-reader', await j.visit(link.url));
  const sale = await j.buy(reader, PRICE);
  await j.refund(sale, REFUNDED);
  await j.partner('/api-access', owner, { method: 'PUT', json: { enabled: true } });

  const person = await j.signUp('limited-member');
  const permissions = PARTNER_LEAF_NAMES.filter((l) => !HIDDEN_LEAVES.includes(l));
  const { loginUrl } = await j.partner('/members', owner, { json: { account: person.userId, permissions } });
  member = await j.spend(loginUrl, person.userId);

  secret = [sale.id, String(PRICE), String(REFUNDED), String((PRICE * SHARE_BP) / 10_000), 'user.paid', 'user.refunded', 'checkout.started', 'goal.1', 'Paid reader'];
  paths = new Map([
    ['links/:id', `links/${link.id}`],
    ['users/:userId', `users/${reader.userId}`],
  ]);
  const ids = (await j.db.select({ id: facts.id }).from(facts)).map((f) => f.id);
  queries = new Map([
    ['/overview', OVERVIEW_SECTIONS.map((s) => `section=${s}`)],
    ['/deliveries/of-events', [`factIds=${ids.join(',')}`]],
    ['/links/targets', ['kind=podcast_episode']],
    ['/bots/username', ['u=journey_bot']],
  ]);
});
afterAll(async () => j?.app.shutdown());

/** The GET routes below `prefix`, with the link and the reader of the journey in their paths. */
function reads(prefix: string): string[] {
  const all = playgroundTables(j.app).flatMap((t) => t.routes.filter((r) => r.method === 'GET' && r.path.startsWith(`${prefix}/`)).map((r) => r.path.slice(prefix.length)));
  const filled = [...new Set(all)].map((p) => [...paths].reduce((s, [from, to]) => s.replace(from, to), p)).flatMap((p) => queries.get(p)?.map((q) => `${p}?${q}`) ?? [p]);
  return filled.filter((p) => !p.includes(':')).sort();
}

/** Where `value` shows a payment: a secret text or number, or a field of a figure. */
function leaks(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => leaks(v, `${path}[${i}]`));
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => [...(FIGURE.test(k) ? [`${path}.${k}`] : []), ...leaks(v, `${path}.${k}`)]);
  return (typeof value === 'string' || typeof value === 'number') && secret.includes(String(value)) ? [`${path}=${value}`] : [];
}

interface Answer {
  status: number;
  leaks: string[];
}

async function answerOf(res: Response, path: string): Promise<Answer> {
  const text = await res.text();
  return { status: res.status, leaks: res.ok && !DESCRIPTIONS.test(path) ? leaks(JSON.parse(text)).filter((l) => !CATALOGUE.test(l)) : [] };
}

/** Reads each path as the owner and as the member, and gives what the member may not see. */
async function compare(list: string[], refusal: number, read: (who: 'owner' | 'member', path: string) => Promise<Answer>): Promise<{ shown: string[]; wrong: unknown[]; unread: string[] }> {
  const shown: string[] = [];
  const wrong: unknown[] = [];
  const unread: string[] = [];
  for (const path of list) {
    const [full, limited] = [await read('owner', path), await read('member', path)];
    if (full.status !== 200) unread.push(`${path} ${full.status}`);
    if (full.leaks.length > 0) shown.push(path);
    if (limited.status !== (REFUSED.includes(path) ? refusal : full.status) || limited.leaks.length > 0) wrong.push([path, limited]);
  }
  return { shown, wrong, unread };
}

const address = (prefix: string, path: string): string => `${prefix}${path}${path.includes('?') ? '&' : '?'}range=all`;
const keyOf = async (who: Person): Promise<string> => (await j.partner('/api-keys', who, { json: { name: 'Journey', access: 'read' } })).key;

describe('a member without the payments right', () => {
  it('finds no payment figure on any page of the partner console', async () => {
    const list = reads(PAGES);
    const { shown, wrong, unread } = await compare(list, 403, async (who, path) => answerOf(await j.send(address(PAGES, path), (who === 'owner' ? owner : member).browser), path));
    // The owner has no payout to quote before the payout days pass, and no app asks for consent.
    expect([wrong, unread]).toEqual([[], ['/oauth/consent 400', '/settlements/quote 409']]);
    expect(shown).toEqual(expect.arrayContaining(['/overview?section=tiles', '/overview?section=payments', '/links', '/events', '/users', '/payments', '/settlements', ...paths.values()].map((p) => (p.startsWith('/') ? p : `/${p}`))));
  });

  it('finds no payment figure in the partner API', async () => {
    const keys = { owner: await keyOf(owner), member: await keyOf(member) };
    const { shown, wrong, unread } = await compare(reads(API), 404, async (who, path) => answerOf(await j.send(address(API, path), null, { bearer: keys[who] }), path));
    expect([wrong, unread]).toEqual([[], []]);
    expect(shown).toEqual(expect.arrayContaining(['/links', '/events', '/users', '/payments', '/payouts']));
  });

  it('finds no payment figure through the read tools of MCP', async () => {
    const keys = { owner: await keyOf(owner), member: await keyOf(member) };
    const rpc = async (who: 'owner' | 'member', method: string, params: unknown = {}) => (await j.ask('/mcp', null, { bearer: keys[who], json: { jsonrpc: '2.0', id: 1, method, params } })).result;
    const toolsOf = async (who: 'owner' | 'member'): Promise<string[]> =>
      (await rpc(who, 'tools/list')).tools.filter((t: { annotations: { readOnlyHint: boolean }; inputSchema: { required?: string[] } }) => t.annotations.readOnlyHint && (t.inputSchema.required ?? []).length === 0).map((t: { name: string }) => t.name);
    const [all, open] = [await toolsOf('owner'), await toolsOf('member')];
    expect(all.filter((t) => !open.includes(t)).sort()).toEqual(['payments_list', 'payouts_get']);
    const found = async (who: 'owner' | 'member', name: string) => leaks((await rpc(who, 'tools/call', { name, arguments: {} })).structuredContent).filter((l) => !CATALOGUE.test(l));
    const shown: string[] = [];
    for (const name of open.filter((t) => !DESCRIPTIONS.test(t))) {
      expect([name, await found('member', name)]).toEqual([name, []]);
      if ((await found('owner', name)).length > 0) shown.push(name);
    }
    expect(shown).toEqual(expect.arrayContaining(['links_list', 'events_list', 'users_list']));
  });
});
