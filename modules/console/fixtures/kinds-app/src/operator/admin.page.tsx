import { consolePage } from '../../../../ts/src/react/services/page.mts';
import Notes from '../member/notes.page.tsx';

export const meta = consolePage({ path: '/admin', permission: 'roles.read', nav: { group: 'access', label: 'Admin' } });

export default function Admin() {
  return <Notes />;
}
