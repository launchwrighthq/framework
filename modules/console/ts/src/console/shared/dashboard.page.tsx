import type { ReactNode } from 'react';
import { consolePage } from '../../react/services/page.mts';
import { WidgetBoard } from '../../react/services/widgets.tsx';
import { GENERIC_WIDGETS } from './widgets.tsx';

export const meta = consolePage({
  path: '/',
  permission: null,
  nav: { group: 'overview', label: 'console.nav.dashboard', icon: 'dashboard', order: 0 },
});

/** The widget board: the generic widgets and the widgets the app gives `ConsoleApp`. */
export default function Dashboard(): ReactNode {
  return <WidgetBoard widgets={GENERIC_WIDGETS} />;
}
