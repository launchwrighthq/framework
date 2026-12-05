/** @jsxImportSource solid-js */
// The shipped summary of the home screen.
import { NotesSummary, type NotesSummaryProps } from '../../../apps/client/src/components/notes-summary.tsx';

export default function Current(props: NotesSummaryProps) {
  return <NotesSummary state={props.state} />;
}
