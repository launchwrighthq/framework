// A test app of the landing builder: the partners app with a scripted model, a fake renderer, a fake
// landings port and a sample template and asset source of a podcast product. The builder tables
// are created after boot when the module tables do not hold them yet.
import { randomUUID } from 'node:crypto';
import { createTables } from '@launchwrighthq/db/testing';
import { CLOCK, type Clock, provider } from '@launchwrighthq/kernel';
import { NamedRegistry } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { PARTNERS } from '../../src/index.mts';
import { builderTables, landingTables, partners, type PartnerRow } from '../../src/schema.mts';
import { landingAccessTables } from '../../src/schema/landing-access.mts';
import { type BuilderService, PARTNER_BUILDER } from '../../src/services/builder.mts';
import {
  BUILDER_ASSETS,
  BUILDER_COPY_RULES,
  BUILDER_CUTTER,
  BUILDER_LANDINGS,
  BUILDER_MODEL,
  BUILDER_PRICE,
  BUILDER_TEMPLATES,
  type BuilderAssets,
  type BuilderCutter,
  type BuilderLandings,
  type BuilderModel,
  type BuilderPublish,
  type BuilderTemplate,
  type ModelAnswer,
  type ModelAsk,
} from '../../src/services/builder-ports.mts';
import { type BuilderOptions, PARTNER_BUILDER_RUNS } from '../../src/services/builder-runs.mts';
import { registerBuilder } from '../../src/services/builder-provider.mts';
import { PARTNER_LANDINGS } from '../../src/services/landings-provider.mts';
import { ASSET_SOURCES } from '../../src/services/templates.mts';
import { appTables, type PartnersApp, partnersApp, SYSTEM } from './app.mts';
import { podcastAssets } from './landings.mts';

export { SYSTEM, TENANT } from './app.mts';

/** A template of two beats whose cuts have a still and a loop. */
export const CLIP_CARD: BuilderTemplate = {
  name: 'clip-card',
  label: 'Clip card',
  steps: ['moments', 'cuts', 'words', 'variants'],
  beats: 2,
  cut: { still: 'test.still', loop: 'test.loop' },
  words: { hook: 40, title: 30, line: 80 },
};

export const SUBJECT = { kind: 'podcast', key: 'p1' };

export const ASSETS: BuilderAssets = {
  title: 'Night Shift',
  description: 'A late show about the people who work at night.',
  locale: 'en',
  parts: [
    { number: 1, seconds: 600, lines: [{ at: 30, text: 'The phone rings at three.' }, { at: 95, text: 'Nobody is on the line.' }] },
    { number: 2, seconds: 540, lines: [{ at: 12, text: 'She finds the second key.' }] },
  ],
};

/** The cost in US dollars of each model call. */
export const CALL_USD = 0.0123;

const words = (tag: string) => ({ hook: [`${tag} first line`, `${tag} second line`], beats: [{ title: `${tag} one`, line: `${tag} line one` }, { title: `${tag} two`, line: `${tag} line two` }] });

/** The answer of each schema name when no answer is queued. */
export const DEFAULT_ANSWERS: Record<string, (ask: ModelAsk) => unknown> = {
  moments: () => ({
    reply: 'I kept the call and the key.',
    beats: [
      { number: 1, summary: 'The call' },
      { number: 2, summary: 'The key' },
    ],
    moments: [
      { part: 1, at: 30, beat: 1, reason: 'The phone rings.' },
      { part: 1, at: 95, beat: null, reason: 'The empty line.' },
      { part: 2, at: 12, beat: 2, reason: 'The key.' },
    ],
  }),
  words: () => ({ reply: 'Three hooks.', hooks: [0, 1, 2].map((i) => [`Hook ${i} at night`, `Listen to hook ${i}`]), beats: words('en').beats }),
  translate: (ask) => ({ locales: ['de', 'fr'].filter((l) => ask.messages.some((m) => m.content.includes(`into ${l}`) || m.content.includes(`, ${l}`))).map((locale) => ({ locale, ...words(locale) })) }),
};

/** A model that answers from a queue per schema name, then from `DEFAULT_ANSWERS`. */
export class ScriptedModel implements BuilderModel {
  readonly calls: Array<{ task: string; ask: ModelAsk }> = [];
  readonly queued: Record<string, unknown[]> = {};

  push(name: string, ...answers: unknown[]): this {
    (this.queued[name] ??= []).push(...answers);
    return this;
  }

  async chat(task: string, ask: ModelAsk): Promise<ModelAnswer> {
    this.calls.push({ task, ask });
    const name = ask.schema.name;
    const next = this.queued[name]?.shift();
    if (next instanceof Error) throw next;
    const json = next ?? DEFAULT_ANSWERS[name]?.(ask);
    return { text: JSON.stringify(json), json, usage: { inputTokens: 1000, outputTokens: 200 }, model: 'scripted-1', route: { driver: 'fake', model: 'scripted-1' } };
  }
}

/** A renderer that stores nothing and keys each cut by its template and props. */
export class FakeCutter implements BuilderCutter {
  readonly calls: Array<{ id: string; props: unknown }> = [];

  async renderToStorage(id: string, props: unknown, opts: { format?: string }): Promise<{ key: string; contentType: string; bytes: Uint8Array }> {
    this.calls.push({ id, props });
    const p = props as { part: number; at: number; locale?: string };
    return { key: `cuts/${id}/${p.part}-${p.at}${p.locale === undefined ? '' : `-${p.locale}`}.${opts.format ?? 'png'}`, contentType: opts.format === 'mp4' ? 'video/mp4' : 'image/png', bytes: new Uint8Array(8) };
  }
}

/** The landings as the builder sees them: a new landing per create, and each publish recorded. */
export class FakeLandings implements BuilderLandings {
  readonly published: BuilderPublish[] = [];
  readonly made = new Map<string, { id: string; subject: { kind: string; key: string }; template: string; generation: number }>();

  async create(_tx: unknown, input: { subject: { kind: string; key: string }; template: string }) {
    const row = { id: randomUUID(), subject: input.subject, template: input.template, generation: 1 };
    this.made.set(row.id, row);
    return row;
  }

  async find(_tx: unknown, _partner: PartnerRow, landingId: string) {
    const row = this.made.get(landingId);
    return row === undefined ? null : { ...row, generation: row.generation + 1 };
  }

  async publish(_tx: unknown, input: BuilderPublish) {
    this.published.push(input);
    const pub = input.visibility === 'public';
    return { landingId: input.landingId, generation: input.generation, state: pub ? 'draft' : 'live', requestId: pub ? randomUUID() : null };
  }
}

export interface BuilderTestOptions {
  /** False: no model is bound, as with the llm module off. */
  model?: boolean;
  /** `service`: the landings service of the module with its generic template, in place of the fake port. */
  landings?: 'fake' | 'service';
  clock?: Clock;
  options?: Partial<BuilderOptions>;
}

export interface BuilderApp extends PartnersApp {
  model: ScriptedModel;
  cutter: FakeCutter;
  landings: FakeLandings;
  /** A partner with the landing builder switched on. */
  builderPartner(slug?: string): Promise<PartnerRow>;
  now(): Date;
  builder(): BuilderService;
}

export async function builderApp(opts: BuilderTestOptions = {}): Promise<BuilderApp> {
  const model = new ScriptedModel();
  const cutter = new FakeCutter();
  const landings = new FakeLandings();
  const product = provider({
    name: 'builder-test',
    requires: ['partners'],
    register(app) {
      if (opts.landings === 'service') {
        app.get(ASSET_SOURCES).register({ ...podcastAssets, builder: async (_ctx, key) => (key === SUBJECT.key ? { ...ASSETS, cut: { still: 'test.still' } } : null) });
        registerBuilder(app, { options: { locales: ['en', 'de'], ...opts.options }, landings: (c) => c.get(PARTNER_LANDINGS) });
      } else {
        registerBuilder(app, { options: { locales: ['en', 'de'], ...opts.options } });
        app.instance(BUILDER_TEMPLATES, new NamedRegistry<BuilderTemplate>('template', 'partners').register(CLIP_CARD));
        app.instance(BUILDER_ASSETS, async (_ctx, subject) => (subject.key === SUBJECT.key ? ASSETS : null));
        app.instance(BUILDER_LANDINGS, landings);
      }
      app.instance(BUILDER_CUTTER, cutter);
      app.instance(BUILDER_PRICE, async () => CALL_USD);
      if (opts.model !== false) app.instance(BUILDER_MODEL, model);
      app.get(BUILDER_COPY_RULES).register({ name: 'no_shouting', label: 'No line in capitals', check: (_l, text) => (text.length > 3 && text === text.toUpperCase() ? 'the line is in capitals' : null) });
    },
  });
  const t = await partnersApp({ ...(opts.clock !== undefined ? { clock: opts.clock } : {}), providers: [product] });
  const known = new Set<unknown>(appTables);
  await createTables(t.db, [...builderTables, ...landingAccessTables, ...(opts.landings === 'service' ? landingTables : [])].filter((table) => !known.has(table)));
  return {
    ...t,
    model,
    cutter,
    landings,
    now: () => t.app.get(CLOCK).date(),
    builder: () => t.app.get(PARTNER_BUILDER),
    async builderPartner(slug = 'acme') {
      const owner = await t.signUp(`owner-${slug}`);
      const row = await t.partner(owner.userId, slug);
      await t.db.update(partners).set({ landingBuilder: true }).where(eq(partners.id, row.id));
      return (await t.app.get(PARTNERS).get(row.tenantId, row.id)) as PartnerRow;
    },
  };
}

/** Runs the job of each queued run of a build, as the worker would. */
export async function runQueued(t: Pick<PartnersApp, 'app'>, buildId: string): Promise<void> {
  const runs = t.app.get(PARTNER_BUILDER_RUNS);
  for (const r of await runs.list(buildId)) if (r.status === 'queued') await runs.execute(r.id, `job-${r.id}`);
}

export const actorOf = (partner: PartnerRow) => ({ ...SYSTEM, userId: partner.ownerId, via: 'session' as const });
