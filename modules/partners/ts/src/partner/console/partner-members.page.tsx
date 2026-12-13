/** @jsxImportSource react */
// The Members page of the partner console.
import { consolePage } from '@launchwrighthq/console/react';
import type { ReactNode } from 'react';
import { MembersPanel } from './members-panel.tsx';

export const meta = consolePage({
  path: '/members',
  permission: 'members.read',
  kinds: ['partner'],
  title: 'Members',
  nav: { group: 'setup', label: 'Members', icon: 'users', order: 30 },
});

export default function PartnerMembers(): ReactNode {
  return <MembersPanel />;
}
