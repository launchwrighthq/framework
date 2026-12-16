// The landing builder of a partner: a new generation under the day's quota, the state of a build as
// every step draws it, the choices of the partner, and the publish through the landings. The builder
// is AI only: with no model it is off, and the partner picks a landing from the gallery. A partner
// builds only with the templates of its landing access.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, token } from '@launchwrighthq/kernel';
import { and, desc, eq } from 'drizzle-orm';
import {
  type BuilderStep,
  type BuildSelection,
  type BuildVariant,
  type LandingBuildRow,
  type LandingBuildRunRow,
  landingBuilds,
  type LandingFileRow,
  landingFiles,
  type PartnerRow,
} from '../schema.mts';
import type { BuildContent, BuilderLandings, BuilderTemplate, BuildSubject, PageMoment, PublishOutcome } from './builder-ports.mts';
import { type BuilderRunService, lockBuild, runsUsed } from './builder-runs.mts';
import { beatsOf, HOOKS, NUDGE_MAX, planOf, publishGaps, type StepFacts, stepRefusal, stepsOf, VARIANTS_MAX, variantsOf } from './builder-steps.mts';
import { partnerError } from './errors.mts';
import { landingAccessOf, refuseTemplate } from './landing-access.mts';
import { lockPartner } from './links-rules.mts';

const DAY_MS = 86_400_000;

export interface BuilderDeps {
  runs: BuilderRunService;
  landings: () => BuilderLandings | undefined;
  audit: () => AuditLog;
  /** Marks a write to a partner, so the next twin read misses the cache. */
  stamp: (partnerId: string) => Promise<void>;
  /** True when the model of the builder is bound. */
  modelOn: () => boolean;
  locales: readonly string[];
  runsPerGeneration: number;
  generationsPerDay: number;
}

/** Why the builder is off for a partner: no model, the switch of the partner, or no landings. */
export type BuilderOff = 'llm' | 'switch' | 'landings';

export interface BuilderQuota {
  used: number;
  total: number;
  resetsAt: Date;
}

export interface BuilderStatus {
  on: boolean;
  reason: BuilderOff | null;
  generations: BuilderQuota | null;
  runsPerGeneration: number;
  locales: readonly string[];
  templates: Array<{ name: string; label: string; steps: BuilderStep[] }>;
}

export interface NewBuild {
  /** A new landing of this item, or a new generation of `landingId`. */
  subject?: BuildSubject | undefined;
  template?: string | undefined;
  landingId?: string | undefined;
}

export interface BuildPatch {
  selection?: BuildSelection | undefined;
  variants?: BuildVariant[] | undefined;
  /** The hook that each variant takes, by variant id: an index of its hooks. */
  hooks?: Record<string, number> | undefined;
  step?: BuilderStep | undefined;
}

export interface BuildView {
  build: LandingBuildRow;
  steps: BuilderStep[];
  runs: LandingBuildRunRow[];
  files: LandingFileRow[];
  runsUsed: number;
  runsCap: number;
  /** What keeps the build from its publish. Empty: it may publish. */
  gaps: string[];
}

const refuse = (status: number, what: string, message: string, context: Record<string, unknown> = {}): never => {
  throw partnerError(status, `partners.builder.${what}`, message, context);
};

/** The page content of a build: the hero first, the beat moments in order, then the rail, each with its files. */
export function contentOf(build: LandingBuildRow, template: BuilderTemplate, files: readonly LandingFileRow[]): BuildContent {
  const planned = planOf(build.proposals, build.selection, beatsOf(template));
  const kept = 'plan' in planned ? planned.plan.kept : [];
  const filesOf = (id: string): PageMoment['files'] => {
    const out: PageMoment['files'] = {};
    for (const f of files.filter((x) => x.moment === id)) {
      const slot = (out[f.locale] ??= { still: '', loop: null });
      if (f.role === 'still') slot.still = f.key;
      else slot.loop = f.key;
    }
    return out;
  };
  const hero = kept.filter((m) => m.id === build.selection?.hero).map((m): PageMoment => ({ ...m, role: 'hero', files: filesOf(m.id) }));
  const beats = kept.filter((m) => m.beat !== null).sort((a, b) => (a.beat ?? 0) - (b.beat ?? 0));
  const rail = kept.filter((m) => m.beat === null && m.id !== build.selection?.hero);
  return {
    beats: build.proposals?.beats ?? [],
    moments: [...hero, ...beats.map((m): PageMoment => ({ ...m, role: 'beat', files: filesOf(m.id) })), ...rail.map((m): PageMoment => ({ ...m, role: 'rail', files: filesOf(m.id) }))],
    variants: variantsOf(build, template).map((v) => ({ id: v.id, media: v.media, words: build.words[v.id]?.locales ?? {} })),
  };
}

export class BuilderService {
  constructor(
    private readonly db: Db,
    private readonly deps: BuilderDeps,
  ) {}

  private offReason(partner: PartnerRow): BuilderOff | null {
    if (!this.deps.modelOn()) return 'llm';
    if (!partner.landingBuilder) return 'switch';
    return this.deps.landings() === undefined ? 'landings' : null;
  }

  private requireOn(partner: PartnerRow): BuilderLandings {
    const reason = this.offReason(partner);
    if (reason !== null) refuse(403, 'off', reason === 'llm' ? 'The landing builder needs the llm module. Pick a landing from the gallery.' : 'The landing builder is off for this partner.', { reason });
    return this.deps.landings() as BuilderLandings;
  }

  private perDay(partner: PartnerRow): number {
    return partner.landingGenerationsPerDay ?? this.deps.generationsPerDay;
  }

  private async quota(db: Db, partner: PartnerRow, now: Date): Promise<BuilderQuota> {
    const used = await this.deps.runs.generationsToday(db, partner.id, now);
    const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return { used, total: this.perDay(partner), resetsAt: new Date(day + DAY_MS) };
  }

  /** Whether a partner may build, its generations today and the templates of the product. With the builder off, no quota. */
  async status(partner: PartnerRow, now: Date): Promise<BuilderStatus> {
    const reason = this.offReason(partner);
    const allowed = (await landingAccessOf(this.db, partner.id)).templates;
    const templates = reason === null ? this.deps.runs.templates().filter((t) => allowed === null || allowed.includes(t.name)) : [];
    return {
      on: reason === null,
      reason,
      generations: reason === null ? await this.quota(this.db, partner, now) : null,
      runsPerGeneration: this.deps.runsPerGeneration,
      locales: this.deps.locales,
      templates: templates.map((t) => ({ name: t.name, label: t.label, steps: stepsOf(t) })),
    };
  }

  /** A new generation: a new landing of an item, or the next generation of a landing of the partner. It takes one generation of the day. */
  async create(partner: PartnerRow, input: NewBuild, actor: Actor, now: Date): Promise<LandingBuildRow> {
    const landings = this.requireOn(partner);
    const row = await this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const q = await this.quota(tx, partner, now);
      if (q.used >= q.total) refuse(429, 'generation_cap', `This partner has used its ${q.total} generations today.`, { total: q.total, resetsAt: q.resetsAt.toISOString() });
      const landing = await this.landingOf(tx, landings, partner, input, actor);
      const template = this.deps.runs.template(landing);
      refuseTemplate(await landingAccessOf(tx, partner.id), template.name);
      if (template.steps.length === 0) refuse(400, 'template', `The template ${template.name} has no builder step.`);
      const [taken] = await tx
        .select({ id: landingBuilds.id })
        .from(landingBuilds)
        .where(and(eq(landingBuilds.landingId, landing.id), eq(landingBuilds.generation, landing.generation)));
      if (taken !== undefined) refuse(409, 'generation_open', `Generation ${landing.generation} of this landing has a build.`, { build: taken.id });
      const [made] = await tx
        .insert(landingBuilds)
        .values({ tenantId: partner.tenantId, partnerId: partner.id, landingId: landing.id, generation: landing.generation, subject: landing.subject, template: template.name, step: stepsOf(template)[1] ?? 'publish', createdBy: actor.userId, createdAt: now })
        .returning();
      const build = made as LandingBuildRow;
      await this.audit(tx, actor, 'partners.landing.build.create', build, { landing: landing.id, generation: landing.generation, template: template.name });
      return build;
    });
    await this.deps.stamp(partner.id);
    return row;
  }

  private async landingOf(tx: Db, landings: BuilderLandings, partner: PartnerRow, input: NewBuild, actor: Actor) {
    if (input.landingId !== undefined) return (await landings.find(tx, partner, input.landingId)) ?? refuse(404, 'landing', 'No such landing of this partner.', { landing: input.landingId });
    if (input.subject === undefined || input.template === undefined) return refuse(400, 'subject', 'A new landing needs a content target and a template.');
    if (this.deps.runs.templates().every((t) => t.name !== input.template)) refuse(400, 'template', `No landing template ${input.template}.`, { template: input.template });
    return landings.create(tx, { partner, subject: input.subject, template: input.template, actor });
  }

  /** The builds of a partner, newest first. */
  list(partner: PartnerRow, limit = 50): Promise<LandingBuildRow[]> {
    return this.db.select().from(landingBuilds).where(eq(landingBuilds.partnerId, partner.id)).orderBy(desc(landingBuilds.createdAt)).limit(limit);
  }

  /** A build with its runs, its files, its run count and what keeps it from its publish. */
  async read(partner: PartnerRow, buildId: string): Promise<BuildView> {
    const [build] = await this.db
      .select()
      .from(landingBuilds)
      .where(and(eq(landingBuilds.id, buildId), eq(landingBuilds.partnerId, partner.id)));
    if (build === undefined) return refuse(404, 'unknown', `No landing build ${buildId}.`, { build: buildId });
    const [runs, files, used] = await Promise.all([this.deps.runs.list(build.id), this.filesOf(this.db, build.id), runsUsed(this.db, build.id)]);
    const template = this.deps.runs.template(build);
    return { build, steps: stepsOf(template), runs, files, runsUsed: used, runsCap: this.deps.runsPerGeneration, gaps: build.state === 'draft' ? publishGaps(this.facts(build, template, files)) : [] };
  }

  private filesOf(db: Db, buildId: string): Promise<LandingFileRow[]> {
    return db.select().from(landingFiles).where(eq(landingFiles.buildId, buildId));
  }

  private facts(build: LandingBuildRow, template: BuilderTemplate, files: readonly LandingFileRow[]): StepFacts {
    return { build, template, files, locales: this.deps.locales, rules: this.deps.runs.rules() };
  }

  /** The choices of the partner: the kept moments, the variants, the hook of each variant, and the step. */
  async update(partner: PartnerRow, buildId: string, patch: BuildPatch, actor: Actor): Promise<LandingBuildRow> {
    this.requireOn(partner);
    const row = await this.db.transaction(async (tx) => {
      const build = await lockBuild(tx, partner, buildId);
      if (build.state !== 'draft') refuse(409, 'published', 'A published build does not change.');
      const template = this.deps.runs.template(build);
      const set: Partial<LandingBuildRow> = {};
      if (patch.selection !== undefined) set.selection = await this.selection(tx, build, template, patch.selection);
      if (patch.variants !== undefined) set.variants = checkVariants(patch.variants);
      if (patch.hooks !== undefined) set.words = this.pickHooks(build, patch.hooks);
      const next = { ...build, ...set };
      if (patch.step !== undefined) {
        const why = stepRefusal(patch.step, this.facts(next, template, await this.filesOf(tx, build.id)));
        if (why !== null) refuse(409, 'wrong_step', why, { step: patch.step });
        set.step = patch.step;
      }
      const [after] = await tx.update(landingBuilds).set(set).where(eq(landingBuilds.id, build.id)).returning();
      await this.audit(tx, actor, 'partners.landing.build.update', build, { fields: Object.keys(set) });
      return after as LandingBuildRow;
    });
    await this.deps.stamp(partner.id);
    return row;
  }

  /** Checks a selection against the proposals. A moved moment loses its cuts. */
  private async selection(tx: Db, build: LandingBuildRow, template: BuilderTemplate, s: BuildSelection): Promise<BuildSelection> {
    const ids = new Set((build.proposals?.moments ?? []).map((m) => m.id));
    const stray = [...s.kept, ...Object.keys(s.beats), ...Object.keys(s.nudges)].find((id) => !ids.has(id));
    if (stray !== undefined) refuse(400, 'selection', `No proposed moment ${stray}.`, { moment: stray });
    if (s.hero !== null && !s.kept.includes(s.hero)) refuse(400, 'selection', 'The hero must be a kept moment.');
    if (Object.values(s.nudges).some((n) => !Number.isInteger(n) || Math.abs(n) > NUDGE_MAX)) refuse(400, 'selection', `A nudge is a whole number of seconds from -${NUDGE_MAX} to ${NUDGE_MAX}.`);
    if (Object.values(s.beats).some((b) => b !== null && (!Number.isInteger(b) || b < 1 || b > beatsOf(template)))) refuse(400, 'selection', `A beat is 1 to ${beatsOf(template)}.`);
    const moved = Object.keys({ ...s.nudges, ...(build.selection?.nudges ?? {}) }).filter((id) => (s.nudges[id] ?? 0) !== (build.selection?.nudges[id] ?? 0));
    for (const id of moved) await tx.delete(landingFiles).where(and(eq(landingFiles.buildId, build.id), eq(landingFiles.moment, id)));
    return s;
  }

  /** Sets the hook of each named variant from its hooks. Its other languages go, so they translate again. */
  private pickHooks(build: LandingBuildRow, hooks: Record<string, number>): LandingBuildRow['words'] {
    const primary = this.deps.locales[0] ?? 'en';
    const words = { ...build.words };
    for (const [face, pick] of Object.entries(hooks)) {
      const now = words[face];
      const first = now?.locales[primary];
      const hook = now?.hooks[pick];
      if (now === undefined || first === undefined || hook === undefined || !Number.isInteger(pick) || pick >= HOOKS) return refuse(400, 'hook', `Variant ${face} has no hook ${pick}.`, { face });
      words[face] = { hooks: now.hooks, locales: { [primary]: { ...first, hook } } };
    }
    return words;
  }

  /**
   * Publishes the build through the landings: private at once, public through a request. A second
   * publish of a published build gives the first answer and writes nothing.
   */
  async publish(partner: PartnerRow, buildId: string, visibility: 'private' | 'public', actor: Actor, now: Date): Promise<PublishOutcome> {
    const landings = this.requireOn(partner);
    const outcome = await this.db.transaction(async (tx) => {
      const build = await lockBuild(tx, partner, buildId);
      if (build.state === 'published') return build.published as unknown as PublishOutcome;
      const template = this.deps.runs.template(build);
      const files = await this.filesOf(tx, build.id);
      const gaps = publishGaps(this.facts(build, template, files));
      if (gaps.length > 0) refuse(409, 'not_ready', `The build is not ready: ${gaps.slice(0, 5).join('; ')}`, { gaps: gaps.slice(0, 20) });
      const content = contentOf(build, template, files);
      const out = await landings.publish(tx, { partner, landingId: build.landingId, generation: build.generation, subject: build.subject, template: build.template, visibility, content, actor });
      await tx
        .update(landingBuilds)
        .set({ state: 'published', step: 'publish', visibility, published: { ...out }, publishedAt: now })
        .where(eq(landingBuilds.id, build.id));
      await this.audit(tx, actor, 'partners.landing.build.publish', build, { visibility, landing: out.landingId, generation: out.generation, state: out.state });
      return out;
    });
    await this.deps.stamp(partner.id);
    return outcome;
  }

  private async audit(tx: Db, actor: Actor, action: string, build: LandingBuildRow, after: Record<string, unknown>): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.landing_build', entityId: build.id, before: null, after, tenantId: build.tenantId }, { tx });
  }
}

/** The variants of a page: one lower case letter each, and `a` is one of them. */
function checkVariants(variants: BuildVariant[]): BuildVariant[] {
  if (variants.length < 1 || variants.length > VARIANTS_MAX) refuse(400, 'variants', `A page has 1 to ${VARIANTS_MAX} variants.`);
  const ids = variants.map((v) => v.id);
  if (ids.some((id) => !/^[a-z]$/.test(id)) || new Set(ids).size !== ids.length || !ids.includes('a')) refuse(400, 'variants', 'Each variant is one lower case letter, once, and `a` is one of them.');
  return variants.map((v) => ({ id: v.id, media: v.media }));
}

/** The landing builder. */
export const PARTNER_BUILDER = token<BuilderService>('partners.builder');
