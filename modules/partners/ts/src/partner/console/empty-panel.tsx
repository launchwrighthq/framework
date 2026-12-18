/** @jsxImportSource react */
// The empty state of a partner panel with no grid and nothing to show: an icon, a sentence, and the
// primary action when the viewer may run it. A panel with a grid gives the grid its empty icon.
import { type ConsoleIconName, Icon, PrimaryAction, type PrimaryActionProps } from '@launchwrighthq/console/react';
import { EmptyState } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

export interface EmptyPanelProps {
  icon: ConsoleIconName;
  title: string;
  description?: string;
  /** Absent: the viewer may not run it, and the panel shows no button. */
  action?: PrimaryActionProps;
}

export function EmptyPanel({ icon, title, description, action }: EmptyPanelProps): ReactNode {
  return (
    <div className="lw-partners-empty">
      <EmptyState icon={<Icon name={icon} size={24} />} title={title} description={description} actions={action === undefined ? undefined : <PrimaryAction {...action} />} />
    </div>
  );
}
