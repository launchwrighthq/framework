/** @jsxImportSource react */
// The Members page of the partner console.
import { consolePage } from '@launchwrighthq/console/react';
import type { ReactNode } from 'react';
import { MembersPanel } from './members-panel.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/members',
  permission: 'members.read',
  kinds: ['partner'],
  title: 'Members',
  nav: partnerNav('members'),
});

export default function PartnerMembers(): ReactNode {
  return <MembersPanel />;
}
