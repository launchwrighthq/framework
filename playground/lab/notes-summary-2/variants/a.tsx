/** @jsxImportSource solid-js */
// The card of round 1, with one action. `meta.json` names no states, so the Lab UI lists these.
import { NotesSummary, type NotesSummaryProps } from '../../../apps/client/src/components/notes-summary.tsx';

export const states: Record<string, NotesSummaryProps> = {
  many: { state: 'many' },
  one: { state: 'one' },
};

export default function OneAction(props: NotesSummaryProps) {
  return (
    <article style={{ margin: '16px', border: '1px solid #d0d7de', 'border-radius': '12px', 'font-family': 'sans-serif' }}>
      <NotesSummary state={props.state} />
      <footer style={{ padding: '12px 24px' }}>
        <button type="button">Open your notes</button>
      </footer>
    </article>
  );
}
