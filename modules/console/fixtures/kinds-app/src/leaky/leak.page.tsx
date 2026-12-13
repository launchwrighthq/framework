import { consolePage } from '../../../../ts/src/react/services/page.mts';
import Admin from '../operator/admin.page.tsx';

export const meta = consolePage({ path: '/leak', permission: null, kinds: ['member'], nav: { group: 'grow', label: 'Leak' } });

export default function Leak() {
  return <Admin />;
}
