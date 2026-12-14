// The bot commands of `partners`, each run on a recorded context against the services on PGlite.
// The Telegram engine and its access gate have their own tests; these check what each command does.
import { AUDIT } from '@launchwrighthq/audit';
import { identities } from '@launchwrighthq/auth';
import type { Handler } from '@launchwrighthq/telegram';
import { runWizard, type TgActor, type TgContext } from '@launchwrighthq/telegram';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNERS } from '../../../../src/index.mts';
import { addWizard, type BotDeps, botDeps, NO_HOST, partnersFeature, REMOVE_ACTION } from '../../../../src/telegram/index.mts';
import { PARTNER_HOST, type PartnersApp, partnersApp, TENANT, tokenOf } from '../../../support/app.mts';

const BOT = 7001;
const OPERATOR_TG = 5001;
const OWNER_TG = 5002;

let t: PartnersApp;
let deps: BotDeps;
let operator: string;
let owner: string;

interface Said {
  text: string;
  extra?: unknown;
}

beforeEach(async () => {
  t = await partnersApp();
  deps = botDeps(t.app);
  operator = (await t.signUp('operator')).userId;
  owner = (await t.signUp('owner', { name: 'Mila Reyes' })).userId;
  await t.db.insert(identities).values([
    { tenantId: TENANT, userId: operator, provider: 'telegram', subject: String(OPERATOR_TG) },
    { tenantId: TENANT, userId: owner, provider: 'telegram', subject: String(OWNER_TG) },
  ]);
});

afterEach(async () => {
  await t.close();
});

/** A context of one command or button tap, and what the bot said. */
function context(from: number, args = '', callback: string[] = []) {
  const said: Said[] = [];
  const wizards: Array<{ id: string; input: unknown }> = [];
  const ctx = {
    bot: { id: BOT, name: 'brand', kind: 'config', transport: 'webhook', tenantId: TENANT },
    from: { id: from, is_bot: false, first_name: 'Test' },
    command: { name: 'x', args },
    callback: { route: REMOVE_ACTION, args: callback },
    reply: async (text: string, extra?: unknown) => void said.push({ text, extra }),
    edit: async (text: string) => void said.push({ text }),
    startWizard: async (id: string, input: unknown) => void wizards.push({ id, input }),
  } as unknown as TgContext;
  return { ctx, said, wizards };
}

async function run(name: string, ctx: TgContext, kind: 'commands' | 'actions' = 'commands'): Promise<void> {
  const def = partnersFeature(deps)[kind]?.[name];
  if (def === undefined) throw new Error(`no ${kind} ${name}`);
  await (typeof def === 'function' ? def : (def as { run: Handler }).run)(ctx);
}

const actor: TgActor = { botId: BOT, userId: OPERATOR_TG, locale: 'en', roles: ['operator'], permissions: new Set(['partners.write']) };

describe('/partner_add', () => {
  it('starts the wizard with the tenant and the bot', async () => {
    const { ctx, wizards } = context(OPERATOR_TG);
    await run('partner_add', ctx);
    expect(wizards).toEqual([{ id: 'partner_add', input: { tenantId: TENANT, botId: BOT } }]);
  });

  it('asks three screens and keeps a refused slug on its screen', () => {
    const out = runWizard(addWizard(deps), { tenantId: TENANT, botId: BOT }, [
      { type: 'text', text: owner },
      { type: 'text', text: 'Bad Slug' },
      { type: 'text', text: 'mila' },
      { type: 'text', text: 'Mila Reads' },
    ]);
    expect(out.views.map((v) => v.text.split('\n')[0])).toEqual(['New partner, step 1 of 3', 'New partner, step 2 of 3', 'New partner, step 2 of 3', 'New partner, step 3 of 3']);
    expect(out.views[2]?.text).toContain('Use 2 to 31 lower case letters');
    expect(out.done).toMatchObject({ owner, slug: 'mila', name: 'Mila Reads' });
  });

  it('creates the partner and ends in a welcome message with a 4 h link', async () => {
    const def = addWizard(deps);
    const out = runWizard(def, { tenantId: TENANT, botId: BOT }, [
      { type: 'text', text: String(OWNER_TG) },
      { type: 'text', text: 'mila' },
      { type: 'text', text: 'Mila Reads' },
    ]);
    const text = String(await def.finish?.(out.done as NonNullable<typeof out.done>, actor));
    expect(text).toContain('Welcome to the partner program, Mila Reads (mila)');
    expect(text).toContain(`ID: ${owner}`);
    const url = /https:\/\/\S+/.exec(text)?.[0] ?? null;
    expect(url).toMatch(new RegExp(`^https://${PARTNER_HOST}/enter#t=`));
    expect((await t.enter(tokenOf(url))).res.status).toBe(200);
    const audit = (await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.partner.create', limit: 5 })).rows;
    expect(audit[0]).toMatchObject({ actorId: operator });
  });

  it('answers a taken owner at the finish and creates nothing', async () => {
    await t.partner(owner);
    const def = addWizard(deps);
    const out = runWizard(def, { tenantId: TENANT, botId: BOT }, [
      { type: 'text', text: owner },
      { type: 'text', text: 'second' },
      { type: 'text', text: 'Second' },
    ]);
    expect(String(await def.finish?.(out.done as NonNullable<typeof out.done>, actor))).toMatch(/^Not created: This account already owns the partner acme/);
    expect(await t.app.get(PARTNERS).bySlug(TENANT, 'second')).toBeNull();
  });
});

describe('the operator commands', () => {
  it('lists the live partners', async () => {
    await t.partner(owner);
    const { ctx, said } = context(OPERATOR_TG);
    await run('partners', ctx);
    expect(said[0]?.text).toBe('Partners (1)\n[on] Partner acme (acme), owner Mila Reyes, members 0');
  });

  it('turns a partner off and on by its slug', async () => {
    const p = await t.partner(owner);
    const off = context(OPERATOR_TG, 'acme');
    await run('partner_off', off.ctx);
    expect(off.said[0]?.text).toBe('acme is now inactive. Its owner and members lost the console at once.');
    expect((await t.app.get(PARTNERS).get(TENANT, p.id))?.status).toBe('inactive');
    await run('partner_on', context(OPERATOR_TG, 'acme').ctx);
    expect((await t.app.get(PARTNERS).get(TENANT, p.id))?.status).toBe('active');
  });

  it('asks before a removal and removes on the button', async () => {
    const p = await t.partner(owner);
    const ask = context(OPERATOR_TG, 'acme');
    await run('partner_remove', ask.ctx);
    expect(ask.said[0]?.extra).toMatchObject({ keyboard: [[{ text: 'Remove the partner', action: REMOVE_ACTION, args: [p.id] }]] });
    const tap = context(OPERATOR_TG, '', [p.id]);
    await run(REMOVE_ACTION, tap.ctx, 'actions');
    expect(tap.said[0]?.text).toBe('acme is removed. /partner_status acme still shows its history.');
    const audit = (await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.partner.remove', limit: 5 })).rows;
    expect(audit[0]).toMatchObject({ actorId: operator, entityId: p.id });
  });

  it('shows the status of a removed partner', async () => {
    const p = await t.partner(owner);
    await t.app.get(PARTNERS).remove(TENANT, p.id, { userId: operator, tenantId: TENANT });
    const { ctx, said } = context(OPERATOR_TG, 'acme');
    await run('partner_status', ctx);
    expect(said[0]?.text).toMatch(/^Partner acme \(acme\)\nState: removed, removed \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\nOwner: Mila Reyes\nMembers: 0/);
  });

  it('answers an unknown slug and a missing one', async () => {
    const unknown = context(OPERATOR_TG, 'nobody');
    await run('partner_on', unknown.ctx);
    const empty = context(OPERATOR_TG);
    await run('partner_status', empty.ctx);
    expect([unknown.said[0]?.text, empty.said[0]?.text]).toEqual(['No partner with slug nobody.', 'Usage: /partner_status <slug>']);
  });
});

describe('/partner_documentation', () => {
  it('sends the API docs page and the setup guide of the partner console', async () => {
    const { ctx, said } = context(OPERATOR_TG);
    await run('partner_documentation', ctx);
    expect(said[0]?.text.split('\n').slice(0, 3)).toEqual([
      'Partner documentation',
      `API docs: https://${PARTNER_HOST}/integrations/docs`,
      `Setup guide of postbacks: https://${PARTNER_HOST}/integrations (the Setup guide button gives the guide with the links and events of the partner)`,
    ]);
  });

  it('names the partner of a slug and says when its API is off', async () => {
    const p = await t.partner(owner);
    const { ctx, said } = context(OPERATOR_TG, p.slug);
    await run('partner_documentation', ctx);
    const lines = said[0]?.text.split('\n') ?? [];
    expect([lines[0], lines.at(-1)]).toEqual([`Partner documentation for ${p.name} (${p.slug})`, `The API of ${p.slug} is off, so its API docs page answers only after an operator turns the API on.`]);
  });

  it('answers an unknown slug and a console without a host', async () => {
    const unknown = context(OPERATOR_TG, 'nobody');
    await run('partner_documentation', unknown.ctx);
    deps = { ...deps, consoleHost: () => undefined };
    const hostless = context(OPERATOR_TG);
    await run('partner_documentation', hostless.ctx);
    expect([unknown.said[0]?.text, hostless.said[0]?.text]).toEqual(['No partner with slug nobody.', NO_HOST]);
  });
});

describe('/partner_login', () => {
  it('gives the owner a 5 min link that opens the console', async () => {
    await t.partner(owner);
    const { ctx, said } = context(OWNER_TG);
    await run('partner_login', ctx);
    expect(said[0]?.text).toContain('This link opens once and expires in 5 minutes.');
    const url = /https:\/\/\S+/.exec(said[0]?.text ?? '')?.[0] ?? null;
    expect((await t.enter(tokenOf(url))).res.status).toBe(200);
  });

  it('says nothing to a user of no partner', async () => {
    const { ctx, said } = context(OPERATOR_TG);
    await run('partner_login', ctx);
    expect(said).toEqual([]);
  });
});
