// The runs of the landing builder. A start runs under the run cap of its generation and is safe to
// repeat: a second start with the same key gives the first run. The job claims a run, runs its kind
// and ends it once: only the claim that wrote `started_at` may end it, and only that end writes the
// tokens, the cost and the result.
import type { AuditLog } from '@launchwrighthq/audit';
import { asTenant, type Db } from '@launchwrighthq/db';
import { type Actor, type Clock, LaunchwrightError, messageOf, token } from '@launchwrighthq/kernel';
import { and, count, eq, gte, inArray, lt, or } from 'drizzle-orm';
import { type BuilderRunError, type BuilderStep, type LandingBuildRow, type LandingBuildRunRow, landingBuildRuns, landingBuilds, type PartnerRow } from '../schema.mts';
import type { BuilderAssetSource, BuilderCutter, BuilderModel, BuilderPrice, BuilderTemplate, BuilderTemplates, CopyRule } from './builder-ports.mts';
import { FEEDBACK_MAX } from './builder-prompts.mts';
import { emptySpend, type KindOutcome, RUN_KINDS, type Spend } from './builder-run-kinds.mts';
import { beatsOf, FIRST_FACE, planOf, STEPS_OF_KIND, variantsOf, wordsProblems } from './builder-steps.mts';
import { partnerError } from './errors.mts';

/** A run whose worker went silent this long is taken again by the next job. */
export const RUN_LEASE_MS = 15 * 60_000;
const DETAIL_MAX = 500;
const LIVE = ['queued', 'running'];

export interface BuilderOptions {
  /** The done runs of one generation. */
  runsPerGeneration: number;
  /** The generations a day of a partner whose terms set none. */
  generationsPerDay: number;
  /** The languages of every page. A words run writes the first; a translate run writes the rest. */
  locales: string[];
}

export const BUILDER_DEFAULTS: BuilderOptions = { runsPerGeneration: 6, generationsPerDay: 5, locales: ['en'] };

export interface RunStart {
  kind: string;
  /** The idempotency key of the start, 8 to 128 characters. */
  key: string;
  face?: string | undefined;
  locales?: string[] | undefined;
  feedback?: string | undefined;
}

export interface RunDeps {
  options: BuilderOptions;
  clock: Clock;
  audit: () => AuditLog;
  model: () => BuilderModel | undefined;
  cutter: () => BuilderCutter | undefined;
  templates: () => BuilderTemplates;
  assets: () => BuilderAssetSource | undefined;
  rules: () => readonly CopyRule[];
  price: () => BuilderPrice;
  /** Queues the job of a run in the transaction of its start. */
  dispatch: (tx: Db, run: LandingBuildRunRow) => Promise<void>;
}

const refuse = (status: number, what: string, message: string, context: Record<string, unknown> = {}): never => {
  throw partnerError(status, `partners.builder.${what}`, message, context);
};

/** The draft build of a partner, locked for the transaction, or 404. */
export async function lockBuild(tx: Db, partner: PartnerRow, buildId: string): Promise<LandingBuildRow> {
  const [row] = await tx
    .select()
    .from(landingBuilds)
    .where(and(eq(landingBuilds.id, buildId), eq(landingBuilds.partnerId, partner.id)))
    .for('update');
  return row ?? refuse(404, 'unknown', `No landing build ${buildId}.`, { build: buildId });
}

/** The done runs of a build: what its generation used of the run cap. */
export async function runsUsed(db: Db, buildId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(landingBuildRuns)
    .where(and(eq(landingBuildRuns.buildId, buildId), eq(landingBuildRuns.usesRun, true)));
  return row?.n ?? 0;
}

/** What ended a failed run: the code of a builder error, the kind of a model error, else the side that failed. */
function errorOf(err: unknown, kind: string): BuilderRunError {
  if (err instanceof LaunchwrightError && err.code === 'partners.builder.bad_output') return 'bad_output';
  if ((err as { kind?: unknown } | null)?.kind === 'refusal') return 'refused';
  return kind === 'cut' ? 'renderer' : 'provider';
}

const detailOf = (err: unknown): string => messageOf(err).slice(0, DETAIL_MAX);

export class BuilderRunService {
  constructor(
    private readonly db: Db,
    private readonly deps: RunDeps,
  ) {}

  /** The template of a build. A template that the product removed refuses the build. */
  template(build: Pick<LandingBuildRow, 'template'>): BuilderTemplate {
    return this.deps.templates().find(build.template) ?? refuse(409, 'template', `The template ${build.template} is not registered.`, { template: build.template });
  }

  templates(): BuilderTemplate[] {
    return this.deps.templates().list();
  }

  rules(): readonly CopyRule[] {
    return this.deps.rules();
  }

  /** The runs of a build, oldest first. */
  list(buildId: string): Promise<LandingBuildRunRow[]> {
    return this.db.select().from(landingBuildRuns).where(eq(landingBuildRuns.buildId, buildId)).orderBy(landingBuildRuns.createdAt);
  }

  /** Queues a run, or gives the run that an earlier start with the same key queued. */
  async start(partner: PartnerRow, buildId: string, input: RunStart, actor: Actor): Promise<LandingBuildRunRow> {
    this.refuseMissing(input.kind);
    if (input.key.length < 8 || input.key.length > 128) refuse(400, 'key', 'An idempotency key has 8 to 128 characters.');
    if (input.feedback !== undefined && input.feedback.length > FEEDBACK_MAX) refuse(400, 'feedback', `Feedback has ${FEEDBACK_MAX} characters at most.`);
    return this.db.transaction(async (tx) => {
      const build = await lockBuild(tx, partner, buildId);
      const [same] = await tx
        .select()
        .from(landingBuildRuns)
        .where(and(eq(landingBuildRuns.buildId, build.id), eq(landingBuildRuns.key, input.key)));
      if (same !== undefined) return same.kind === input.kind ? same : refuse(409, 'key_reused', `The key ${input.key} started a ${same.kind} run.`, { run: same.id });
      const face = this.checkStart(build, input);
      const [live] = await tx
        .select({ id: landingBuildRuns.id })
        .from(landingBuildRuns)
        .where(and(eq(landingBuildRuns.buildId, build.id), inArray(landingBuildRuns.status, LIVE)));
      if (live !== undefined) refuse(409, 'run_live', 'A run of this build is still running.', { run: live.id });
      const cap = this.deps.options.runsPerGeneration;
      if ((await runsUsed(tx, build.id)) >= cap) refuse(429, 'run_cap', `This generation has used its ${cap} runs.`, { cap });
      const [row] = await tx
        .insert(landingBuildRuns)
        .values({
          tenantId: build.tenantId,
          buildId: build.id,
          partnerId: partner.id,
          kind: input.kind,
          key: input.key,
          face,
          locales: input.locales ?? [],
          feedback: input.feedback?.trim() || null,
          startedBy: actor.userId,
        })
        .returning();
      const run = row as LandingBuildRunRow;
      await this.deps.dispatch(tx, run);
      await this.deps.audit().record({ actor, action: 'partners.landing.build.run', entity: 'partners.landing_build', entityId: build.id, before: null, after: { run: run.id, kind: run.kind }, tenantId: build.tenantId }, { tx });
      return run;
    });
  }

  private refuseMissing(kind: string): void {
    if (!(kind in RUN_KINDS)) refuse(400, 'kind', `No run kind ${kind}.`, { kind });
    if (kind !== 'cut' && this.deps.model() === undefined) refuse(403, 'off', 'The landing builder needs the llm module.', { reason: 'llm' });
    if (kind === 'cut' && this.deps.cutter() === undefined) refuse(403, 'off', 'The cuts need the renderer module.', { reason: 'renderer' });
  }

  /** Refuses a run that the step of the build does not take. Gives the variant of a words or translate run. */
  private checkStart(build: LandingBuildRow, input: RunStart): string | null {
    if (build.state !== 'draft') refuse(409, 'published', 'A published build takes no run.');
    const template = this.template(build);
    const steps = STEPS_OF_KIND[input.kind] ?? [];
    if (!steps.includes(build.step as BuilderStep)) refuse(409, 'wrong_step', `A ${input.kind} run runs on the ${steps.join(' or ')} step, not ${build.step}.`, { step: build.step });
    if (input.kind === 'cut') {
      const planned = planOf(build.proposals, build.selection, beatsOf(template));
      if ('problems' in planned) refuse(409, 'wrong_step', planned.problems.join('; '));
      return null;
    }
    if (input.kind === 'moments') return null;
    const face = input.face ?? FIRST_FACE;
    const faces = new Set([FIRST_FACE, ...variantsOf(build, template).map((v) => v.id)]);
    if (!faces.has(face)) refuse(400, 'face', `No variant ${face}.`, { face });
    const extra = this.deps.options.locales.slice(1);
    if (input.kind === 'translate') {
      if (extra.length === 0) refuse(409, 'wrong_step', 'The page has one language: nothing to translate.');
      const stray = (input.locales ?? []).find((l) => !extra.includes(l));
      if (stray !== undefined) refuse(400, 'locale', `The page has no language ${stray}.`, { locale: stray });
      const primary = this.deps.options.locales[0] ?? 'en';
      if (wordsProblems(build.words[face]?.locales[primary], primary, template, this.deps.rules()).length > 0) refuse(409, 'wrong_step', `Variant ${face} needs whole words in ${primary} first.`);
    }
    return face;
  }

  /** Takes a queued run, or a running run whose worker went silent. Null: another worker holds it, or it ended. */
  private async claim(runId: string): Promise<LandingBuildRunRow | null> {
    const now = this.deps.clock.date();
    const stale = new Date(now.getTime() - RUN_LEASE_MS);
    const [row] = await this.db
      .update(landingBuildRuns)
      .set({ status: 'running', startedAt: now })
      .where(and(eq(landingBuildRuns.id, runId), or(eq(landingBuildRuns.status, 'queued'), and(eq(landingBuildRuns.status, 'running'), lt(landingBuildRuns.startedAt, stale)))))
      .returning();
    return row ?? null;
  }

  /** The job of a run: claim, run the kind, end. A second job of an ended run does nothing. */
  async execute(runId: string, jobId?: string): Promise<void> {
    const run = await this.claim(runId);
    if (run === null) return;
    const spend = emptySpend();
    let outcome: KindOutcome;
    try {
      outcome = await this.runKind(run, spend, jobId);
    } catch (err) {
      await this.finish(run, spend, { status: 'failed', error: errorOf(err, run.kind), errorDetail: detailOf(err), usesRun: false });
      return;
    }
    await this.finish(run, spend, { status: 'done', reply: outcome.reply, usesRun: true }, outcome.apply);
  }

  private async runKind(run: LandingBuildRunRow, spend: Spend, jobId: string | undefined): Promise<KindOutcome> {
    const [build] = await this.db.select().from(landingBuilds).where(eq(landingBuilds.id, run.buildId));
    if (build === undefined || build.state !== 'draft') throw new LaunchwrightError('partners.builder.published', `Build ${run.buildId} takes no run.`);
    const assets = this.deps.assets();
    const work = RUN_KINDS[run.kind];
    if (work === undefined) throw new LaunchwrightError('partners.builder.kind', `No run kind ${run.kind}.`);
    return work({
      run,
      build,
      template: this.template(build),
      locales: this.deps.options.locales,
      rules: this.deps.rules(),
      spend,
      model: this.deps.model(),
      cutter: this.deps.cutter(),
      price: this.deps.price(),
      jobId,
      assets: async () => {
        const found = assets === undefined ? null : await asTenant(build.tenantId, () => assets({ db: this.db, tenantId: build.tenantId }, build.subject));
        if (found === null) throw new LaunchwrightError('partners.builder.assets', `The item ${build.subject.kind}:${build.subject.key} has no asset source for the builder.`, { context: { ...build.subject } });
        return found;
      },
      progress: async (states) => {
        await this.db.update(landingBuildRuns).set({ progress: states }).where(eq(landingBuildRuns.id, run.id));
      },
    });
  }

  /** Ends a run with its spend, and applies its result in the same transaction. Only the claim of `run` may end it. */
  private async finish(run: LandingBuildRunRow, spend: Spend, set: Partial<LandingBuildRunRow>, apply?: (tx: Db) => Promise<void>): Promise<void> {
    const startedAt = run.startedAt ?? this.deps.clock.date();
    await this.db.transaction(async (tx) => {
      const ended = await tx
        .update(landingBuildRuns)
        .set({ ...set, ...spend, finishedAt: this.deps.clock.date() })
        .where(and(eq(landingBuildRuns.id, run.id), eq(landingBuildRuns.status, 'running'), eq(landingBuildRuns.startedAt, startedAt)))
        .returning({ id: landingBuildRuns.id });
      if (ended.length > 0 && apply !== undefined) await apply(tx);
    });
  }

  /**
   * Fails each running run whose worker went silent for `RUN_LEASE_MS`, as `worker_lost`, so its
   * build takes a new run. A failed run uses no run of the cap. A late end of such a run finds it
   * failed and writes nothing. Gives the ids of the failed runs.
   */
  async sweep(): Promise<string[]> {
    const now = this.deps.clock.date();
    const rows = await this.db
      .update(landingBuildRuns)
      .set({ status: 'failed', error: 'worker_lost', errorDetail: 'The worker stopped answering.', usesRun: false, finishedAt: now })
      .where(and(eq(landingBuildRuns.status, 'running'), lt(landingBuildRuns.startedAt, new Date(now.getTime() - RUN_LEASE_MS))))
      .returning({ id: landingBuildRuns.id });
    return rows.map((r) => r.id);
  }

  /** The generations that a partner started since 00:00 UTC of `now`. */
  async generationsToday(db: Db, partnerId: string, now: Date): Promise<number> {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const [row] = await db
      .select({ n: count() })
      .from(landingBuilds)
      .where(and(eq(landingBuilds.partnerId, partnerId), gte(landingBuilds.createdAt, day)));
    return row?.n ?? 0;
  }
}

/** The runs of the landing builder. */
export const PARTNER_BUILDER_RUNS = token<BuilderRunService>('partners.builder.runs');
