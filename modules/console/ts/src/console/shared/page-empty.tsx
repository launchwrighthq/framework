// The empty state of a console page that has no rows: an icon, a sentence and the next step.
import { EmptyState } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { type ConsoleIconName, Icon } from '../../react/services/icons.tsx';

export interface PageEmptyProps {
  icon: ConsoleIconName;
  title: string;
  /** The line under the title: why the page is empty. */
  text?: string;
  /** The primary action of the page, for example "Add domain". */
  action?: ReactNode;
}

export function PageEmpty({ icon, title, text, action }: PageEmptyProps): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty lw-console-page-empty"
      title={
        <>
          <span className="lw-console-page-empty-icon" aria-hidden="true">
            <Icon name={icon} size={28} />
          </span>
          <span className="lw-console-page-empty-title">{title}</span>
        </>
      }
      description={text}
      actions={action}
    />
  );
}
