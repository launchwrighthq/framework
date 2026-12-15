// The wiring of the landing builder. `registerBuilder` binds the run service, the builder, the copy
// rules and the ports that the landings give, with the limits of config `partners.landings.builder`.
// `bootBuilder` binds the model and the prices of `llm` and the cuts of `renderer` when those
// modules are installed, and adds the sweep of the runs whose worker went silent: a task of
// `INTERVALS` under its leader lock, so one replica runs it. A port bound before stays.
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, type Container, optionalPeer, type Token } from '@launchwrighthq/kernel';
import { INTERVALS, QUEUE } from '@launchwrighthq/queue';
import { type LandingsBuilderConfig, landingsConfig } from './landings-config.mts';
import { NamedRegistry } from '@launchwrighthq/referrals';
import { builderDispatch } from '../jobs/builder.job.mts';
import { BuilderService, PARTNER_BUILDER } from './builder.mts';
import {
  BUILDER_ASSETS,
  BUILDER_COPY_RULES,
  BUILDER_CUTTER,
  BUILDER_LANDINGS,
  BUILDER_MODEL,
  BUILDER_PRICE,
  BUILDER_TEMPLATES,
  type BuilderAssetSource,
  type BuilderCutter,
  type BuilderLandings,
  type BuilderModel,
  type BuilderPrice,
  type CopyRule,
  type ModelUsage,
} from './builder-ports.mts';
import { BUILDER_DEFAULTS, type BuilderOptions, BuilderRunService, PARTNER_BUILDER_RUNS } from './builder-runs.mts';
import { partnerError } from './errors.mts';
import type { LandingService } from './landings.mts';
import { PARTNER_KIND } from './partners.mts';
import { ASSET_SOURCES, LANDING_TEMPLATES } from './templates.mts';

const LLM_PEER = '@launchwrighthq/llm';
const LLM_STORE_PEER = '@launchwrighthq/llm/store';
const RENDERER_PEER = '@launchwrighthq/renderer';

interface PriceSource {
  priceFor(driver: string, model: string, at?: Date): Promise<unknown>;
}

/** The members of `@launchwrighthq/llm` that the builder reads. */
interface LlmPeer {
  readonly LLM: Token<BuilderModel>;
  costOf(price: never, metered: { usage: ModelUsage }): number | null;
  staticPrices(rates: readonly never[], source?: string): PriceSource;
  readonly knownRates: readonly never[];
}

const optional = <T,>(app: Container, t: Token<T>): T | undefined => (app.has(t) ? app.get(t) : undefined);

/** The name of the sweep task and of its leader lock. */
export const BUILDER_SWEEP_TASK = 'partners.builder.sweep';

/** Config `partners.landings.builder`, with its defaults when the section names none. */
export function builderConfigOf(app: Container): LandingsBuilderConfig {
  const section = app.get(CONFIG).section<{ landings?: unknown }>('partners');
  return landingsConfig.parse(section.landings ?? {}).builder;
}

/** The landings service as the port of the builder: create, find and publish in the transaction of the builder. */
export function landingsPort(service: LandingService): BuilderLandings {
  return {
    async create(tx, { partner, subject, template, actor }) {
      const row = await service.create({ tenantId: partner.tenantId, partnerId: partner.id, subject, template }, actor, { tx });
      return { id: row.id, subject: { kind: row.subject.kind, key: row.subject.key }, template: row.template, generation: row.generation };
    },
    async find(tx, partner, landingId) {
      const row = await service.get(partner.tenantId, landingId, tx);
      if (row.partnerId !== partner.id || row.state === 'retired') return null;
      const generation = row.liveGeneration === row.generation ? row.generation + 1 : row.generation;
      return { id: row.id, subject: { kind: row.subject.kind, key: row.subject.key }, template: row.template, generation };
    },
    async publish(tx, input) {
      const template = service.templateOf({ template: input.template });
      if (template.fromBuild === undefined) throw partnerError(409, 'partners.builder.template', `The template ${template.name} takes no build.`, { template: template.name });
      const tenantId = input.partner.tenantId;
      await service.saveDraft(tenantId, input.landingId, input.generation, template.fromBuild(input.content), input.actor, { tx });
      const row = await service.publish(tenantId, input.landingId, input.visibility, input.actor, { tx });
      return { landingId: row.id, generation: row.generation, state: row.state, requestId: row.requestId };
    },
  };
}

/** The builder part of the asset source of each content target kind. */
function assetsOf(app: Container): BuilderAssetSource | undefined {
  if (!app.has(ASSET_SOURCES)) return undefined;
  const sources = app.get(ASSET_SOURCES);
  return async (ctx, subject) => (await sources.find(subject.kind)?.builder?.(ctx, subject.key)) ?? null;
}

/**
 * Binds `PARTNER_BUILDER_RUNS`, `PARTNER_BUILDER` and an empty `BUILDER_COPY_RULES`. `landings`
 * gives the landings service, which binds `BUILDER_LANDINGS` when no provider bound it. The
 * templates and the asset source come from `LANDING_TEMPLATES` and `ASSET_SOURCES` unless a
 * provider bound `BUILDER_TEMPLATES` or `BUILDER_ASSETS`.
 */
export function registerBuilder(app: App, opts: { options?: Partial<BuilderOptions>; landings?: (c: Container) => LandingService } = {}): void {
  const configured = builderConfigOf(app);
  const options: BuilderOptions = { ...BUILDER_DEFAULTS, runsPerGeneration: configured.runsPerGeneration, generationsPerDay: configured.generationsPerDay, locales: configured.locales, ...opts.options };
  if (!app.has(BUILDER_COPY_RULES)) app.instance(BUILDER_COPY_RULES, new NamedRegistry<CopyRule>('copy rule', 'partners'));
  const landings = opts.landings;
  if (landings !== undefined && !app.has(BUILDER_LANDINGS)) app.singleton(BUILDER_LANDINGS, (c) => landingsPort(landings(c)));
  app.singleton(
    PARTNER_BUILDER_RUNS,
    (c) =>
      new BuilderRunService(c.get(DB), {
        options,
        clock: c.get(CLOCK),
        audit: () => c.get(AUDIT),
        model: () => optional(c, BUILDER_MODEL),
        cutter: () => optional(c, BUILDER_CUTTER),
        templates: () => optional(c, BUILDER_TEMPLATES) ?? c.get(LANDING_TEMPLATES),
        assets: () => optional(c, BUILDER_ASSETS) ?? assetsOf(c),
        rules: () => c.get(BUILDER_COPY_RULES).list(),
        price: () => optional(c, BUILDER_PRICE) ?? (async () => null),
        dispatch: builderDispatch(() => c.get(QUEUE)),
      }),
  );
  app.singleton(
    PARTNER_BUILDER,
    (c) =>
      new BuilderService(c.get(DB), {
        runs: c.get(PARTNER_BUILDER_RUNS),
        landings: () => optional(c, BUILDER_LANDINGS),
        audit: () => c.get(AUDIT),
        stamp: (partnerId) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now()),
        modelOn: () => c.has(BUILDER_MODEL),
        locales: options.locales,
        runsPerGeneration: options.runsPerGeneration,
        generationsPerDay: options.generationsPerDay,
      }),
  );
}

/** The price of a call as the ledger of `llm` reads it: the price table, then `llm.prices.rates`, then the known rates. */
function llmPrice(app: App, llm: LlmPeer, book: PriceSource | undefined): BuilderPrice {
  const rates = app.get(CONFIG).section<{ prices?: { rates?: readonly never[] } }>('llm').prices?.rates ?? [];
  const sources = [book, llm.staticPrices(rates), llm.staticPrices(llm.knownRates, 'known')].filter((s): s is PriceSource => s !== undefined);
  return async (driver, model, usage) => {
    for (const source of sources) {
      const price = await source.priceFor(driver, model);
      if (price !== undefined) return llm.costOf(price as never, { usage });
    }
    return null;
  };
}

/**
 * Binds the model and the prices of `llm` and the cuts of `renderer`, when the modules are
 * installed and bound, and adds the sweep of the silent runs.
 */
export async function bootBuilder(app: App): Promise<void> {
  app.get(INTERVALS).every(BUILDER_SWEEP_TASK, builderConfigOf(app).sweepEveryMs, async () => {
    await app.get(PARTNER_BUILDER_RUNS).sweep();
  });
  const llm = await optionalPeer<LlmPeer>(LLM_PEER, () => import(/* @vite-ignore */ LLM_PEER));
  if (llm !== undefined && app.has(llm.LLM)) {
    if (!app.has(BUILDER_MODEL)) app.instance(BUILDER_MODEL, app.get(llm.LLM));
    const store = await optionalPeer<{ LLM_PRICES: Token<PriceSource> }>(LLM_STORE_PEER, () => import(/* @vite-ignore */ LLM_STORE_PEER));
    const book = store !== undefined && app.has(store.LLM_PRICES) ? app.get(store.LLM_PRICES) : undefined;
    if (!app.has(BUILDER_PRICE)) app.instance(BUILDER_PRICE, llmPrice(app, llm, book));
  }
  const renderer = await optionalPeer<{ RENDERER: Token<BuilderCutter> }>(RENDERER_PEER, () => import(/* @vite-ignore */ RENDERER_PEER));
  if (renderer !== undefined && app.has(renderer.RENDERER) && !app.has(BUILDER_CUTTER)) app.instance(BUILDER_CUTTER, app.get(renderer.RENDERER));
}
