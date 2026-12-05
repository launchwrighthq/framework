// The dynamic config keys and the feature flag of the notes. The settings module merges them into
// the registry of the playground.
import { defineConfigRegistry, defineFlag, defineFlags } from '@launchwrighthq/config';
import { z } from '@launchwrighthq/kernel';

export const notesConfig = defineConfigRegistry(
  z.object({
    notes: z.object({
      page_size: z.number().int().min(1).max(100).describe('Most notes in one list response'),
      order: z.enum(['newest', 'title']).describe('The sort order of the note list'),
    }),
  }),
  { notes: { page_size: 20, order: 'newest' } },
);

export const notesFlags = defineFlags(defineFlag('notes.pinning', { default: false, rollout: { by: 'user', percent: 10 }, summary: 'Pinned notes for a tenth of the users' }));
