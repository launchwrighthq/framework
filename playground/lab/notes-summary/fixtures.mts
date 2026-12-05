// The props of each state. Every variant takes the state of the notes, as the shipped summary does.
import type { NotesSummaryProps } from '../../apps/client/src/components/notes-summary.tsx';

export const states: Record<string, NotesSummaryProps> = {
  empty: { state: 'empty' },
  one: { state: 'one' },
  many: { state: 'many' },
};
