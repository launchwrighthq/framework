/** @jsxImportSource solid-js */
// The card with two actions side by side. It has one more state than variant a.
import { NotesSummary, type NotesSummaryProps } from '../../../apps/client/src/components/notes-summary.tsx';

export const states: Record<string, NotesSummaryProps> = {
  many: { state: 'many' },
  one: { state: 'one' },
  empty: { state: 'empty' },
};

export default function TwoActions(props: NotesSummaryProps) {
  return (
    <article style={{ margin: '16px', border: '1px solid #d0d7de', 'border-radius': '12px', 'font-family': 'sans-serif' }}>
      <NotesSummary state={props.state} />
      <footer style={{ display: 'flex', gap: '8px', padding: '12px 24px' }}>
        <button type="button">Write a note</button>
        <button type="button">Open your notes</button>
      </footer>
    </article>
  );
}
