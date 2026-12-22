/** @jsxImportSource react */
// The Members page of the partner console.
import type { ReactNode } from 'react';
import { MembersPanel } from './members-panel.tsx';

export { partnerMembersFacts as meta } from './page-facts.mts';

export default function PartnerMembers(): ReactNode {
  return <MembersPanel />;
}
