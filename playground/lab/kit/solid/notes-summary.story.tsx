/** @jsxImportSource solid-js */
// A project story: the notes summary of the client app in the Kit section of the Lab, beside the
// components of the UI kit.
import { defineStory, select } from '@launchwrighthq/ui/stories';
import { NotesSummary } from '../../../apps/client/src/components/notes-summary.tsx';

export default defineStory({
  id: 'notes-summary',
  group: 'Notes',
  component: NotesSummary,
  about: 'The summary at the top of the notes page. Each state has its own sentence and background.',
  controls: { state: select(['empty', 'one', 'many'], 'many', { about: 'How many notes the workspace holds.', type: 'NotesState' }) },
  presets: { empty: { state: 'empty' }, one: { state: 'one' } },
});
