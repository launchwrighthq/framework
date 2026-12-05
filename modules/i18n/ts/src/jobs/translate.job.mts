// The queue job `i18n.translate`. The `i18n` provider registers it with the `queue`
// module when both `queue` and `llm` are in the app. `queue` is an optional peer: this file imports
// only its types.
import { z } from '@launchwrighthq/kernel';
import type { JobDef } from '@launchwrighthq/queue';
import { TRANSLATE_TASK, translateProject } from '../services/llm.mts';

/** The payload: the target locales (all of `i18n.locales` when absent) and a dry run switch. */
export const translatePayload = z.object({
  locales: z.array(z.string().min(2)).min(1).optional(),
  dryRun: z.boolean().optional(),
});
export type TranslatePayload = z.infer<typeof translatePayload>;

/**
 * Translates the missing, drifted and invalid keys of each target locale through the `llm` task
 * `i18n.translate` and writes the locale files. It logs one summary line, and one warning per
 * rejected answer. A rejected answer does not fail the job: the key stays on the work list.
 */
export const translateJob: JobDef<TranslatePayload> = {
  kind: TRANSLATE_TASK,
  schema: translatePayload,
  maxAttempts: 3,
  async handle(payload, ctx) {
    const report = await translateProject(ctx.container, {
      ...(payload.locales ? { locales: payload.locales } : {}),
      ...(payload.dryRun ? { dryRun: true } : {}),
      jobId: ctx.id,
      actor: `job:${TRANSLATE_TASK}`,
      signal: ctx.signal,
    });
    for (const r of report.rejected) ctx.log.warn('i18n: translation rejected', r);
    ctx.log.info('i18n: translation run', {
      locales: Object.keys(report.work),
      keys: Object.values(report.work).flat().length,
      translated: Object.values(report.translated).reduce((n, t) => n + Object.keys(t).length, 0),
      rejected: report.rejected.length,
      written: report.written.length,
      manifestWritten: report.manifestWritten,
      dryRun: payload.dryRun === true,
    });
  },
};
