/** @jsxImportSource solid-js */
// The notes summary: one sentence and one colour per state of the tenant's notes. The dev state
// page `/__states?c=NotesSummary` mounts each member of `NotesState` (`mounted`).

/** How many notes the tenant holds, as the summary shows it. */
export type NotesState = 'empty' | 'one' | 'many';

export interface NotesSummaryProps {
  state: NotesState;
}

const TEXT: Record<NotesState, string> = {
  empty: 'No notes yet. Write the first one.',
  one: 'One note is in this workspace.',
  many: 'Many notes are in this workspace.',
};

const COLOUR: Record<NotesState, string> = { empty: '#fff4e5', one: '#e8f4ff', many: '#e9f9ee' };

/** The summary of the notes. Each state has its own text and background. */
export function NotesSummary(props: NotesSummaryProps) {
  return (
    <section aria-label="Notes" data-notes-state={props.state} style={{ padding: '24px', 'background-color': COLOUR[props.state], 'font-family': 'sans-serif' }}>
      <h2>Notes</h2>
      <p>{TEXT[props.state]}</p>
    </section>
  );
}
