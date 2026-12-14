/** @jsxImportSource react */
// The head of a partner panel and the text downloads of the pages. In the partner console the shell
// draws the page title, so the status and the buttons go to its actions slot. In an operator tab
// the panel draws its own head under the tab bar.
import { PageActions } from '@launchwrighthq/console/react';
import { SectionHead } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

export interface PanelHeadProps {
  level: 1 | 2;
  title: string;
  status?: ReactNode;
  actions?: ReactNode;
}

export function PanelHead({ level, title, status, actions }: PanelHeadProps): ReactNode {
  if (level === 2) return <SectionHead level={2} title={title} status={status ?? null} actions={actions ?? null} />;
  if ((status ?? null) === null && (actions ?? null) === null) return null;
  return (
    <PageActions>
      <span className="lw-partners-head-actions">
        {status}
        {actions}
      </span>
    </PageActions>
  );
}

/** Saves a text that the page made as a file of the browser. */
export function saveText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
