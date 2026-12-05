/** @jsxImportSource solid-js */
// Variant b: one line with the count under the page title.
import type { NotesSummaryProps } from '../../../apps/client/src/components/notes-summary.tsx';

const LINE: Record<NotesSummaryProps['state'], string> = {
  empty: 'Banner: no notes yet',
  one: 'Banner: 1 note',
  many: 'Banner: many notes',
};

export default function Banner(props: NotesSummaryProps) {
  return (
    <p data-variant="b" role="status" style={{ margin: '0', padding: '8px 16px', 'font-family': 'sans-serif', 'background-color': '#f6f8fa' }}>
      {LINE[props.state]}
    </p>
  );
}
