import { consolePage } from '../../../../../ts/src/react/services/page.mts';

export const meta = consolePage({ path: '/queue', permission: null, nav: { group: 'operations', label: 'Queue' } });

export default function Queue() {
  return <p>Queue</p>;
}
