import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type JobContext, job, PermanentJobError } from '@launchwrighthq/queue';
import { MOTION_FORMATS } from '../drivers/motion/contract.mts';
import type { StoredImage } from '../services/renderer.mts';
import { IMAGE_FORMATS } from '../services/template.mts';
import { RENDERER } from '../tokens.mts';

/** The payload of `renderer.render`. */
export const renderPayload = z.object({
  template: z.string().min(1),
  props: z.unknown(),
  locale: z.string().min(2).optional(),
  format: z.enum([...IMAGE_FORMATS, ...MOTION_FORMATS]).optional(),
});
export type RenderPayload = z.infer<typeof renderPayload>;

/** The errors that a retry cannot fix: the job goes to `dead` at once. */
const PERMANENT = new Set(['renderer.template.unknown', 'renderer.props.invalid', 'renderer.format.invalid', 'renderer.props.json']);

/**
 * Renders one image into storage and gives its storage key. The job `renderer.render` calls it;
 * a project job can call it too and use the key (for example to send a Telegram card).
 */
export async function runRenderJob(p: RenderPayload, ctx: Pick<JobContext, 'container' | 'log' | 'signal'>): Promise<StoredImage> {
  try {
    const stored = await ctx.container.get(RENDERER).renderToStorage(p.template, p.props, {
      ...(p.locale !== undefined ? { locale: p.locale } : {}),
      ...(p.format !== undefined ? { format: p.format } : {}),
      signal: ctx.signal,
    });
    ctx.log.info('renderer.render.done', { template: p.template, key: stored.key });
    return stored;
  } catch (err) {
    if (err instanceof LaunchwrightError && PERMANENT.has(err.code)) {
      throw new PermanentJobError(err.message, { cause: err, context: { template: p.template, code: err.code } });
    }
    throw err;
  }
}

/** The queue job `renderer.render`: a card for a notification, rendered off the request path. */
export const renderJob = job({
  kind: 'renderer.render',
  schema: renderPayload,
  maxAttempts: 3,
  async handle(p, ctx) {
    await runRenderJob(p, ctx);
  },
});
