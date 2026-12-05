import { consolePage } from '@launchwrighthq/console/react';

export const meta = consolePage({
  path: '/notes',
  permission: 'notes.read',
  nav: { group: 'content', label: 'Notes', icon: 'file', order: 10 },
});

/** A product console page: in the sidebar only for an operator who holds `notes.read`. */
export default function Notes() {
  return <p className="lw-console-empty">No note to show yet.</p>;
}
