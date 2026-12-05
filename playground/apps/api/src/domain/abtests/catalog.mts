// The A/B tests of the playground. The app provider binds the catalog as `ABTEST_CATALOG`, and the
// settings registry merges `abtestsCatalog.registry`, so the split is the config key `abtests.notes.layout`.
import { defineAbtest, defineAbtests } from '@launchwrighthq/abtests';

export const notesLayout = defineAbtest('notes.layout', {
  groups: ['list', 'cards'],
  actions: ['open'],
  goals: [{ name: 'opened', action: 'open' }],
  summary: 'The layout of the note list',
});

export const abtestsCatalog = defineAbtests(notesLayout);
