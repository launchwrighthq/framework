// The console endpoints of the `queue` module: jobs by state and kind, one job with
// its effects and result, and the operator actions. Each action writes an audit row.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { AUDIT } from '@launchwrighthq/audit';
import { DB, pageInput } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { definePermissions, RBAC } from '@launchwrighthq/rbac';
import type { ConsoleExtension } from '../routes.mts';
import { consoleSettings } from '../services/info.mts';
import { decideEffect, type QueueActor, runJobAction } from '../services/queue-actions.mts';
import { escalatedEffects, jobDetail, jobFigures, jobKinds, listJobs, type QueueScope } from '../services/queue-read.mts';
import { JOB_STATES, type JobAction } from '../services/queue-rules.mts';
import { effectDecisionSchema, escalatedEffectPageSchema, queueActionSchema, queueFiguresSchema, queueJobPageSchema, queueJobSchema } from '../services/queue-wire.mts';
import { refusing } from '../services/refusals.mts';
import { CONSOLE_QUEUE_WAKE } from '../tokens.mts';

/**
 * `console.queue.read`: list and open the jobs of the tenant. `console.queue.write`: the actions.
 * `console.queue.system`: also the system jobs, which have no tenant.
 */
export const consoleQueuePermissions = definePermissions('console.queue', ['read', 'write', 'system']);

async function scopeOf(ctx: RequestContext): Promise<QueueScope> {
  const actor = rbacActor(ctx);
  return { tenantId: actor.tenantId, system: await ctx.get(RBAC).can(actor, 'console.queue.system') };
}

async function operator(ctx: RequestContext): Promise<QueueActor> {
  const ip = ctx.ip ?? ctx.remoteAddr;
  const wake = ctx.container.has(CONSOLE_QUEUE_WAKE) ? ctx.get(CONSOLE_QUEUE_WAKE) : undefined;
  const resultMaxBytes = consoleSettings(ctx.container).queue.resultMaxBytes;
  return { db: ctx.get(DB), audit: ctx.get(AUDIT), actor: rbacActor(ctx), scope: await scopeOf(ctx), ...(ip !== undefined ? { ip } : {}), wake, resultMaxBytes };
}

const pageFields = pageInput().shape;

export const listQueueJobsEndpoint = endpoint({
  summary: 'List the jobs of the queue, newest first',
  tags: ['console'],
  input: z.object({
    state: z.enum(JOB_STATES).optional(),
    kind: z.string().max(200).optional(),
    ...pageFields,
  }),
  output: queueJobPageSchema,
  permission: 'console.queue.read',
  async handle({ input, ctx }) {
    return listJobs(ctx.get(DB), await scopeOf(ctx), input);
  },
});

export const queueKindsEndpoint = endpoint({
  summary: 'List the job kinds of the queue',
  tags: ['console'],
  output: z.array(z.string()),
  permission: 'console.queue.read',
  async handle({ ctx }) {
    return jobKinds(ctx.get(DB), await scopeOf(ctx));
  },
});

export const queueFiguresEndpoint = endpoint({
  summary: 'Count the jobs that wait or run now, and the jobs that ended in the last 24 hours and in the 24 hours before',
  tags: ['console'],
  output: queueFiguresSchema,
  permission: 'console.queue.read',
  async handle({ ctx }) {
    return jobFigures(ctx.get(DB), await scopeOf(ctx), ctx.get(CLOCK).date());
  },
});

export const getQueueJobEndpoint = endpoint({
  summary: 'Read one job with its effects and result',
  tags: ['console'],
  input: z.object({ id: z.uuid() }),
  output: queueJobSchema,
  permission: 'console.queue.read',
  async handle({ input, ctx }) {
    const job = await jobDetail(ctx.get(DB), await scopeOf(ctx), input.id);
    if (job === undefined) throw new HttpError(404, 'console.queue.job.not-found', `Job ${input.id} does not exist, or you cannot see it.`);
    return job;
  },
});

function jobActionEndpoint(action: JobAction, summary: string) {
  return endpoint({
    summary,
    description: `Writes an audit row \`queue.job.${action}\` with the state before and after, and the reason.`,
    tags: ['console'],
    input: z.object({ id: z.uuid(), reason: z.string().trim().max(500).optional() }),
    output: queueActionSchema,
    permission: 'console.queue.write',
    async handle({ input, ctx }) {
      const op = await operator(ctx);
      return refusing(() => runJobAction(op, action, input.id, input.reason));
    },
  });
}

export const cancelQueueJobEndpoint = jobActionEndpoint('cancel', 'Cancel a job, or ask a running job to stop');
export const pauseQueueJobEndpoint = jobActionEndpoint('pause', 'Pause a queued, failed or waiting job');
export const resumeQueueJobEndpoint = jobActionEndpoint('resume', 'Resume a paused job');
export const replayQueueJobEndpoint = jobActionEndpoint('replay', 'Replay a dead job');
export const releaseQueueJobEndpoint = jobActionEndpoint('release', 'Release a job that a lease loss held for an operator');

export const escalatedEffectsEndpoint = endpoint({
  summary: 'List the escalated effects across jobs, oldest first',
  description: 'An escalated effect is `uncertain` with no check planned: the reconciler gave up, or the policy is `manual`.',
  tags: ['console'],
  input: z.object(pageFields),
  output: escalatedEffectPageSchema,
  permission: 'console.queue.read',
  async handle({ input, ctx }) {
    return escalatedEffects(ctx.get(DB), await scopeOf(ctx), input);
  },
});

export const decideQueueEffectEndpoint = endpoint({
  summary: 'Decide an uncertain effect',
  description: 'Moves the effect to `confirmed` or `failed`, resumes the job that waits on it, and writes an audit row `queue.effect.decide` with the reason.',
  tags: ['console'],
  input: z.object({
    id: z.uuid(),
    decision: z.enum(['confirmed', 'failed']),
    reason: z.string().trim().min(1, 'Give the reason for the decision').max(500),
    result: z.unknown().optional(),
  }),
  output: effectDecisionSchema,
  permission: 'console.queue.write',
  async handle({ input, ctx }) {
    const op = await operator(ctx);
    return refusing(() => decideEffect(op, input));
  },
});

/** The queue endpoints. Pass it to `consoleRoutes(app, { extensions: [queueConsole] })`. */
export const queueConsole: ConsoleExtension = {
  module: 'queue',
  permissions: [consoleQueuePermissions],
  endpoints(a) {
    a.get('/queue/jobs', listQueueJobsEndpoint, { id: 'console.queue.jobs.list' });
    a.get('/queue/kinds', queueKindsEndpoint, { id: 'console.queue.kinds' });
    a.get('/queue/figures', queueFiguresEndpoint, { id: 'console.queue.figures' });
    a.get('/queue/jobs/:id', getQueueJobEndpoint, { id: 'console.queue.jobs.get' });
    a.post('/queue/jobs/:id/cancel', cancelQueueJobEndpoint, { id: 'console.queue.jobs.cancel' });
    a.post('/queue/jobs/:id/pause', pauseQueueJobEndpoint, { id: 'console.queue.jobs.pause' });
    a.post('/queue/jobs/:id/resume', resumeQueueJobEndpoint, { id: 'console.queue.jobs.resume' });
    a.post('/queue/jobs/:id/replay', replayQueueJobEndpoint, { id: 'console.queue.jobs.replay' });
    a.post('/queue/jobs/:id/release', releaseQueueJobEndpoint, { id: 'console.queue.jobs.release' });
    a.get('/queue/effects/escalated', escalatedEffectsEndpoint, { id: 'console.queue.effects.escalated' });
    a.post('/queue/effects/:id/decide', decideQueueEffectEndpoint, { id: 'console.queue.effects.decide' });
  },
};
