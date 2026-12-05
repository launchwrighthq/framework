/** @jsxImportSource solid-js */
// Variant a: the shipped summary in a card, with one action under it.
import { NotesSummary, type NotesSummaryProps } from '../../../apps/client/src/components/notes-summary.tsx';

export default function Card(props: NotesSummaryProps) {
  return (
    <article data-variant="a" style={{ margin: '16px', border: '1px solid #d0d7de', 'border-radius': '12px', overflow: 'hidden', 'font-family': 'sans-serif' }}>
      <NotesSummary state={props.state} />
      <footer style={{ padding: '12px 24px' }}>
        <button type="button">{props.state === 'empty' ? 'Write a note' : 'Open your notes'}</button>
      </footer>
    </article>
  );
}
