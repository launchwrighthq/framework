import { asTenant, DB } from '@launchwrighthq/db';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { writeNote } from '../modules/notes/index.mts';

/** The title of the note that the job writes. */
export const WELCOME_NOTE = 'Welcome to the playground';

/** Writes the welcome note in the tenant of the job. `lw qa job run app.notes_welcome --tenant <id>` runs it on the QA app. */
export default job({
  kind: 'app.notes_welcome',
  schema: z.object({}),
  async handle(_payload, ctx) {
    if (ctx.tenantId === null) throw new LaunchwrightError('app.notes_welcome.tenant', 'The job app.notes_welcome writes a tenant note and needs a tenant.');
    // `lw qa job run` calls the handler without a worker, so it opens no tenant frame.
    const note = await asTenant(ctx.tenantId, () => writeNote(ctx.container.get(DB), WELCOME_NOTE));
    ctx.log.info('app.notes_welcome.done', { noteId: note.id });
  },
});
