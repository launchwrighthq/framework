// The twin routes of the landing builder: the state of the builder, the builds, their runs and the
// publish, and the files that a cut wrote, so the preview of a draft shows its stills. The operator
// sees the tokens and the failure text of a run; the partner sees the cost.
import type { TwinBuilder } from '@launchwrighthq/console';
import { twinEndpoints } from '@launchwrighthq/console';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { type PartnerOrg, type PartnerScope, partnerRow, scopeActor } from '../partner/services/kind.mts';
import { BUILDER_STEPS, type LandingBuildRunRow } from '../schema.mts';
import { type BuildView, PARTNER_BUILDER } from '../services/builder.mts';
import { FEEDBACK_MAX } from '../services/builder-prompts.mts';
import { PARTNER_BUILDER_RUNS } from '../services/builder-runs.mts';
import { partnerError } from '../services/errors.mts';
import { LANDING_FILES } from '../services/landings-provider.mts';

const twin = twinEndpoints<PartnerOrg>();
const FEATURE = 'landing-builder';

const subject = z.object({ kind: z.string().min(1).max(40), key: z.string().min(1).max(200) });

export const runSchema = z.object({
  id: z.string(),
  kind: z.string(),
  face: z.string().nullable(),
  locales: z.array(z.string()),
  feedback: z.string().nullable(),
  status: z.string(),
  error: z.string().nullable(),
  /** The operator view only. */
  errorDetail: z.string().nullable(),
  progress: z.record(z.string(), z.string()),
  reply: z.string().nullable(),
  model: z.string().nullable(),
  /** The operator view only: the partner sees 0. */
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  costMicros: z.number().int(),
  usesRun: z.boolean(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});

export const buildSchema = z.object({
  id: z.string(),
  landingId: z.string(),
  generation: z.number().int(),
  subject,
  template: z.string(),
  step: z.string(),
  state: z.string(),
  steps: z.array(z.string()),
  proposals: z.unknown(),
  selection: z.unknown(),
  words: z.unknown(),
  variants: z.unknown(),
  visibility: z.string().nullable(),
  published: z.unknown(),
  runs: z.array(runSchema),
  files: z.array(z.object({ id: z.string(), moment: z.string(), role: z.string(), locale: z.string(), key: z.string(), contentType: z.string() })),
  runsUsed: z.number().int(),
  runsCap: z.number().int(),
  gaps: z.array(z.string()),
  createdAt: z.string(),
});

const operatorOf = (scope: PartnerScope): boolean => scope.operatorView === true;

function runView(r: LandingBuildRunRow, operator: boolean): z.infer<typeof runSchema> {
  return {
    id: r.id,
    kind: r.kind,
    face: r.face,
    locales: r.locales,
    feedback: r.feedback,
    status: r.status,
    error: r.error,
    errorDetail: operator ? r.errorDetail : null,
    progress: r.progress,
    reply: r.reply,
    model: operator ? r.model : null,
    inputTokens: operator ? r.inputTokens : 0,
    outputTokens: operator ? r.outputTokens : 0,
    costMicros: r.costMicros,
    usesRun: r.usesRun,
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
  };
}

function buildView(v: BuildView, operator: boolean): z.infer<typeof buildSchema> {
  const b = v.build;
  return {
    id: b.id,
    landingId: b.landingId,
    generation: b.generation,
    subject: b.subject,
    template: b.template,
    step: b.step,
    state: b.state,
    steps: v.steps,
    proposals: b.proposals,
    selection: b.selection,
    words: b.words,
    variants: b.variants,
    visibility: b.visibility,
    published: b.published,
    runs: v.runs.map((r) => runView(r, operator)),
    files: v.files.map((f) => ({ id: f.id, moment: f.moment, role: f.role, locale: f.locale, key: f.key, contentType: f.contentType })),
    runsUsed: v.runsUsed,
    runsCap: v.runsCap,
    gaps: v.gaps,
    createdAt: b.createdAt.toISOString(),
  };
}

export const builderStatus = twin({
  id: 'landings.builder',
  summary: 'Whether the partner may build landings, its generations today and the templates',
  output: z.object({
    on: z.boolean(),
    reason: z.string().nullable(),
    generations: z.object({ used: z.number().int(), total: z.number().int(), resetsAt: z.string() }).nullable(),
    runsPerGeneration: z.number().int(),
    locales: z.array(z.string()),
    templates: z.array(z.object({ name: z.string(), label: z.string(), steps: z.array(z.string()) })),
  }),
  async handle({ ctx, scope }) {
    const s = await ctx.get(PARTNER_BUILDER).status(await partnerRow(ctx, scope), ctx.get(CLOCK).date());
    return { ...s, locales: [...s.locales], generations: s.generations === null ? null : { ...s.generations, resetsAt: s.generations.resetsAt.toISOString() } };
  },
});

export const listBuilds = twin({
  id: 'landings.builds.list',
  summary: 'The landing builds of the partner, newest first',
  output: z.object({ rows: z.array(z.object({ id: z.string(), landingId: z.string(), generation: z.number().int(), subject, template: z.string(), step: z.string(), state: z.string(), createdAt: z.string() })) }),
  async handle({ ctx, scope }) {
    const rows = await ctx.get(PARTNER_BUILDER).list(await partnerRow(ctx, scope));
    return { rows: rows.map((b) => ({ id: b.id, landingId: b.landingId, generation: b.generation, subject: b.subject, template: b.template, step: b.step, state: b.state, createdAt: b.createdAt.toISOString() })) };
  },
});

export const createBuild = twin({
  id: 'landings.builds.create',
  method: 'POST',
  summary: 'Start a generation: a new landing of an item, or the next generation of a landing',
  input: z.object({ subject: subject.optional(), template: z.string().min(1).max(40).optional(), landingId: z.uuid().optional() }),
  output: buildSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const made = await ctx.get(PARTNER_BUILDER).create(partner, input, scopeActor(scope), ctx.get(CLOCK).date());
    return buildView(await ctx.get(PARTNER_BUILDER).read(partner, made.id), operatorOf(scope));
  },
});

export const getBuild = twin({
  id: 'landings.builds.get',
  summary: 'A build with its runs, its cuts and what keeps it from its publish',
  input: z.object({ id: z.uuid() }),
  output: buildSchema,
  async handle({ ctx, scope, input }) {
    return buildView(await ctx.get(PARTNER_BUILDER).read(await partnerRow(ctx, scope), input.id), operatorOf(scope));
  },
});

const selection = z.object({
  kept: z.array(z.string().max(40)).max(40),
  hero: z.string().max(40).nullable(),
  beats: z.record(z.string().max(40), z.number().int().nullable()),
  nudges: z.record(z.string().max(40), z.number().int()),
});

export const updateBuild = twin({
  id: 'landings.builds.update',
  method: 'PATCH',
  summary: 'Keep moments, set the variants, pick the hooks, or move to a step',
  input: z.object({
    id: z.uuid(),
    selection: selection.optional(),
    variants: z.array(z.object({ id: z.string().max(1), media: z.enum(['clip', 'still']) })).max(8).optional(),
    hooks: z.record(z.string().max(1), z.number().int().min(0)).optional(),
    step: z.enum(BUILDER_STEPS).optional(),
  }),
  output: buildSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const { id, ...patch } = input;
    await ctx.get(PARTNER_BUILDER).update(partner, id, patch, scopeActor(scope));
    return buildView(await ctx.get(PARTNER_BUILDER).read(partner, id), operatorOf(scope));
  },
});

export const startRun = twin({
  id: 'landings.builds.runs.start',
  method: 'POST',
  summary: 'Queue a model or cut run; the same key gives the same run',
  input: z.object({
    id: z.uuid(),
    kind: z.enum(['moments', 'cut', 'words', 'translate']),
    key: z.string().min(8).max(128),
    face: z.string().max(1).optional(),
    locales: z.array(z.string().max(20)).max(20).optional(),
    feedback: z.string().max(FEEDBACK_MAX).optional(),
  }),
  output: runSchema,
  async handle({ ctx, scope, input }) {
    const { id, ...start } = input;
    const run = await ctx.get(PARTNER_BUILDER_RUNS).start(await partnerRow(ctx, scope), id, start, scopeActor(scope));
    return runView(run, operatorOf(scope));
  },
});

export const buildFile = twin({
  id: 'landings.builds.file',
  summary: 'One file that a cut of the build wrote, such as the still of a moment',
  input: z.object({ id: z.uuid(), file: z.uuid() }),
  async handle({ ctx, scope, input }) {
    const view = await ctx.get(PARTNER_BUILDER).read(await partnerRow(ctx, scope), input.id);
    const file = view.files.find((f) => f.id === input.file);
    const bytes = file === undefined || !ctx.container.has(LANDING_FILES) ? null : await ctx.get(LANDING_FILES)(file.key);
    if (file === undefined || bytes === null) throw partnerError(404, 'partners.builder.no_file', 'This build has no such file.', { build: input.id, file: input.file });
    return new Response(new Uint8Array(bytes), { headers: { 'content-type': file.contentType, 'cache-control': 'private, max-age=3600' } });
  },
});

export const publishBuild = twin({
  id: 'landings.builds.publish',
  method: 'POST',
  summary: 'Publish the build: a private landing at once, a public one through a request',
  input: z.object({ id: z.uuid(), visibility: z.enum(['private', 'public']) }),
  output: z.object({ landingId: z.string(), generation: z.number().int(), state: z.string(), requestId: z.string().nullable() }),
  async handle({ ctx, scope, input }) {
    const out = await ctx.get(PARTNER_BUILDER).publish(await partnerRow(ctx, scope), input.id, input.visibility, scopeActor(scope), ctx.get(CLOCK).date());
    return { ...out, requestId: out.requestId ?? null };
  },
});

/**
 * Mounts the builder routes. The state needs `links.read`, so the Landings tab knows whether to
 * offer New landing. The builds need `landings.write` and the switch `landing-builder`; the
 * operator reads with `partners.read` and writes with `landings.write`.
 */
export function mountBuilderTwins(t: TwinBuilder): void {
  const read = { leaf: 'landings.write', operator: 'partners.read', feature: FEATURE };
  const write = { leaf: 'landings.write', operator: 'landings.write', feature: FEATURE };
  t.mountTwin('/landings/builder', builderStatus, { leaf: 'links.read', operator: 'partners.read' });
  t.mountTwin('/landings/builds', listBuilds, read);
  t.mountTwin('/landings/builds', createBuild, write);
  t.mountTwin('/landings/builds/:id', getBuild, read);
  t.mountTwin('/landings/builds/:id', updateBuild, write);
  t.mountTwin('/landings/builds/:id/runs', startRun, write);
  t.mountTwin('/landings/builds/:id/files/:file', buildFile, read);
  t.mountTwin('/landings/builds/:id/publish', publishBuild, write);
}
