import { consolePage } from '../../../../ts/src/react/services/page.mts';

export const meta = consolePage({ path: '/notes', permission: null, nav: { group: 'content', label: 'Notes' } });

export default function Notes() {
  return <p>Notes</p>;
}
