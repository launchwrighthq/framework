// The QA world of the start feature: two personas that open the bot, the web
// account page and the Mini App, and one fact. Each seed writes through the app's own services.
import { USERS } from '@launchwrighthq/auth';
import { asTenant, DB } from '@launchwrighthq/db';
import { defineWorld } from '@launchwrighthq/qa-adapter/world';
import { writeNote } from '../modules/notes/index.mts';

/** The title of the note that the fact `notes.first-note` seeds. */
export const FIRST_NOTE = 'First note of the QA world';

export default defineWorld({
  personas: [
    {
      id: 'member',
      summary: 'A member who uses the bot, the web account page and the Mini App',
      seed: async (ctx) => ({ userId: (await ctx.app.get(USERS).create(ctx.tenantId, { displayName: 'QA Member' })).id }),
    },
    {
      id: 'newcomer',
      summary: 'A new user who opens the web account page for the first time',
      seed: async (ctx) => ({ userId: (await ctx.app.get(USERS).create(ctx.tenantId, { displayName: 'QA Newcomer' })).id }),
    },
  ],
  facts: [
    {
      id: 'notes.first-note',
      summary: 'The tenant holds one note',
      handleKeys: ['noteId'],
      seed: async (ctx) => ({ noteId: (await asTenant(ctx.tenantId, () => writeNote(ctx.app.get(DB), FIRST_NOTE))).id }),
    },
  ],
});
