import { consolePage } from '../../../../ts/src/react/services/page.mts';

export const meta = consolePage({ path: '/notes', permission: 'notes.read', kinds: ['member', 'operator'], nav: { group: 'grow', label: 'Notes' } });

export default function Notes() {
  return <p>Notes</p>;
}
