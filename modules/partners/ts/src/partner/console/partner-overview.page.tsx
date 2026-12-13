/** @jsxImportSource react */
// The Overview page of the partner console. The dashboard and its widgets come with the figures of
// the partner program; until then the page says that no figures exist yet.
import { consolePage, useConsole } from '@launchwrighthq/console/react';
import { EmptyState, SectionHead } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

export const meta = consolePage({
  path: '/',
  permission: 'overview.read',
  kinds: ['partner'],
  title: 'Overview',
  nav: { group: 'overview', label: 'Overview', icon: 'dashboard', order: 10 },
});

export default function PartnerOverview(): ReactNode {
  const { me } = useConsole();
  return (
    <>
      <SectionHead level={1} title="Overview" description={me.operator?.name ?? undefined} />
      <EmptyState title="No figures yet" description="Your links, users and money show here once the partner program counts them." />
    </>
  );
}
